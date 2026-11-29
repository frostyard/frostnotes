// Package webevidence records M4's exit evidence 1 on loopback
// (docs/plans/0006-m4-notes-inside-lodge.md, make m4-evidence): notes' web
// build inside lodge's development build, driven in Firefox ESR through
// geckodriver with plain WebDriver calls at a desktop size and at
// 390 × 844.
// It also records plan 0007's Phase 4 (make porter-evidence): an MCP
// client with tokens of Porter's scope, through lodge's listener and its
// agent socket. And it records plan 0010's Phase 2
// (TestIQueryNotesThroughLodge): query_notes through lodge's /mcp/notes
// with a read-only token pinned to 1 vault.
package webevidence
