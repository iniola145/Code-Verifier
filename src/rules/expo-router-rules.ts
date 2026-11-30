import * as fs from "fs";
import * as path from "path";
import traverse from "@babel/traverse";
import * as t from "@babel/types";
import { extractCodeSnippet, nodeToLocation } from "../parser/ast";
import {
  RangeLocation,
  RuleContext,
  VerificationRule,
} from "../types/verifier";

/**
 * Expo Router conventions (https://docs.expo.dev/router/basics/notation/):
 * every file under app/ (or src/app/) is a route and must default-export a
 * React component. Ignored: dot-files, `.d.ts`, `*.{test,spec,config}.*`,
 * anything under a `_`-prefixed directory, and `_`-prefixed files other than
 * `_layout*`. `+api.ts` API routes export HTTP method handlers instead of a
 * default component; every other `+` special file still needs a default.
 */
const ROUTE_EXTENSIONS = new Set([".js", ".jsx", ".ts", ".tsx"]);

/** Returns the path segments below the router root (app/ or src/app/), or null when the file is not inside one. */
function segmentsBelowRouterRoot(
  filePath: string,
  projectRoot?: string,
): string[] | null {
  let rel: string;
  if (projectRoot) {
    rel = path.relative(projectRoot, filePath);
    // File outside the project root — fall back to the raw path.
    if (rel.startsWith("..") || path.isAbsolute(rel)) rel = filePath;
  } else {
    // Without a project root only a top-level app/ or src/app/ on the given
    // path is provable; deeper app/ segments (src/features/app/) would be a guess.
    rel = filePath;
  }
  const segments = rel.split(/[\\/]/).filter((s) => s.length > 0 && s !== ".");
  if (segments[0] === "app") return segments.slice(1);
  if (segments[0] === "src" && segments[1] === "app") return segments.slice(2);
  return null;
}

/** True when the segments below the router root name a file expo-router would try to load as a route. */
function isRouteCandidate(segments: string[]): boolean {
  if (segments.length === 0) return false;
  const directories = segments.slice(0, -1);
  const base = segments[segments.length - 1];
  // Expo Router never loads dot-files or declaration files.
  if (base.startsWith(".") || base.endsWith(".d.ts")) return false;
  const ext = path.extname(base);
  if (!ROUTE_EXTENSIONS.has(ext)) return false;
  // Ignored suffixes: tests, specs, and config files sitting inside app/.
  if (/\.(?:test|spec|config)\.[cm]?[jt]sx?$/.test(base)) return false;
  const stem = base.slice(0, base.length - ext.length);
  // `_`-prefixed directories are non-route shared code; `_layout*` files are the exception that IS a route.
  if (directories.some((dir) => dir.startsWith("_") || dir.startsWith(".")))
    return false;
  if (base.startsWith("_") && !base.startsWith("_layout")) return false;
  // `+api` routes (e.g. users+api.ts) export GET/POST handlers, not a component.
  if (stem.endsWith("+api") || stem === "+api") return false;
  return true;
}

/** Detects every default-export shape: `export default X`, `export { X as default }`, `export { default } from`, `export * as default`. */
function hasDefaultExport(ast: any): boolean {
  const body = ast?.program?.body ?? ast?.body ?? [];
  for (const node of body) {
    if (!node || typeof node.type !== "string") continue;
    if (node.type === "ExportDefaultDeclaration") return true;
    if (
      node.type === "ExportNamedDeclaration" &&
      node.specifiers?.some(
        (spec: any) =>
          spec.exported?.name === "default" ||
          spec.exported?.value === "default",
      )
    )
      return true;
    if (
      node.type === "ExportAllDeclaration" &&
      (node.exported?.name === "default" || node.exported?.value === "default")
    )
      return true;
  }
  return false;
}

const routePatternsCache = new Map<string, string[] | null>();

function discoverExpoRoutes(projectRoot: string): string[] | null {
  const cached = routePatternsCache.get(projectRoot);
  if (cached !== undefined) return cached;

  const candidates = [
    path.join(projectRoot, "app"),
    path.join(projectRoot, "src", "app"),
  ];
  const appDir = candidates.find(
    (dir) => fs.existsSync(dir) && fs.statSync(dir).isDirectory(),
  );
  if (!appDir) {
    routePatternsCache.set(projectRoot, null);
    return null;
  }

  const patterns: string[] = [];
  const walk = (dir: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith("_")) walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name);
      if (!ROUTE_EXTENSIONS.has(ext) || entry.name.endsWith(".d.ts")) continue;
      if (/\.(?:test|spec|config)\.[cm]?[jt]sx?$/.test(entry.name)) continue;
      const stem = entry.name.slice(0, entry.name.length - ext.length);
      if (stem.startsWith("_") || stem.startsWith("+") || stem.endsWith("+api"))
        continue;

      const relSegments = path
        .relative(appDir, full)
        .split(/[\\/]/)
        .filter(Boolean);
      relSegments[relSegments.length - 1] = stem;

      // Record both group-preserving paths (e.g. `/(tabs)/orders`, `/(tabs)`)
      // and group-stripped URLs (e.g. `/orders`, `/`).
      const rawSegs = [...relSegments];
      if (rawSegs[rawSegs.length - 1] === "index") {
        rawSegs.pop();
      }
      patterns.push("/" + rawSegs.join("/"));

      const urlSegments = relSegments.filter(
        (seg) => !(seg.startsWith("(") && seg.endsWith(")")),
      );
      if (urlSegments[urlSegments.length - 1] === "index") {
        urlSegments.pop();
      }
      patterns.push("/" + urlSegments.join("/"));
    }
  };
  walk(appDir);
  routePatternsCache.set(projectRoot, patterns);
  return patterns;
}

