"use client";

import { useId, useState } from "react";
import { parsePostgresUrl } from "@/lib/postgres-url";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, AuthRequiredError, ConnectionRejectedError, createConnection, testConnection } from "@/lib/api";
import type { ConnectionInput, ConnectionPublic, TestReport, TlsMode } from "@/lib/types";
import { ConnectionReport } from "./connection-report";

interface ConnectionFormProps {
  /** Signed in with the access code: testing and saving contact the database, so they need it. */
  canRunLive: boolean;
  /** Ask for sign-in or the access code (`reason` from the server, if any). */
  onNeedAccess: (reason?: string) => void;
  onSaved: (connection: ConnectionPublic) => void;
  onCancel: () => void;
}

type Field = "name" | "host" | "port" | "database" | "username" | "password" | "schema" | "notes";
type Values = Record<Field, string> & { tls_mode: TlsMode };

const EMPTY: Values = {
  name: "",
  host: "",
  port: "5432",
  database: "",
  username: "",
  password: "",
  schema: "public",
  notes: "",
  tls_mode: "verify-full",
};

const TLS_HELP: Record<TlsMode, string> = {
  "verify-full": "Encrypted, and the server's certificate is checked against public certificate authorities.",
  require: "Encrypted, certificate not checked. Use this for servers with a private CA, such as Amazon RDS.",
};

const hasControlChars = (value: string) => [...value].some((ch) => ch.charCodeAt(0) < 32);

/** Client-side checks that mirror the server's limits, so mistakes show before a round trip. */
export function validateConnection(values: Values): Partial<Record<Field, string>> {
  const errors: Partial<Record<Field, string>> = {};
  const required: [Field, string, number][] = [
    ["name", "Give it a name.", 60],
    ["host", "Enter the host name or address.", 253],
    ["database", "Enter the database name.", 63],
    ["username", "Enter the user name.", 63],
    ["password", "Enter the password.", 1000],
    ["schema", "Enter the schema.", 63],
  ];
  for (const [field, message, max] of required) {
    const value = field === "password" ? values[field] : values[field].trim();
    if (!value) errors[field] = message;
    else if (value.length > max) errors[field] = `At most ${max} characters.`;
    else if (hasControlChars(value)) errors[field] = "Remove line breaks and other control characters.";
  }
  const port = Number(values.port);
  if (!/^\d+$/.test(values.port.trim()) || port < 1024 || port > 65535)
    errors.port = "Use a port from 1024 to 65535 (Postgres is usually 5432).";
  if (values.notes.length > 2000) errors.notes = "At most 2,000 characters.";
  return errors;
}

function toInput(values: Values): ConnectionInput {
  return {
    engine: "postgres",
    name: values.name.trim(),
    host: values.host.trim(),
    port: Number(values.port),
    database: values.database.trim(),
    username: values.username.trim(),
    password: values.password,
    schema: values.schema.trim(),
    tls_mode: values.tls_mode,
    notes: values.notes.trim(),
  };
}

