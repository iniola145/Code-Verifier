import * as fs from "fs";
import * as path from "path";
import * as t from "@babel/types";

export interface ResolvedAngularTemplate {
  /** Raw template HTML text. */
  html: string;
  /** True when loaded from an external `templateUrl` file on disk. */
  isExternal: boolean;
  /** Absolute path to external template file, or the component `.ts` file path for inline templates. */
  sourcePath: string;
  /** 1-based line offset in the `.ts` file where the inline template starts (1 for external files). */
  baseLine: number;
  /** AST node of the `template` / `templateUrl` property for reporting locations. */
  propertyNode: t.ObjectProperty;
  /** True when `templateUrl` was specified and `ctx.filePath` exists on disk, but the target HTML file is missing. */
  missingExternalFile?: string;
  /** True when the `@Component` sets `changeDetection: ChangeDetectionStrategy.OnPush`. */
  isOnPush: boolean;
  /** Names of `ClassMethod` members declared on the `@Component` class (excludes signal/input fields). */
  classMethods: Set<string>;
  /** Names of properties or methods on the class that call `bypassSecurityTrust*`. */
  trustedBypassMembers: Set<string>;
}

function getDecoratorCall(
  node: t.Class,
  decoratorName: string,
): t.CallExpression | null {
  const decorators = node.decorators;
  if (!Array.isArray(decorators)) return null;
  for (const dec of decorators) {
    if (
      t.isCallExpression(dec.expression) &&
      t.isIdentifier(dec.expression.callee, { name: decoratorName })
    ) {
      return dec.expression;
    }
  }
  return null;
}

function extractStaticString(node: t.Node): string | null {
  if (t.isStringLiteral(node)) return node.value;
  if (t.isTemplateLiteral(node) && node.expressions.length === 0) {
    return node.quasis.map((q) => q.value.cooked ?? q.value.raw).join("");
  }
  return null;
}

function hasBypassCall(node: t.Node): boolean {
  if (t.isCallExpression(node)) {
    const callee = node.callee;
    if (
      t.isMemberExpression(callee) &&
      !callee.computed &&
      t.isIdentifier(callee.property) &&
      /^bypassSecurityTrust(?:Html|Script|Style|Url|ResourceUrl)$/.test(
        callee.property.name,
      )
    ) {
      return true;
    }
  }
  for (const key of Object.keys(node)) {
    if (key === "loc" || key === "start" || key === "end") continue;
    const val = (node as any)[key];
    if (Array.isArray(val)) {
      for (const item of val) {
        if (item && typeof item === "object" && typeof item.type === "string") {
          if (hasBypassCall(item)) return true;
        }
      }
    } else if (val && typeof val === "object" && typeof val.type === "string") {
      if (hasBypassCall(val)) return true;
    }
  }
  return false;
}

/**
 * Extracts and resolves the HTML template (inline `template` or external `templateUrl`)
 * and component metadata (`isOnPush`, `classMethods`, `trustedBypassMembers`) from an
 * Angular `@Component` class declaration.
 */
