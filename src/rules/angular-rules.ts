import traverse, { NodePath } from "@babel/traverse";
import * as path from "path";
import * as t from "@babel/types";
import { RuleContext, VerificationRule } from "../types/verifier";
import { extractCodeSnippet, nodeToLocation } from "../parser/ast";
import {
  extractTemplateBindings,
  lineAtOffset,
  resolveComponentTemplate,
  ResolvedAngularTemplate,
  stripHtmlComments,
} from "./angular-template";

function getDecoratorName(dec: t.Decorator): string | null {
  const expr = dec.expression;
  if (t.isIdentifier(expr)) return expr.name;
  if (t.isCallExpression(expr) && t.isIdentifier(expr.callee)) {
    return expr.callee.name;
  }
  return null;
}

function hasClassDecorator(
  node: t.ClassDeclaration | t.ClassExpression,
  names: Set<string>,
): boolean {
  const decorators = node.decorators;
  if (!Array.isArray(decorators)) return false;
  return decorators.some((d) => {
    const n = getDecoratorName(d);
    return n !== null && names.has(n);
  });
}

function hasMemberDecorator(
  node: t.ClassProperty | t.ClassMethod,
  names: Set<string>,
): boolean {
  const decorators = node.decorators;
  if (!Array.isArray(decorators)) return false;
  return decorators.some((d) => {
    const n = getDecoratorName(d);
    return n !== null && names.has(n);
  });
}

const COMPONENT_OR_DIRECTIVE = new Set(["Component", "Directive"]);
const ANGULAR_CLASS_DECORATORS = new Set([
  "Component",
  "Directive",
  "Injectable",
]);
const INPUT_DECORATOR = new Set(["Input"]);

const SAFE_COMPLETION_OPERATORS = new Set([
  "takeUntilDestroyed",
  "takeUntil",
  "first",
  "single",
  "last",
]);

const HTTP_METHODS = new Set([
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "head",
  "options",
  "request",
]);

function isFiniteHttpObservable(expr: t.Expression): boolean {
  let curr: t.Node = expr;
  while (t.isCallExpression(curr)) {
    if (
      t.isMemberExpression(curr.callee) &&
      !curr.callee.computed &&
      t.isIdentifier(curr.callee.property)
    ) {
      const prop = curr.callee.property.name;
      if (prop === "pipe") {
        curr = curr.callee.object;
        continue;
      }
      const obj = curr.callee.object;
      const objName =
        t.isMemberExpression(obj) &&
        t.isThisExpression(obj.object) &&
        t.isIdentifier(obj.property)
          ? obj.property.name
          : t.isIdentifier(obj)
            ? obj.name
            : "";

      if (HTTP_METHODS.has(prop) && /http/i.test(objName)) {
        return true;
      }
      // One-shot Angular API / backend service wrapper calls (e.g. `this.apiService.login()`, `this.backendSrv.getUsers()`)
      // Exclude known long-lived stream getters (`asObservable`, `watch*`, `listen*`, `on*`, `*$`).
      if (
        /(?:service|srv|api|client|repo|repository|backend)$/i.test(objName) &&
        !/^(?:asObservable|watch|listen|on[A-Z]|subscribe)/.test(prop) &&
        !prop.endsWith("$")
      ) {
        return true;
      }
    }
    break;
  }
  return false;
}

function hasSafeCompletionPipe(expr: t.Expression): boolean {
  let curr: t.Node = expr;
  while (t.isCallExpression(curr)) {
    if (
      t.isMemberExpression(curr.callee) &&
      !curr.callee.computed &&
      t.isIdentifier(curr.callee.property, { name: "pipe" })
    ) {
      for (const arg of curr.arguments) {
        if (!t.isCallExpression(arg)) continue;
        const callee = arg.callee;
        if (t.isIdentifier(callee)) {
          if (SAFE_COMPLETION_OPERATORS.has(callee.name)) return true;
          if (
            callee.name === "take" &&
            t.isNumericLiteral(arg.arguments[0], { value: 1 })
          ) {
            return true;
          }
        }
      }
      curr = curr.callee.object;
      continue;
    }
    break;
  }
  return false;
}

function classHasDestroyCleanup(
  classNode: t.ClassDeclaration | t.ClassExpression,
): boolean {
  let hasCleanup = false;
  for (const item of classNode.body.body) {
    if (
      t.isClassMethod(item) &&
      t.isIdentifier(item.key, { name: "ngOnDestroy" })
    ) {
      // Check if ngOnDestroy calls .unsubscribe(), .next(), or .complete()
      traverse(
        item,
        {
          noScope: true,
          CallExpression(p) {
            const callee = p.node.callee;
            if (
              t.isMemberExpression(callee) &&
              t.isIdentifier(callee.property) &&
              ["unsubscribe", "next", "complete", "destroy"].includes(
                callee.property.name,
              )
            ) {
              hasCleanup = true;
              p.stop();
            }
          },
        },
      );
    }
    if (hasCleanup) return true;
  }
  // Also allow DestroyRef.onDestroy(...) registered in constructor or field init
  traverse(classNode, {
    noScope: true,
    CallExpression(p) {
      const callee = p.node.callee;
      if (
        t.isMemberExpression(callee) &&
        t.isIdentifier(callee.property, { name: "onDestroy" })
      ) {
        hasCleanup = true;
        p.stop();
      }
    },
  });
  return hasCleanup;
}