export function ConnectionForm({ canRunLive, onNeedAccess, onSaved, onCancel }: ConnectionFormProps) {
  const id = useId();
  const [values, setValues] = useState<Values>(EMPTY);
  const [uri, setUri] = useState("");
  const [advanced, setAdvanced] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState<"test" | "save" | null>(null);
  const [report, setReport] = useState<TestReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  const errors = validateConnection(values);
  const parsed = uri ? parsePostgresUrl(uri) : null;
  const invalidUri = !!uri && !parsed;
  const valid = !invalidUri && Object.keys(errors).length === 0;

  function changeUri(raw: string) {
    const next = parsePostgresUrl(raw);
    setUri(raw);
    setValues(({ name, notes, schema }) => ({
      ...EMPTY, name, notes, schema, ...next?.fields,
    }));
    setReport(null);
    setError(null);
    setShowErrors(false);
  }

  const set = (field: keyof Values) => (value: string) => {
    if (field !== "name" && field !== "notes" && field !== "schema") setUri("");
    setError(null);
    setValues((current) => ({ ...current, [field]: value }));
    setReport(null); // the last result no longer describes these settings
  };

  function handleFailure(err: unknown) {
    if (err instanceof ConnectionRejectedError) {
      setReport(err.report);
    } else if (err instanceof AuthRequiredError || (err instanceof ApiError && err.status === 403)) {
      onNeedAccess(err.message);
    } else {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
    }
  }

  async function run(kind: "test" | "save") {
    setShowErrors(true);
    if (!invalidUri && Object.keys(errors).some((key) => !["name", "notes"].includes(key))) {
      setAdvanced(true);
    }
    if (!valid || busy) return;
    if (kind === "save" && !consent) return;
    if (!canRunLive) {
      onNeedAccess();
      return;
    }
    setBusy(kind);
    setError(null);
    setReport(null);
    try {
      if (kind === "test") setReport(await testConnection(toInput(values)));
      else onSaved(await createConnection(toInput(values)));
    } catch (err) {
      handleFailure(err);
    } finally {
      setBusy(null);
    }
  }

  const field = (name: Field, label: string, props: React.ComponentProps<typeof Input> = {}, hint?: string) => {
    const message = showErrors ? errors[name] : undefined;
    const describedBy = [hint ? `${id}-${name}-hint` : "", message ? `${id}-${name}-error` : ""].filter(Boolean).join(" ");
    return (
      <div className="grid min-w-0 gap-1.5">
        <label htmlFor={`${id}-${name}`} className="text-sm font-medium">
          {label}
        </label>
        <Input
          id={`${id}-${name}`}
          value={values[name]}
          onChange={(e) => set(name)(e.target.value)}
          aria-invalid={message ? true : undefined}
          aria-describedby={describedBy || undefined}
          {...props}
        />
        {hint ? (
          <p id={`${id}-${name}-hint`} className="text-xs text-muted-foreground">
            {hint}
          </p>
        ) : null}
        {message ? (
          <p id={`${id}-${name}-error`} className="text-xs text-destructive">
            {message}
          </p>
        ) : null}
      </div>
    );
  };

  return (
    <form
      className="grid gap-4"
      aria-label="Add a database"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void run("save");
      }}
    >
      <p className="rounded-sm border bg-card p-3 text-sm leading-6">
        <span className="font-medium">Use a read-only user.</span>{" "}
        <span className="text-muted-foreground">
          The connection is refused if the user can change data, create objects or is a superuser.
          If yours can, the test shows a script that creates a read-only one.
        </span>
      </p>

      {field("name", "Name", { maxLength: 60, placeholder: "Production replica" })}
      <div className="grid min-w-0 gap-1.5">
        <label htmlFor={`${id}-uri`} className="text-sm font-medium">Connection string</label>
        <Input
          id={`${id}-uri`}
          type="password"
          autoComplete="new-password"
          spellCheck={false}
          placeholder="postgresql://user:password@host/db"
          value={uri}
          onChange={(e) => changeUri(e.target.value)}
          aria-invalid={invalidUri || undefined}
          aria-describedby={`${id}-uri-hint`}
        />
        <p id={`${id}-uri-hint`} aria-live="polite"
          className={invalidUri ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
          {invalidUri
            ? "Use a PostgreSQL URL with a user, password, host and database. Encode special characters and use encrypted connections."
            : parsed
              ? "Details filled in. Certificate verification is on. Review or edit them in Advanced settings."
              : "Paste a read-only PostgreSQL URL or enter the details in Advanced settings."}
        </p>
        {parsed?.extraOptions && (
          <p className="text-xs text-muted-foreground">
            Only connection fields are imported. Extra driver options such as channel_binding are not applied.
          </p>
        )}
      </div>

      <details open={advanced} onToggle={(event) => setAdvanced(event.currentTarget.open)}
        className="min-w-0 rounded-sm border">
        <summary className="cursor-pointer rounded-sm p-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring">
          Advanced settings
        </summary>
        <div className="grid gap-4 px-3 pb-3">
          <div className="grid gap-4 sm:grid-cols-[1fr_7rem]">
            {field("host", "Host", { placeholder: "db.example.com", autoComplete: "off", spellCheck: false })}
            {field("port", "Port", { inputMode: "numeric" })}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {field("database", "Database", { autoComplete: "off", spellCheck: false })}
            {field("schema", "Schema", { autoComplete: "off", spellCheck: false })}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {field("username", "User", { autoComplete: "off", spellCheck: false })}
            {field("password", "Password", { type: "password", autoComplete: "new-password" })}
          </div>

          <div className="grid gap-1.5">
            <label id={`${id}-tls-label`} className="text-sm font-medium">
              Encryption
            </label>
            <Select value={values.tls_mode} onValueChange={(v) => set("tls_mode")(v as TlsMode)}>
              <SelectTrigger aria-labelledby={`${id}-tls-label`} aria-describedby={`${id}-tls-hint`} className="w-full rounded-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="verify-full">Verify certificate (recommended)</SelectItem>
                <SelectItem value="require">Encrypt only</SelectItem>
              </SelectContent>
            </Select>
            <p id={`${id}-tls-hint`} className="text-xs text-muted-foreground">
              {TLS_HELP[values.tls_mode]}
            </p>
          </div>
        </div>
      </details>

      <div className="grid gap-1.5">
        <label htmlFor={`${id}-notes`} className="text-sm font-medium">
          Notes for the analyst <span className="font-normal text-muted-foreground">(optional)</span>
        </label>
        <Textarea
          id={`${id}-notes`}
          value={values.notes}
          onChange={(e) => set("notes")(e.target.value)}
          maxLength={2000}
          rows={3}
          placeholder="Business rules the analyst should follow (e.g. revenue = paid invoices)"
          aria-invalid={showErrors && errors.notes ? true : undefined}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" onClick={() => void run("test")} disabled={busy !== null}>
          {busy === "test" ? "Testing…" : "Test connection"}
        </Button>
      </div>

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {report ? <ConnectionReport report={report} /> : null}

      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
          className="mt-1 size-3.5 shrink-0 accent-foreground"
        />
        <span className="text-muted-foreground">
          I understand that previews of query results are sent to the AI model, full results are
          processed in an isolated sandbox, files are kept until I delete the conversation, and
          nothing is sent to the trace tool by default.
        </span>
      </label>

      <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={!consent || busy !== null}>
          {busy === "save" ? "Checking and saving…" : "Save"}
        </Button>
      </div>
    </form>
  );
}
