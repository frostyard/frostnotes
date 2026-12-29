<!-- readme-kind: app -->
<img src="packaging/icons/icon.svg" alt="Frostnotes icon" width="112" align="right">

# Frostnotes

[![CI](https://github.com/frostyard/frostnotes/actions/workflows/ci.yml/badge.svg)](https://github.com/frostyard/frostnotes/actions/workflows/ci.yml)

**Plain markdown notes on your own computer.**

Frostnotes is for people who keep notes as plain markdown files, in the
spirit of Obsidian. The notes stay in a folder you own, and you edit them
with any editor of Markdown files, Obsidian among them. A daemon, notesd,
indexes the folder, syncs it through a hub you host, and serves the notes
to a web app and to agents. On a desktop it has no window: the Flatpak
runs notesd in the background, and you set it up with `notesctl`.

**Status:** deprecated. Frostnotes was retired on December 28, 2026.
Nobody maintains it, and there will be no fixes, including security fixes.
This repository will be archived and remain readable. See
[Retired software](https://frostyard.org/retired/).

**Documentation:** [Frostnotes documentation](docs/README.md)

![A terminal that registers ~/Notes as a vault, joins a hub's vault, and shows notesd's status with notesctl](docs/images/notesctl-setup.png)

## What it does

- **Your files are the notes.** A note is a `.md` file with YAML
  frontmatter. notesd writes it byte for byte and keeps its own state out
  of the vault. [ADR-0003](docs/adr/0003-plain-markdown-files-are-the-source-of-truth.md)
- **notesd owns your vaults.** It watches the files, keeps a SQLite index
  (full text, links, backlinks, tags, properties), and never writes over
  an edit it has not seen. [Vault design](docs/design/vault.md)
- **Every write is a version.** Each write, an agent's included, is kept
  for 30 days: `notesctl versions PATH` lists them and `notesctl revert`
  undoes one. [Versions](docs/design/vault.md#versions)
- **Sync is built in.** Each device syncs with a self-hosted hub, the same
  notesd in a hub role, which keeps every revision and merges concurrent
  edits. No conflict copies. [Sync design](docs/design/sync.md)
- **Any editor on the desktop.** Obsidian, or any other editor of
  Markdown files, edits the vault folder; notesd sees its writes and syncs
  them. The Flatpak holds notesd and `notesctl` and no window, starts
  notesd at login, and `notesctl` registers folders, pairs the computer
  with a hub and shows sync. [The Flatpak](docs/design/app.md#the-flatpak)
- **The web app** is a React UI with a CodeMirror 6 editor, served by
  [lodge](https://github.com/frostyard/lodge), frostyard's tailnet-only
  web shell, with Obsidian's phone layout on a narrow screen.
  [notesd as a lodge app](docs/specs/lodge-app.md)
- **Agents** search, read and write notes through MCP: `notesctl mcp`
  locally, or lodge's `/mcp/notes` with a scoped token. [MCP tools](docs/specs/mcp.md)
- **Obsidian vaults open as they are:** wikilinks, embeds, tags, callouts
  and properties. [Markdown dialect](docs/specs/markdown.md)

## Install availability

The Frostyard Flatpak remote no longer offers new installs or updates for
Frostnotes. An installed copy stays installed; delisting does not remove your
notes. The published [Flatpak images](https://github.com/frostyard/frostnotes/pkgs/container/frostnotes)
and [.deb releases](https://github.com/frostyard/frostnotes/releases) are not
being removed. Snosi no longer offers or updates the `notesd` add-on.

## Remove

Before removing Frostnotes, verify and back up your vault folders, including
attachments, outside the app's data directory. If your only copy is on a Lodge
host, copy it off the host first. Your notes are plain Markdown files: open your
vault in Obsidian or open the files in any text editor. This does not restore sync.

For a user Flatpak, disable starting notesd at login, stop it, then uninstall
without `--delete-data`:

```sh
flatpak run --command=notesctl org.frostyard.Frostnotes background off
flatpak run --command=notesctl org.frostyard.Frostnotes shutdown
flatpak uninstall --user org.frostyard.Frostnotes
```

Uninstalling this way leaves your vault folders and app data, including local
version history, in place. For a server install, back up the vaults and `/var/lib/frostnotes` before
removing `frostyard-notesd` or the [Snosi add-on](https://github.com/frostyard/snosi/blob/main/docs/design/sysexts.md#retired-server-add-ons).

## Problem records

notesd writes its panics, and a few of its coded errors (a database that does not migrate, a write that does not reach the
disk, a failed merge, a lost watch event, a sync protocol fault), to the
local systemd journal. They send nothing over a network. A record holds the
app ID (`org.frostyard.Frostnotes`), its release version, the runtime
(Go), the part (`daemon`), the class (`panic` or `error`), the
error's code or the panic's frames or place in the source, and a message
that can name a note's path and stays on your machine. A development build
records nothing. Only chairlift can send a record off the machine, and only
with your consent
([ADR-0036](docs/adr/0036-notesd-and-the-app-record-problems-in-the-journal.md)).
To see them:

```sh
journalctl MESSAGE_ID=8915bdd215c84cbab0c31c05a1a33e7e
```

## Develop

```sh
mise install        # host: golangci-lint, svu and nfpm, pinned
make check          # host: generated files, vet, lint, unit tests
nsl create frostnotes --distro debian:13
nsl run -m frostnotes --root bash dev/nsl/provision.sh "$(id -un)"
make ci             # make verify, the race gate and the app checks (nsl)
```

[docs/development.md](docs/development.md) covers the requirements,
running notesd from source, and the app's dev loops. The architecture
starts at [docs/design/overview.md](docs/design/overview.md).

## Where to go next

- [AGENTS.md](AGENTS.md): the rules for agents and contributors.
- [docs/README.md](docs/README.md): the decisions, designs, specs and plans.
- [SECURITY.md](SECURITY.md): report a vulnerability privately.
- [LICENSE](LICENSE): MIT.
