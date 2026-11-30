import traverse, { NodePath } from "@babel/traverse";
import * as t from "@babel/types";
import { extractCodeSnippet, nodeToLocation } from "../parser/ast";
import { RuleContext, VerificationRule } from "../types/verifier";

function emit(
  ctx: RuleContext,
  node: t.Node,
  ruleId: string,
  category: "REACT_HOOKS" | "REACT_NATIVE_EXPO",
  severity: "HIGH" | "MEDIUM",
  message: string,
  explanation: string,
  remediation: string,
): void {
  const loc = nodeToLocation(node);
  ctx.report({
    id: `${ctx.filePath}:${loc.start.line}:${loc.start.column}:${ruleId}`,
    ruleId,
    category,
    severity,
    message,
    explanation,
    loc,
    codeSnippet: extractCodeSnippet(ctx.lines, loc),
    remediation: { summary: remediation, llmPromptHint: remediation },
  });
}

function importsAny(ast: t.File, pattern: RegExp): boolean {
  for (const stmt of ast.program.body) {
    if (t.isImportDeclaration(stmt) && pattern.test(stmt.source.value)) {
      return true;
    }
  }
  return false;
}

function enclosingJsxTagName(path: NodePath): string | null {
  const jsxParent = path.findParent(
    (p) => p.isJSXElement() || p.isJSXAttribute(),
  );
  if (!jsxParent || jsxParent.isJSXAttribute()) return null;
  if (!jsxParent.isJSXElement()) return null;
  const nameNode = jsxParent.node.openingElement.name;
  if (t.isJSXIdentifier(nameNode)) return nameNode.name;
  if (t.isJSXMemberExpression(nameNode)) {
    return `${t.isJSXIdentifier(nameNode.object) ? nameNode.object.name : ""}.${nameNode.property.name}`;
  }
  return null;
}

function isNumericOrStringInit(node: t.Node | null | undefined): boolean {
  if (!node) return false;
  if (t.isNumericLiteral(node) || t.isStringLiteral(node)) return true;
  if (t.isTSNumberKeyword(node) || t.isTSStringKeyword(node)) return true;
  if (
    t.isCallExpression(node) &&
    t.isIdentifier(node.callee, { name: "useState" })
  ) {
    const ty = node.typeParameters?.params?.[0];
    if (ty && (t.isTSNumberKeyword(ty) || t.isTSStringKeyword(ty))) return true;
    const arg = node.arguments[0];
    if (arg && (t.isNumericLiteral(arg) || t.isStringLiteral(arg))) return true;
  }
  return false;
}

function isProneFalsyJsxCondition(
  expr: t.Expression,
  scopePath: NodePath,
): boolean {
  if (
    t.isMemberExpression(expr) &&
    !expr.computed &&
    t.isIdentifier(expr.property, { name: "length" })
  ) {
    return true;
  }
  if (
    t.isOptionalMemberExpression(expr) &&
    !expr.computed &&
    t.isIdentifier(expr.property, { name: "length" })
  ) {
    return true;
  }
  if (t.isIdentifier(expr)) {
    const binding = scopePath.scope.getBinding(expr.name);
    if (!binding) return false;
    if (binding.path.isVariableDeclarator()) {
      const id = binding.path.node.id;
      if (
        t.isIdentifier(id) &&
        t.isTSTypeAnnotation(id.typeAnnotation) &&
        isNumericOrStringInit(id.typeAnnotation.typeAnnotation)
      ) {
        return true;
      }
      if (isNumericOrStringInit(binding.path.node.init)) return true;
    }
    if (
      binding.path.isArrayPattern() ||
      (binding.path.parentPath?.isVariableDeclarator() &&
        t.isArrayPattern(binding.path.parentPath.node.id) &&
        binding.path.parentPath.node.id.elements[0] === binding.path.node &&
        isNumericOrStringInit(binding.path.parentPath.node.init))
    ) {
      return true;
    }
    if (
      binding.path.isIdentifier() &&
      t.isTSTypeAnnotation(binding.path.node.typeAnnotation) &&
      isNumericOrStringInit(binding.path.node.typeAnnotation.typeAnnotation)
    ) {
      return true;
    }
  }
  return false;
}

