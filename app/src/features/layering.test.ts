// Presentational feature code can use the types of other app layers, but
// not their runtime values (docs/design/app.md#source-layout-appsrc).
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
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

// globPrefix returns the literal head of a Vite glob pattern: the text
// before its first wildcard, cut back to its last "/". A pattern whose
// head already lies in a restricted layer loads restricted modules for
// every match; a pattern whose head is above a restricted layer ("../../**")
// stays out of the guard's static reach.
function globPrefix(pattern: string): string {
  const wildcard = pattern.search(/[*?[\]{}]/);
  const head = wildcard === -1 ? pattern : pattern.slice(0, wildcard);
  return head.slice(0, head.lastIndexOf("/") + 1);
}

// restrictedGlob returns a static import.meta.glob pattern whose literal
// head lies in a restricted layer. A glob is a runtime dependency whether
// it is eager or lazy: eager loads the matches when the module is loaded,
// a lazy glob compiles one import per match.
function restrictedGlob(dir: string, pattern: string): string | null {
  const prefix = globPrefix(pattern);
  if (!prefix || !/^(?:\.{1,2}\/|\/)/.test(prefix)) return null;
  const target = posix.resolve("/src/features", dir, prefix);
  return restricted.test(target) ? pattern : null;
}

// globPatterns returns the string patterns of an import.meta.glob call's
// first argument (one string or an array of strings), or null when the
// argument is computed at runtime.
function globPatterns(node: AstNode): string[] | null {
  const args = Array.isArray(node.arguments) ? node.arguments : [];
  if (args.length === 0) return null;
  const single = staticString(args[0]);
  if (single !== null) return [single];
  const arg = args[0] as AstNode | undefined;
  if (arg?.type !== "ArrayExpression" || !Array.isArray(arg.elements)) return null;
  const patterns: string[] = [];
  for (const element of arg.elements) {
    const value = element ? staticString(element) : null;
    if (value === null) return null;
    patterns.push(value);
  }
  return patterns;
}

// isGlobCall reports a call to import.meta.glob or import.meta.globEager.
// The parser reads import.meta as a MetaProperty node.
function isGlobCall(node: AstNode): boolean {
  const callee = node.callee as AstNode | undefined;
  if (callee?.type !== "MemberExpression" || callee.computed === true) return false;
  const meta = callee.object as AstNode | undefined;
  if (meta?.type !== "MetaProperty") return false;
  if ((meta.meta as AstNode | undefined)?.name !== "import") return false;
  if ((meta.property as AstNode | undefined)?.name !== "meta") return false;
  const property = callee.property as AstNode | undefined;
  return property?.type === "Identifier" && (property.name === "glob" || property.name === "globEager");
}

// staticString returns the value of a string-literal expression, or of a
// template literal without substitutions (the parser's cooked value), or
// null for anything computed at runtime: the guard detects static paths
// only. Parentheses are their own node, so a parenthesized fixed source
// reads as the source itself (issue #317).
function staticString(expr: unknown): string | null {
  if (typeof expr !== "object" || expr === null) return null;
  const node = expr as AstNode;
  if (node.type === "ParenthesizedExpression") return staticString(node.expression);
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
    if (node.type === "ImportExpression") {
      const specifier = staticString(node.source);
      if (specifier === null) return;
      const hit = restrictedSpecifier(dir, specifier);
      if (hit) {
        violations.push(
          `src/features/${file.slice(2)}:${lineOf(source, node.start)}: dynamic import of ${hit}; feature code may not use the runtime values of data, rpc, workspace or editor`,
        );
      }
      return;
    }
    if (!isGlobCall(node)) return;
    for (const pattern of globPatterns(node) ?? []) {
      const hit = restrictedGlob(dir, pattern);
      if (hit) {
        violations.push(
          `src/features/${file.slice(2)}:${lineOf(source, node.start)}: import.meta.glob of ${hit}; feature code may not use the runtime values of data, rpc, workspace or editor`,
        );
      }
    }
  });
  return { errors: parsed.errors, violations };
}

