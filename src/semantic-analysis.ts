import * as fs from "fs";
import * as path from "path";
import ts from "typescript";
import { Diagnostic, NullabilityValue } from "./types/verifier";

function loadCompilerOptions(
  roots: string[],
  projectRoot?: string,
): ts.CompilerOptions {
  const defaults: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
    moduleResolution: ts.ModuleResolutionKind.Node10,
    jsx: ts.JsxEmit.Preserve,
    allowJs: true,
    checkJs: true,
    strictNullChecks: true,
    noEmit: true,
    skipLibCheck: true,
  };
  const searchFrom = projectRoot
    ? path.resolve(projectRoot)
    : roots[0]
      ? path.dirname(path.resolve(roots[0]))
      : process.cwd();
  const configPath =
    ts.findConfigFile(searchFrom, fs.existsSync, "tsconfig.json") ||
    ts.findConfigFile(searchFrom, fs.existsSync, "jsconfig.json");
  if (!configPath) return defaults;
  try {
    const read = ts.readConfigFile(configPath, ts.sys.readFile);
    if (read.error || !read.config) return defaults;
    const parsed = ts.parseJsonConfigFileContent(
      read.config,
      ts.sys,
      path.dirname(configPath),
      undefined,
      configPath,
    );
    return {
      ...defaults,
      ...parsed.options,
      allowJs: true,
      checkJs: true,
      strictNullChecks: true,
      noEmit: true,
      skipLibCheck: true,
    };
  } catch {
    return defaults;
  }
}

/** Project-wide TypeScript checker used for rules that cannot be soundly inferred from syntax alone. */
export class SemanticAnalysisIndex {
  private readonly program: ts.Program;
  private readonly checker: ts.TypeChecker;
  private readonly nullabilityCache = new Map<
    string,
    Map<string, NullabilityValue>
  >();

  static fromFiles(
    files: string[],
    projectRoot?: string,
  ): SemanticAnalysisIndex {
    const roots = files.filter((file) => /\.[cm]?[jt]sx?$/.test(file));
    const options = loadCompilerOptions(roots, projectRoot);
    const program = ts.createProgram(roots, options);
    return new SemanticAnalysisIndex(program);
  }

  private constructor(program: ts.Program) {
    this.program = program;
    this.checker = program.getTypeChecker();
  }