function isSubscriptionCaptured(path: NodePath<t.CallExpression>): boolean {
  const parent = path.parentPath;
  if (!parent) return false;
  if (
    parent.isVariableDeclarator() ||
    parent.isAssignmentExpression() ||
    parent.isReturnStatement()
  ) {
    return true;
  }
  // e.g. `this.subs.add(obs$.subscribe(...))` or `this.subs.push(obs$.subscribe(...))`
  if (parent.isCallExpression()) {
    const callee = parent.node.callee;
    if (
      t.isMemberExpression(callee) &&
      t.isIdentifier(callee.property) &&
      ["add", "push"].includes(callee.property.name)
    ) {
      return true;
    }
  }
  return false;
}

// =========================================================================
// 1. NG-MEM-001: Unsubscribed RxJS Subscription in Component/Directive
// =========================================================================
export const AngularUnsubscribedObservableRule: VerificationRule = {
  id: "NG-MEM-001",
  name: "Unsubscribed RxJS Subscription in Angular Component",
  description:
    "Detects .subscribe() in Angular components/directives without takeUntilDestroyed, takeUntil, or ngOnDestroy cleanup.",
  category: "CORRECTNESS",
  defaultSeverity: "HIGH",
  cweId: "CWE-401",
  check(ctx: RuleContext) {
    traverse(ctx.ast, {
      Class(classPath: NodePath<t.Class>) {
        if (!hasClassDecorator(classPath.node, COMPONENT_OR_DIRECTIVE)) return;
        const hasCleanup = classHasDestroyCleanup(classPath.node);

        classPath.traverse({
          CallExpression(callPath) {
            const callee = callPath.node.callee;
            if (
              !t.isMemberExpression(callee) ||
              callee.computed ||
              !t.isIdentifier(callee.property, { name: "subscribe" })
            ) {
              return;
            }
            const source = callee.object;
            if (!t.isExpression(source)) return;
            if (isFiniteHttpObservable(source)) return;
            if (hasSafeCompletionPipe(source)) return;
            if (hasCleanup && isSubscriptionCaptured(callPath)) return;

            const loc = nodeToLocation(callPath.node);
            ctx.report({
              id: `${ctx.filePath}:${loc.start.line}:${loc.start.column}:NG-MEM-001`,
              ruleId: "NG-MEM-001",
              cweId: "CWE-401",
              category: "CORRECTNESS",
              severity: "HIGH",
              message:
                "RxJS .subscribe() in Angular component/directive is never unsubscribed.",
              explanation:
                "Long-lived observables subscribed inside a component or directive keep callbacks and component instances retained in memory after destruction.",
              loc,
              codeSnippet: extractCodeSnippet(ctx.lines, loc),
              remediation: {
                summary:
                  "Pipe through takeUntilDestroyed(this.destroyRef), use the async pipe / toSignal(), or store the Subscription and unsubscribe in ngOnDestroy.",
                llmPromptHint:
                  "Add .pipe(takeUntilDestroyed(this.destroyRef)) before .subscribe(), or convert to toSignal() / async pipe.",
              },
            });
          },
        });
      },
    });
  },
};

// =========================================================================
// 2. NG-RX-001: Nested RxJS .subscribe() Anti-Pattern
// =========================================================================
export const AngularNestedSubscribeRule: VerificationRule = {
  id: "NG-RX-001",
  name: "Nested RxJS .subscribe() Call",
  description:
    "Detects .subscribe() called inside another .subscribe() callback instead of using RxJS flattening operators.",
  category: "CORRECTNESS",
  defaultSeverity: "MEDIUM",
  check(ctx: RuleContext) {
    traverse(ctx.ast, {
      CallExpression(path) {
        const callee = path.node.callee;
        if (
          !t.isMemberExpression(callee) ||
          callee.computed ||
          !t.isIdentifier(callee.property, { name: "subscribe" })
        ) {
          return;
        }
        const outerSubscribe = path.findParent((p) => {
          if (!p.isCallExpression()) return false;
          const c = p.node.callee;
          return (
            t.isMemberExpression(c) &&
            !c.computed &&
            t.isIdentifier(c.property, { name: "subscribe" })
          );
        });
        if (!outerSubscribe) return;

        const loc = nodeToLocation(path.node);
        ctx.report({
          id: `${ctx.filePath}:${loc.start.line}:${loc.start.column}:NG-RX-001`,
          ruleId: "NG-RX-001",
          category: "CORRECTNESS",
          severity: "MEDIUM",
          message:
            "Nested .subscribe() inside another .subscribe() callback causes race conditions and subscription leaks.",
          explanation:
            "Nesting subscriptions bypasses RxJS cancellation semantics and leaks inner subscriptions whenever the outer observable re-emits.",
          loc,
          codeSnippet: extractCodeSnippet(ctx.lines, loc),
          remediation: {
            summary:
              "Flatten the stream with switchMap, exhaustMap, concatMap, or mergeMap inside .pipe().",
            llmPromptHint:
              "Replace the nested .subscribe() with .pipe(switchMap(...)) (or exhaustMap/concatMap for mutations).",
          },
        });
      },
    });
  },
};

