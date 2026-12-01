// A base's view picker lists every declared view in order, including
// unsupported types (docs/design/app.md#base-views).
import type { QueryView } from "../../rpc/gen/api";

/** ViewSwitcher shows the current view and reports choices by index. */
export function ViewSwitcher(props: { views: QueryView[]; selected: number; onSelect: (index: number) => void }) {
  const { views, selected, onSelect } = props;
  if (views.length === 0) return null;
  return (
    <select
      aria-label="View"
      value={selected}
      onChange={(e) => onSelect(Number(e.currentTarget.value))}
      className="min-w-0 max-w-full rounded-md border border-separator bg-code px-2 py-1 text-sidebar-row text-primary"
    >
      {views.map(({ name, type }, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the index identifies the option even when names repeat.
        <option key={index} value={index}>
          {name || "Untitled view"}
          {type !== "table" && type !== "cards" ? ` (${type})` : ""}
        </option>
      ))}
    </select>
  );
}
