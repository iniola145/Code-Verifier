import traverse, { NodePath } from "@babel/traverse";
import * as t from "@babel/types";
import { extractCodeSnippet, nodeToLocation } from "../parser/ast";
import { RuleContext, VerificationRule } from "../types/verifier";

const TEST_FILE_RE = /\.(?:test|spec|stories)\.[cm]?[jt]sx?$|__tests__|__mocks__|fixtures?/i;

const IDEMPOTENCY_PROP_RE = /^(?:idempotency[-_]?key|x-idempotency-key)$/i;

const FINANCIAL_MUTATION_RE =
  /\b(?:pay|payment|payments|checkout|transfer|transfers|wallet|withdraw|withdrawal|disburse|disbursement|escrow|refund|refunds|debit|credit|settlement|billing|payout|charge)\b/i;

function emit(
  ctx: RuleContext,
  node: t.Node,
  ruleId: string,
  severity: "HIGH" | "MEDIUM",
  message: string,
  explanation: string,
  remediation: string,
): void {
  const loc = nodeToLocation(node);
  ctx.report({
    id: `${ctx.filePath}:${loc.start.line}:${loc.start.column}:${ruleId}`,
    ruleId,
    category: "CORRECTNESS",
    severity,
    message,
    explanation,
    loc,
    codeSnippet: extractCodeSnippet(ctx.lines, loc),
    remediation: { summary: remediation, llmPromptHint: remediation },
  });
}

function unwrapExpr(node: t.Expression): t.Expression {
  let cur: t.Expression = node;
  while (
    t.isParenthesizedExpression(cur) ||
    t.isTSAsExpression(cur) ||
    t.isTSSatisfiesExpression(cur) ||
    t.isTSTypeAssertion(cur) ||
    t.isTSNonNullExpression(cur)
  ) {
    cur = cur.expression;
  }
  return cur;
}

function isGeneratorCall(node: t.Node | null | undefined): boolean {
  if (!node || !t.isExpression(node)) return false;
  const expr = unwrapExpr(node);
  if (t.isConditionalExpression(expr)) {
    return (
      isGeneratorCall(expr.consequent) || isGeneratorCall(expr.alternate)
    );
  }
  if (!t.isCallExpression(expr)) return false;
  const callee = expr.callee;
  if (t.isIdentifier(callee)) {
    return /^(?:randomUUID|uuid|uuidv[147]|nanoid|ulid|generateIdempotencyKey|createIdempotencyKey|newIdempotencyKey|makeIdempotencyKey)$/i.test(
      callee.name,
    );
  }
  if (t.isMemberExpression(callee) && t.isIdentifier(callee.property)) {
    const prop = callee.property.name;
    // Exclude schema validator builders such as `z.string().uuid()`
    if (
      t.isIdentifier(callee.object) &&
      /^(?:crypto|uuid|faker|nanoid|ulid)$/i.test(callee.object.name) &&
      /^(?:randomUUID|uuid|uuidv[147]|v4|v7|nanoid|ulid)$/i.test(prop)
    ) {
      return true;
    }
    if (
      (t.isIdentifier(callee.object, { name: "Date" }) && prop === "now") ||
      (t.isIdentifier(callee.object, { name: "Math" }) && prop === "random")
    ) {
      return true;
    }
  }
  return false;
}

function propertyKeyName(prop: t.ObjectProperty): string | null {
  if (!prop.computed && t.isIdentifier(prop.key)) return prop.key.name;
  if (t.isStringLiteral(prop.key)) return prop.key.value;
  return null;
}

function functionName(path: NodePath | null): string | null {
  if (!path) return null;
  const node = path.node;
  if ((t.isFunctionDeclaration(node) || t.isFunctionExpression(node)) && node.id)
    return node.id.name;
  if (t.isVariableDeclarator(path.parent) && t.isIdentifier(path.parent.id))
    return path.parent.id.name;
  if (t.isObjectProperty(path.parent) && t.isIdentifier(path.parent.key))
    return path.parent.key.name;
  return null;
}

