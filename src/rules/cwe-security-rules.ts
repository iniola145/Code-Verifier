import traverse, { NodePath } from "@babel/traverse";
import * as t from "@babel/types";
import { RuleContext, VerificationRule } from "../types/verifier";
import { extractCodeSnippet, nodeToLocation } from "../parser/ast";

type Severity = "CRITICAL" | "HIGH" | "MEDIUM";

function emit(
  ctx: RuleContext,
  node: t.Node,
  ruleId: string,
  cweId: string,
  severity: Severity,
  message: string,
  explanation: string,
  remediation: string,
): void {
  const loc = nodeToLocation(node);
  ctx.report({
    id: `${ctx.filePath}:${loc.start.line}:${loc.start.column}:${ruleId}`,
    ruleId,
    cweId,
    category: "SECURITY",
    severity,
    message,
    explanation,
    loc,
    codeSnippet: extractCodeSnippet(ctx.lines, loc),
    remediation: { summary: remediation, llmPromptHint: remediation },
  });
}

function chain(node: t.Node): string[] {
  const names: string[] = [];
  let current: t.Node = node;
  while (
    t.isMemberExpression(current) ||
    t.isOptionalMemberExpression(current)
  ) {
    const property =
      !current.computed && t.isIdentifier(current.property)
        ? current.property.name
        : current.computed && t.isStringLiteral(current.property)
          ? current.property.value
          : "<computed>";
    names.unshift(property);
    current = current.object;
  }
  if (t.isIdentifier(current)) names.unshift(current.name);
  return names;
}

function statementExits(node: t.Statement): boolean {
  if (t.isReturnStatement(node) || t.isThrowStatement(node)) return true;
  if (t.isBlockStatement(node)) {
    return node.body.some(
      (s) => t.isReturnStatement(s) || t.isThrowStatement(s),
    );
  }
  return false;
}

/**
 * True when an earlier sibling `if` in the same block exits (`return`/`throw`)
 * after enforcing an allowlist regex (`^...$`), membership allowlist
 * (`.includes`/`.has`), or path containment (`.startsWith`) on `varName`.
 */