function matchesExpoRoute(href: string, routePatterns: string[]): boolean {
  const clean = href.split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  const actualSegs = clean === "/" ? [] : clean.slice(1).split("/");
  for (const pattern of routePatterns) {
    const cleanPat = pattern.replace(/\/+$/, "") || "/";
    const patSegs = cleanPat === "/" ? [] : cleanPat.slice(1).split("/");
    let matched = true;
    for (let i = 0; i < patSegs.length; i++) {
      const p = patSegs[i];
      if (p.startsWith("[...") && p.endsWith("]")) {
        return actualSegs.length >= i;
      }
      if (i >= actualSegs.length) {
        matched = false;
        break;
      }
      if (p.startsWith("[") && p.endsWith("]")) continue;
      if (p !== actualSegs[i]) {
        matched = false;
        break;
      }
    }
    if (matched && actualSegs.length === patSegs.length) return true;
  }
  return false;
}

export const EXPOROUTER_RULES: VerificationRule[] = [
  {
    id: "NAV-001",
    name: "Expo Router Route Missing Default Export",
    description:
      "Detects Expo Router route files under app/ that do not default-export a React component.",
    category: "REACT_NATIVE_EXPO",
    defaultSeverity: "HIGH",
    check(ctx: RuleContext): void {
      const segments = segmentsBelowRouterRoot(ctx.filePath, ctx.projectRoot);
      if (!segments || !isRouteCandidate(segments)) return;
      if (hasDefaultExport(ctx.ast)) return;

      const routeStem = segments[segments.length - 1].replace(
        /\.[cm]?[jt]sx?$/,
        "",
      );
      const routeName = [...segments.slice(0, -1), routeStem].join("/");
      const loc: RangeLocation = {
        start: { line: 1, column: 0 },
        end: { line: 1, column: ctx.lines[0]?.length ?? 0 },
      };
      ctx.report({
        id: `${ctx.filePath}:1:0:NAV-001`,
        ruleId: "NAV-001",
        category: "REACT_NATIVE_EXPO",
        severity: "HIGH",
        message: `Expo Router route "app/${routeName}" is missing the required default export.`,
        explanation: `Expo Router treats every file under app/ (or src/app/) as a route, and a route must default-export a React component. Without one, Metro logs "Route ... is missing the required default export" and navigating to app/${routeName} renders nothing or throws at runtime.`,
        loc,
        codeSnippet: extractCodeSnippet(ctx.lines, loc),
        remediation: {
          summary:
            "Add a default export: `export default function Screen() { ... }`, or re-export an existing component with `export { Screen as default }` / `export { default } from './Other'`.",
          llmPromptHint:
            "Add a default-exported React component to this Expo Router route file. Expo Router requires every route file to have exactly one default export.",
        },
      });
    },
  },
  {
    id: "NAV-002",
    name: "Broken Expo Router Static Route Reference",
    description:
      "Detects static router.push/replace/navigate calls or <Link href> paths that do not match any route under app/.",
    category: "REACT_NATIVE_EXPO",
    defaultSeverity: "MEDIUM",
    check(ctx: RuleContext): void {
      if (!ctx.projectRoot) return;
      const routePatterns = discoverExpoRoutes(ctx.projectRoot);
      if (!routePatterns || routePatterns.length === 0) return;
      const usesExpoRouter = ctx.ast.program.body.some(
        (s: t.Statement) =>
          t.isImportDeclaration(s) && s.source.value === "expo-router",
      );
      if (!usesExpoRouter) return;

      const reportBroken = (node: t.Node, target: string) => {
        const loc = nodeToLocation(node);
        ctx.report({
          id: `${ctx.filePath}:${loc.start.line}:${loc.start.column}:NAV-002`,
          ruleId: "NAV-002",
          category: "REACT_NATIVE_EXPO",
          severity: "MEDIUM",
          message: `Route '${target}' does not match any screen under Expo Router app/.`,
          explanation:
            "Navigating to a non-existent static route renders Expo Router's +not-found / Unmatched Route screen at runtime.",
          loc,
          codeSnippet: extractCodeSnippet(ctx.lines, loc),
          remediation: {
            summary: `Update '${target}' to match an existing file under app/ or add the missing route file.`,
            llmPromptHint: `Verify the target path '${target}' against files in app/ and correct the route.`,
          },
        });
      };

      traverse(ctx.ast, {
        CallExpression(p) {
          const callee = p.node.callee;
          if (
            !t.isMemberExpression(callee) ||
            !t.isIdentifier(callee.object, { name: "router" }) ||
            !t.isIdentifier(callee.property) ||
            !["push", "replace", "navigate"].includes(callee.property.name)
          )
            return;
          const arg = p.node.arguments[0];
          if (!t.isStringLiteral(arg) || !arg.value.startsWith("/")) return;
          if (!matchesExpoRoute(arg.value, routePatterns)) {
            reportBroken(arg, arg.value);
          }
        },
        JSXAttribute(p) {
          if (!t.isJSXIdentifier(p.node.name, { name: "href" })) return;
          const jsxParent = p.parentPath?.node;
          if (
            !t.isJSXOpeningElement(jsxParent) ||
            !t.isJSXIdentifier(jsxParent.name, { name: "Link" })
          )
            return;
          if (!t.isStringLiteral(p.node.value) || !p.node.value.value.startsWith("/"))
            return;
          if (!matchesExpoRoute(p.node.value.value, routePatterns)) {
            reportBroken(p.node.value, p.node.value.value);
          }
        },
      });
    },
  },
];