function isIdempotencyHelperFunction(fnPath: NodePath | null): boolean {
  const name = functionName(fnPath);
  if (!name) return false;
  return /^(?:getOrCreate|create.*Attempt|build.*Attempt|generateIdempotency|createIdempotency|nextIdempotency)/i.test(
    name,
  );
}

function isPersistedOrFingerprintedBinding(
  id: t.Identifier,
  scopePath: NodePath,
): { ephemeralInit: t.Node | null } {
  const binding = scopePath.scope.getBinding(id.name);
  if (!binding || !binding.path.isVariableDeclarator()) {
    return { ephemeralInit: null };
  }
  const init = binding.path.node.init;
  if (!init || !t.isExpression(init)) return { ephemeralInit: null };
  const unwrapped = unwrapExpr(init);
  if (isGeneratorCall(unwrapped)) {
    return { ephemeralInit: unwrapped };
  }
  return { ephemeralInit: null };
}

function hasNullishRefReuseGuard(path: NodePath): boolean {
  const assign = path.findParent((p) => p.isAssignmentExpression());
  if (assign && assign.isAssignmentExpression()) {
    if (
      assign.node.operator === "??=" &&
      t.isMemberExpression(assign.node.left) &&
      t.isIdentifier(assign.node.left.property, { name: "current" })
    ) {
      return true;
    }
    if (
      assign.node.operator === "=" &&
      t.isMemberExpression(assign.node.left) &&
      t.isIdentifier(assign.node.left.property, { name: "current" })
    ) {
      const ifParent = assign.findParent((p) => p.isIfStatement());
      if (ifParent && ifParent.isIfStatement()) {
        const testText = ifParent.get("test").toString();
        if (/\.current\b/.test(testText)) return true;
      }
    }
  }
  return false;
}

export const EphemeralIdempotencyKeyRule: VerificationRule = {
  id: "IDEM-001",
  name: "Ephemeral Per-Call Idempotency Key",
  description:
    "Detects idempotency keys minted fresh inside each request, submit call, or request interceptor without retry persistence.",
  category: "CORRECTNESS",
  defaultSeverity: "HIGH",
  check(ctx) {
    if (TEST_FILE_RE.test(ctx.filePath)) return;
    traverse(ctx.ast, {
      ObjectProperty(path) {
        const key = propertyKeyName(path.node);
        if (!key || !IDEMPOTENCY_PROP_RE.test(key)) return;
        if (hasNullishRefReuseGuard(path)) return;
        const fnParent = path.getFunctionParent();
        if (isIdempotencyHelperFunction(fnParent)) return;

        const val = path.node.value;
        if (!t.isExpression(val)) return;
        const unwrapped = unwrapExpr(val);

        if (isGeneratorCall(unwrapped)) {
          emit(
            ctx,
            path.node,
            "IDEM-001",
            "HIGH",
            `Idempotency key '${key}' is minted inline on every call.`,
            "Generating a brand-new UUID/random key inside each submit or request call breaks idempotency: retrying after a timeout or 5xx sends a different key and can execute duplicate writes.",
            "Store the idempotency key per user intent in a ref, state, or sessionStorage keyed by payload fingerprint, reuse it across retries, and clear it only on confirmed 2xx success, payload change, or terminal 4xx errors.",
          );
          return;
        }

        if (t.isIdentifier(unwrapped) && fnParent) {
          const { ephemeralInit } = isPersistedOrFingerprintedBinding(
            unwrapped,
            path,
          );
          if (ephemeralInit) {
            emit(
              ctx,
              path.node,
              "IDEM-001",
              "HIGH",
              `Idempotency key '${key}' comes from an ephemeral local variable '${unwrapped.name}'.`,
              "Minting a fresh key into a local variable on each invocation creates a different key on every retry after network or 5xx failures.",
              "Hold the key in a ref or payload-fingerprinted store across retries and clear it only when the attempt settles cleanly or the payload changes.",
            );
          }
        }
      },
      AssignmentExpression(path) {
        if (path.node.operator !== "=") return;
        const left = path.node.left;
        if (!t.isMemberExpression(left)) return;
        const propName =
          !left.computed && t.isIdentifier(left.property)
            ? left.property.name
            : left.computed && t.isStringLiteral(left.property)
              ? left.property.value
              : null;
        if (!propName || !IDEMPOTENCY_PROP_RE.test(propName)) return;
        if (!t.isExpression(path.node.right)) return;
        if (hasNullishRefReuseGuard(path)) return;

        const fnParent = path.getFunctionParent();
        if (isIdempotencyHelperFunction(fnParent)) return;

        const right = unwrapExpr(path.node.right);
        if (isGeneratorCall(right)) {
          emit(
            ctx,
            path.node,
            "IDEM-001",
            "HIGH",
            `Header/property '${propName}' generates a new idempotency key on every request.`,
            "Injecting a freshly generated idempotency key per HTTP attempt (such as in a request interceptor) causes retries to carry distinct keys and defeat deduplication.",
            "Generate the idempotency key once per user action/attempt outside the transport retry loop and reuse it until the attempt succeeds or is invalidated.",
          );
        }
      },
    });
  },
};