// featureFilesOnDisk lists every .ts/.tsx under features/, this file
// included, as the import.meta.glob keys name them ("./…"). The folder it
// reads is this module's own, so the check does not depend on the process
// working directory (issue #317). fileURLToPath takes the string here:
// happy-dom replaces the global URL, so a URL object made in the test is
// not one Node accepts.
function featureFilesOnDisk(): string[] {
  const featuresDir = dirname(fileURLToPath(import.meta.url));
  return readdirSync(featuresDir, { recursive: true })
    .filter((name): name is string => typeof name === "string" && /\.tsx?$/.test(name))
    .map((name) => `./${name}`)
    .sort();
}

it("allows feature imports and re-exports from restricted layers only as types", () => {
  const matched = Object.entries(sources);
  // Vite leaves the importing file out of its own glob (its transform drops
  // the id), so the glob proves itself against the directory instead of a
  // count tied to today's tree: its keys are every .ts/.tsx under
  // features/, this file excepted, and at least one non-test .tsx is among
  // them (issue #308).
  const keys = matched.map(([file]) => file).sort();
  const onDisk = featureFilesOnDisk();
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

it("rejects a dynamic import of the editor layer", () => {
  // editor is one of the restricted layers: take it out of `restricted`
  // and this test fails (issue #317).
  const source = [
    `export function previewNote(path: string) {`,
    `  return import("../../editor/livepreview").then((m) => m.preview(path));`,
    `}`,
  ].join("\n");
  const { errors, violations } = analyze("./demo/Editor.tsx", source);
  expect(errors).toEqual([]);
  expect(violations).toEqual([
    `src/features/demo/Editor.tsx:2: dynamic import of ../../editor/livepreview; feature code may not use the runtime values of data, rpc, workspace or editor`,
  ]);
});

it("treats parentheses around a fixed dynamic import source as the source itself", () => {
  const source = `export const load = () => import(("../../workspace/ops"));`;
  const { errors, violations } = analyze("./demo/Paren.tsx", source);
  expect(errors).toEqual([]);
  expect(violations).toEqual([
    `src/features/demo/Paren.tsx:1: dynamic import of ../../workspace/ops; feature code may not use the runtime values of data, rpc, workspace or editor`,
  ]);
});

it("rejects an eager import.meta.glob whose static pattern reaches a restricted layer", () => {
  const rejected: [string, number][] = [
    [`const modules = import.meta.glob("../../editor/**/*.ts", { eager: true });`, 1],
    [`const modules = import.meta.glob(["../../editor/*.ts", "../../workspace/*.ts"], { eager: true });`, 2],
    [`const modules = import.meta.glob("../../data/**/*.{ts,tsx}", { eager: true, import: "default" });`, 1],
  ];
  for (const [source, count] of rejected) {
    const { errors, violations } = analyze("./demo/Glob.tsx", source);
    expect(errors, source).toEqual([]);
    expect(violations.length, source).toBe(count);
    expect(violations[0], source).toContain("import.meta.glob of");
  }
  // The neighbouring patterns stay allowed: a feature folder, a folder
  // outside src, this module's own tree, and patterns the guard cannot
  // resolve statically.
  const accepted = [
    `const modules = import.meta.glob("../panes/**/*.tsx", { eager: true });`,
    `const modules = import.meta.glob("../../lib/*.ts", { eager: true });`,
    `const modules = import.meta.glob("./**/*.{ts,tsx}", { eager: true });`,
    `const modules = import.meta.glob(\`../../editor/\${name}.ts\`, { eager: true });`,
    `const modules = import.meta.glob(pattern, { eager: true });`,
  ];
  for (const source of accepted) {
    const { errors, violations } = analyze("./demo/Glob.tsx", source);
    expect(errors, source).toEqual([]);
    expect(violations, source).toEqual([]);
  }
});

it("lists the feature sources from the test module, not from the working directory", () => {
  const fromModule = featureFilesOnDisk();
  expect(fromModule).toContain("./layering.test.ts");
  const elsewhere = mkdtempSync(join(tmpdir(), "frostnotes-layering-"));
  const previous = process.cwd();
  try {
    process.chdir(elsewhere);
    expect(featureFilesOnDisk()).toEqual(fromModule);
  } finally {
    process.chdir(previous);
    rmSync(elsewhere, { recursive: true, force: true });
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
