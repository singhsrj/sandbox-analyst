"use client";

import { ArrowLeftIcon, DatabaseIcon, PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { restoreConnection, trashConnection } from "@/lib/api";
import { formatRelative } from "@/lib/format";
import type { ConnectionList, ConnectionPublic } from "@/lib/types";
import { ConnectionDetails, UsableBadge } from "./connection-details";
import { ConnectionForm } from "./connection-form";

export type SourcesView = { kind: "list" } | { kind: "add" } | { kind: "details"; id: string };

interface DataSourcesPanelProps {
  /** null while loading. */
  list: ConnectionList | null;
  listError: string | null;
  signedIn: boolean;
  canRunLive: boolean;
  view: SourcesView;
  onViewChange: (view: SourcesView) => void;
  onRequestSignIn: () => void;
  /** Ask for the access code (or sign-in when `reason` says the session expired). */
  onNeedAccess: (reason?: string) => void;
  /** Reload the list (and the conversations, which follow their source into the recycle bin). */
  onChanged: () => void;
  /** Start a new conversation about one saved database. */
  onAsk: (connectionId: string) => void;
  onClose: () => void;
}

const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** The person's own databases: add, check, edit, delete and restore them. Beside the chat. */
export function DataSourcesPanel(props: DataSourcesPanelProps) {
  const { list, view, onViewChange, onChanged } = props;
  const [error, setError] = useState<string | null>(null);

  async function trash(connection: ConnectionPublic) {
    const days = list?.trash_days ?? 7;
    const ok = window.confirm(
      `Delete "${connection.name}"? Its conversations are hidden too. You can restore it for ${days} days; after that it and its conversations are deleted for good.`,
    );
    if (!ok) return;
    setError(null);
    try {
      await trashConnection(connection.connection_id);
      onViewChange({ kind: "list" });
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete that data source.");
    }
  }

  async function restore(connection: ConnectionPublic) {
    setError(null);
    try {
      await restoreConnection(connection.connection_id);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not restore that data source.");
    }
  }

  const title = view.kind === "add" ? "Add a database" : view.kind === "details" ? "Data source" : "Data sources";
  return (
    <section aria-labelledby="sources-title" className="flex h-full min-h-0 flex-col bg-background">
      <header className="flex items-start justify-between gap-3 border-b px-4 py-3">
        <div className="flex min-w-0 items-start gap-1">
          {view.kind !== "list" ? (
            <Button variant="ghost" size="icon-sm" onClick={() => onViewChange({ kind: "list" })} aria-label="Back to data sources">
              <ArrowLeftIcon />
            </Button>
          ) : null}
          <div className="min-w-0">
            <h2 id="sources-title" className="text-sm font-semibold">
              {title}
            </h2>
            <p className="truncate text-xs text-muted-foreground">Ask questions about your own Postgres database</p>
          </div>
        </div>
        <Button variant="ghost" size="icon-sm" onClick={props.onClose} aria-label="Close data sources">
          <XIcon />
        </Button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5">
        {error ? (
          <p role="alert" className="mb-4 text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <Body {...props} onTrash={(c) => void trash(c)} onRestore={(c) => void restore(c)} />
      </div>
    </section>
  );
}

function Body({
  list,
  listError,
  signedIn,
  canRunLive,
  view,
  onViewChange,
  onRequestSignIn,
  onNeedAccess,
  onChanged,
  onAsk,
  onTrash,
  onRestore,
}: DataSourcesPanelProps & { onTrash: (c: ConnectionPublic) => void; onRestore: (c: ConnectionPublic) => void }) {
  if (!signedIn)
    return (
      <p className="text-sm text-muted-foreground">
        <button onClick={onRequestSignIn} className="underline underline-offset-2">
          Sign in
        </button>{" "}
        to connect your own database. Until then, questions use the sample shop data.
      </p>
    );
  if (listError && !list)
    return (
      <p role="alert" className="text-sm text-destructive">
        {listError}
      </p>
    );
  if (!list)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Loading…
      </p>
    );
  if (!list.enabled)
    return (
      <p className="text-sm text-muted-foreground">
        Connecting your own database is not enabled on this server. Questions use the sample shop data.
      </p>
    );

  if (view.kind === "add")
    return (
      <ConnectionForm
        canRunLive={canRunLive}
        onNeedAccess={onNeedAccess}
        onCancel={() => onViewChange({ kind: "list" })}
        onSaved={(connection) => {
          onChanged();
          onViewChange({ kind: "details", id: connection.connection_id });
        }}
      />
    );
  if (view.kind === "details")
    return (
      <ConnectionDetails
        key={view.id}
        connectionId={view.id}
        canRunLive={canRunLive}
        onNeedAccess={onNeedAccess}
        onChanged={onChanged}
        onDelete={onTrash}
        onAsk={(connection) => onAsk(connection.connection_id)}
      />
    );

  const active = list.connections.filter((c) => !c.deleted_at);
  const trashed = list.connections.filter((c) => c.deleted_at);
  const full = list.max_connections !== undefined && active.length >= list.max_connections;
  return (
    <div className="grid gap-8">
      <div className="grid gap-3">
        {active.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No databases yet. Add one with a read-only user, then pick it when you start a new question.
          </p>
        ) : (
          <ul className="divide-y border-y" aria-label="Your databases">
            {active.map((c) => (
              <li key={c.connection_id}>
                <button
                  onClick={() => onViewChange({ kind: "details", id: c.connection_id })}
                  className="grid w-full gap-0.5 px-1 py-3 text-left hover:bg-muted/60"
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
                      <DatabaseIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <span className="truncate">{c.name}</span>
                    </span>
                    <UsableBadge usable={c.usable} />
                  </span>
                  <span className="truncate font-mono text-xs text-muted-foreground">
                    {c.host}/{c.database}/{c.schema}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {c.table_count} {c.table_count === 1 ? "table" : "tables"} · checked {formatRelative(c.checked_at)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div>
          <Button variant="outline" onClick={() => onViewChange({ kind: "add" })} disabled={full}>
            <PlusIcon aria-hidden="true" />
            Add a database
          </Button>
          {full ? (
            <p className="mt-2 text-xs text-muted-foreground">
              You can save up to {list.max_connections} databases. Delete one first.
            </p>
          ) : null}
        </div>
      </div>

      {trashed.length > 0 ? (
        <section className="grid gap-2" aria-labelledby="recycle-bin">
          <h3 id="recycle-bin" className="text-sm font-semibold">
            Recycle bin
          </h3>
          <p className="text-xs text-muted-foreground">
            Deleted databases and their conversations can be restored for {list.trash_days} days.
          </p>
          <ul className="divide-y border-y" aria-label="Deleted databases">
            {trashed.map((c) => (
              <li key={c.connection_id} className="flex items-center justify-between gap-3 px-1 py-3">
                <span className="grid min-w-0 gap-0.5">
                  <span className="truncate text-sm">{c.name}</span>
                  <span className="text-xs text-muted-foreground">
                    Deleted for good on {c.purge_at ? DATE.format(new Date(c.purge_at)) : "soon"}
                  </span>
                </span>
                <Button variant="outline" size="sm" onClick={() => onRestore(c)} aria-label={`Restore "${c.name}"`}>
                  Restore
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
