// A base result is a table, a list of cards, or a notice. It shows query
// values as text and makes rows open their files (docs/design/app.md#base-views).
import { Fragment } from "react";
import type { QueryResult, QueryRow } from "../../rpc/gen/api";

/** formatValue turns a query value into plain text. */
export function formatValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(formatValue).join(", ");
  return JSON.stringify(value);
}

export interface RowClick {
  ctrlKey: boolean;
  altKey: boolean;
  button: number;
}

export interface BaseResultProps {
  result: QueryResult;
  onOpen: (path: string, click: RowClick) => void;
}

const linkKeys: ReadonlySet<string> = new Set(["file.name", "file.basename", "file.path", "file.file"]);

function RowLink(props: { row: QueryRow; text: string; onOpen: BaseResultProps["onOpen"] }) {
  const { row, text, onOpen } = props;
  return (
    <button
      type="button"
      className="text-left text-accent hover:underline"
      data-path={row.path}
      onClick={(e) => onOpen(row.path, { ctrlKey: e.ctrlKey, altKey: e.altKey, button: e.button })}
      onAuxClick={(e) => {
        if (e.button === 1) onOpen(row.path, { ctrlKey: e.ctrlKey, altKey: e.altKey, button: e.button });
      }}
    >
      {text || row.title}
    </button>
  );
}

function rowGroups({ rows, groups }: QueryResult) {
  if (groups === undefined) return [{ key: "all", heading: null, rows }];
  let offset = 0;
  return groups.map(({ value, count }) => {
    const start = offset;
    offset += count;
    return {
      key: rows[start]?.path ?? JSON.stringify(value),
      heading: value === null ? "No value" : formatValue(value),
      rows: rows.slice(start, offset),
    };
  });
}

/** BaseResult shows the rows or notice of an evaluated view. */
export function BaseResult(props: BaseResultProps) {
  const { result, onOpen } = props;
  if (result.notice !== undefined) {
    return (
      <p role="status" className="text-secondary">
        This view cannot be shown: {result.notice}
      </p>
    );
  }

  const label = result.view.name || "Base view";
  const columns = result.columns.map((column, index) => ({ ...column, index, id: `${index}:${column.key}` }));
  const groups = rowGroups(result);
  const fileColumn = !columns.some((column) => linkKeys.has(column.key));
  const cellClass = "border-b border-separator px-3 py-2 text-left align-top";
  return (
    <>
      {result.view.type === "cards" ? (
        groups.map(({ key, heading, rows }) => (
          <Fragment key={key}>
            {heading !== null && <h3 className="mt-4 mb-2 font-semibold">{heading}</h3>}
            <ul aria-label={label} className="grid gap-2 sm:grid-cols-2">
              {rows.map((row) => (
                <li key={row.path} className="min-w-0 break-words rounded-md border border-separator p-3">
                  <RowLink row={row} text={row.title} onOpen={onOpen} />
                  {columns.map(({ id, displayName, index }) => (
                    <div key={id} className="text-secondary">
                      {displayName}: {formatValue(row.values[index])}
                    </div>
                  ))}
                </li>
              ))}
            </ul>
          </Fragment>
        ))
      ) : (
        <div className="overflow-x-auto">
          <table aria-label={label} className="min-w-full border-collapse">
            <thead>
              <tr>
                {fileColumn && (
                  <th scope="col" className={cellClass}>
                    File
                  </th>
                )}
                {columns.map(({ id, displayName }) => (
                  <th key={id} scope="col" className={cellClass}>
                    {displayName}
                  </th>
                ))}
              </tr>
            </thead>
            {groups.map(({ key, heading, rows }) => (
              <tbody key={key}>
                {heading !== null && (
                  <tr>
                    <th
                      scope="rowgroup"
                      colSpan={columns.length + (fileColumn ? 1 : 0)}
                      className={`${cellClass} bg-code`}
                    >
                      {heading}
                    </th>
                  </tr>
                )}
                {rows.map((row) => (
                  <tr key={row.path}>
                    {fileColumn && (
                      <td className={cellClass}>
                        <RowLink row={row} text={row.title} onOpen={onOpen} />
                      </td>
                    )}
                    {columns.map(({ id, key, index }) => {
                      const text = formatValue(row.values[index]);
                      return (
                        <td key={id} className={cellClass}>
                          {linkKeys.has(key) ? <RowLink row={row} text={text} onOpen={onOpen} /> : text}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      )}
      <p className="mt-3 text-secondary">
        {result.rows.length < result.total ? `${result.rows.length} of ` : ""}
        {result.total === 1 && result.rows.length === 1 ? "1 result" : `${result.total} results`}
      </p>
      {result.unshown.length > 0 && <p className="text-secondary">Not shown: {result.unshown.join(", ")}</p>}
    </>
  );
}