export function isGuardedByAllowlist(varName: string, path: NodePath): boolean {
  const stmt = path.getStatementParent();
  if (!stmt?.parentPath?.isBlockStatement()) return false;
  const identRe = new RegExp(`\\b${varName}\\b`);
  for (const sibling of stmt.getAllPrevSiblings()) {
    if (!sibling.isIfStatement()) continue;
    if (!statementExits(sibling.node.consequent)) continue;
    const testText = sibling.get("test").toString();
    if (!identRe.test(testText)) continue;
    // Anchored regex allowlist: `!/^[a-z0-9_-]+$/.test(...)`
    if (/\/\^[^/]+\$\/[a-z]*\.(?:test|exec)\s*\(/.test(testText)) return true;
    // Collection allowlist: `!ALLOWED.includes(x)` / `!ALLOWED.has(x)` / `!(x in ALLOWED)`
    if (
      /\.(?:includes|has)\s*\(/.test(testText) ||
      /\bin\b/.test(testText) ||
      /!==\s*['"]|===\s*['"]/.test(testText)
    )
      return true;
    // Path containment guard: `!resolved.startsWith(baseDir)`
    if (/\.startsWith\s*\(/.test(testText)) return true;
  }
  return false;
}

function checkGuardedParts(
  expr: t.Node | null | undefined,
  path: NodePath,
  depth = 0,
): { safe: boolean; hasGuard: boolean } {
  if (!expr || depth > 6) return { safe: false, hasGuard: false };
  if (
    t.isStringLiteral(expr) ||
    t.isNumericLiteral(expr) ||
    t.isBooleanLiteral(expr)
  )
    return { safe: true, hasGuard: false };
  if (
    t.isTSAsExpression(expr) ||
    t.isTSTypeAssertion(expr) ||
    t.isTSNonNullExpression(expr) ||
    t.isTSSatisfiesExpression(expr) ||
    t.isParenthesizedExpression(expr)
  ) {
    return checkGuardedParts(expr.expression, path, depth + 1);
  }
  if (t.isCallExpression(expr)) {
    const call = calleeName(expr.callee);
    if (["Number", "parseInt", "parseFloat", "Boolean"].includes(call)) {
      return { safe: true, hasGuard: true };
    }
    if (["String"].includes(call) && expr.arguments.length === 1) {
      return checkGuardedParts(expr.arguments[0], path, depth + 1);
    }
  }
  if (t.isIdentifier(expr)) {
    if (isGuardedByAllowlist(expr.name, path)) {
      return { safe: true, hasGuard: true };
    }
    const binding = path.scope.getBinding(expr.name);
    if (binding?.constant && binding.path.isVariableDeclarator()) {
      return checkGuardedParts(binding.path.node.init, binding.path, depth + 1);
    }
    return { safe: false, hasGuard: false };
  }
  if (t.isBinaryExpression(expr) && expr.operator === "+") {
    const l = checkGuardedParts(expr.left, path, depth + 1);
    const r = checkGuardedParts(expr.right, path, depth + 1);
    return { safe: l.safe && r.safe, hasGuard: l.hasGuard || r.hasGuard };
  }
  if (t.isTemplateLiteral(expr)) {
    const parts = expr.expressions.map((e) =>
      checkGuardedParts(e, path, depth + 1),
    );
    return {
      safe: parts.every((p) => p.safe),
      hasGuard: parts.some((p) => p.hasGuard),
    };
  }
  return { safe: false, hasGuard: false };
}

/**
 * True when an expression contains at least one explicit allowlist guard or
 * safe numeric/boolean coercion, and every dynamic part of the expression is
 * guarded or static. Bare static literals return false so `new Function('return 1')`
 * still reports CSP violations.
 */
export function isExplicitlyGuarded(
  expr: t.Node | null | undefined,
  path: NodePath,
): boolean {
  const res = checkGuardedParts(expr, path, 0);
  return res.safe && res.hasGuard;
}

const NESTJS_TAINT_DECORATORS = new Set([
  "Body",
  "Query",
  "Param",
  "Headers",
  "UploadedFile",
  "UploadedFiles",
  "Req",
  "Request",
]);

function hasTaintParamDecorator(paramNode: t.Node): boolean {
  const decorators = (paramNode as { decorators?: t.Decorator[] }).decorators;
  if (!Array.isArray(decorators)) return false;
  return decorators.some((dec) => {
    const expr = dec.expression;
    if (t.isIdentifier(expr)) return NESTJS_TAINT_DECORATORS.has(expr.name);
    if (t.isCallExpression(expr) && t.isIdentifier(expr.callee)) {
      return NESTJS_TAINT_DECORATORS.has(expr.callee.name);
    }
    return false;
  });
}

function isLocalPassthroughCall(
  expr: t.CallExpression,
  path: NodePath,
  depth: number,
): boolean {
  if (!t.isIdentifier(expr.callee) || expr.arguments.length === 0) return false;
  const binding = path.scope.getBinding(expr.callee.name);
  if (!binding || !binding.path.isFunctionDeclaration()) return false;
  const fn = binding.path.node;
  if (fn.params.length !== 1 || !t.isIdentifier(fn.params[0])) return false;
  const arg0 = expr.arguments[0];
  if (!t.isExpression(arg0) || !isUntrusted(arg0, path, depth + 1)) {
    return false;
  }
  const paramName = fn.params[0].name;
  // Return statement directly references the parameter (e.g. `return value.normalize("NFC")`)
  return fn.body.body.some((stmt) => {
    if (!t.isReturnStatement(stmt) || !stmt.argument) return false;
    const text = binding.path.get("body").toString();
    return new RegExp(`\\b${paramName}\\b`).test(text);
  });
}

const TRANSPARENT_STRING_METHODS = new Set([
  "trim",
  "trimStart",
  "trimEnd",
  "toLowerCase",
  "toUpperCase",
  "replace",
  "replaceAll",
  "split",
  "slice",
  "substring",
  "substr",
  "concat",
  "toString",
  "normalize",
]);

export function isUntrusted(
  expr: t.Node | null | undefined,
  path: NodePath,
  depth = 0,
): boolean {
  if (!expr || depth > 8) return false;
  if (t.isMemberExpression(expr) || t.isOptionalMemberExpression(expr)) {
    const names = chain(expr);
    if (
      (["req", "request"].includes(names[0]) &&
        names.some((n) =>
          ["body", "query", "params", "headers", "cookies"].includes(n),
        )) ||
      (names[0] === "ctx" &&
        names.some((n) =>
          ["body", "query", "params", "headers", "cookies", "request"].includes(
            n,
          ),
        )) ||
      (names.includes("route") && names.includes("params")) ||
      names.join(".") === "process.argv" ||
      names.join(".").startsWith("process.argv.") ||
      names.join(".") === "location.href" ||
      names.join(".") === "location.search"
    )
      return true;
    // Member/index access on a tainted root (e.g. `file?.originalname`, `parsed.value`, `parts[0]`)
    if (isUntrusted(expr.object, path, depth + 1)) return true;
  }
  if (t.isCallExpression(expr)) {
    const call = calleeName(expr.callee);
    // Express/Koa header getters: req.get('x-foo'), req.header('x-foo')
    if (/^(?:req|request|ctx)\.(?:get|header)$/.test(call)) return true;
    // Safe coercions / sanitizers: Number(), parseInt(), parseFloat(), path.basename()
    if (
      ["Number", "parseInt", "parseFloat", "Boolean"].includes(call) ||
      call.endsWith(".basename") ||
      call === "basename"
    )
      return false;
    // Transparent wrappers: String(x), decodeURIComponent(x), decodeURI(x), JSON.parse(x), util.format(...)
    if (
      [
        "String",
        "decodeURIComponent",
        "decodeURI",
        "JSON.parse",
      ].includes(call) ||
      /(?:^|\.)format$/.test(call)
    ) {
      return expr.arguments.some(
        (arg) => t.isExpression(arg) && isUntrusted(arg, path, depth + 1),
      );
    }
    // path.join / path.resolve propagate untrusted segments
    if (
      /(?:^|\.)(?:join|resolve)$/.test(call) &&
      expr.arguments.some(
        (arg) => t.isExpression(arg) && isUntrusted(arg, path, depth + 1),
      )
    ) {
      return true;
    }
    // String methods on an untrusted receiver: String(userInput).split(','), x.trim(), etc.
    if (
      t.isMemberExpression(expr.callee) &&
      !expr.callee.computed &&
      t.isIdentifier(expr.callee.property) &&
      TRANSPARENT_STRING_METHODS.has(expr.callee.property.name)
    ) {
      return isUntrusted(expr.callee.object, path, depth + 1);
    }
    // Local single-arg passthrough helper (e.g. `function normalize(v) { return v.normalize("NFC"); }`)
    if (isLocalPassthroughCall(expr, path, depth)) {
      return true;
    }
  }
  if (t.isIdentifier(expr)) {
    if (isGuardedByAllowlist(expr.name, path)) return false;
    const binding = path.scope.getBinding(expr.name);
    if (!binding) return false;
    // NestJS / framework decorated handler parameters: @Body(), @Query(), @Param(), @Headers(), @UploadedFile(), @Req()
    if (binding.kind === "param" && hasTaintParamDecorator(binding.path.node)) {
      return true;
    }
    if (binding.constant) {
      const declarator = binding.path.isVariableDeclarator()
        ? binding.path
        : binding.path.findParent((p) => p.isVariableDeclarator());
      if (declarator && declarator.isVariableDeclarator()) {
        return isUntrusted(declarator.node.init, binding.path, depth + 1);
      }
      return false;
    }
    // Reassigned `let` binding (e.g. `let data; try { data = ... } catch { data = userInput; }`)
    if (binding.path.isVariableDeclarator() && binding.path.node.init) {
      if (isUntrusted(binding.path.node.init, binding.path, depth + 1)) {
        return true;
      }
    }
    for (const violation of binding.constantViolations) {
      if (
        violation.isAssignmentExpression() &&
        isUntrusted(violation.node.right, violation, depth + 1)
      ) {
        return true;
      }
    }
    return false;
  }
  if (t.isTemplateLiteral(expr))
    return expr.expressions.some((item) => isUntrusted(item, path, depth + 1));
  if (t.isBinaryExpression(expr) || t.isLogicalExpression(expr)) {
    return (
      isUntrusted(expr.left, path, depth + 1) ||
      isUntrusted(expr.right, path, depth + 1)
    );
  }
  if (t.isConditionalExpression(expr)) {
    return (
      isUntrusted(expr.consequent, path, depth + 1) ||
      isUntrusted(expr.alternate, path, depth + 1)
    );
  }
  if (
    t.isTSAsExpression(expr) ||
    t.isTSTypeAssertion(expr) ||
    t.isTSNonNullExpression(expr) ||
    t.isTSSatisfiesExpression(expr) ||
    t.isParenthesizedExpression(expr)
  ) {
    return isUntrusted(expr.expression, path, depth + 1);
  }
  return false;
}

function calleeName(callee: t.Expression | t.V8IntrinsicIdentifier): string {
  if (t.isIdentifier(callee)) return callee.name;
  if (t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee))
    return chain(callee).join(".");
  return "";
}

function hasShellTrueOption(args: t.CallExpression["arguments"]): boolean {
  for (const arg of args.slice(1)) {
    if (!t.isObjectExpression(arg)) continue;
    for (const prop of arg.properties) {
      if (
        t.isObjectProperty(prop) &&
        t.isIdentifier(prop.key, { name: "shell" }) &&
        (t.isBooleanLiteral(prop.value, { value: true }) ||
          t.isStringLiteral(prop.value))
      ) {
        return true;
      }
    }
  }
  return false;
}

export const CommandInjectionRule: VerificationRule = {
  id: "SEC-007",
  name: "OS Command Injection",
  description:
    "Detects explicit external input flowing into shell-command APIs.",
  category: "SECURITY",
  defaultSeverity: "CRITICAL",
  cweId: "CWE-78",
  check(ctx) {
    traverse(ctx.ast, {
      CallExpression(path) {
        const name = calleeName(path.node.callee);
        const method = name.split(".").at(-1) ?? "";
        const isShellExec =
          [
            "exec",
            "execSync",
            "execaCommand",
            "execaCommandSync",
          ].includes(method) &&
          // Avoid RegExp.exec() and db.exec()
          !/^\/.*\/$/.test(
            t.isMemberExpression(path.node.callee)
              ? path.get("callee.object").toString()
              : "",
          ) &&
          !(
            t.isMemberExpression(path.node.callee) &&
            /regex|pattern|re$|db|sqlite|conn|client/i.test(
              path.get("callee.object").toString(),
            )
          );
        const isShellSpawn =
          (method === "spawn" || method === "spawnSync") &&
          hasShellTrueOption(path.node.arguments);

        if (!isShellExec && !isShellSpawn) return;
        const argument = path.node.arguments[0];
        const arg1 = path.node.arguments[1];
        const tainted =
          (t.isExpression(argument) && isUntrusted(argument, path)) ||
          (isShellSpawn &&
            t.isArrayExpression(arg1) &&
            arg1.elements.some(
              (el) => t.isExpression(el) && isUntrusted(el, path),
            ));
        if (tainted)
          emit(
            ctx,
            path.node,
            "SEC-007",
            "CWE-78",
            "CRITICAL",
            "Externally controlled input reaches an OS command string.",
            "Shell command strings interpret separators and substitutions supplied by an attacker.",
            "Avoid a shell; invoke a fixed executable with validated arguments using execFile or spawn with shell: false.",
          );
      },
    });
  },
};

export const SqlInjectionRule: VerificationRule = {
  id: "SEC-008",
  name: "SQL Injection",
  description: "Detects external input interpolated into SQL execution APIs.",
  category: "SECURITY",
  defaultSeverity: "CRITICAL",
  cweId: "CWE-89",
  check(ctx) {
    traverse(ctx.ast, {
      CallExpression(path) {
        const name = calleeName(path.node.callee).split(".").at(-1) ?? "";
        const isSqlApi = [
          "query",
          "execute",
          "prepare",
          "raw",
          "$queryRawUnsafe",
          "$executeRawUnsafe",
        ].includes(name);
        const isSqlExec =
          name === "exec" &&
          t.isMemberExpression(path.node.callee) &&
          /db|sqlite|sql|conn|pool|client/i.test(
            path.get("callee.object").toString(),
          );
        if (!isSqlApi && !isSqlExec) return;
        const sql = path.node.arguments[0];
        if (!t.isExpression(sql)) return;
        // Parameterized query config objects `{ text: 'SELECT ... $1', values: [userInput] }` are safe
        if (t.isObjectExpression(sql)) {
          const textProp = sql.properties.find(
            (p): p is t.ObjectProperty =>
              t.isObjectProperty(p) &&
              t.isIdentifier(p.key) &&
              ["text", "sql"].includes(p.key.name),
          );
          if (!textProp || !isUntrusted(textProp.value, path)) return;
        } else if (!isUntrusted(sql, path)) {
          return;
        }
        emit(
          ctx,
          path.node,
          "SEC-008",
          "CWE-89",
          "CRITICAL",
          "Externally controlled input is incorporated into an SQL statement.",
          "The database can interpret attacker-provided SQL syntax instead of treating it solely as data.",
          "Use the driver ORM parameter API or prepared statements; never concatenate SQL values.",
        );
      },
    });
  },
};

export const SsrfRule: VerificationRule = {
  id: "SEC-009",
  name: "Server-Side Request Forgery",
  description:
    "Detects external input used directly as an outbound request URL.",
  category: "SECURITY",
  defaultSeverity: "HIGH",
  cweId: "CWE-918",
  check(ctx) {
    traverse(ctx.ast, {
      CallExpression(path) {
        const name = calleeName(path.node.callee);
        if (!(
          name === "fetch" || /^(axios|http|https)\.(get|request)$/.test(name)
        ))
          return;
        const url = path.node.arguments[0];
        if (t.isExpression(url) && isUntrusted(url, path))
          emit(
            ctx,
            path.node,
            "SEC-009",
            "CWE-918",
            "HIGH",
            "Externally controlled URL reaches an outbound request.",
            "An attacker-controlled destination can make the server access internal services, metadata endpoints, or unexpected protocols.",
            "Parse the URL and enforce an allowlist of HTTPS origins; reject credentials, redirects, and private/link-local addresses.",
          );
      },
    });
  },
};

const FILE_APIS = new Set([
  "readFile",
  "readFileSync",
  "writeFile",
  "writeFileSync",
  "unlink",
  "unlinkSync",
  "createReadStream",
  "createWriteStream",
  "readdir",
  "readdirSync",
  "stat",
  "statSync",
]);
export const PathTraversalRule: VerificationRule = {
  id: "SEC-010",
  name: "Path Traversal",
  description: "Detects external input used directly as a filesystem path.",
  category: "SECURITY",
  defaultSeverity: "HIGH",
  cweId: "CWE-22",
  check(ctx) {
    traverse(ctx.ast, {
      CallExpression(path) {
        const name = calleeName(path.node.callee).split(".").at(-1) ?? "";
        if (!FILE_APIS.has(name)) return;
        const file = path.node.arguments[0];
        if (t.isExpression(file) && isUntrusted(file, path))
          emit(
            ctx,
            path.node,
            "SEC-010",
            "CWE-22",
            "HIGH",
            "Externally controlled input is used as a filesystem path.",
            "Parent segments or absolute paths can escape the intended storage directory.",
            "Resolve against a fixed base directory, reject absolute/parent traversal, and verify the resolved path remains inside the base.",
          );
      },
    });
  },
};

const SECURITY_CONTEXT =
  /password|passwd|token|otp|pin|session|secret|nonce|csrf|reset|verification|auth|api.?key/i;
function hasSecurityContext(path: NodePath): boolean {
  const fn = path.getFunctionParent();
  if (fn) {
    const node = fn.node;
    if (
      t.isFunctionDeclaration(node) &&
      node.id &&
      SECURITY_CONTEXT.test(node.id.name)
    )
      return true;
    const parent = fn.parentPath?.node;
    if (
      t.isVariableDeclarator(parent) &&
      t.isIdentifier(parent.id) &&
      SECURITY_CONTEXT.test(parent.id.name)
    )
      return true;
  }
  const declarator = path.findParent((candidate) =>
    candidate.isVariableDeclarator(),
  );
  if (!declarator || !t.isVariableDeclarator(declarator.node)) return false;
  return (
    t.isIdentifier(declarator.node.id) &&
    SECURITY_CONTEXT.test(declarator.node.id.name)
  );
}

export const WeakCryptoRule: VerificationRule = {
  id: "SEC-011",
  name: "Weak Cryptography in Security Context",
  description:
    "Detects Math.random and broken hashes used for security-sensitive values.",
  category: "SECURITY",
  defaultSeverity: "HIGH",
  cweId: "CWE-338",
  check(ctx) {
    traverse(ctx.ast, {
      CallExpression(path) {
        const name = calleeName(path.node.callee);
        if (name === "Math.random" && hasSecurityContext(path))
          emit(
            ctx,
            path.node,
            "SEC-011",
            "CWE-338",
            "HIGH",
            "Math.random() is used to generate a security-sensitive value.",
            "Math.random is predictable and is not a cryptographically secure random number generator.",
            "Use crypto.randomInt, crypto.randomBytes, crypto.randomUUID, or crypto.getRandomValues.",
          );
        if (
          /(^|\.)createHash$/.test(name) &&
          t.isStringLiteral(path.node.arguments[0]) &&
          /^(md4|md5|sha1)$/i.test(path.node.arguments[0].value)
        )
          emit(
            ctx,
            path.node,
            "SEC-011",
            "CWE-328",
            "HIGH",
            `Weak hash '${path.node.arguments[0].value}' is used.`,
            "MD4, MD5, and SHA-1 are cryptographically broken and vulnerable to collision attacks.",
            "Use an appropriate modern construction such as Argon2/scrypt for passwords or SHA-256/HMAC for integrity.",
          );
      },
    });
  },
};

export const PrototypePollutionRule: VerificationRule = {
  id: "SEC-012",
  name: "Prototype Pollution",
  description:
    "Detects externally controlled keys written into ordinary objects.",
  category: "SECURITY",
  defaultSeverity: "HIGH",
  cweId: "CWE-1321",
  check(ctx) {
    traverse(ctx.ast, {
      AssignmentExpression(path) {
        const left = path.node.left;
        if (
          !t.isMemberExpression(left) ||
          !left.computed ||
          !t.isExpression(left.property) ||
          !isUntrusted(left.property, path)
        )
          return;
        emit(
          ctx,
          path.node,
          "SEC-012",
          "CWE-1321",
          "HIGH",
          "Externally controlled property name is written to an object.",
          "Keys such as __proto__, constructor, or prototype can mutate inherited behavior and affect unrelated objects.",
          "Reject dangerous keys and store untrusted key/value data in a Map or Object.create(null).",
        );
      },
    });
  },
};

export const CWE_SECURITY_RULES: VerificationRule[] = [
  CommandInjectionRule,
  SqlInjectionRule,
  SsrfRule,
  PathTraversalRule,
  WeakCryptoRule,
  PrototypePollutionRule,
];