export const RenderPhaseIdempotencyKeyRule: VerificationRule = {
  id: "IDEM-002",
  name: "Render-Phase Idempotency Key Generation",
  description:
    "Detects idempotency keys generated directly during React component or hook render.",
  category: "CORRECTNESS",
  defaultSeverity: "HIGH",
  check(ctx) {
    if (TEST_FILE_RE.test(ctx.filePath)) return;
    traverse(ctx.ast, {
      VariableDeclarator(path) {
        if (!t.isIdentifier(path.node.id) || !path.node.init) return;
        if (!/idempoten/i.test(path.node.id.name)) return;
        if (!isGeneratorCall(path.node.init)) return;
        // Must be directly inside a Component / useHook body (not inside a callback/effect/memo)
        const fnParent = path.getFunctionParent();
        if (!fnParent) return;
        const fnName = functionName(fnParent);
        if (!fnName || !/^(?:[A-Z]|use[A-Z])/.test(fnName)) return;
        // Only flag if directly in the component/hook statement list (not inside nested arrow/function/useMemo/useRef)
        const directBlock = path.parentPath?.parentPath;
        if (directBlock !== fnParent.get("body")) return;
        emit(
          ctx,
          path.node,
          "IDEM-002",
          "HIGH",
          `Idempotency key '${path.node.id.name}' is regenerated on every render.`,
          "Calling a random/UUID generator directly in the render body assigns a new idempotency key whenever state or props re-render.",
          "Mint the idempotency key lazily in the submit handler (or inside a ref/session store keyed by payload) rather than during render.",
        );
      },
    });
  },
};

