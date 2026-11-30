import * as fs from "fs";
import * as path from "path";
import { parse, ParserOptions } from "@babel/parser";
import * as t from "@babel/types";
import { RangeLocation } from "../types/verifier";

export interface ParsedFile {
  code: string;
  lines: string[];
  ast: t.File;
}

const MAX_PARSE_CACHE_SIZE = 4000;
const parseCache = new Map<
  string,
  { mtimeMs: number; size: number; parsed: ParsedFile }
>();

/** Clears the shared in-memory AST parse cache. */
export function clearParseCache(): void {
  parseCache.clear();
}

/**
 * Reads and parses a source file, reusing a cached AST when mtime and size
 * match. Eliminates duplicate disk reads and Babel parses across project
 * indexes and per-file verification passes.
 */
export function parseFileCached(filePath: string): ParsedFile {
  const resolved = path.resolve(filePath);
  const stat = fs.statSync(resolved);
  const hit = parseCache.get(resolved);
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) {
    return hit.parsed;
  }
  const code = fs.readFileSync(resolved, "utf8");
  const parsed = parseSourceCode(code, resolved);
  if (parseCache.size >= MAX_PARSE_CACHE_SIZE) {
    const oldest = parseCache.keys().next().value;
    if (oldest !== undefined) parseCache.delete(oldest);
  }
  parseCache.set(resolved, {
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    parsed,
  });
  return parsed;
}

const DEFAULT_PARSER_OPTIONS: ParserOptions = {
  sourceType: "module",
  plugins: [
    "typescript",
    "jsx",
    "classProperties",
    "dynamicImport",
    "optionalChaining",
    "nullishCoalescingOperator",
    ["decorators", { decoratorsBeforeExport: true }],
  ],
  tokens: true,
  createParenthesizedExpressions: true,
};

/**
 * Parses JavaScript, TypeScript, JSX, or TSX code into a Babel AST.
 */
export function parseSourceCode(
  code: string,
  filename = "input.tsx",
): ParsedFile {
  const lines = code.split(/\r?\n/);
  try {
    const ast = parse(code, {
      ...DEFAULT_PARSER_OPTIONS,
      sourceFilename: filename,
    });
    return { code, lines, ast };
  } catch (error: any) {
    throw new Error(`Failed to parse ${filename}: ${error.message}`);
  }
}

/**
 * Extracts a formatted code snippet with 1 line of context around the target location.
 */
export function extractCodeSnippet(
  lines: string[],
  loc: RangeLocation,
  contextLines = 1,
): string {
  const startLineIdx = Math.max(0, loc.start.line - 1 - contextLines);
  const endLineIdx = Math.min(
    lines.length - 1,
    loc.end.line - 1 + contextLines,
  );

  const snippetLines: string[] = [];
  for (let i = startLineIdx; i <= endLineIdx; i++) {
    const lineNum = i + 1;
    const isTarget = lineNum >= loc.start.line && lineNum <= loc.end.line;
    const prefix = isTarget ? "> " : "  ";
    const paddedNum = lineNum.toString().padStart(4, " ");
    snippetLines.push(`${prefix}${paddedNum} | ${lines[i]}`);
  }

  return snippetLines.join("\n");
}

/**
 * Converts a Babel AST node location to standard RangeLocation.
 */
export function nodeToLocation(node: {
  loc?: t.SourceLocation | null;
}): RangeLocation {
  if (node.loc) {
    return {
      start: { line: node.loc.start.line, column: node.loc.start.column },
      end: { line: node.loc.end.line, column: node.loc.end.column },
    };
  }
  return {
    start: { line: 1, column: 0 },
    end: { line: 1, column: 0 },
  };
}