// =========================================================================
// 3. NG-SEC-001: Unsafe DomSanitizer.bypassSecurityTrust* (CWE-79)
// =========================================================================
const BYPASS_METHODS = new Set([
  "bypassSecurityTrustHtml",
  "bypassSecurityTrustScript",
  "bypassSecurityTrustStyle",
  "bypassSecurityTrustUrl",
  "bypassSecurityTrustResourceUrl",
]);

function isStaticOrSanitizedArg(arg: t.Node): boolean {
  if (t.isStringLiteral(arg)) return true;
  if (t.isTemplateLiteral(arg) && arg.expressions.length === 0) return true;
  if (t.isCallExpression(arg)) {
    const callee = arg.callee;
    if (
      t.isMemberExpression(callee) &&
      t.isIdentifier(callee.object, { name: "DOMPurify" }) &&
      t.isIdentifier(callee.property, { name: "sanitize" })
    ) {
      return true;
    }
  }
  return false;
}

export const AngularDomSanitizerBypassRule: VerificationRule = {
  id: "NG-SEC-001",
  name: "Unsafe Angular DomSanitizer Bypass",
  description:
    "Detects DomSanitizer.bypassSecurityTrust* called with dynamic content, which disables Angular's built-in XSS protection.",
  category: "SECURITY",
  defaultSeverity: "CRITICAL",
  cweId: "CWE-79",
  check(ctx: RuleContext) {
    traverse(ctx.ast, {
      CallExpression(path) {
        const callee = path.node.callee;
        if (
          !t.isMemberExpression(callee) ||
          callee.computed ||
          !t.isIdentifier(callee.property) ||
          !BYPASS_METHODS.has(callee.property.name)
        ) {
          return;
        }
        const arg0 = path.node.arguments[0];
        if (!arg0 || isStaticOrSanitizedArg(arg0)) return;

        const loc = nodeToLocation(path.node);
        ctx.report({
          id: `${ctx.filePath}:${loc.start.line}:${loc.start.column}:NG-SEC-001`,
          ruleId: "NG-SEC-001",
          cweId: "CWE-79",
          category: "SECURITY",
          severity: "CRITICAL",
          message: `Dynamic value passed to DomSanitizer.${callee.property.name}(), bypassing Angular XSS sanitization.`,
          explanation:
            "Calling bypassSecurityTrust* marks the value as trusted and skips Angular's built-in DOM sanitizer, enabling Cross-Site Scripting (XSS) if the value is user-influenced.",
          loc,
          codeSnippet: extractCodeSnippet(ctx.lines, loc),
          remediation: {
            summary:
              "Avoid bypassSecurityTrust* on dynamic input; sanitize with DOMPurify.sanitize() first or use Angular's default template bindings.",
            llmPromptHint:
              "Remove bypassSecurityTrust* or sanitize the dynamic value with DOMPurify.sanitize() before trusting it.",
          },
        });
      },
    });
  },
};

// =========================================================================
// 4. NG-SIG-001: Signal Write Inside computed()
// =========================================================================
export const AngularSignalWriteInComputedRule: VerificationRule = {
  id: "NG-SIG-001",
  name: "Signal Write Inside computed()",
  description:
    "Detects calling .set() or .update() on a signal inside an Angular computed() derivation, which throws NG0600 at runtime.",
  category: "CORRECTNESS",
  defaultSeverity: "HIGH",
  check(ctx: RuleContext) {
    traverse(ctx.ast, {
      CallExpression(path) {
        if (!t.isIdentifier(path.node.callee, { name: "computed" })) return;
        const fnArg = path.get("arguments.0");
        if (
          !fnArg ||
          Array.isArray(fnArg) ||
          (!fnArg.isArrowFunctionExpression() && !fnArg.isFunctionExpression())
        ) {
          return;
        }

        fnArg.traverse({
          CallExpression(innerPath) {
            const callee = innerPath.node.callee;
            if (
              !t.isMemberExpression(callee) ||
              callee.computed ||
              !t.isIdentifier(callee.property) ||
              !["set", "update"].includes(callee.property.name)
            ) {
              return;
            }
            // Ignore Map.set() / Headers.set() / FormData.set() / URLSearchParams.set()
            const obj = callee.object;
            const objName = t.isIdentifier(obj)
              ? obj.name
              : t.isMemberExpression(obj) && t.isIdentifier(obj.property)
                ? obj.property.name
                : "";
            if (
              /^(map|set|headers|params|searchParams|formData|cookies|cache|storage|localStorage|sessionStorage)$/i.test(
                objName,
              ) ||
              /(?:Map|Headers|Params|Cache)$/i.test(objName)
            ) {
              return;
            }
            // Signal.set takes 1 arg; Map.set takes 2 args
            if (
              callee.property.name === "set" &&
              innerPath.node.arguments.length !== 1
            ) {
              return;
            }

            const loc = nodeToLocation(innerPath.node);
            ctx.report({
              id: `${ctx.filePath}:${loc.start.line}:${loc.start.column}:NG-SIG-001`,
              ruleId: "NG-SIG-001",
              category: "CORRECTNESS",
              severity: "HIGH",
              message: `Signal .${callee.property.name}() called inside computed() throws NG0600 at runtime.`,
              explanation:
                "Angular computed() derivations must be pure and side-effect free; writing to a signal inside computed() throws NG0600.",
              loc,
              codeSnippet: extractCodeSnippet(ctx.lines, loc),
              remediation: {
                summary:
                  "Keep computed() pure and return the derived value; move state writes to event handlers or an effect() / linkedSignal().",
                llmPromptHint:
                  "Remove the signal write from computed() and derive the value purely, or use linkedSignal().",
              },
            });
          },
        });
      },
    });
  },
};

