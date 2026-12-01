# Plan: M5, queries

This plan builds the query half of
[roadmap M5, Graph and queries](0002-roadmap.md):
[ADR-0037](../adr/0037-queries-are-obsidian-bases-compiled-to-sql.md)'s
subset of Obsidian Bases, which notesd compiles to SQL over its index. Its
contract is [specs/bases.md](../specs/bases.md); where it fits is
[design/vault.md — Queries](../design/vault.md#queries). M5's done-when for
queries is that the user's Dataview dashboards are rebuilt as `.base`
files and render in Lodge's React app. [ADR-0050](../adr/0050-frostnotes-has-no-desktop-window.md)
removes the Frostnotes desktop window; Obsidian is a comparison tool,
not another Frostnotes UI target. The graph half of M5 (the graph API
and the renderer choice) is not in this plan.

Work is split per
[ADR-0010](../adr/0010-claude-plans-and-codex-runs-task-cards.md): the
planner owns the compiler and its contract. No cards.

Status (2026-11-30):
- ADR-0037 was accepted on 2026-11-16.
- Phase 1 is done: frostnotes#245 merged on 2026-11-16.
- Phase 2 is done: [#247](https://github.com/frostyard/frostnotes/pull/247)
  merged on 2026-11-17 with MCP handler and Lodge socket tests, and the
  run through Lodge's `/mcp/notes` was recorded on 2026-11-28
  ([Phase 2's record](#phase-2s-record)).
- Phase 3 is open. Its step 1, a `.base` file's view in the React app,
  is built with Vitest tests over the mock
  ([Phase 3's record](#phase-3s-record)); no browser run through Lodge
  is recorded.
- Phase 4 is open; no dashboard acceptance evidence is recorded.

## Phase 1 — `note.query` and `notesctl query` (1 PR)

- The method `note.query` in `schema/rpc/note.yaml`, additive in protocol
  1 ([specs/rpc-api.md](../specs/rpc-api.md), generated), and its
  contract in [specs/bases.md](../specs/bases.md).
- `internal/query`: the YAML parser, the subset check, the statement
  parser and the compiler to SQL; `store.DB` runs it; the engine serves
  it ([design/vault.md — Queries](../design/vault.md#queries)).
- `notesctl query PATH [--view NAME] [--json]`.
- Tests: a fixture vault and its expected rows for each statement form
  (check 2), a fuzz test that no base text reaches SQL text (check 4), a
  refusal test for each feature outside the subset, with the ignored
  keys, unshown columns and view notices (check 5), a benchmark (check
  6), and each operator, `!` and `not` on a missing value, a value that
  does not convert and an attachment row (check 10).
- No UI, no MCP tool and no graph.
- **Done when:** `notesctl query` prints the rows of a `.base` file from
  the fixture vault, and `make ci` passes with the tests above.

## Phase 2 — `query_notes` for agents

- `query_notes` is a read tool over `note.query`. Use the
  [MCP query contract](../specs/mcp.md#queries) and the
  [Lodge MCP route](../specs/mcp.md#through-lodge).
- **Done when:** record an MCP run through a scratch Lodge's `/mcp/notes`
  using a read-only token pinned to a generated vault. Both `path` and
  `filters` calls return the expected rows, properties and count. A
  matching fixture in a second vault does not appear in the results.
  The kanban and `groupOrder` views each return a tool error naming the
  view and the notice, with no `files` payload (check 7). The run must
  use Lodge's route, not call notesd's socket directly.

### Phase 2's record

`TestIQueryNotesThroughLodge` in `internal/webevidence` is the run. It
was run on 2026-11-28 in the nsl machine `frostnotes`, against lodge's
development build at `e76a17c57766bad3797b8d78708591d88c5e7777`
(`LODGE_E2E_REF`) and notes at `8c0b986` with the test added. To run it
again:

```
make lodge-app lodge-e2e
nsl run -m frostnotes sh -lc 'M4_EVIDENCE_DIR=$PWD/build/m4-evidence \
  LODGE_E2E=$PWD/build/lodge-e2e NOTES_WEB=$PWD/build/lodge/apps/notes \
  go test -tags integration -count=1 -timeout 20m -v \
  -run "^TestIQueryNotes" ./internal/webevidence'
```

`make m4-evidence` runs it too (`-run "^TestI"`). What the run showed
(`PASS`):

- The generated vault 1 holds 3 notes tagged `orchard` (2 with `status:
  open`) and `Bases/Orchard.base`. Vault 2 holds `Orchard/Sorb.md`, also
  tagged `orchard` with `status: open`; `note.query` on vault 2 matched it
  before the MCP calls.
- `lodgectl` issued `orchard-reader` with the scope `vault=1`. The MCP
  client used lodge's listener at `/mcp/notes`, never notesd's socket.
  `tools/list` gave exactly the 6 read tools.
- `filters` (the tag and `status == "open"`, sorted by `priority`
  descending, with `properties` `status` and `priority`): `Orchard/Pear.md`
  (priority 3) and `Orchard/Quince.md` (priority 2), total 2. With
  `limit` 1: `Orchard/Pear.md`, total 2. `path` with the view `Open`: the
  same 2 rows, properties and total. `filters` on the tag alone: 3 rows,
  total 3, each `properties` `{}`. Each row's `url` is `/notes/1/<path>`,
  `notice` is the read tools' sentence, no row has `writable`, and no
  result holds a note's body or `Sorb`.
- The view `Board`: a tool error, `view "Board": views[1]: view type
  kanban is outside the subset`. The view `Grouped`: a tool error,
  `view "Grouped": views[2]: groupOrder is outside the subset`. Neither
  has structured content or `files`.
- Revert checks, each a local change that was not kept: with no notice
  error in `query_notes`, both views returned no tool error but `files`
  `[]` and `total` 0, and the test failed; with the session's vault moved
  to vault 2, the `filters` rows were vault 2's `Orchard/Sorb.md`, and the
  test failed; with the write tools
  offered under the read scope, `tools/list` named `create_note` and
  `edit_note` and the test failed.

## Phase 3 — Base views in Lodge's React app

- Use `note.query` from the [Bases spec](../specs/bases.md#notequery) in
  React at `/app/notes/`. Follow the [reading view](../design/app.md#reading-view)
  and [CodeMirror live preview](../design/app.md#live-preview) designs.
- **Done when:** `make ui-check` passes and a browser run through a
  scratch Lodge records the following against a generated fixture:
  1. Opening a `.base` file shows its default view. `![[File.base]]`,
     `![[File.base#View]]` and a `base` fenced block show the expected
     view in reading view and live preview. Exercise both table and
     cards, and compare the displayed rows and ordering with the
     fixture's expected results.
  2. An edit to a matching note changes a result row after a `note.*`
     event, without reloading the page. An unsupported view shows its
     notice rather than an empty result.
  3. HTML-like values display as text, with no script execution
     (check 8). The `.base` file's bytes are unchanged after opening,
     rendering and refreshing its views (check 9).

### Phase 3's record

Step 1 (2026-11-30): opening a `.base` file shows its view
([design/app.md — Base views](../design/app.md#base-views)). `BaseView`
calls `note.query` by path, first for the default view, then for the view
the switcher picks; `features/bases/` draws a table or cards, groups, the
count and the unshown columns, and a view outside the subset shows its
notice. Rows link to their files.

The tests run in Vitest over `MockTransport`, whose new `query` option
scripts `note.query`'s answer; the mock evaluates no base:

- `features/bases/BaseResult.test.tsx`: a table and a cards result keep the
  result's row order (a fixture not in alphabetical order); a notice
  result shows `This view cannot be shown: …` and no table, list or
  `0 results`; groups, the count, unshown columns, and the links.
  HTML-like titles, values, display names, group values and notices show
  as text: no `img`, `script` or other element is made, and the script
  does not run (check 8, in part).
- `app/bases.test.tsx`: from the Files pane through the App, the default
  view's rows in order, the switcher's 3 views, cards, the notice, a
  row's link, a repeated view name, an error for the default view and
  for a picked view, and an older answer that comes after a newer one.
  After opening and switching through every view, every call the mock
  saw is a read (`note.query`, and `note.search` and `note.backlinks`
  from the side panes; no `note.read`), every `note.query` named the
  file's `path` and no `source`, and the mock's bytes of the `.base`
  file equal the fixture (check 9, in part).
- Revert checks, each a local change that was not kept: with a table
  cell drawn by `dangerouslySetInnerHTML`, the HTML test and the table
  test failed; with a `note.mkdir` call in `BaseView`, the write test
  failed. The coder reported a break for each of the other tests, and
  each failed.

Not in step 1: the browser run through a scratch Lodge against a
generated fixture, embeds (`![[File.base]]`, `![[File.base#View]]`), `base`
code blocks, live preview, a refresh on `note.*` events, and a cards
view's image. Check 8 is in part because values never pass through the
reading view's sanitizer: they are React text, which makes no element.
Check 9 is in part because a refresh does not exist yet and the run
through notesd is not recorded.

## Phase 4 — The user's dashboards in Lodge

- Inventory the user's Dataview dashboards and map each to a `.base`
  file in the supported subset or name its gap (check 1). Use made-up
  names and data in every committed fixture; keep the real vault and
  its inventory out of the repository.
- Open the generated fixtures in Obsidian and record its rows for
  comparison with Frostnotes (check 3). If Obsidian differs on a
  `choice` in the [Bases spec](../specs/bases.md), update the spec, code
  and fixtures together.
- **Done when:** the private inventory has an outcome for every dashboard.
  For each rebuilt dashboard, record the `.base` view opened in Lodge's
  React app, its expected and observed rows, and any discrepancy. Record
  the Obsidian version and the fixture comparison, including the outcome
  of each `choice`. Every dashboard either renders its expected results
  in Lodge or has a named gap with explicit user acceptance. Keep only
  generated evidence and a redacted outcome summary in the repository.

## ADR-0037's checks

| Check | Phase | State |
| --- | --- | --- |
| 1. Inventory the dashboards | 4 | open |
| 2. Golden fixtures | 1 | built |
| 3. Obsidian's rows for the fixture vault | 4 | open: every `choice` in the spec waits on it |
| 4. Fuzz: no base text in SQL text | 1 | built |
| 5. Refusals, ignored keys, unshown columns, notices | 1 | built |
| 6. Benchmark | 1 | built; budget below |
| 7. `query_notes` under a read scope, notices as tool errors | 2 | done: handler and Lodge socket tests in `internal/mcpserver`, and the run through Lodge's `/mcp/notes` on 2026-11-28 ([Phase 2's record](#phase-2s-record)) |
| 8. Rendering through the sanitizer | 3 | in part: a `.base` file's view renders values as React text, never HTML (step 1, [Phase 3's record](#phase-3s-record)); embeds and the browser run are open |
| 9. No rewrite of a `.base` file | 3 | in part: opening and switching a `.base` file's views sends no write method and keeps its bytes, over the mock (step 1); a refresh and the run through notesd are open |
| 10. Operators on missing, unconvertible and attachment values | 1 | built |

Benchmark budget (check 6): `BenchmarkQuery` in `internal/query` runs a
filter with a sort, a group and a text search over a generated vault of
1,000 notes. Budget: 50 ms for each query on a developer machine.
Measured on 2026-11-16 on the team's VM (20 runs each): filter and sort
5.0 ms, group 11.1 ms, text search 13.9 ms. The benchmark is not a CI
gate; run it after a change to the compiler or the store's query.

## Open questions

- **Choices against Obsidian:** the spec's `choice` rules (empty `and`,
  `or` and `not`; text order; lists against scalars; `file.tags` without
  `#`; the root folder's text; the type order in a sort) wait for
  Obsidian's answers in Phase 4.

## References

- Implements: [specs/bases.md](../specs/bases.md),
  [design/vault.md — Queries](../design/vault.md#queries),
  [specs/rpc-api.md](../specs/rpc-api.md),
  [specs/mcp.md](../specs/mcp.md#queries),
  [design/app.md — In a browser](../design/app.md#in-a-browser)
- Decisions: [ADR-0050](../adr/0050-frostnotes-has-no-desktop-window.md),
  [ADR-0037](../adr/0037-queries-are-obsidian-bases-compiled-to-sql.md),
  [ADR-0012](../adr/0012-agents-reach-notes-through-mcp.md),
  [ADR-0007](../adr/0007-edit-in-codemirror-6-with-live-preview.md)
- Roadmap: [plan 0002 — M5](0002-roadmap.md)