export const UnrotatedRefIdempotencyKeyRule: VerificationRule = {
  id: "IDEM-003",
  name: "Unrotated Ref-Backed Idempotency Key",
  description:
    "Detects ref-backed idempotency keys that are never cleared after a successful mutation.",
  category: "CORRECTNESS",
  defaultSeverity: "MEDIUM",
  check(ctx) {
    if (TEST_FILE_RE.test(ctx.filePath)) return;
    traverse(ctx.ast, {
      VariableDeclarator(path) {
        if (!t.isIdentifier(path.node.id)) return;
        const refName = path.node.id.name;
        if (
          !t.isCallExpression(path.node.init) ||
          !t.isIdentifier(path.node.init.callee, { name: "useRef" })
        )
          return;
        const fnParent = path.getFunctionParent();
        if (!fnParent) return;

        let assignsIdempotencyKey = false;
        let hasReset = false;
        let reportNode: t.Node = path.node;

        fnParent.traverse({
          AssignmentExpression(assign) {
            const left = assign.node.left;
            if (
              t.isMemberExpression(left) &&
              t.isIdentifier(left.object, { name: refName }) &&
              t.isIdentifier(left.property, { name: "current" })
            ) {
              if (
                t.isNullLiteral(assign.node.right) ||
                t.isIdentifier(assign.node.right, { name: "undefined" })
              ) {
                hasReset = true;
                return;
              }
              const rightText = assign.get("right").toString();
              if (
                assign.node.operator === "??=" &&
                (/idempoten/i.test(refName) || isGeneratorCall(assign.node.right))
              ) {
                assignsIdempotencyKey = true;
                reportNode = assign.node;
              } else if (
                /idempotencyKey/i.test(rightText) &&
                isGeneratorCallPresent(assign.node.right)
              ) {
                assignsIdempotencyKey = true;
                reportNode = assign.node;
              }
            }
          },
          ObjectProperty(prop) {
            const key = propertyKeyName(prop.node);
            if (!key || !IDEMPOTENCY_PROP_RE.test(key)) return;
            const valText = prop.get("value").toString();
            if (
              new RegExp(`\\b${refName}\\.current\\b`).test(valText) &&
              /idempoten/i.test(valText)
            ) {
              assignsIdempotencyKey = true;
            }
          },
        });

        if (assignsIdempotencyKey && !hasReset) {
          emit(
            ctx,
            reportNode,
            "IDEM-003",
            "MEDIUM",
            `Ref-backed idempotency key '${refName}' is never cleared after completion.`,
            "Reusing the same idempotency ref forever causes subsequent independent submissions (like 'Save & Add Another') to replay the first transaction's cached server response.",
            `Clear ${refName}.current = null after confirmed 2xx success (and when resetting or closing the form).`,
          );
        }
      },
    });
  },
};

function isGeneratorCallPresent(node: t.Node): boolean {
  let found = false;
  traverse(node, {
    noScope: true,
    CallExpression(p) {
      if (isGeneratorCall(p.node)) found = true;
    },
  });
  return found;
}

function isIdempotencyClearNode(node: t.Node): string | null {
  if (
    t.isAssignmentExpression(node) &&
    node.operator === "=" &&
    t.isMemberExpression(node.left) &&
    t.isIdentifier(node.left.object) &&
    t.isIdentifier(node.left.property, { name: "current" }) &&
    (t.isNullLiteral(node.right) ||
      t.isIdentifier(node.right, { name: "undefined" })) &&
    /(?:idempoten|requestRef|attemptRef|keyRef)/i.test(node.left.object.name)
  ) {
    return `${node.left.object.name}.current`;
  }
  if (t.isCallExpression(node) && t.isIdentifier(node.callee)) {
    if (
      /^(?:clear|reset|remove).*Idempotency/i.test(node.callee.name)
    ) {
      return `${node.callee.name}()`;
    }
  }
  return null;
}

