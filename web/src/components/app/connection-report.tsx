"use client";

import { CheckIcon, CopyIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { ConnectionCheck, TestReport } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Plain names for the server's check ids; unknown ids fall back to the id itself. */
const CHECK_LABELS: Record<string, string> = {
  tls: "Encrypted connection (TLS)",
  not_superuser: "Not a superuser",
  no_create_role: "Cannot create roles or databases",
  no_write_roles: "No roles that allow writing",
  schema: "Schema exists",
  no_schema_create: "Cannot create objects in the schema",
  no_table_writes: "Cannot change any table",
  readable_tables: "Can read tables",
};

export function checkLabel(id: string): string {
  return CHECK_LABELS[id] ?? id;
}

/** The result of a connection test: what passed, what failed, and how to fix it. */
export function ConnectionReport({ report, title }: { report: TestReport; title?: string }) {
  return (
    <div
      className={cn(
        "grid gap-3 rounded-sm border bg-card p-3",
        !report.ok && "border-foreground/40",
      )}
      aria-label={title ?? "Connection test result"}
      role="group"
    >
      <p role={report.ok ? "status" : "alert"} className={cn("text-sm", report.ok ? "text-ok" : "text-destructive")}>
        {report.message}
      </p>
      {report.checks.length > 0 ? <CheckList checks={report.checks} /> : null}
      {report.ok ? (
        <p className="text-xs text-muted-foreground">
          {report.table_count} {report.table_count === 1 ? "table" : "tables"} the analyst can read
          {report.server_version ? ` · PostgreSQL ${report.server_version}` : ""}
        </p>
      ) : null}
      {report.skipped_tables.length > 0 ? <SkippedNote names={report.skipped_tables} /> : null}
      {report.fix_script ? <FixScript script={report.fix_script} /> : null}
    </div>
  );
}

export function CheckList({ checks }: { checks: ConnectionCheck[] }) {
  return (
    <ul className="grid gap-1.5" aria-label="Safety checks">
      {checks.map((check) => (
        <li key={check.id} className="flex items-start gap-2 text-sm">
          {check.ok ? (
            <CheckIcon className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden="true" />
          ) : (
            <XIcon className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
          )}
          <span className="min-w-0">
            <span className="sr-only">{check.ok ? "Passed: " : "Failed: "}</span>
            {checkLabel(check.id)}
            {!check.ok && check.detail ? (
              <span className="block text-xs text-muted-foreground">{check.detail}</span>
            ) : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function SkippedNote({ names }: { names: string[] }) {
  const shown = names.slice(0, 8);
  return (
    <p className="text-xs text-muted-foreground">
      {names.length} {names.length === 1 ? "table is" : "tables are"} left out because the analyst can
      only query lowercase names without quotes (at most 300 tables):{" "}
      <span className="font-mono">{shown.join(", ")}</span>
      {names.length > shown.length ? ` and ${names.length - shown.length} more` : ""}.
    </p>
  );
}

function FixScript({ script }: { script: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(script);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* the script stays selectable */
    }
  }
  return (
    <div className="grid gap-2 border-t pt-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Create a read-only user</h3>
        <Button variant="outline" size="xs" onClick={() => void copy()}>
          <CopyIcon aria-hidden="true" />
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Run this as an admin, then connect with that user. Replace the password first.
      </p>
      <pre className="wrap-code max-h-64 overflow-auto rounded-sm bg-muted p-2 font-mono text-xs leading-5" data-testid="fix-script">
        {script}
      </pre>
    </div>
  );
}
