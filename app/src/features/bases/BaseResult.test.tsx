// The presentational base result: ordered rows, links, groups, and text
// rendering for non-HTML query values (docs/design/app.md#base-views).
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { QueryResult } from "../../rpc/gen/api";
import { BaseResult, formatValue } from "./BaseResult";

const OPEN = { name: "Open", type: "table" };
const GALLERY = { name: "Gallery", type: "cards" };
const BOARD = { name: "Board", type: "kanban" };

const TABLE: QueryResult = {
  view: OPEN,
  views: [OPEN],
  columns: [
    { key: "file.name", displayName: "Name" },
    { key: "note.status", displayName: "Status" },
    { key: "note.tags", displayName: "Tags" },
  ],
  rows: [
    { path: "Projects/Pear.md", title: "Pear", kind: "note", values: ["Pear.md", "open", ["a", "b"]] },
    { path: "Projects/Apple.md", title: "Apple", kind: "note", values: ["Apple.md", "open", null] },
    { path: "Projects/Quince.md", title: "Quince", kind: "note", values: ["Quince.md", null, ["c"]] },
  ],
  total: 5,
  unshown: [],
};

const STATUS_ONLY: QueryResult = {
  ...TABLE,
  columns: [{ key: "note.status", displayName: "Status" }],
  rows: TABLE.rows.map((row) => ({ ...row, values: [row.values[1]] })),
};
const CARDS: QueryResult = {
  ...STATUS_ONLY,
  view: GALLERY,
  views: [GALLERY],
  rows: STATUS_ONLY.rows.slice(0, 2),
  total: 2,
};
const GROUPED: QueryResult = {
  ...TABLE,
  groups: [
    { value: "open", count: 2 },
    { value: null, count: 1 },
  ],
};
const NOTICE: QueryResult = {
  view: BOARD,
  views: [OPEN, BOARD],
  notice: "views[1]: view type kanban is outside the subset",
  columns: [],
  rows: [],
  total: 0,
  unshown: [],
};
const UNSHOWN: QueryResult = { ...TABLE, unshown: ["formula.x"] };

const IMG = '<img src=x onerror="window.__pwned=1">';
const SCRIPT = "<script>window.__pwned=1</script>";
const HTML_NAME = "<i>Name</i>";
const HTML_GROUP = "<em>g</em>";
const HTML_NOTICE = "<script>alert(1)</script>";
const HTML_TABLE: QueryResult = {
  ...TABLE,
  columns: [
    { key: "file.name", displayName: HTML_NAME },
    { key: "note.text", displayName: "Text" },
    { key: "note.object", displayName: "Object" },
  ],
  rows: [{ path: "Literal.md", title: IMG, kind: "note", values: [null, SCRIPT, { b: "<b>x</b>" }] }],
  groups: [{ value: HTML_GROUP, count: 1 }],
  total: 1,
};
const HTML_CARDS: QueryResult = { ...HTML_TABLE, view: GALLERY, views: [GALLERY] };

function show(result: QueryResult) {
  const onOpen = vi.fn();
  return { ...render(<BaseResult result={result} onOpen={onOpen} />), onOpen };
}

const firstCells = (parent: ParentNode, selector: string) =>
  [...parent.querySelectorAll(selector)].map((row) => row.firstElementChild?.textContent);

describe("BaseResult", () => {
  it("keeps table order and links file-name cells", () => {
    const { onOpen } = show(TABLE);
    const table = screen.getByRole("table", { name: "Open" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((el) => el.textContent),
    ).toEqual(["Name", "Status", "Tags"]);
    expect(firstCells(table, "tbody tr")).toEqual(["Pear.md", "Apple.md", "Quince.md"]);
    expect([...table.querySelectorAll("tbody tr td:last-child")].map((el) => el.textContent)).toEqual([
      "a, b",
      "",
      "c",
    ]);
    expect(screen.getByText("3 of 5 results")).toBeTruthy();
    const buttons = within(table).getAllByRole("button");
    expect(buttons.map((button) => button.getAttribute("data-path"))).toEqual([
      "Projects/Pear.md",
      "Projects/Apple.md",
      "Projects/Quince.md",
    ]);
    const pear = within(table).getByRole("button", { name: "Pear.md" });
    fireEvent.click(pear);
    fireEvent.click(pear, { ctrlKey: true });
    fireEvent(pear, new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    expect(onOpen.mock.calls).toEqual([
      ["Projects/Pear.md", { ctrlKey: false, altKey: false, button: 0 }],
      ["Projects/Pear.md", { ctrlKey: true, altKey: false, button: 0 }],
      ["Projects/Pear.md", { ctrlKey: false, altKey: false, button: 1 }],
    ]);
  });

  it("adds a File column when no column links the file", () => {
    show(STATUS_ONLY);
    const table = screen.getByRole("table", { name: "Open" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((el) => el.textContent),
    ).toEqual(["File", "Status"]);
    expect([...table.querySelectorAll("tbody td:first-child button")].map((el) => el.textContent)).toEqual([
      "Pear",
      "Apple",
      "Quince",
    ]);
  });

  it("shows cards in row order with their column values", () => {
    show(CARDS);
    const list = screen.getByRole("list", { name: "Gallery" });
    const items = within(list).getAllByRole("listitem");
    expect(items.map((item) => within(item).getByRole("button").textContent)).toEqual(["Pear", "Apple"]);
    for (const item of items) expect(within(item).getByText("Status: open")).toBeTruthy();
  });

  it("puts exactly the next rows under each group heading", () => {
    show(GROUPED);
    const table = screen.getByRole("table", { name: "Open" });
    expect([...table.querySelectorAll("tbody")].map((body) => firstCells(body, "tr"))).toEqual([
      ["open", "Pear.md", "Apple.md"],
      ["No value", "Quince.md"],
    ]);
  });

  it("shows only the notice for an unsupported view", () => {
    const { container } = show(NOTICE);
    expect(screen.getByRole("status").textContent).toBe(
      "This view cannot be shown: views[1]: view type kanban is outside the subset",
    );
    expect(container.querySelector("table, ul")).toBeNull();
    expect(screen.queryByText("0 results")).toBeNull();
  });

  it("names unshown columns", () => {
    show(UNSHOWN);
    expect(screen.getByText("Not shown: formula.x")).toBeTruthy();
  });

  it.each([
    { type: "table", result: HTML_TABLE, role: "table" },
    { type: "cards", result: HTML_CARDS, role: "list" },
  ])("renders $type query HTML as literal text, not elements", ({ result, role }) => {
    const { container, rerender, onOpen } = show(result);
    screen.getByRole(role, { name: result.view.name });
    expect(container.querySelector("img, script, b, i, em")).toBeNull();
    for (const value of [IMG, SCRIPT, '{"b":"<b>x</b>"}', HTML_NAME, HTML_GROUP]) {
      expect(container.textContent).toContain(value);
    }
    expect(Reflect.get(window, "__pwned")).toBeUndefined();

    rerender(<BaseResult result={{ ...NOTICE, notice: HTML_NOTICE }} onOpen={onOpen} />);
    expect(container.querySelector("img, script, b, i, em")).toBeNull();
    expect(container.textContent).toContain(HTML_NOTICE);
    expect(Reflect.get(window, "__pwned")).toBeUndefined();
  });
});

it("formats JSON values without HTML or rounding", () => {
  expect([null, undefined, "", "x", 0, false, [1, [2, "a"]], { a: 1 }].map(formatValue)).toEqual([
    "",
    "",
    "",
    "x",
    "0",
    "false",
    "1, 2, a",
    '{"a":1}',
  ]);
});
