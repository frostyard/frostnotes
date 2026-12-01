// A base tab loads the selected view with note.query and shows the result
// or error without editing the base (docs/design/app.md#base-views).
import { useEffect, useState } from "react";
import { useClient } from "../data/session";
import { BaseResult } from "../features/bases/BaseResult";
import { ViewSwitcher } from "../features/bases/ViewSwitcher";
import type { QueryResult } from "../rpc/gen/api";
import { type OpenWhere, whereFor } from "../workspace/ops";

type QueryStatus = { type: "loading" } | { type: "ready" } | { type: "error"; message: string };

/** BaseView queries and shows the views of a vault's base file. */
export function BaseView(props: { vaultId: number; path: string; onOpen: (path: string, where: OpenWhere) => void }) {
  const { vaultId, path, onOpen } = props;
  const client = useClient();
  const [selection, setSelection] = useState<{ index: number; name: string } | null>(null);
  const [result, setResult] = useState<QueryResult | null>(null);
  const [status, setStatus] = useState<QueryStatus>({ type: "loading" });

  useEffect(() => {
    let stale = false;
    setStatus({ type: "loading" });
    client.note.query(selection === null ? { vaultId, path } : { vaultId, path, view: selection.name }).then(
      (answer) => {
        if (stale) return;
        setResult(answer);
        setStatus({ type: "ready" });
      },
      (err: unknown) => {
        if (stale) return;
        setStatus({ type: "error", message: err instanceof Error ? err.message : String(err) });
      },
    );
    return () => {
      stale = true;
    };
  }, [client, path, selection, vaultId]);

  const name = path.slice(path.lastIndexOf("/") + 1).replace(/\.base$/i, "");
  const evaluated = result ? result.views.findIndex((v) => v.name === result.view.name) : -1;
  const selected = (status.type !== "ready" ? selection?.index : undefined) ?? Math.max(0, evaluated);
  return (
    <section data-testid="base-view" aria-label={name} className="mx-auto max-w-[700px] space-y-4 p-4 text-primary">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-separator pb-2">
        <h2 className="break-words font-semibold">{name}</h2>
        {result !== null && (
          <ViewSwitcher
            views={result.views}
            selected={selected}
            onSelect={(index) => {
              const view = result.views[index];
              if (view === undefined) return;
              setStatus({ type: "loading" });
              setSelection({ index, name: view.name });
            }}
          />
        )}
      </header>
      {status.type === "loading" && <p className="text-secondary">Loading…</p>}
      {status.type === "error" && (
        <p role="alert" className="text-secondary">
          {status.message}
        </p>
      )}
      {status.type === "ready" && result !== null && (
        <BaseResult result={result} onOpen={(p, click) => onOpen(p, whereFor(click))} />
      )}
    </section>
  );
}