export const RnShortCircuitRenderCrashRule: VerificationRule = {
  id: "RN-COR-005",
  name: "Raw Number or String Short-Circuit in React Native JSX",
  description:
    "Detects `count && <JSX />` or `items.length && <JSX />` outside <Text> in React Native, which crashes with 'Text strings must be rendered within a <Text> component'.",
  category: "REACT_NATIVE_EXPO",
  defaultSeverity: "HIGH",
  check(ctx) {
    if (!importsAny(ctx.ast, /^(?:react-native|expo)/)) return;
    traverse(ctx.ast, {
      JSXExpressionContainer(path) {
        if (!t.isLogicalExpression(path.node.expression)) return;
        const logic = path.node.expression;
        if (logic.operator !== "&&") return;
        const tag = enclosingJsxTagName(path);
        if (!tag || /(?:^|\.)Text$/.test(tag)) return;
        if (!isProneFalsyJsxCondition(logic.left, path)) return;

        emit(
          ctx,
          logic,
          "RN-COR-005",
          "REACT_NATIVE_EXPO",
          "HIGH",
          "Falsy number or string short-circuit inside React Native JSX can crash at runtime.",
          "When items.length is 0 or a string is empty, React Native evaluates `{x && <View />}` to `0` or `''` inside a non-<Text> container, throwing 'Text strings must be rendered within a <Text> component'.",
          "Use an explicit boolean expression such as `items.length > 0 && ...`, `Boolean(count) && ...`, or a ternary `{count ? <Badge /> : null}`.",
        );
      },
    });
  },
};

const WORKLET_HOOKS = new Set([
  "useAnimatedStyle",
  "useDerivedValue",
  "useAnimatedReaction",
  "useAnimatedScrollHandler",
  "useFrameCallback",
]);

const GESTURE_WORKLET_METHODS = new Set([
  "onBegin",
  "onStart",
  "onUpdate",
  "onChange",
  "onEnd",
  "onFinalize",
  "onTouchesDown",
  "onTouchesMove",
  "onTouchesUp",
]);

function isWorkletFunction(path: NodePath<t.Function>): boolean {
  if (
    t.isBlockStatement(path.node.body) &&
    path.node.body.directives.some((d) => d.value.value === "worklet")
  ) {
    return true;
  }
  const parent = path.parentPath;
  if (parent?.isCallExpression()) {
    const callee = parent.node.callee;
    if (
      t.isIdentifier(callee) &&
      WORKLET_HOOKS.has(callee.name) &&
      (parent.node.arguments[0] === path.node ||
        parent.node.arguments[1] === path.node)
    ) {
      return true;
    }
    if (
      t.isMemberExpression(callee) &&
      t.isIdentifier(callee.property) &&
      GESTURE_WORKLET_METHODS.has(callee.property.name) &&
      parent.node.arguments[0] === path.node
    ) {
      // Check it belongs to a Gesture.* chain or gesture builder
      const chainText = parent.get("callee").toString();
      if (/\bGesture\./.test(chainText)) return true;
    }
  }
  return false;
}

