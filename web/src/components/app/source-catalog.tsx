"use client";

import { useState } from "react";
import { formatCount } from "@/lib/format";
import type { CatalogTable, ConnectionCatalog } from "@/lib/types";
import { cn } from "@/lib/utils";
import { SkippedNote } from "./connection-report";

/** The tables and columns of a saved database that the analyst can query. */
export function SourceCatalog({ catalog }: { catalog: ConnectionCatalog }) {
  const tables = catalog.tables ?? [];
  const [selected, setSelected] = useState<string | null>(null);
  const table = tables.find((t) => t.name === selected) ?? tables[0];

  if (tables.length === 0)
    return (
      <p className="text-sm text-muted-foreground">
        No tables the analyst can read. Grant the user SELECT on the tables, then run the check again.
      </p>
    );
  return (
    <div className="grid gap-3">
      <div role="group" aria-label="Choose a table" className="flex flex-wrap gap-1.5">
        {tables.map((t) => (
          <button
            key={t.name}
            aria-pressed={t.name === table.name}
            onClick={() => setSelected(t.name)}
            className={cn(
              "rounded-sm border px-2 py-1 font-mono text-xs",
              t.name === table.name
                ? "border-foreground bg-foreground text-background"
                : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
          >
            {t.name}
          </button>
        ))}
      </div>
      <TableDetails table={table} />
      {catalog.skipped && catalog.skipped.length > 0 ? <SkippedNote names={catalog.skipped} /> : null}
    </div>
  );
}

function TableDetails({ table }: { table: CatalogTable }) {
  const rows = table.approx_rows >= 0 ? `about ${formatCount(table.approx_rows)} rows` : "row count unknown";
  return (
    <div className="grid min-w-0 gap-2">
      <p className="text-xs text-muted-foreground">
        {table.kind} · {rows}
        {table.description ? ` · ${table.description}` : ""}
      </p>
      <div className="overflow-x-auto rounded-sm border">
        <table className="w-full text-sm" aria-label={`Columns of ${table.name}`}>
          <thead className="bg-muted/60 text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-2 py-1.5 font-medium">Column</th>
              <th scope="col" className="px-2 py-1.5 font-medium">Type</th>
              <th scope="col" className="px-2 py-1.5 font-medium">Note</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {table.columns.map(([name, type, nullable, note]) => (
              <tr key={name}>
                <td className="px-2 py-1.5 font-mono text-xs">{name}</td>
                <td className="px-2 py-1.5 font-mono text-xs text-muted-foreground">
                  {type}
                  {nullable ? "" : " not null"}
                </td>
                <td className="px-2 py-1.5 text-xs text-muted-foreground">{note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {table.keys.length > 0 ? (
        <ul className="grid gap-0.5 font-mono text-xs text-muted-foreground" aria-label="Keys">
          {table.keys.map((key) => (
            <li key={key} className="wrap-code">
              {key}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