// =========================================================================
// 5. NG-SIG-002: Direct @Input() Property Mutation
// =========================================================================
const ARRAY_MUTATORS = new Set([
  "push",
  "pop",
  "splice",
  "shift",
  "unshift",
  "sort",
  "reverse",
]);

export const AngularInputMutationRule: VerificationRule = {
  id: "NG-SIG-002",
  name: "Direct @Input() Property Mutation",
  description:
    "Detects mutating an @Input() property directly inside an Angular component/directive.",
  category: "CORRECTNESS",
  defaultSeverity: "MEDIUM",
  check(ctx: RuleContext) {
    traverse(ctx.ast, {
      Class(classPath: NodePath<t.Class>) {
        if (!hasClassDecorator(classPath.node, COMPONENT_OR_DIRECTIVE)) return;

        const inputProps = new Set<string>();
        for (const member of classPath.node.body.body) {
          if (
            t.isClassProperty(member) &&
            t.isIdentifier(member.key) &&
            hasMemberDecorator(member, INPUT_DECORATOR)
          ) {
            inputProps.add(member.key.name);
          }
        }
        if (inputProps.size === 0) return;

        const reportMutation = (node: t.Node, propName: string) => {
          const loc = nodeToLocation(node);
          ctx.report({
            id: `${ctx.filePath}:${loc.start.line}:${loc.start.column}:NG-SIG-002`,
            ruleId: "NG-SIG-002",
            category: "CORRECTNESS",
            severity: "MEDIUM",
            message: `Direct mutation of @Input() property 'this.${propName}' violates unidirectional data flow.`,
            explanation:
              "Mutating an @Input() property directly causes ExpressionChangedAfterItHasBeenCheckedError (NG0100) and desynchronizes parent/child state.",
            loc,
            codeSnippet: extractCodeSnippet(ctx.lines, loc),
            remediation: {
              summary:
                "Emit changes via @Output() / output() or use model() / linkedSignal() for two-way or local derived state.",
              llmPromptHint:
                "Avoid mutating @Input() directly; emit an @Output() event or derive local state with linkedSignal().",
            },
          });
        };

        classPath.traverse({
          AssignmentExpression(assignPath) {
            const left = assignPath.node.left;
            if (
              t.isMemberExpression(left) &&
              t.isThisExpression(left.object) &&
              !left.computed &&
              t.isIdentifier(left.property) &&
              inputProps.has(left.property.name)
            ) {
              reportMutation(assignPath.node, left.property.name);
            }
          },
          UpdateExpression(updatePath) {
            const arg = updatePath.node.argument;
            if (
              t.isMemberExpression(arg) &&
              t.isThisExpression(arg.object) &&
              !arg.computed &&
              t.isIdentifier(arg.property) &&
              inputProps.has(arg.property.name)
            ) {
              reportMutation(updatePath.node, arg.property.name);
            }
          },
          CallExpression(callPath) {
            const callee = callPath.node.callee;
            if (
              t.isMemberExpression(callee) &&
              !callee.computed &&
              t.isIdentifier(callee.property) &&
              ARRAY_MUTATORS.has(callee.property.name) &&
              t.isMemberExpression(callee.object) &&
              t.isThisExpression(callee.object.object) &&
              !callee.object.computed &&
              t.isIdentifier(callee.object.property) &&
              inputProps.has(callee.object.property.name)
            ) {
              reportMutation(callPath.node, callee.object.property.name);
            }
          },
        });
      },
    });
  },
};

// =========================================================================
// 6. NG-LIFE-001: Subscription or HTTP Call in Change-Detection Hook
// =========================================================================
const CD_HOOKS = new Set([
  "ngDoCheck",
  "ngAfterContentChecked",
  "ngAfterViewChecked",
]);