export const ReanimatedWorkletSafetyRule: VerificationRule = {
  id: "RN-REA-001",
  name: "Unsafe JS-Thread Call in Reanimated Worklet",
  description:
    "Detects React state setters, navigation/router calls, fetch, or storage calls executed directly on the UI worklet thread without runOnJS.",
  category: "REACT_NATIVE_EXPO",
  defaultSeverity: "HIGH",
  check(ctx) {
    if (
      !importsAny(
        ctx.ast,
        /^(?:react-native-reanimated|react-native-gesture-handler)$/,
      )
    )
      return;

    const stateSetters = new Set<string>();
    traverse(ctx.ast, {
      VariableDeclarator(p) {
        if (
          t.isArrayPattern(p.node.id) &&
          t.isCallExpression(p.node.init) &&
          t.isIdentifier(p.node.init.callee, { name: "useState" })
        ) {
          const setter = p.node.id.elements[1];
          if (t.isIdentifier(setter)) stateSetters.add(setter.name);
        }
      },
    });

    traverse(ctx.ast, {
      Function(path) {
        if (!isWorkletFunction(path)) return;
        path.traverse({
          CallExpression(call) {
            if (call.getFunctionParent() !== path) return;
            // Skip arguments wrapped inside runOnJS(...) / scheduleOnRN(...)
            const inBridge = call.findParent((p) => {
              if (p === path || !p.isCallExpression()) return false;
              const cal = p.node.callee;
              return (
                t.isIdentifier(cal) &&
                (cal.name === "runOnJS" || cal.name === "scheduleOnRN")
              );
            });
            if (inBridge) return;

            const callee = call.node.callee;
            let unsafeName: string | null = null;
            if (t.isIdentifier(callee)) {
              if (stateSetters.has(callee.name) || callee.name === "fetch") {
                unsafeName = callee.name;
              }
            } else if (
              t.isMemberExpression(callee) &&
              t.isIdentifier(callee.object) &&
              t.isIdentifier(callee.property)
            ) {
              const full = `${callee.object.name}.${callee.property.name}`;
              if (
                /^(?:navigation|router)\.(?:navigate|push|replace|goBack|back)$/.test(
                  full,
                ) ||
                full === "Alert.alert" ||
                full === "Linking.openURL" ||
                callee.object.name === "AsyncStorage"
              ) {
                unsafeName = full;
              }
            }
            if (!unsafeName) return;

            emit(
              ctx,
              call.node,
              "RN-REA-001",
              "REACT_NATIVE_EXPO",
              "HIGH",
              `JS-thread call '${unsafeName}()' invoked directly inside a Reanimated UI worklet.`,
              "Reanimated worklets execute synchronously on the native UI thread; calling React state setters, navigation, fetch, or storage APIs directly without runOnJS crashes the app.",
              `Wrap the JS callback with runOnJS(${unsafeName})(...) (or scheduleOnRN in Reanimated v4).`,
            );
          },
        });
      },
    });
  },
};

export const SharedValueRenderAccessRule: VerificationRule = {
  id: "RN-REA-002",
  name: "SharedValue .value Accessed During Render",
  description:
    "Detects Reanimated useSharedValue/useDerivedValue .value reads or writes directly during React render.",
  category: "REACT_NATIVE_EXPO",
  defaultSeverity: "MEDIUM",
  check(ctx) {
    if (!importsAny(ctx.ast, /^react-native-reanimated$/)) return;
    traverse(ctx.ast, {
      VariableDeclarator(path) {
        if (!t.isIdentifier(path.node.id) || !path.node.init) return;
        if (
          !t.isCallExpression(path.node.init) ||
          !t.isIdentifier(path.node.init.callee) ||
          !["useSharedValue", "useDerivedValue"].includes(
            path.node.init.callee.name,
          )
        )
          return;
        const varName = path.node.id.name;
        const componentFn = path.getFunctionParent();
        if (!componentFn) return;

        componentFn.traverse({
          MemberExpression(memberPath) {
            if (memberPath.getFunctionParent() !== componentFn) return;
            if (
              !memberPath.node.computed &&
              t.isIdentifier(memberPath.node.object, { name: varName }) &&
              t.isIdentifier(memberPath.node.property, { name: "value" })
            ) {
              emit(
                ctx,
                memberPath.node,
                "RN-REA-002",
                "REACT_NATIVE_EXPO",
                "MEDIUM",
                `'${varName}.value' is accessed directly during render.`,
                "Reading or writing a Reanimated SharedValue during render triggers Reanimated strict-mode warnings, breaks concurrent rendering, and misses reactive updates.",
                `Move '${varName}.value' reads/writes into useAnimatedStyle, useDerivedValue, useEffect, or gesture/event callbacks.`,
              );
            }
          },
        });
      },
    });
  },
};

