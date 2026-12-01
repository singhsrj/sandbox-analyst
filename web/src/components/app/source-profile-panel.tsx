"use client";

import { XIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { getConnection } from "@/lib/api";
import type { ConnectionCatalog, ConnectionPublic } from "@/lib/types";
import { SourceCatalog } from "./source-catalog";

type Loaded =
  | { id: string; connection: ConnectionPublic; catalog: ConnectionCatalog }
  | { id: string; error: string };

/**
 * The "Data profile" slot when the conversation asks about the person's own database. There is no
 * statistical profile for those yet, so it lists the tables the analyst can query.
 */
export function SourceProfilePanel({
  connectionId,
  onClose,
  chooser,
}: {
  connectionId: string;
  onClose: () => void;
  /** Shown under the header: switch to the sample or another database. */
  chooser?: React.ReactNode;
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    let cancelled = false;
    getConnection(connectionId)
      .then((data) => {
        if (!cancelled) setLoaded({ id: connectionId, ...data });
      })
      .catch((err: unknown) => {
        if (!cancelled)
          setLoaded({ id: connectionId, error: err instanceof Error ? err.message : "Could not load the tables." });
      });
    return () => {
      cancelled = true;
    };
  }, [connectionId]);

  const current = loaded?.id === connectionId ? loaded : null;
  const data = current && "connection" in current ? current : null;
  return (
    <section aria-labelledby="profile-title" className="flex h-full min-h-0 flex-col bg-background">
      <header className="flex items-start justify-between gap-3 border-b px-4 py-3">
        <div className="min-w-0">
          <h2 id="profile-title" className="text-sm font-semibold">
            Data profile
          </h2>
          <p className="truncate text-xs text-muted-foreground">
            {data
              ? `${data.connection.name} · ${data.connection.table_count} tables`
              : "The tables of the database you are asking about"}
          </p>
        </div>
        <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close data profile">
          <XIcon />
        </Button>
      </header>
      {chooser}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5">
        {!current ? (
          <p role="status" className="text-sm text-muted-foreground">
            Loading…
          </p>
        ) : "error" in current ? (
          <p role="alert" className="text-sm text-destructive">
            {current.error}
          </p>
        ) : (
          <div className="grid gap-4">
            <p className="text-sm text-muted-foreground">
              Statistics for your own databases are coming soon. These are the tables the analyst can query.
            </p>
            <SourceCatalog catalog={current.catalog} />
          </div>
        )}
      </div>
    </section>
  );
}