export const AngularChangeDetectionHookSideEffectRule: VerificationRule = {
  id: "NG-LIFE-001",
  name: "Subscription or HTTP Call in Change-Detection Lifecycle Hook",
  description:
    "Detects .subscribe() or HttpClient calls inside ngDoCheck, ngAfterContentChecked, or ngAfterViewChecked.",
  category: "PERFORMANCE",
  defaultSeverity: "HIGH",
  check(ctx: RuleContext) {
    traverse(ctx.ast, {
      ClassMethod(methodPath) {
        if (
          !t.isIdentifier(methodPath.node.key) ||
          !CD_HOOKS.has(methodPath.node.key.name)
        ) {
          return;
        }
        const hookName = methodPath.node.key.name;
        methodPath.traverse({
          CallExpression(callPath) {
            const callee = callPath.node.callee;
            if (
              !t.isMemberExpression(callee) ||
              callee.computed ||
              !t.isIdentifier(callee.property)
            ) {
              return;
            }
            const isSubscribe = callee.property.name === "subscribe";
            const isHttp = isFiniteHttpObservable(callPath.node);
            if (!isSubscribe && !isHttp) return;

            const loc = nodeToLocation(callPath.node);
            ctx.report({
              id: `${ctx.filePath}:${loc.start.line}:${loc.start.column}:NG-LIFE-001`,
              ruleId: "NG-LIFE-001",
              category: "PERFORMANCE",
              severity: "HIGH",
              message: `${isSubscribe ? ".subscribe()" : "HTTP request"} inside ${hookName}() runs on every change-detection cycle.`,
              explanation:
                `${hookName}() executes on every Angular change-detection pass; creating subscriptions or HTTP requests there causes severe memory leaks and request storms.`,
              loc,
              codeSnippet: extractCodeSnippet(ctx.lines, loc),
              remediation: {
                summary:
                  "Move subscriptions and data fetching to ngOnInit(), ngOnChanges(), effect(), or resource().",
                llmPromptHint: `Move this call out of ${hookName}() into ngOnInit(), effect(), or a reactive signal/resource.`,
              },
            });
          },
        });
      },
    });
  },
};

// =========================================================================
// 7. NG-PERF-001: Direct DOM Manipulation in Angular Class
// =========================================================================
const DIRECT_DOM_METHODS = new Set([
  "getElementById",
  "querySelector",
  "querySelectorAll",
  "getElementsByClassName",
  "getElementsByTagName",
]);

export const AngularDirectDomManipulationRule: VerificationRule = {
  id: "NG-PERF-001",
  name: "Direct DOM Manipulation in Angular Class",
  description:
    "Detects direct document queries or innerHTML assignments inside Angular components, directives, or services.",
  category: "PERFORMANCE",
  defaultSeverity: "MEDIUM",
  check(ctx: RuleContext) {
    traverse(ctx.ast, {
      Class(classPath: NodePath<t.Class>) {
        if (!hasClassDecorator(classPath.node, ANGULAR_CLASS_DECORATORS)) return;

        classPath.traverse({
          CallExpression(callPath) {
            const callee = callPath.node.callee;
            if (
              t.isMemberExpression(callee) &&
              t.isIdentifier(callee.object, { name: "document" }) &&
              !callee.computed &&
              t.isIdentifier(callee.property) &&
              DIRECT_DOM_METHODS.has(callee.property.name)
            ) {
              const loc = nodeToLocation(callPath.node);
              ctx.report({
                id: `${ctx.filePath}:${loc.start.line}:${loc.start.column}:NG-PERF-001`,
                ruleId: "NG-PERF-001",
                category: "PERFORMANCE",
                severity: "MEDIUM",
                message: `Direct DOM query document.${callee.property.name}() inside Angular class breaks SSR and view encapsulation.`,
                explanation:
                  "Direct document.* calls fail during Server-Side Rendering (SSR) and bypass Angular's Renderer2 abstraction and template lifecycle.",
                loc,
                codeSnippet: extractCodeSnippet(ctx.lines, loc),
                remediation: {
                  summary:
                    "Use @ViewChild / viewChild(), ElementRef with Renderer2, or inject(DOCUMENT) guarded by isPlatformBrowser.",
                  llmPromptHint:
                    "Replace document.* query with viewChild() / @ViewChild and Renderer2.",
                },
              });
            }
          },
          AssignmentExpression(assignPath) {
            const left = assignPath.node.left;
            if (
              t.isMemberExpression(left) &&
              !left.computed &&
              t.isIdentifier(left.property, { name: "innerHTML" })
            ) {
              const loc = nodeToLocation(assignPath.node);
              ctx.report({
                id: `${ctx.filePath}:${loc.start.line}:${loc.start.column}:NG-PERF-001`,
                ruleId: "NG-PERF-001",
                category: "PERFORMANCE",
                severity: "MEDIUM",
                message:
                  "Direct .innerHTML assignment inside Angular class bypasses Angular sanitization and breaks SSR.",
                explanation:
                  "Assigning directly to nativeElement.innerHTML skips Angular's built-in XSS sanitization and fails under SSR.",
                loc,
                codeSnippet: extractCodeSnippet(ctx.lines, loc),
                remediation: {
                  summary:
                    "Use Angular template binding ([textContent] or sanitized [innerHTML]) or Renderer2.setProperty().",
                  llmPromptHint:
                    "Replace direct .innerHTML assignment with template binding or Renderer2.",
                },
              });
            }
          },
        });
      },
    });
  },
};