const HOOKS_WITH_DEPS = new Set([
  "useEffect",
  "useLayoutEffect",
  "useMemo",
  "useCallback",
]);

function functionDisplayName(path: NodePath<t.Function>): string | null {
  const n = path.node;
  if ((t.isFunctionDeclaration(n) || t.isFunctionExpression(n)) && n.id)
    return n.id.name;
  if (t.isVariableDeclarator(path.parent) && t.isIdentifier(path.parent.id))
    return path.parent.id.name;
  return null;
}

export const UnstableHookDependencyRule: VerificationRule = {
  id: "REACT-025",
  name: "Unstable Render-Created Reference in Hook Dependencies",
  description:
    "Detects unmemoized objects, arrays, or functions recreated on every render and passed into Hook dependency arrays.",
  category: "REACT_HOOKS",
  defaultSeverity: "MEDIUM",
  check(ctx) {
    traverse(ctx.ast, {
      CallExpression(path) {
        if (
          !t.isIdentifier(path.node.callee) ||
          !HOOKS_WITH_DEPS.has(path.node.callee.name)
        )
          return;
        const deps = path.node.arguments[1];
        if (!t.isArrayExpression(deps)) return;
        const enclosing = path.getFunctionParent();
        if (!enclosing) return;
        const enclosingName = functionDisplayName(enclosing);
        if (!enclosingName || !/^(?:[A-Z]|use[A-Z])/.test(enclosingName))
          return;

        for (const el of deps.elements) {
          if (!t.isIdentifier(el)) continue;
          const binding = path.scope.getBinding(el.name);
          if (!binding) continue;
          if (binding.path.getFunctionParent() !== enclosing) continue;
          if (binding.path.isFunctionDeclaration()) {
            emit(
              ctx,
              el,
              "REACT-025",
              "REACT_HOOKS",
              "MEDIUM",
              `Render-scoped function '${el.name}' in ${path.node.callee.name} dependencies changes identity every render.`,
              "Redeclaring a function on every render invalidates the dependency array on every render, re-triggering the hook continuously.",
              `Wrap '${el.name}' in useCallback, hoist it outside the component, or move it inside the effect.`,
            );
            continue;
          }
          if (!binding.path.isVariableDeclarator()) continue;
          const init = binding.path.node.init;
          if (!init) continue;
          if (
            t.isObjectExpression(init) ||
            t.isArrayExpression(init) ||
            t.isArrowFunctionExpression(init) ||
            t.isFunctionExpression(init)
          ) {
            emit(
              ctx,
              el,
              "REACT-025",
              "REACT_HOOKS",
              "MEDIUM",
              `Unstable reference '${el.name}' created during render is listed in ${path.node.callee.name} dependencies.`,
              "Allocating a new object/array/function literal on every render creates a new reference each render, causing the hook to run on every render.",
              `Memoize '${el.name}' with useMemo/useCallback, pass primitive fields into the dependency array, or move static values outside the component.`,
            );
          }
        }
      },
    });
  },
};

function returnsJsxElement(fn: t.Function): boolean {
  let hasJsx = false;
  if (t.isJSXElement(fn.body) || t.isJSXFragment(fn.body)) return true;
  traverse(fn, {
    noScope: true,
    Function(inner) {
      if (inner.node !== fn) inner.skip();
    },
    ReturnStatement(ret) {
      if (
        ret.node.argument &&
        (t.isJSXElement(ret.node.argument) ||
          t.isJSXFragment(ret.node.argument))
      ) {
        hasJsx = true;
      }
    },
  });
  return hasJsx;
}