  /**
   * Returns conservative inferred nullability (`Null | Undefined | Nullable`)
   * for variable declarations and function parameters in `filePath` whose
   * TypeScript-resolved type is a strict nullish union without `any`/`unknown`.
   * Keyed by `${name}:${line}:${column}` (1-based line, 0-based column).
   */
  inferredNullabilityForFile(filePath: string): Map<string, NullabilityValue> {
    const resolved = path.resolve(filePath);
    const cached = this.nullabilityCache.get(resolved);
    if (cached) return cached;
    const map = new Map<string, NullabilityValue>();
    this.nullabilityCache.set(resolved, map);

    const source = this.program.getSourceFile(resolved);
    if (!source || source.isDeclarationFile) return map;

    const visit = (node: ts.Node): void => {
      if (
        (ts.isVariableDeclaration(node) || ts.isParameter(node)) &&
        ts.isIdentifier(node.name)
      ) {
        const nul = this.classifyNullability(node.name);
        if (nul) {
          const pos = source.getLineAndCharacterOfPosition(
            node.name.getStart(source),
          );
          map.set(`${node.name.text}:${pos.line + 1}:${pos.character}`, nul);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    return map;
  }

  private classifyNullability(node: ts.Node): NullabilityValue | null {
    const type = this.checker.getTypeAtLocation(node);
    if (
      type.flags &
      (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never)
    ) {
      return null;
    }
    if (type.flags & ts.TypeFlags.Null) return "Null";
    if (type.flags & ts.TypeFlags.Undefined) return "Undefined";
    if (!type.isUnion()) return null;

    let hasNull = false;
    let hasUndefined = false;
    let hasConcrete = false;
    for (const member of type.types) {
      if (member.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return null;
      if (member.flags & ts.TypeFlags.Null) {
        hasNull = true;
      } else if (member.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) {
        hasUndefined = true;
      } else if (!(member.flags & ts.TypeFlags.Never)) {
        hasConcrete = true;
      }
    }
    if (!hasConcrete || (!hasNull && !hasUndefined)) return null;
    if (hasNull) return "Nullable";
    return "Undefined";
  }

  diagnosticsForFile(filePath: string): Diagnostic[] {
    const source = this.program.getSourceFile(path.resolve(filePath));
    if (!source || source.isDeclarationFile) return [];
    const diagnostics: Diagnostic[] = [];
    const visit = (node: ts.Node): void => {
      if (
        ts.isExpressionStatement(node) &&
        !ts.isVoidExpression(node.expression) &&
        this.isPromiseLike(node.expression) &&
        !this.isSynchronousTestingAct(node.expression, source) &&
        !this.hasRejectionHandler(node.expression)
      ) {
        // MEDIUM, not HIGH: fire-and-forget UI helpers (haptics, toasts,
        // analytics) are idiomatic and would otherwise drown real findings.
        diagnostics.push(
          this.makeDiagnostic(
            source,
            node.expression,
            "TYPE-001",
            "MEDIUM",
            "A Promise-returning expression is not awaited, returned, voided, or rejection-handled.",
            "The operation can continue after its caller and a rejection can become unhandled.",
            "Await or return the Promise, attach a rejection handler, or explicitly use void when fire-and-forget is intentional.",
          ),
        );
      }
      const condition = ts.isConditionalExpression(node)
        ? node.condition
        : ts.isIfStatement(node) ||
            ts.isWhileStatement(node) ||
            ts.isDoStatement(node)
          ? node.expression
          : null;
      if (condition && this.isPromiseLike(condition)) {
        diagnostics.push(
          this.makeDiagnostic(
            source,
            condition,
            "TYPE-002",
            "HIGH",
            "A Promise is used directly as a boolean condition.",
            "Promise objects are always truthy, so this condition does not test the eventual boolean result.",
            "Await the Promise before evaluating its resolved value.",
          ),
        );
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    return diagnostics;
  }

  private isPromiseLike(node: ts.Expression): boolean {
    const type = this.checker.getTypeAtLocation(node);
    if (
      type.flags &
      (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never)
    )
      return false;
    if (!type.isUnion()) return this.isThenableType(type, node);
    // Truthiness checks on nullable unions (`Promise<T> | null | undefined`)
    // guard whether an optional/in-flight Promise exists before awaiting it,
    // and broad UI unions (e.g. ReactNode) include ancillary Promise members.
    // Only flag a union when every member is thenable.
    return (
      type.types.length > 0 &&
      type.types.every((m) => this.isThenableType(m, node))
    );
  }

  private isThenableType(type: ts.Type, node: ts.Expression): boolean {
    const then = type.getProperty("then");
    if (!then) return false;
    return (
      this.checker.getTypeOfSymbolAtLocation(then, node).getCallSignatures()
        .length > 0
    );
  }

  /**
   * React Testing Library re-exports React's overloaded `act`. When a callback
   * calls through an unresolved project alias, TypeScript sees its result as
   * `any` and selects act's Promise-returning overload even though the callback
   * is synchronous. Limit this exemption to the testing-library import and a
   * non-async callback whose body is not itself known to return a Promise.
   */
  private isSynchronousTestingAct(
    node: ts.Expression,
    source: ts.SourceFile,
  ): boolean {
    if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression))
      return false;
    const localName = node.expression.text;
    const importedAct = source.statements.some((statement) => {
      if (
        !ts.isImportDeclaration(statement) ||
        !ts.isStringLiteral(statement.moduleSpecifier) ||
        !/^@testing-library\/(?:react|react-native)$/.test(
          statement.moduleSpecifier.text,
        )
      )
        return false;
      const bindings = statement.importClause?.namedBindings;
      return (
        !!bindings &&
        ts.isNamedImports(bindings) &&
        bindings.elements.some(
          (element) =>
            (element.propertyName?.text ?? element.name.text) === "act" &&
            element.name.text === localName,
        )
      );
    });
    if (!importedAct) return false;

    const callback = node.arguments[0];
    if (
      !callback ||
      (!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback)) ||
      callback.modifiers?.some(
        (modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword,
      )
    )
      return false;
    if (ts.isBlock(callback.body)) return true;
    return !this.isPromiseLike(callback.body);
  }

  private hasRejectionHandler(node: ts.Expression): boolean {
    if (ts.isParenthesizedExpression(node))
      return this.hasRejectionHandler(node.expression);
    // An assignment expression can itself have Promise type even when the
    // assigned RHS is the expression that actually handles rejection, e.g.
    // `refreshPromise = performRefresh().finally(...).catch(...)`.
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken
    )
      return true;
    // Logical assignment (`p ??= acquire()`, `p ||= acquire()`, `p &&= …`) is
    // promise memoization: either a promise is already pending (the RHS is not
    // evaluated) or the freshly created one is stored on the spot for the
    // caller that reads the variable. The statement neither drops nor races
    // the promise, so it is not a floating Promise.
    if (
      ts.isBinaryExpression(node) &&
      (node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionEqualsToken ||
        node.operatorToken.kind === ts.SyntaxKind.BarBarEqualsToken ||
        node.operatorToken.kind ===
          ts.SyntaxKind.AmpersandAmpersandEqualsToken)
    )
      return true;
    if (
      !ts.isCallExpression(node) ||
      !ts.isPropertyAccessExpression(node.expression)
    )
      return false;
    const method = node.expression.name.text;
    return (
      method === "catch" || (method === "then" && node.arguments.length >= 2)
    );
  }

  private makeDiagnostic(
    source: ts.SourceFile,
    node: ts.Node,
    ruleId: string,
    severity: Diagnostic["severity"],
    message: string,
    explanation: string,
    remediation: string,
  ): Diagnostic {
    const start = source.getLineAndCharacterOfPosition(node.getStart(source));
    const end = source.getLineAndCharacterOfPosition(node.getEnd());
    return {
      id: `${source.fileName}:${start.line + 1}:${start.character}:${ruleId}`,
      ruleId,
      category: "CORRECTNESS",
      severity,
      message,
      explanation,
      filePath: source.fileName,
      loc: {
        start: { line: start.line + 1, column: start.character },
        end: { line: end.line + 1, column: end.character },
      },
      codeSnippet: source.text.slice(node.getStart(source), node.getEnd()),
      remediation: { summary: remediation, llmPromptHint: remediation },
    };
  }
}