export function resolveComponentTemplate(
  classNode: t.Class,
  componentFilePath: string,
): ResolvedAngularTemplate | null {
  const compCall = getDecoratorCall(classNode, "Component");
  if (!compCall) return null;
  const metaArg = compCall.arguments[0];
  if (!t.isObjectExpression(metaArg)) return null;

  let templateProp: t.ObjectProperty | null = null;
  let templateUrlProp: t.ObjectProperty | null = null;
  let isOnPush = false;

  for (const prop of metaArg.properties) {
    if (!t.isObjectProperty(prop) || !t.isIdentifier(prop.key)) continue;
    if (prop.key.name === "template") {
      templateProp = prop;
    } else if (prop.key.name === "templateUrl") {
      templateUrlProp = prop;
    } else if (prop.key.name === "changeDetection") {
      if (
        t.isMemberExpression(prop.value) &&
        t.isIdentifier(prop.value.property, { name: "OnPush" })
      ) {
        isOnPush = true;
      } else if (t.isIdentifier(prop.value, { name: "OnPush" })) {
        isOnPush = true;
      }
    }
  }

  const classMethods = new Set<string>();
  const trustedBypassMembers = new Set<string>();

  for (const member of classNode.body.body) {
    if (t.isClassMethod(member) && t.isIdentifier(member.key)) {
      const name = member.key.name;
      if (name !== "constructor") {
        classMethods.add(name);
      }
      if (hasBypassCall(member)) {
        trustedBypassMembers.add(name);
      }
    } else if (t.isClassProperty(member) && t.isIdentifier(member.key)) {
      if (member.value && hasBypassCall(member.value)) {
        trustedBypassMembers.add(member.key.name);
      }
    }
  }

  // Also detect `this.foo = this.sanitizer.bypassSecurityTrustHtml(...)` inside methods/constructor
  for (const member of classNode.body.body) {
    if (!t.isClassMethod(member)) continue;
    const scanAssignments = (node: t.Node) => {
      if (
        t.isAssignmentExpression(node) &&
        t.isMemberExpression(node.left) &&
        t.isThisExpression(node.left.object) &&
        !node.left.computed &&
        t.isIdentifier(node.left.property) &&
        hasBypassCall(node.right)
      ) {
        trustedBypassMembers.add(node.left.property.name);
      }
      for (const key of Object.keys(node)) {
        if (key === "loc" || key === "start" || key === "end") continue;
        const val = (node as any)[key];
        if (Array.isArray(val)) {
          for (const item of val) {
            if (item && typeof item === "object" && typeof item.type === "string") {
              scanAssignments(item);
            }
          }
        } else if (val && typeof val === "object" && typeof val.type === "string") {
          scanAssignments(val);
        }
      }
    };
    scanAssignments(member.body);
  }

  if (templateProp) {
    const html = extractStaticString(templateProp.value);
    if (html === null) return null;
    const baseLine = templateProp.value.loc?.start.line ?? 1;
    return {
      html,
      isExternal: false,
      sourcePath: componentFilePath,
      baseLine,
      propertyNode: templateProp,
      isOnPush,
      classMethods,
      trustedBypassMembers,
    };
  }

  if (templateUrlProp) {
    const relUrl = extractStaticString(templateUrlProp.value);
    if (!relUrl) return null;
    const componentExistsOnDisk =
      componentFilePath !== "input.tsx" && fs.existsSync(componentFilePath);
    const resolvedHtmlPath = path.resolve(
      path.dirname(componentFilePath),
      relUrl,
    );
    if (!fs.existsSync(resolvedHtmlPath)) {
      return {
        html: "",
        isExternal: true,
        sourcePath: resolvedHtmlPath,
        baseLine: 1,
        propertyNode: templateUrlProp,
        missingExternalFile: componentExistsOnDisk ? relUrl : undefined,
        isOnPush,
        classMethods,
        trustedBypassMembers,
      };
    }
    try {
      const html = fs.readFileSync(resolvedHtmlPath, "utf8");
      return {
        html,
        isExternal: true,
        sourcePath: resolvedHtmlPath,
        baseLine: 1,
        propertyNode: templateUrlProp,
        isOnPush,
        classMethods,
        trustedBypassMembers,
      };
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Strips HTML comments (`<!-- ... -->`) while preserving exact newline counts
 * so 1-based line calculations remain accurate.
 */
export function stripHtmlComments(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, (match) =>
    match.replace(/[^\n]/g, " "),
  );
}

/** Computes 1-based line number of character `index` inside `text`. */
export function lineAtOffset(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

export interface TemplateBindingMatch {
  kind: "interpolation" | "property";
  attrName?: string;
  expression: string;
  offset: number;
  line: number;
}

/**
 * Extracts `{{ expr }}` interpolations and `[prop]="expr"` property bindings
 * from an Angular HTML template (after stripping HTML comments).
 */
export function extractTemplateBindings(html: string): TemplateBindingMatch[] {
  const clean = stripHtmlComments(html);
  const matches: TemplateBindingMatch[] = [];

  // 1. Interpolations: {{ ... }}
  const interpRe = /\{\{([\s\S]*?)\}\}/g;
  let m: RegExpExecArray | null;
  while ((m = interpRe.exec(clean)) !== null) {
    matches.push({
      kind: "interpolation",
      expression: m[1].trim(),
      offset: m.index,
      line: lineAtOffset(clean, m.index),
    });
  }

  // 2. Property bindings: [prop]="expr" or [prop]='expr' (excludes [(ngModel)] banana-in-a-box)
  const propRe = /\[([a-zA-Z0-9_.-]+)\]\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  while ((m = propRe.exec(clean)) !== null) {
    const expr = (m[2] ?? m[3] ?? "").trim();
    matches.push({
      kind: "property",
      attrName: m[1],
      expression: expr,
      offset: m.index,
      line: lineAtOffset(clean, m.index),
    });
  }

  return matches;
}
