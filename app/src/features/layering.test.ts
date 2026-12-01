// Presentational feature code can use the types of other app layers, but
// not their runtime values (docs/design/app.md#source-layout-appsrc).
import { posix } from "node:path";
import { parseSync } from "vite";
import { expect, it } from "vitest";

const sources = import.meta.glob<string>("./**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true });
const restricted = /^\/src\/(?:data|rpc|workspace|editor)(?:\/|$)/;

it("allows feature imports and re-exports from restricted layers only as types", () => {
  const matched = Object.entries(sources);
  expect(matched.length).toBeGreaterThan(50);
  const files = matched.filter(([file]) => !/\.test\.[^.]+$/.test(file));
  expect(files.length).toBeGreaterThan(0);

  const violations: string[] = [];
  for (const [file, source] of files) {
    const parsed = parseSync(file, source);
    expect(parsed.errors, file).toEqual([]);
    for (const stmt of parsed.program.body) {
      let typesOnly: boolean;
      if (stmt.type === "ImportDeclaration") {
        typesOnly =
          stmt.importKind === "type" ||
          (stmt.specifiers.length > 0 &&
            stmt.specifiers.every((s) => s.type === "ImportSpecifier" && s.importKind === "type"));
      } else if (stmt.type === "ExportNamedDeclaration") {
        typesOnly =
          stmt.exportKind === "type" ||
          (stmt.specifiers.length > 0 && stmt.specifiers.every((s) => s.exportKind === "type"));
      } else if (stmt.type === "ExportAllDeclaration") {
        typesOnly = stmt.exportKind === "type";
      } else {
        continue;
      }
      const specifier = stmt.source?.value;
      if (typesOnly || !specifier || !/^(?:\.{1,2}\/|\/)/.test(specifier)) continue;
      const target = posix.resolve("/src/features", posix.dirname(file), specifier.replace(/[?#].*$/, ""));
      if (restricted.test(target)) {
        const line = source.slice(0, stmt.start).split("\n").length;
        violations.push(
          `src/features/${file.slice(2)}:${line}: runtime dependency on ${specifier}; use a type-only import or export`,
        );
      }
    }
  }
  expect(violations, violations.join("\n")).toEqual([]);
});
