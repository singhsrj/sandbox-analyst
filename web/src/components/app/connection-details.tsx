"use client";

import { MessageSquarePlusIcon } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  ApiError,
  AuthRequiredError,
  getConnection,
  refreshConnection,
  updateConnection,
} from "@/lib/api";
import { formatRelative } from "@/lib/format";
import type { ConnectionCatalog, ConnectionPublic, TestReport } from "@/lib/types";
import { CheckList, ConnectionReport } from "./connection-report";
import { SourceCatalog } from "./source-catalog";

interface ConnectionDetailsProps {
  connectionId: string;
  canRunLive: boolean;
  onNeedAccess: (reason?: string) => void;
  /** Something about it changed (name, checks, table count): reload the list. */
  onChanged: () => void;
  onDelete: (connection: ConnectionPublic) => void;
  /** Start a new conversation that asks about this database. */
  onAsk?: (connection: ConnectionPublic) => void;
}

type Loaded = { connection: ConnectionPublic; catalog: ConnectionCatalog };

export function ConnectionDetails({ connectionId, canRunLive, onNeedAccess, onChanged, onDelete, onAsk }: ConnectionDetailsProps) {
  const id = useId();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<TestReport | null>(null);
  const [busy, setBusy] = useState<"check" | "password" | "save" | null>(null);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [notes, setNotes] = useState("");
  const [password, setPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);

  const load = useCallback(async () => {
    try {
      setLoaded(await getConnection(connectionId));
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Could not load this data source.");
    }
  }, [connectionId]);

  useEffect(() => {
    let cancelled = false;
    getConnection(connectionId)
      .then((data) => {
        if (!cancelled) setLoaded(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : "Could not load this data source.");
      });
    return () => {
      cancelled = true;
    };
  }, [connectionId]);

  function handleFailure(err: unknown) {
    if (err instanceof AuthRequiredError || (err instanceof ApiError && err.status === 403)) onNeedAccess(err.message);
    else setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
  }

  async function recheck(newPassword?: string) {
    if (busy) return;
    if (!canRunLive) {
      onNeedAccess();
      return;
    }
    setBusy(newPassword ? "password" : "check");
    setError(null);
    setReport(null);
    try {
      const result = await refreshConnection(connectionId, newPassword);
      setReport(result);
      if (newPassword && result.ok) {
        setPassword("");
        setChangingPassword(false);
      }
      await load();
      onChanged();
    } catch (err) {
      handleFailure(err);
    } finally {
      setBusy(null);
    }
  }

  async function saveDetails(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !loaded || !name.trim()) return;
    setBusy("save");
    setError(null);
    try {
      const connection = await updateConnection(connectionId, { name: name.trim(), notes: notes.trim() });
      setLoaded({ ...loaded, connection });
      setEditing(false);
      onChanged();
    } catch (err) {
      handleFailure(err);
    } finally {
      setBusy(null);
    }
  }

  if (loadError)
    return (
      <p role="alert" className="text-sm text-destructive">
        {loadError}
      </p>
    );
  if (!loaded)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Loading…
      </p>
    );

  const { connection, catalog } = loaded;
  return (
    <div className="grid gap-6">
      <section className="grid gap-2" aria-labelledby={`${id}-about`}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 id={`${id}-about`} className="truncate text-sm font-semibold">
              {connection.name}
            </h3>
            <p className="font-mono text-xs break-all text-muted-foreground">
              {connection.username}@{connection.host}:{connection.port}/{connection.database} · {connection.schema}
            </p>
          </div>
          <UsableBadge usable={connection.usable} />
        </div>
        <p className="text-xs text-muted-foreground">
          Checked {formatRelative(connection.checked_at)} ·{" "}
          {connection.tls_mode === "verify-full" ? "certificate verified" : "encrypted, certificate not checked"}
        </p>
        {connection.notes && !editing ? (
          <p className="text-sm leading-6 whitespace-pre-wrap">{connection.notes}</p>
        ) : null}
        {onAsk && connection.usable ? (
          <Button className="mt-1 w-fit" onClick={() => onAsk(connection)}>
            <MessageSquarePlusIcon aria-hidden="true" />
            Ask about this database
          </Button>
        ) : null}
        {!connection.usable ? (
          <p className="text-sm text-destructive">
            It failed its last check, so it cannot be asked about. Fix the user&apos;s rights, then run the check again.
          </p>
        ) : null}
      </section>

      {editing ? (
        <form className="grid gap-3" onSubmit={(e) => void saveDetails(e)} aria-label="Edit name and notes">
          <div className="grid gap-1.5">
            <label htmlFor={`${id}-name`} className="text-sm font-medium">
              Name
            </label>
            <Input id={`${id}-name`} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <label htmlFor={`${id}-notes`} className="text-sm font-medium">
              Notes for the analyst
            </label>
            <Textarea
              id={`${id}-notes`}
              value={notes}
              maxLength={2000}
              rows={3}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Business rules the analyst should follow (e.g. revenue = paid invoices)"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim() || busy !== null}>
              {busy === "save" ? "Saving…" : "Save"}
            </Button>
          </div>
        </form>
      ) : null}

      {changingPassword ? (
        <form
          className="grid gap-3"
          aria-label="Change password"
          onSubmit={(e) => {
            e.preventDefault();
            if (password) void recheck(password);
          }}
        >
          <div className="grid gap-1.5">
            <label htmlFor={`${id}-password`} className="text-sm font-medium">
              New password
            </label>
            <Input
              id={`${id}-password`}
              type="password"
              autoComplete="new-password"
              value={password}
              maxLength={1000}
              onChange={(e) => setPassword(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">It is saved only if the connection works with it.</p>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setChangingPassword(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!password || busy !== null}>
              {busy === "password" ? "Checking…" : "Check and save"}
            </Button>
          </div>
        </form>
      ) : null}

      {!editing && !changingPassword ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => void recheck()} disabled={busy !== null}>
            {busy === "check" ? "Checking…" : "Run the check again"}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setName(connection.name);
              setNotes(connection.notes);
              setEditing(true);
            }}
          >
            Edit name and notes
          </Button>
          <Button variant="outline" size="sm" onClick={() => setChangingPassword(true)}>
            Change password
          </Button>
          <Button variant="destructive" size="sm" onClick={() => onDelete(connection)}>
            Delete
          </Button>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {report ? <ConnectionReport report={report} title="Check result" /> : null}

      {!report && connection.checks.length > 0 ? (
        <section className="grid gap-2" aria-labelledby={`${id}-checks`}>
          <h3 id={`${id}-checks`} className="text-sm font-medium">
            Last check
          </h3>
          <CheckList checks={connection.checks} />
        </section>
      ) : null}

      <section className="grid gap-2 border-t pt-5" aria-labelledby={`${id}-tables`}>
        <h3 id={`${id}-tables`} className="text-sm font-semibold">
          Tables
        </h3>
        <SourceCatalog catalog={catalog} />
      </section>
    </div>
  );
}

export function UsableBadge({ usable }: { usable: boolean }) {
  return usable ? (
    <span className="shrink-0 rounded-sm border px-1.5 py-0.5 text-xs text-ok">Ready</span>
  ) : (
    <span className="shrink-0 rounded-sm border border-destructive/40 px-1.5 py-0.5 text-xs text-destructive">
      Needs attention
    </span>
  );
}
