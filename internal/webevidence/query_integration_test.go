//go:build integration

package webevidence_test

import (
	"encoding/json/v2"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	sdk "github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/frostyard/frostnotes/api"
	"github.com/frostyard/frostnotes/internal/mcpserver"
)

// TestIQueryNotesThroughLodge is plan 0010 Phase 2's Done when and
// ADR-0037's check 7, on loopback: a read-only token from lodgectl,
// pinned to vault 1, and a real MCP client on lodge's listener at
// /mcp/notes. query_notes with filters and with a .base file's view
// returns vault 1's rows, properties and total, never a matching note of
// vault 2, and a kanban view and a groupOrder view are each a tool error
// that names the view and its notice, with no files.
func TestIQueryNotesThroughLodge(t *testing.T) {
	w := startWorld(t)
	ctx := t.Context()
	const basePath = "Bases/Orchard.base"
	for _, file := range []struct{ path, content string }{
		{"Orchard/Quince.md", "---\nstatus: open\npriority: 2\ntags: [orchard]\n---\nBODY-quince\n"},
		{"Orchard/Pear.md", "---\nstatus: open\npriority: 3\ntags: [orchard]\n---\nBODY-pear\n"},
		{"Orchard/Medlar.md", "---\nstatus: done\npriority: 1\ntags: [orchard]\n---\nBODY-medlar\n"},
		{basePath, `filters: 'file.hasTag("orchard")'
views:
  - type: table
    name: Open
    filters: 'status == "open"'
    order: [file.name, status, priority]
    sort:
      - property: priority
        direction: DESC
  - type: kanban
    name: Board
  - type: table
    name: Grouped
    groupBy: {property: status, direction: ASC}
    groupOrder: [open]
`},
	} {
		if _, err := w.hub.C.Note().Create(ctx, &api.NoteCreateParams{VaultID: w.hub.Vault, Path: file.path, Content: file.content}); err != nil {
			t.Fatalf("create %s: %v", file.path, err)
		}
	}

	// Prove the second vault's fixture matches before checking its exclusion.
	dir := t.TempDir()
	const sorbPath = "Orchard/Sorb.md"
	file := filepath.Join(dir, filepath.FromSlash(sorbPath))
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte("---\nstatus: open\npriority: 9\ntags: [orchard]\n---\nBODY-sorb\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	second, err := w.hub.C.Vault().Add(ctx, &api.VaultAddParams{Path: dir})
	if err != nil {
		t.Fatal(err)
	}
	if second.ID == w.hub.Vault {
		t.Fatalf("the second vault has the same ID as the hub's vault: %d", second.ID)
	}
	src := "filters: 'file.hasTag(\"orchard\")'\n"
	eventually(t, 30*time.Second, sorbPath+" to match in the second vault", func() bool {
		res, err := w.hub.C.Note().Query(ctx, &api.NoteQueryParams{VaultID: second.ID, Source: &src})
		if err != nil {
			t.Fatalf("query vault %d: %v", second.ID, err)
		}
		return slices.ContainsFunc(res.Rows, func(row api.QueryRow) bool { return row.Path == sorbPath })
	})
	t.Logf("note.query matched %s in vault %d", sorbPath, second.ID)

	const tokenName = "orchard-reader"
	vaultID := strconv.FormatInt(w.hub.Vault, 10)
	scope := "vault=" + vaultID
	token := w.issueScope(t, tokenName, scope)
	t.Logf("lodgectl issued %s with read-only scope %s", tokenName, scope)

	client := sdk.NewClient(&sdk.Implementation{Name: "claude-code", Version: "evidence"}, nil)
	endpoint := w.url + "/mcp/notes"
	cs, err := client.Connect(ctx, &sdk.StreamableClientTransport{
		Endpoint:   endpoint,
		HTTPClient: &http.Client{Transport: &bearer{token: token, base: http.DefaultTransport}},
	}, nil)
	if err != nil {
		t.Fatalf("connecting through %s: %v\nlodge:\n%s", endpoint, err, w.log)
	}
	t.Cleanup(func() { _ = cs.Close() })

	tools, err := cs.ListTools(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, tool := range tools.Tools {
		names = append(names, tool.Name)
	}
	slices.Sort(names)
	t.Logf("tools/list: %v", names)
	if want := []string{"get_backlinks", "list_notes", "list_tasks", "query_notes", "read_note", "search_notes"}; tools.NextCursor != "" || !slices.Equal(names, want) {
		t.Fatalf("tools = %v (next cursor %q), want exactly %v", names, tools.NextCursor, want)
	}

	filters := map[string]any{
		"filters":    `file.hasTag("orchard") && status == "open"`,
		"properties": []string{"status", "priority"},
		"sort":       []map[string]any{{"property": "priority", "direction": "DESC"}},
	}
	limited := maps.Clone(filters)
	limited["limit"] = 1
	openPaths := []string{"Orchard/Pear.md", "Orchard/Quince.md"}
	openProperties := map[string]map[string]any{
		"Orchard/Pear.md":   {"status": "open", "priority": float64(3)},
		"Orchard/Quince.md": {"status": "open", "priority": float64(2)},
	}
	for _, tc := range []struct {
		name           string
		args           map[string]any
		paths          []string
		total          int
		withProperties bool
		compareSorted  bool
	}{
		{"filters", filters, openPaths, 2, true, false},
		{"filters with limit", limited, openPaths[:1], 2, true, false},
		{"path with Open view", map[string]any{"path": basePath, "view": "Open", "properties": []string{"status", "priority"}}, openPaths, 2, true, false},
		{"filters without properties", map[string]any{"filters": `file.hasTag("orchard")`}, []string{"Orchard/Medlar.md", "Orchard/Pear.md", "Orchard/Quince.md"}, 3, false, true},
	} {
		res, text := toolCall(t, cs, "query_notes", tc.args)
		if res.IsError {
			t.Fatalf("query_notes %s: %s", tc.name, text)
		}
		var out struct {
			Files []struct {
				Path       string         `json:"path"`
				Title      string         `json:"title"`
				URL        string         `json:"url"`
				Properties map[string]any `json:"properties"`
				Writable   *bool          `json:"writable"`
			} `json:"files"`
			Total  int    `json:"total"`
			Notice string `json:"notice"`
		}
		if err := json.Unmarshal([]byte(text), &out); err != nil {
			t.Fatalf("query_notes %s: decode %q: %v", tc.name, text, err)
		}
		paths := make([]string, 0, len(out.Files))
		for _, file := range out.Files {
			paths = append(paths, file.Path)
			if want := "/notes/" + vaultID + "/" + file.Path; file.URL != want {
				t.Errorf("query_notes %s: %s URL = %q, want %q", tc.name, file.Path, file.URL, want)
			}
			if file.Writable != nil {
				t.Errorf("query_notes %s: %s has writable set", tc.name, file.Path)
			}
			want := map[string]any{}
			if tc.withProperties {
				want = openProperties[file.Path]
			}
			if file.Properties == nil || !maps.Equal(file.Properties, want) {
				t.Errorf("query_notes %s: %s properties = %#v, want %#v", tc.name, file.Path, file.Properties, want)
			}
		}
		t.Logf("query_notes %s: paths %v, total %d", tc.name, paths, out.Total)
		if tc.compareSorted {
			slices.Sort(paths)
		}
		if !slices.Equal(paths, tc.paths) || out.Total != tc.total || out.Notice != mcpserver.Notice {
			t.Errorf("query_notes %s = %s, want paths %v, total %d and Notice", tc.name, text, tc.paths, tc.total)
		}
		for _, forbidden := range []string{`"writable"`, `"content"`, "BODY-", "Sorb"} {
			if strings.Contains(text, forbidden) {
				t.Errorf("query_notes %s: unexpected %q in %s", tc.name, forbidden, text)
			}
		}
	}

	for _, tc := range []struct{ view, notice string }{
		{"Board", "views[1]: view type kanban is outside the subset"},
		{"Grouped", "views[2]: groupOrder is outside the subset"},
	} {
		res, text := toolCall(t, cs, "query_notes", map[string]any{"path": basePath, "view": tc.view})
		t.Logf("query_notes %s: isError %v, text %q", tc.view, res.IsError, text)
		if !res.IsError || res.StructuredContent != nil || strings.Contains(text, `"files"`) || !strings.Contains(text, `view "`+tc.view+`"`) || !strings.Contains(text, tc.notice) {
			t.Errorf("unsupported view %s = %+v, %s; want a tool error with %q and no files", tc.view, res, text, tc.notice)
		}
	}
}