function reportTemplateFinding(
  ctx: RuleContext,
  tpl: ResolvedAngularTemplate,
  templateLine: number,
  ruleId: string,
  category: "SECURITY" | "CORRECTNESS" | "PERFORMANCE",
  severity: "CRITICAL" | "HIGH" | "MEDIUM",
  message: string,
  explanation: string,
  remediation: string,
  llmPromptHint: string,
  cweId?: string,
): void {
  const htmlLines = tpl.html.split(/\r?\n/);
  const htmlSnippet = (htmlLines[templateLine - 1] ?? "").trim();
  if (tpl.isExternal) {
    const loc = nodeToLocation(tpl.propertyNode);
    const basename = path.basename(tpl.sourcePath);
    ctx.report({
      id: `${ctx.filePath}:${loc.start.line}:${templateLine}:${ruleId}`,
      ruleId,
      ...(cweId ? { cweId } : {}),
      category,
      severity,
      message: `${message} (${basename}:${templateLine})`,
      explanation,
      loc,
      codeSnippet: htmlSnippet
        ? `${basename}:${templateLine}: ${htmlSnippet}`
        : extractCodeSnippet(ctx.lines, loc),
      remediation: { summary: remediation, llmPromptHint },
    });
  } else {
    const absLine = tpl.baseLine + templateLine - 1;
    const loc = {
      start: { line: absLine, column: 0 },
      end: { line: absLine, column: Math.max(1, htmlSnippet.length) },
    };
    ctx.report({
      id: `${ctx.filePath}:${absLine}:0:${ruleId}`,
      ruleId,
      ...(cweId ? { cweId } : {}),
      category,
      severity,
      message,
      explanation,
      loc,
      codeSnippet: htmlSnippet || extractCodeSnippet(ctx.lines, loc),
      remediation: { summary: remediation, llmPromptHint },
    });
  }
}

