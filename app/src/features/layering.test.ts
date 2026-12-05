// Presentational feature code can use the types of other app layers, but
// not their runtime values (docs/design/app.md#source-layout-appsrc).
import { readdirSync } from "node:fs";
import { posix, resolve } from "node:path";
import { parseSync } from "vite";
import { expect, it } from "vitest";

const sources = import.meta.glob<string>("./**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true });
const restricted = /^\/src\/(?:data|rpc|workspace|editor)(?:\/|$)/;

type AstNode = { [key: string]: unknown };

// restrictedSpecifier resolves a module specifier from the importing file's
// directory the way the guard has always done, and returns it when the
// target lies in a restricted layer.
function restrictedSpecifier(dir: string, specifier: string): string | null {
  if (!/^(?:\.{1,2}\/|\/)/.test(specifier)) return null;
  const target = posix.resolve("/src/features", dir, specifier.replace(/[?#].*$/, ""));
  return restricted.test(target) ? specifier : null;
}

// staticString returns the value of a string-literal expression, or of a
// template literal without substitutions (the parser's cooked value), or
// null for anything computed at runtime: the guard detects static paths only.
function staticString(expr: unknown): string | null {
  if (typeof expr !== "object" || expr === null) return null;
  const node = expr as AstNode;
  if (node.type === "Literal" || node.type === "StringLiteral") {
    return typeof node.value === "string" ? node.value : null;
  }
  if (node.type === "TemplateLiteral" && Array.isArray(node.expressions) && node.expressions.length === 0) {
    const quasis = Array.isArray(node.quasis) ? node.quasis : [];
    const value = quasis.length === 1 ? (quasis[0] as AstNode | undefined)?.value : undefined;
    const cooked = (value as AstNode | undefined)?.cooked;
    return typeof cooked === "string" ? cooked : null;
  }
  return null;
}

function visitNodes(node: unknown, visit: (n: AstNode) => void): void {
  if (Array.isArray(node)) {
    for (const child of node) visitNodes(child, visit);
    return;
  }
  if (typeof node !== "object" || node === null) return;
  const obj = node as AstNode;
  if (typeof obj.type === "string") visit(obj);
  for (const key of Object.keys(obj)) {
    if (key === "loc") continue;
    visitNodes(obj[key], visit);
  }
}

function lineOf(source: string, start: unknown): number {
  return source.slice(0, typeof start === "number" ? start : 0).split("\n").length;
}

// analyze returns every runtime dependency on a restricted layer in one
// source file: top-level import and export statements that are not
// statement-level type-only, and dynamic import("…") calls with a static
// path at any nesting depth.
function analyze(file: string, source: string): { errors: unknown[]; violations: string[] } {
  const parsed = parseSync(file, source);
  const violations: string[] = [];
  const dir = posix.dirname(file);
  for (const stmt of parsed.program.body) {
    let typesOnly: boolean;
    if (stmt.type === "ImportDeclaration") {
      typesOnly = stmt.importKind === "type";
    } else if (stmt.type === "ExportNamedDeclaration") {
      typesOnly = stmt.exportKind === "type";
    } else if (stmt.type === "ExportAllDeclaration") {
      typesOnly = stmt.exportKind === "type";
    } else {
      continue;
    }
    const specifier = stmt.source?.value;
    if (typesOnly || !specifier) continue;
    const hit = restrictedSpecifier(dir, specifier);
    if (hit) {
      violations.push(
        `src/features/${file.slice(2)}:${lineOf(source, stmt.start)}: runtime dependency on ${hit}; use a type-only import or export`,
      );
    }
  }
  visitNodes(parsed.program, (node) => {
    if (node.type !== "ImportExpression") return;
    const specifier = staticString(node.source);
    if (specifier === null) return;
    const hit = restrictedSpecifier(dir, specifier);
    if (hit) {
      violations.push(
        `src/features/${file.slice(2)}:${lineOf(source, node.start)}: dynamic import of ${hit}; feature code may not use the runtime values of data, rpc, workspace or editor`,
      );
    }
  });
  return { errors: parsed.errors, violations };
}

it("allows feature imports and re-exports from restricted layers only as types", () => {
  const matched = Object.entries(sources);
  // Vite leaves the importing file out of its own glob (its transform drops
  // the id), so the glob proves itself against the directory instead of a
  // count tied to today's tree: its keys are every .ts/.tsx under
  // features/, this file excepted, and at least one non-test .tsx is among
  // them (issue #308).
  const keys = matched.map(([file]) => file).sort();
  const onDisk = readdirSync(resolve("src/features"), { recursive: true })
    .filter((name): name is string => typeof name === "string" && /\.tsx?$/.test(name))
    .map((name) => `./${name}`)
    .sort();
  expect(onDisk).toContain("./layering.test.ts");
  expect(keys).toEqual(onDisk.filter((name) => name !== "./layering.test.ts"));
  const files = matched.filter(([file]) => !/\.test\.[^.]+$/.test(file));
  expect(files.some(([file]) => file.endsWith(".tsx"))).toBe(true);

  const violations: string[] = [];
  for (const [file, source] of files) {
    const { errors, violations: found } = analyze(file, source);
    expect(errors, file).toEqual([]);
    violations.push(...found);
  }
  expect(violations, violations.join("\n")).toEqual([]);
});

it("rejects a nested dynamic import of a restricted layer", () => {
  const source = [
    `import type { Note } from "../../rpc/gen/api";`,
    `export function openNote(note: Note) {`,
    `  return run(async () => {`,
    `    const ops = await import("../../workspace/ops");`,
    `    return ops.open(note.path);`,
    `  });`,
    `}`,
  ].join("\n");
  const { errors, violations } = analyze("./demo/Deep.tsx", source);
  expect(errors).toEqual([]);
  expect(violations).toEqual([
    `src/features/demo/Deep.tsx:4: dynamic import of ../../workspace/ops; feature code may not use the runtime values of data, rpc, workspace or editor`,
  ]);
});

it("rejects a dynamic import whose source is a template literal without substitutions", () => {
  const source = [
    `export function openNote(id: string) {`,
    `  return run(async () => {`,
    `    const ops = await import(\`../../workspace/ops\`);`,
    `    return ops.open(id);`,
    `  });`,
    `}`,
  ].join("\n");
  const { errors, violations } = analyze("./demo/Deep.tsx", source);
  expect(errors).toEqual([]);
  expect(violations).toEqual([
    `src/features/demo/Deep.tsx:3: dynamic import of ../../workspace/ops; feature code may not use the runtime values of data, rpc, workspace or editor`,
  ]);
});

it("accepts dynamic imports of neighboring paths and of computed specifiers", () => {
  const accepted = [
    [`export function loadPane() {`, `  return import("../panes/common").then((m) => m.paneRow);`, `}`].join("\n"),
    [`export function loadSwitcher() {`, `  return import("../../lib/switcher");`, `}`].join("\n"),
    [`const path = "../../workspace/ops";`, `export const load = () => import(path);`].join("\n"),
    `export const load = (name: string) => import(\`../../workspace/\${name}\`);`,
  ];
  for (const source of accepted) {
    const { errors, violations } = analyze("./demo/Neighbor.tsx", source);
    expect(errors, source).toEqual([]);
    expect(violations, source).toEqual([]);
  }
});

it("requires statement-level type-only imports and exports for restricted layers", () => {
  const rejected = [
    `import { type SyncState } from "../../rpc/gen/api";`,
    `export { type SyncState } from "../../rpc/gen/api";`,
    `import { openNote } from "../../workspace/ops";`,
    `export { openNote } from "../../workspace/ops";`,
    `export * from "../../data/stores";`,
    `import "../../rpc/gen/api";`,
  ];
  for (const source of rejected) {
    const { errors, violations } = analyze("./demo/Forms.tsx", source);
    expect(errors, source).toEqual([]);
    expect(violations, source).toHaveLength(1);
  }
  const accepted = [
    `import type { SyncState } from "../../rpc/gen/api";`,
    `export type { SyncState } from "../../rpc/gen/api";`,
    `import type * as api from "../../rpc/gen/api";`,
    `export type * as api from "../../rpc/gen/api";`,
    `import { type PaneClick, paneClick } from "../panes/common";`,
    `export { paneRow } from "../panes/common";`,
  ];
  for (const source of accepted) {
    const { errors, violations } = analyze("./demo/Forms.tsx", source);
    expect(errors, source).toEqual([]);
    expect(violations, source).toEqual([]);
  }
});