export const UnconditionalFailureClearRule: VerificationRule = {
  id: "IDEM-004",
  name: "Idempotency Key Cleared Unconditionally on Failure",
  description:
    "Detects idempotency keys cleared in finally or unguarded catch blocks, causing retries to mint new keys.",
  category: "CORRECTNESS",
  defaultSeverity: "HIGH",
  check(ctx) {
    if (TEST_FILE_RE.test(ctx.filePath)) return;
    traverse(ctx.ast, {
      TryStatement(path) {
        const tryText = path.get("block").toString();
        const hasNetworkOrMutation =
          /(?:mutateAsync|mutate|fetch|post|put|patch|delete|idempoten)/i.test(
            tryText,
          );
        if (!hasNetworkOrMutation) return;

        if (path.node.finalizer) {
          path.get("finalizer").traverse({
            "AssignmentExpression|CallExpression"(inner: NodePath) {
              if (inner.getFunctionParent() !== path.getFunctionParent()) return;
              const target = isIdempotencyClearNode(inner.node);
              if (!target) return;
              emit(
                ctx,
                inner.node,
                "IDEM-004",
                "HIGH",
                `Idempotency key '${target}' is cleared inside finally.`,
                "Clearing the idempotency key inside finally runs even when the request times out or fails with 5xx, so the user's next retry mints a fresh key and can duplicate the transaction.",
                "Clear the key inside the try block right after the 2xx response settles, and in catch only for non-retryable 4xx validation/client errors.",
              );
            },
          });
        }

        if (path.node.handler) {
          const catchPath = path.get("handler");
          const catchText = catchPath.toString();
          const hasRetryabilityGuard =
            /\b(?:shouldClear|status|isClientError|4\d\d|400|422|RETRYABLE)\b/i.test(
              catchText,
            );
          if (!hasRetryabilityGuard) {
            catchPath.traverse({
              "AssignmentExpression|CallExpression"(inner: NodePath) {
                if (inner.getFunctionParent() !== path.getFunctionParent())
                  return;
                const insideConditional = inner.findParent(
                  (p) =>
                    p !== catchPath &&
                    (p.isIfStatement() || p.isConditionalExpression()),
                );
                if (insideConditional) return;
                const target = isIdempotencyClearNode(inner.node);
                if (!target) return;
                emit(
                  ctx,
                  inner.node,
                  "IDEM-004",
                  "HIGH",
                  `Idempotency key '${target}' is cleared unconditionally on catch.`,
                  "Clearing the idempotency key on every error (including network timeouts and 5xx responses) breaks retry deduplication.",
                  "Only clear the key on terminal 4xx errors (e.g. 400/422) and preserve it for network, timeout, 409/429, and 5xx retries.",
                );
              },
            });
          }
        }
      },
    });
  },
};

export const OptimisticFinancialMutationRule: VerificationRule = {
  id: "MUTATION-003",
  name: "Optimistic Update on Financial Mutation",
  description:
    "Detects optimistic cache updates (onMutate + setQueryData) on payment, wallet, transfer, or checkout mutations.",
  category: "CORRECTNESS",
  defaultSeverity: "HIGH",
  check(ctx) {
    if (TEST_FILE_RE.test(ctx.filePath)) return;
    traverse(ctx.ast, {
      CallExpression(path) {
        const isMutation =
          t.isIdentifier(path.node.callee, { name: "useMutation" }) ||
          (t.isMemberExpression(path.node.callee) &&
            t.isIdentifier(path.node.callee.property, { name: "useMutation" }));
        if (!isMutation) return;
        const options = path.node.arguments[0];
        if (!t.isObjectExpression(options)) return;

        const onMutateProp = options.properties.find(
          (p): p is t.ObjectProperty | t.ObjectMethod =>
            (t.isObjectProperty(p) || t.isObjectMethod(p)) &&
            t.isIdentifier(p.key, { name: "onMutate" }),
        );
        if (!onMutateProp) return;

        const onMutateText = ctx.code.slice(
          onMutateProp.start ?? 0,
          onMutateProp.end ?? 0,
        );
        if (!/\bsetQueryData\b/.test(onMutateText)) return;

        const enclosing = path.getFunctionParent();
        const contextText = [
          functionName(enclosing) ?? "",
          path.toString(),
          path.parentPath?.toString() ?? "",
        ].join(" ");
        if (!FINANCIAL_MUTATION_RE.test(contextText)) return;

        emit(
          ctx,
          onMutateProp,
          "MUTATION-003",
          "HIGH",
          "Optimistic cache update used on a financial or money-movement mutation.",
          "Optimistically crediting/debiting balances, confirming escrows, or settling orders before server confirmation creates false success states and rollback races.",
          "Remove onMutate optimistic cache writes on financial mutations; render an explicit Pending/Submitting state and update cache in onSuccess after server settlement.",
        );
      },
    });
  },
};

export const IDEMPOTENCY_RULES: VerificationRule[] = [
  EphemeralIdempotencyKeyRule,
  RenderPhaseIdempotencyKeyRule,
  UnrotatedRefIdempotencyKeyRule,
  UnconditionalFailureClearRule,
  OptimisticFinancialMutationRule,
];