// =========================================================================
// 8. NG-TPL-001: *ngFor Without trackBy / @for Without track
// =========================================================================
export const AngularTemplateTrackRule: VerificationRule = {
  id: "NG-TPL-001",
  name: "Angular Template Loop Missing trackBy / track",
  description:
    "Detects *ngFor without trackBy or @for without track in Angular templates, which causes full DOM teardown on updates.",
  category: "PERFORMANCE",
  defaultSeverity: "HIGH",
  check(ctx: RuleContext) {
    traverse(ctx.ast, {
      Class(classPath: NodePath<t.Class>) {
        const tpl = resolveComponentTemplate(classPath.node, ctx.filePath);
        if (!tpl || !tpl.html) return;
        const clean = stripHtmlComments(tpl.html);

        // 1. *ngFor="let item of items" without trackBy
        const ngForRe = /\*ngFor\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
        let m: RegExpExecArray | null;
        while ((m = ngForRe.exec(clean)) !== null) {
          const expr = m[1] ?? m[2] ?? "";
          if (!/\btrackBy\s*:/.test(expr)) {
            reportTemplateFinding(
              ctx,
              tpl,
              lineAtOffset(clean, m.index),
              "NG-TPL-001",
              "PERFORMANCE",
              "HIGH",
              "*ngFor loop is missing a trackBy function.",
              "Without trackBy, Angular destroys and recreates every DOM node in the list whenever the array reference changes.",
              "Add `trackBy: trackById` to *ngFor or migrate to Angular's `@for (item of items; track item.id)` control flow.",
              "Add a trackBy function to *ngFor or convert to @for (...; track item.id).",
            );
          }
        }

        // 2. @for (item of items(); track item.id) — balanced parenthesis scan so signal calls like `items()` don't truncate the header
        const atForStartRe = /@for\s*\(/g;
        while ((m = atForStartRe.exec(clean)) !== null) {
          const openIdx = m.index + m[0].length - 1;
          let depth = 1;
          let i = openIdx + 1;
          while (i < clean.length && depth > 0) {
            const ch = clean[i];
            if (ch === "(") depth++;
            else if (ch === ")") depth--;
            i++;
          }
          if (depth !== 0) continue;
          const header = clean.slice(openIdx + 1, i - 1);
          if (!/;\s*track\b/.test(header)) {
            reportTemplateFinding(
              ctx,
              tpl,
              lineAtOffset(clean, m.index),
              "NG-TPL-001",
              "PERFORMANCE",
              "HIGH",
              "@for block is missing a required `track` expression.",
              "Angular's @for control flow requires a `track` expression (e.g. `track item.id`) for DOM reconciliation.",
              "Add `; track item.id` inside the @for (...) header.",
              "Add `; track item.id` to the @for block.",
            );
          }
        }
      },
    });
  },
};

// =========================================================================
// 9. NG-TPL-002: Component Method Call in Template Binding (Default CD)
// =========================================================================
export const AngularTemplateMethodCallRule: VerificationRule = {
  id: "NG-TPL-002",
  name: "Component Method Call in Angular Template Binding",
  description:
    "Detects component method invocations inside template interpolations/property bindings under default change detection.",
  category: "PERFORMANCE",
  defaultSeverity: "MEDIUM",
  check(ctx: RuleContext) {
    traverse(ctx.ast, {
      Class(classPath: NodePath<t.Class>) {
        const tpl = resolveComponentTemplate(classPath.node, ctx.filePath);
        if (!tpl || !tpl.html || tpl.isOnPush || tpl.classMethods.size === 0) {
          return;
        }
        const bindings = extractTemplateBindings(tpl.html);
        const reportedLines = new Set<number>();

        for (const b of bindings) {
          const callRe = /\b([a-zA-Z_$][a-zA-Z0-9_$]*)\s*\(/g;
          let m: RegExpExecArray | null;
          while ((m = callRe.exec(b.expression)) !== null) {
            const fnName = m[1];
            // Only flag methods actually declared as ClassMethod on the component
            // (never flags Angular signals, computed(), input(), or built-ins).
            if (!tpl.classMethods.has(fnName)) continue;
            if (reportedLines.has(b.line)) break;
            reportedLines.add(b.line);

            reportTemplateFinding(
              ctx,
              tpl,
              b.line,
              "NG-TPL-002",
              "PERFORMANCE",
              "MEDIUM",
              `Template calls component method '${fnName}()' under default change detection.`,
              "Methods bound in templates execute on every Angular change-detection cycle (including unrelated mouse/timer events), causing unnecessary re-computation.",
              "Replace the template method call with a computed() signal, a pure Angular Pipe, or switch the component to ChangeDetectionStrategy.OnPush.",
              `Replace ${fnName}() in the template with a computed() signal or pure Pipe.`,
            );
            break;
          }
        }
      },
    });
  },
};

// =========================================================================
// 10. NG-TPL-003: Unsafe Template XSS Binding ([outerHTML]/[srcdoc]/bypass)
// =========================================================================
export const AngularTemplateXssRule: VerificationRule = {
  id: "NG-TPL-003",
  name: "Unsafe Angular Template HTML / URI Binding",
  description:
    "Detects dangerous [outerHTML]/[srcdoc] bindings, [innerHTML] bound to bypassSecurityTrust*, or javascript: URIs in templates.",
  category: "SECURITY",
  defaultSeverity: "HIGH",
  cweId: "CWE-79",
  check(ctx: RuleContext) {
    traverse(ctx.ast, {
      Class(classPath: NodePath<t.Class>) {
        const tpl = resolveComponentTemplate(classPath.node, ctx.filePath);
        if (!tpl || !tpl.html) return;
        const clean = stripHtmlComments(tpl.html);

        // 1. Check property bindings: [outerHTML], [srcdoc], [attr.srcdoc], or [innerHTML] referencing bypassSecurityTrust*
        for (const b of extractTemplateBindings(clean)) {
          if (b.kind !== "property" || !b.attrName) continue;
          const attr = b.attrName.toLowerCase();
          const isStaticString = /^(['"]).*\1$/.test(b.expression);
          if (isStaticString) continue;

          if (attr === "outerhtml" || attr === "srcdoc" || attr === "attr.srcdoc") {
            reportTemplateFinding(
              ctx,
              tpl,
              b.line,
              "NG-TPL-003",
              "SECURITY",
              "HIGH",
              `Dynamic [${b.attrName}] binding in Angular template poses a high XSS risk.`,
              `Binding dynamic expressions to [${b.attrName}] injects raw HTML/document markup and can execute attacker-controlled scripts.`,
              "Render structured Angular templates instead of raw HTML/srcdoc, or sanitize strictly with DOMPurify.",
              `Remove dynamic [${b.attrName}] binding and use safe Angular template bindings.`,
              "CWE-79",
            );
          } else if (attr === "innerhtml" && tpl.trustedBypassMembers.size > 0) {
            const matchesBypass = [...tpl.trustedBypassMembers].some((name) =>
              new RegExp(`\\b${name}\\b`).test(b.expression),
            );
            if (matchesBypass) {
              reportTemplateFinding(
                ctx,
                tpl,
                b.line,
                "NG-TPL-003",
                "SECURITY",
                "HIGH",
                `[innerHTML] is bound to '${b.expression}', which bypasses Angular DomSanitizer.`,
                "Combining [innerHTML] with a DomSanitizer.bypassSecurityTrust* value disables Angular's built-in XSS sanitization.",
                "Sanitize HTML with DOMPurify.sanitize() before trusting it, or let Angular sanitize [innerHTML] directly without bypassSecurityTrust*.",
                "Remove DomSanitizer bypass or sanitize the value with DOMPurify before binding to [innerHTML].",
                "CWE-79",
              );
            }
          }
        }

        // 2. Inline `javascript:` URIs in href/src attributes
        const jsUriRe =
          /\b(?:href|src|formaction)\s*=\s*(?:"\s*javascript:|'\s*javascript:)/gi;
        let m: RegExpExecArray | null;
        while ((m = jsUriRe.exec(clean)) !== null) {
          reportTemplateFinding(
            ctx,
            tpl,
            lineAtOffset(clean, m.index),
            "NG-TPL-003",
            "SECURITY",
            "HIGH",
            "Inline javascript: URI found in Angular template.",
            "javascript: URIs execute arbitrary script in the page origin and are blocked by CSP and Angular security policies.",
            "Use an Angular (click) event binding on a <button> instead of a javascript: URI.",
            "Replace the javascript: URI with a <button (click)=\"...\"> handler.",
            "CWE-79",
          );
        }
      },
    });
  },
};

// =========================================================================
// 11. NG-TPL-004: target="_blank" Without rel="noopener" (CWE-1022)
// =========================================================================
export const AngularTemplateTabnabbingRule: VerificationRule = {
  id: "NG-TPL-004",
  name: "Angular Template target=\"_blank\" Without rel=\"noopener\"",
  description:
    "Detects <a target=\"_blank\"> links in Angular templates missing rel=\"noopener\" or rel=\"noreferrer\".",
  category: "SECURITY",
  defaultSeverity: "MEDIUM",
  cweId: "CWE-1022",
  check(ctx: RuleContext) {
    traverse(ctx.ast, {
      Class(classPath: NodePath<t.Class>) {
        const tpl = resolveComponentTemplate(classPath.node, ctx.filePath);
        if (!tpl || !tpl.html) return;
        const clean = stripHtmlComments(tpl.html);

        const anchorRe = /<a\b[^>]*>/gi;
        let m: RegExpExecArray | null;
        while ((m = anchorRe.exec(clean)) !== null) {
          const tag = m[0];
          if (!/\btarget\s*=\s*(?:"_blank"|'_blank')/i.test(tag)) continue;
          const relMatch = tag.match(/\brel\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
          const relVal = (relMatch?.[1] ?? relMatch?.[2] ?? "").toLowerCase();
          if (/\b(?:noopener|noreferrer)\b/.test(relVal)) continue;

          reportTemplateFinding(
            ctx,
            tpl,
            lineAtOffset(clean, m.index),
            "NG-TPL-004",
            "SECURITY",
            "MEDIUM",
            '<a target="_blank"> in Angular template is missing rel="noopener noreferrer".',
            "Links opened in a new tab without rel=\"noopener\" can allow the opened page to access window.opener in older browsers and leak referrer context.",
            'Add rel="noopener noreferrer" to the anchor element.',
            'Add rel="noopener noreferrer" alongside target="_blank".',
            "CWE-1022",
          );
        }
      },
    });
  },
};

// =========================================================================
// 12. NG-TPL-005: Missing External templateUrl File
// =========================================================================
export const AngularMissingTemplateUrlRule: VerificationRule = {
  id: "NG-TPL-005",
  name: "Missing Angular templateUrl File",
  description:
    "Detects @Component({ templateUrl: '...' }) referencing an HTML template file that does not exist on disk.",
  category: "CORRECTNESS",
  defaultSeverity: "HIGH",
  check(ctx: RuleContext) {
    traverse(ctx.ast, {
      Class(classPath: NodePath<t.Class>) {
        const tpl = resolveComponentTemplate(classPath.node, ctx.filePath);
        if (!tpl || !tpl.missingExternalFile) return;

        const loc = nodeToLocation(tpl.propertyNode);
        ctx.report({
          id: `${ctx.filePath}:${loc.start.line}:${loc.start.column}:NG-TPL-005`,
          ruleId: "NG-TPL-005",
          category: "CORRECTNESS",
          severity: "HIGH",
          message: `Angular templateUrl '${tpl.missingExternalFile}' does not exist on disk.`,
          explanation:
            "A missing templateUrl causes Angular AOT/JIT compilation to fail at build time.",
          loc,
          codeSnippet: extractCodeSnippet(ctx.lines, loc),
          remediation: {
            summary:
              "Create the missing HTML template file or correct the relative templateUrl path.",
            llmPromptHint: `Fix the templateUrl path '${tpl.missingExternalFile}' or create the missing template file.`,
          },
        });
      },
    });
  },
};

export const ANGULAR_RULES: VerificationRule[] = [
  AngularUnsubscribedObservableRule,
  AngularNestedSubscribeRule,
  AngularDomSanitizerBypassRule,
  AngularSignalWriteInComputedRule,
  AngularInputMutationRule,
  AngularChangeDetectionHookSideEffectRule,
  AngularDirectDomManipulationRule,
  AngularTemplateTrackRule,
  AngularTemplateMethodCallRule,
  AngularTemplateXssRule,
  AngularTemplateTabnabbingRule,
  AngularMissingTemplateUrlRule,
];