export const NestedComponentDefinitionRule: VerificationRule = {
  id: "REACT-026",
  name: "Component Defined Inside Another Component",
  description:
    "Detects React components declared inside another component's render body, which remounts child state on every render.",
  category: "REACT_HOOKS",
  defaultSeverity: "HIGH",
  check(ctx) {
    traverse(ctx.ast, {
      Function(outer) {
        const outerName = functionDisplayName(outer);
        if (!outerName || !/^[A-Z]/.test(outerName)) return;
        if (!returnsJsxElement(outer.node)) return;

        const renderedTags = new Set<string>();
        outer.traverse({
          JSXOpeningElement(jsxPath) {
            if (t.isJSXIdentifier(jsxPath.node.name)) {
              renderedTags.add(jsxPath.node.name.name);
            }
          },
        });

        outer.traverse({
          Function(inner) {
            if (inner === outer) return;
            if (inner.getFunctionParent() !== outer) return;
            const innerName = functionDisplayName(inner);
            if (!innerName || !/^[A-Z]/.test(innerName)) return;
            if (!renderedTags.has(innerName)) return;
            if (!returnsJsxElement(inner.node)) return;

            emit(
              ctx,
              inner.node,
              "REACT-026",
              "REACT_HOOKS",
              "HIGH",
              `Component '${innerName}' is defined inside '${outerName}' and recreated on every render.`,
              "Defining a component inside another component produces a new component type on each render, causing React to unmount and remount the subtree and lose all child state and input focus.",
              `Move '${innerName}' to module scope outside '${outerName}' and pass needed values as props.`,
            );
          },
        });
      },
    });
  },
};

function returnsInlineObjectOrArray(fn: t.Function): boolean {
  if (t.isArrowFunctionExpression(fn)) {
    let body: t.Node = fn.body;
    while (t.isParenthesizedExpression(body)) body = body.expression;
    if (t.isObjectExpression(body) || t.isArrayExpression(body)) return true;
  }
  if (t.isBlockStatement(fn.body)) {
    for (const stmt of fn.body.body) {
      if (t.isReturnStatement(stmt) && stmt.argument) {
        let arg: t.Expression = stmt.argument;
        while (t.isParenthesizedExpression(arg)) arg = arg.expression;
        if (t.isObjectExpression(arg) || t.isArrayExpression(arg)) return true;
      }
    }
  }
  return false;
}

export const ZustandUnmemoizedSelectorRule: VerificationRule = {
  id: "STATE-002",
  name: "Unmemoized Object/Array Selector in Store Hook",
  description:
    "Detects Zustand store selectors returning fresh objects or arrays without useShallow or an equality function.",
  category: "REACT_HOOKS",
  defaultSeverity: "HIGH",
  check(ctx) {
    traverse(ctx.ast, {
      CallExpression(path) {
        if (
          !t.isIdentifier(path.node.callee) ||
          !/^use[A-Z]\w*Store$/.test(path.node.callee.name)
        )
          return;
        if (path.node.arguments.length >= 2) return; // Custom equality function passed
        const selector = path.node.arguments[0];
        if (!selector) return;
        if (
          t.isCallExpression(selector) &&
          t.isIdentifier(selector.callee, { name: "useShallow" })
        )
          return;
        if (!t.isFunction(selector)) return;
        if (!returnsInlineObjectOrArray(selector)) return;

        emit(
          ctx,
          selector,
          "STATE-002",
          "REACT_HOOKS",
          "HIGH",
          `Store selector in '${path.node.callee.name}(...)' returns a fresh object/array without useShallow.`,
          "In Zustand v5 with React 18/19 useSyncExternalStore, returning a newly allocated object or array reference on every selector call triggers an infinite re-render loop ('The result of getSnapshot should be cached').",
          "Wrap the selector with `useShallow((s) => ({ ... }))` or split into atomic primitive selectors.",
        );
      },
    });
  },
};

export const REACT_ECOSYSTEM_RULES: VerificationRule[] = [
  RnShortCircuitRenderCrashRule,
  ReanimatedWorkletSafetyRule,
  SharedValueRenderAccessRule,
  UnstableHookDependencyRule,
  NestedComponentDefinitionRule,
  ZustandUnmemoizedSelectorRule,
];
