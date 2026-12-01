// @vitest-environment jsdom
// Base files in the workspace, from the Files pane through view selection
// and note navigation, over the mock (docs/design/app.md#base-views).
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { emptyFiles, useFiles } from "../data/files";
import { usePrefs } from "../data/prefs";
import { useNotes } from "../data/stores";
import { emptyVault, useVaultState } from "../data/vaultState";
import type { NoteQueryParams, QueryResult } from "../rpc/gen/api";
import { type MockOptions, MockTransport, mockVaults } from "../rpc/mock/mock";
import { findFileRow } from "../testing/files";
import { emptyWorkspace } from "../workspace/model";
import { useWorkspace } from "../workspace/store";
import { App } from "./App";

// jsdom has no layout: CodeMirror measures text through Range's rectangles.
const noRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
Range.prototype.getClientRects ??= noRects;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

afterEach(() => {
  useNotes.setState({ connection: { state: "connecting" }, hello: null, vaults: [], vaultId: null });
  useFiles.setState(emptyFiles(null));
  useVaultState.setState(emptyVault(null));
  useWorkspace.setState({ vaultPath: null, ws: emptyWorkspace() });
  usePrefs.getState().setPrefs({ lastVault: null, loadRemoteImages: true });
  localStorage.clear();
});

const BASE_PATH = "Bases/Tasks.base";
const BASE = `views:
  - name: Open
    type: table
  - name: Gallery
    type: cards
  - name: Board
    type: kanban
`;
const OPEN = { name: "Open", type: "table" };
const GALLERY = { name: "Gallery", type: "cards" };
const BOARD = { name: "Board", type: "kanban" };
const NOTICE = "views[2]: view type kanban is outside the subset";
const TABLE: QueryResult = {
  view: OPEN,
  views: [OPEN, GALLERY, BOARD],
  columns: [{ key: "file.name", displayName: "Name" }],
  rows: [
    { path: "Projects/Pear.md", title: "Pear", kind: "note", values: ["Pear.md"] },
    { path: "Projects/Apple.md", title: "Apple", kind: "note", values: ["Apple.md"] },
  ],
  total: 2,
  unshown: [],
};
const CARDS: QueryResult = { ...TABLE, view: GALLERY };
const UNSUPPORTED: QueryResult = { ...TABLE, view: BOARD, notice: NOTICE, columns: [], rows: [], total: 0 };
const WRITE_METHODS = new Set([
  "note.create",
  "note.write",
  "note.move",
  "note.delete",
  "note.revert",
  "note.upload",
  "note.appendDaily",
  "note.mkdir",
  "note.moveFolder",
  "note.deleteFolder",
  "vault.configure",
]);

function queryResult(p: NoteQueryParams): QueryResult {
  switch (p.view) {
    case undefined:
    case "Open":
      return TABLE;
    case "Gallery":
      return CARDS;
    case "Board":
      return UNSUPPORTED;
    default:
      throw new Error(`Unexpected view: ${p.view}`);
  }
}

async function start(query: NonNullable<MockOptions["query"]> = queryResult) {
  const mock = new MockTransport(mockVaults(), {
    files: { 3: { [BASE_PATH]: BASE, "Projects/Pear.md": "Pear\n", "Projects/Apple.md": "Apple\n" } },
    query,
  });
  render(<App connect={async () => mock} />);
  await screen.findByRole("main", { name: "Workspace" });
  fireEvent.click(await findFileRow(BASE_PATH));
  return { mock, base: within(await screen.findByTestId("base-view")) };
}

const tabs = () =>
  within(screen.getAllByRole("tablist", { name: "Tabs" })[0] as HTMLElement)
    .getAllByRole("tab")
    .map((tab) => tab.getAttribute("aria-label"));

const queryCalls = (mock: MockTransport) => mock.calls.filter(({ method }) => method === "note.query");

describe("base views in the workspace", () => {
  it("opens a base from the Files pane with the default rows and view choices", async () => {
    const { base } = await start();
    const table = await base.findByRole("table", { name: "Open" });
    expect([...table.querySelectorAll("tbody td")].map((el) => el.textContent)).toEqual(["Pear.md", "Apple.md"]);
    const select = base.getByRole<HTMLSelectElement>("combobox", { name: "View" });
    expect([...select.options].map((option) => option.textContent)).toEqual(["Open", "Gallery", "Board (kanban)"]);
    expect(select.value).toBe("0");
  });

  it("switches to cards in row order and to the unsupported-view notice", async () => {
    const { base } = await start();
    const select = await base.findByRole("combobox", { name: "View" });
    fireEvent.change(select, { target: { value: "1" } });
    const cards = await base.findByRole("list", { name: "Gallery" });
    expect(
      within(cards)
        .getAllByRole("listitem")
        .map((el) => within(el).getByRole("button").textContent),
    ).toEqual(["Pear", "Apple"]);
    fireEvent.change(select, { target: { value: "2" } });
    expect((await base.findByRole("status")).textContent).toBe(`This view cannot be shown: ${NOTICE}`);
    expect(base.queryByRole("table")).toBeNull();
    expect(base.queryByRole("list")).toBeNull();
    expect(base.queryByText("0 results")).toBeNull();
  });

  it("opens a result note in a new tab on Ctrl+click", async () => {
    const { base } = await start();
    fireEvent.click(await base.findByRole("button", { name: "Pear.md" }), { ctrlKey: true });
    await waitFor(() => expect(tabs()).toEqual(["Tasks.base", "Pear"]));
  });

  it("queries each selected view by path without writing or changing the base", async () => {
    const { mock, base } = await start();
    const select = await base.findByRole("combobox", { name: "View" });
    fireEvent.change(select, { target: { value: "1" } });
    await base.findByRole("list", { name: "Gallery" });
    fireEvent.change(select, { target: { value: "2" } });
    await base.findByRole("status");

    expect(mock.calls.filter(({ method }) => WRITE_METHODS.has(method))).toEqual([]);
    const params = queryCalls(mock).map(({ params }) => params as NoteQueryParams);
    expect(params.map(({ view }) => view)).toEqual([undefined, "Gallery", "Board"]);
    for (const p of params) {
      expect(p.path).toBe(BASE_PATH);
      expect(p).not.toHaveProperty("source");
    }
    expect(mock.vault(3).text(BASE_PATH)).toBe(BASE);
  });

  it("selects the first matching view after notesd answers a duplicate name", async () => {
    const first = { name: "A", type: "table" };
    const duplicate = { name: "A", type: "cards" };
    const { mock, base } = await start(() => ({ ...TABLE, view: first, views: [first, GALLERY, duplicate] }));
    const select = await base.findByRole<HTMLSelectElement>("combobox", { name: "View" });
    expect(select.value).toBe("0");
    fireEvent.change(select, { target: { value: "2" } });
    expect(select.value).toBe("2");
    expect(base.getByText("Loading…")).toBeTruthy();
    await base.findByRole("table", { name: "A" });
    expect(select.value).toBe("0");
    expect(queryCalls(mock)[1]?.params).toEqual({ vaultId: 3, path: BASE_PATH, view: "A" });
  });
});
