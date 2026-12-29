"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { DatabaseIcon, MenuIcon } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import {
  PromptInput,
  PromptInputBody,
  PromptInputFooter,
  PromptInputSubmit,
  PromptInputTextarea,
} from "@/components/ai-elements/prompt-input";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ApprovalBook, awaitingApproval } from "@/lib/approvals";
import { getToken } from "@/lib/auth";
import { API_BASE_URL } from "@/lib/config";
import type { AnalystMessage, ApprovalDecision, ConnectionPublic, ReplaySummary } from "@/lib/types";
import { ApprovalContext } from "./approval-card";
import { ArtifactPanel } from "./artifact-panel";
import { AssistantTurn, organize } from "./assistant-turn";

interface ChatSessionProps {
  threadId: string;
  initialMessages: AnalystMessage[];
  /** Signed in and the access code entered: questions can run now. */
  canRunLive: boolean;
  examples: string[];
  /** A recorded run: shown read-only, with no composer. */
  replay?: ReplaySummary;
  /** Recorded runs offered on the empty page. */
  replays?: ReplaySummary[];
  onOpenReplay?: (id: string) => void;
  onExitReplay?: () => void;
  onNeedSignIn: (reason?: string) => void;
  onTurnFinished: () => void;
  onOpenMenu: () => void;
  /** Injected in tests; the browser's fetch otherwise. */
  fetchImpl?: typeof fetch;
  /** The saved database this conversation asks about; null = the sample data. */
  connectionId?: string | null;
  /** Its name, for the badge and the empty page. */
  sourceName?: string | null;
  /** Saved databases that pass their checks: offered before the first question. */
  sources?: ConnectionPublic[];
  onChangeSource?: (connectionId: string | null) => void;
  /** Open the data sources panel, at one source when given. */
  onOpenSources?: (connectionId?: string) => void;
}

const SAMPLE = "sample";

/** Which source the next request names; the transport reads it when it builds the request. */
class SourceRef {
  constructor(public id: string | null) {}
  set(id: string | null) {
    this.id = id;
  }
}

// 401 (sign in again) or 403 (no access code yet): the workspace opens the right dialog.
const AUTH_PROBLEM = /sign in|expired|access code/i;

/** The browser's IANA timezone, so the agent can tell the user's local date and time. */
function browserTimezone(): { timezone?: string } {
  try {
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return timezone ? { timezone } : {};
  } catch {
    return {};
  }
}

/** The server answers errors with {"detail": "..."}; the SDK hands us that raw text. */
// The conversation's own database is gone, refused, or no longer safe: fixable under Data sources.
const SOURCE_PROBLEM = /data source|failed its last check|no longer read-only|can no longer be read/i;

export function friendlyError(error: Error): { message: string; authProblem: boolean; sourceProblem: boolean } {
  let message = error.message;
  try {
    const parsed = JSON.parse(message) as { detail?: unknown };
    if (typeof parsed.detail === "string") message = parsed.detail;
  } catch {
    /* plain text */
  }
  if (/failed to fetch|networkerror|load failed/i.test(message))
    message = "Can't reach the server. Check your connection and try again.";
  return { message, authProblem: AUTH_PROBLEM.test(message), sourceProblem: SOURCE_PROBLEM.test(message) };
}

export function ChatSession({
  threadId,
  initialMessages,
  canRunLive,
  examples,
  replay,
  replays = [],
  onOpenReplay,
  onExitReplay,
  onNeedSignIn,
  onTurnFinished,
  onOpenMenu,
  fetchImpl,
  connectionId = null,
  sourceName = null,
  sources = [],
  onChangeSource,
  onOpenSources,
}: ChatSessionProps) {
  // Read by the transport when it builds a request, so a change of source needs no new transport.
  const [source] = useState(() => new SourceRef(connectionId));
  useEffect(() => {
    source.set(connectionId);
  }, [source, connectionId]);
  // Read by the transport when it builds the next request (see lib/approvals.ts).
  const [book] = useState(() => new ApprovalBook());
  const [strict, setStrict] = useState(false);

  const transport = useMemo(
    () =>
      new DefaultChatTransport<AnalystMessage>({
        api: `${API_BASE_URL}/api/chat`,
        fetch: fetchImpl,
        headers: async () => {
          const token = await getToken();
          return token ? { Authorization: `Bearer ${token}` } : ({} as Record<string, string>);
        },
        // The server keeps the conversation (checkpointer); sending only the newest message keeps
        // requests small and means a tampered client history cannot change what the agent sees.
        prepareSendMessagesRequest: ({ id, messages, trigger, headers }) => {
          if (messages[messages.length - 1]?.role === "assistant") {
            const answers = book.takeAnswers(messages);
            if (answers.length > 0)
              // Resuming a paused run: only the decisions are sent, never the message itself.
              return {
                body: { id, trigger, messages: [{ role: "assistant", parts: [] }], approvals: answers },
                headers,
              };
          }
          return {
            body: {
              id,
              messages: messages.slice(-1),
              trigger,
              ...(book.strict ? { approval_mode: "strict" } : {}),
              // Binds a new conversation to the source; repeating it later is harmless.
              ...(source.id ? { connection_id: source.id } : {}),
              ...browserTimezone(),
            },
            headers,
          };
        },
      }),
    [fetchImpl, book, source],
  );

  const { messages, sendMessage, status, stop, error, clearError, addToolApprovalResponse } =
    useChat<AnalystMessage>({
      id: threadId,
      messages: initialMessages,
      transport,
      onFinish: () => onTurnFinished(),
      // Resume once every approval card in the newest message has an answer.
      sendAutomaticallyWhen: ({ messages: current }) => book.shouldResume(current),
    });

  const busy = status === "submitted" || status === "streaming";
  const paused = awaitingApproval(messages);

  const approvals = useMemo(
    () => ({
      enabled: !busy && canRunLive,
      decide: (approvalId: string, decision: ApprovalDecision) => {
        if (decision.editedQuery) book.recordEdit(approvalId, decision.editedQuery);
        clearError();
        void addToolApprovalResponse({
          id: approvalId,
          approved: decision.approved,
          reason: decision.reason,
        });
      },
    }),
    [busy, canRunLive, book, clearError, addToolApprovalResponse],
  );
  // A question typed before signing in waits here until the access code is accepted.
  const pendingQuestion = useRef<string | null>(null);
  const [filesOpen, setFilesOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const failure = error ? friendlyError(error) : null;

  const send = useCallback(
    (text: string) => {
      if (busy || paused) return;
      if (!canRunLive) {
        pendingQuestion.current = text;
        onNeedSignIn();
        return;
      }
      try {
        window.history.replaceState(null, "", `?t=${threadId}`);
      } catch {
        /* URL is cosmetic */
      }
      clearError();
      void sendMessage({ text });
    },
    [busy, paused, canRunLive, threadId, onNeedSignIn, clearError, sendMessage],
  );

  // ...and is sent as soon as the access code is accepted.
  useEffect(() => {
    if (canRunLive && pendingQuestion.current) {
      const text = pendingQuestion.current;
      pendingQuestion.current = null;
      send(text);
    }
  }, [canRunLive, send]);

  // An expired or rejected token: ask for the code again instead of showing a dead error.
  const handledError = useRef<Error | null>(null);
  useEffect(() => {
    if (error && failure?.authProblem && handledError.current !== error) {
      handledError.current = error;
      onNeedSignIn(failure.message);
    }
  }, [error, failure, onNeedSignIn]);

  // Files of the newest answer that produced any, unless the reader picked another turn.
  const withFiles = messages.filter(
    (m) => m.role === "assistant" && organize(m).artifacts.length + (organize(m).run ? 1 : 0) > 0,
  );
  const shown =
    withFiles.find((m) => m.id === selectedId) ?? withFiles[withFiles.length - 1] ?? null;
  const panel = shown ? organize(shown) : null;

  const lastAssistantId = [...messages].reverse().find((m) => m.role === "assistant")?.id;
  const empty = messages.length === 0;

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <section className="flex min-w-0 flex-1 flex-col" aria-label="Conversation">
        <header className="flex items-center gap-2 border-b px-3 py-2 md:hidden">
          <Button variant="ghost" size="icon-sm" onClick={onOpenMenu} aria-label="Open menu">
            <MenuIcon />
          </Button>
          <Link
            href="/"
            aria-label="SandboxAnalyst home"
            className="marked text-sm font-semibold rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            SandboxAnalyst
          </Link>
        </header>

        <ApprovalContext.Provider value={approvals}>
        {/* a recorded run opens at its question and banner, not scrolled to the end */}
        <Conversation className="min-h-0 flex-1" initial={replay ? false : "smooth"}>
          <ConversationContent className="mx-auto w-full max-w-[46rem] gap-0 px-5 py-8 md:py-12">
            {replay ? <ReplayBanner replay={replay} /> : null}
            {empty ? (
              <EmptyState
                examples={connectionId ? [] : examples}
                onPick={send}
                replays={connectionId ? [] : replays}
                onOpenReplay={onOpenReplay}
                sourceName={connectionId ? (sourceName ?? "your database") : null}
              />
            ) : (
              messages.map((message, index) => {
                if (message.role === "user") {
                  const text = message.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
                  return (
                    <h2
                      key={message.id}
                      className={
                        index === 0
                          ? "pb-5 text-xl font-semibold tracking-tight text-balance"
                          : "mt-10 border-t pt-8 pb-5 text-xl font-semibold tracking-tight text-balance"
                      }
                    >
                      {text}
                    </h2>
                  );
                }
                return (
                  <AssistantTurn
                    key={message.id}
                    message={message}
                    streaming={busy && message.id === lastAssistantId}
                    selected={shown?.id === message.id}
                    onShowFiles={() => {
                      setSelectedId(message.id);
                      setFilesOpen(true);
                    }}
                  />
                );
              })
            )}
            {status === "submitted" && messages[messages.length - 1]?.role === "user" ? (
              <p className="pt-2 text-sm text-muted-foreground" role="status">
                Starting…
              </p>
            ) : null}
          </ConversationContent>
          <ConversationScrollButton />
        </Conversation>
        </ApprovalContext.Provider>

        <div className="px-5 pb-5">
          <div className="mx-auto grid w-full max-w-[46rem] gap-2">
            {failure ? (
              <div
                role="alert"
                className="flex items-start justify-between gap-3 rounded-sm border border-destructive/40 px-3 py-2 text-sm"
              >
                <span className="text-destructive">{failure.message}</span>
                <span className="flex shrink-0 gap-1">
                  {failure.sourceProblem && onOpenSources ? (
                    <Button variant="outline" size="xs" onClick={() => onOpenSources(connectionId ?? undefined)}>
                      Open data sources
                    </Button>
                  ) : null}
                  <Button variant="ghost" size="xs" onClick={() => clearError()}>
                    Dismiss
                  </Button>
                </span>
              </div>
            ) : null}
            {/* Outside the composer's form: the form is reset after each question, which would
                also reset the picker's hidden native select. */}
            {replay ? null : (
              <SourceChooser
                locked={!empty}
                connectionId={connectionId}
                sourceName={sourceName}
                sources={sources}
                onChange={onChangeSource}
              />
            )}
            {replay ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-sm border bg-card px-3 py-2.5">
                <span className="text-sm text-muted-foreground">
                  This is a recorded run. Nothing here runs live.
                </span>
                <Button size="sm" onClick={onExitReplay}>
                  Ask your own question
                </Button>
              </div>
            ) : (
            <PromptInput
              onSubmit={({ text }) => {
                const value = text.trim();
                if (value) send(value);
              }}
              className="rounded-sm border bg-card"
            >
              <PromptInputBody>
                <PromptInputTextarea
                  placeholder={
                    paused
                      ? "Approve or reject the query above to continue"
                      : canRunLive
                        ? connectionId
                          ? "Ask about your data…"
                          : "Ask about revenue, customers, returns…"
                        : "Ask a question (you will be asked to sign in)"
                  }
                  disabled={paused}
                  maxLength={2000}
                  aria-label="Your question"
                />
              </PromptInputBody>
              <PromptInputFooter>
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={strict}
                    onChange={(e) => {
                      book.setStrict(e.target.checked);
                      setStrict(e.target.checked);
                    }}
                    className="size-3.5 accent-foreground"
                  />
                  Ask me before every query
                </label>
                <PromptInputSubmit status={status} onStop={stop} disabled={paused && !busy} />
              </PromptInputFooter>
            </PromptInput>
            )}
          </div>
        </div>
      </section>

      {panel ? (
        <aside className="hidden w-[26rem] shrink-0 border-l bg-sidebar/40 xl:block" aria-label="Files and run details">
          <ArtifactPanel artifacts={panel.artifacts} run={panel.run} />
        </aside>
      ) : null}

      <Dialog open={filesOpen && panel !== null} onOpenChange={setFilesOpen}>
        <DialogContent showCloseButton={false} className="h-[85dvh] max-w-2xl gap-0 overflow-hidden p-0 xl:hidden">
          <DialogTitle className="sr-only">Files and run details</DialogTitle>
          <DialogDescription className="sr-only">Charts, tables and the report for this answer</DialogDescription>
          {panel ? <ArtifactPanel artifacts={panel.artifacts} run={panel.run} onClose={() => setFilesOpen(false)} /> : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * Which data a new conversation asks about. Once the first question is sent the conversation is
 * bound to it for life, so the picker becomes a label.
 */
function SourceChooser({
  locked,
  connectionId,
  sourceName,
  sources,
  onChange,
}: {
  locked: boolean;
  connectionId: string | null;
  sourceName: string | null;
  sources: ConnectionPublic[];
  onChange?: (connectionId: string | null) => void;
}) {
  if (locked || !onChange || sources.length === 0) {
    if (!connectionId) return null;
    return (
      <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground" data-testid="thread-source">
        <DatabaseIcon className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="sr-only">Data source: </span>
        <span className="max-w-[16rem] truncate">{sourceName ?? "your database"}</span>
      </span>
    );
  }
  // A picked source that has since failed its check or been deleted falls back to the sample.
  const value = connectionId && sources.some((s) => s.connection_id === connectionId) ? connectionId : SAMPLE;
  return (
    <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
      <span aria-hidden="true">Asking about</span>
      <Select value={value} onValueChange={(v) => onChange(v === SAMPLE ? null : v)}>
        <SelectTrigger size="sm" aria-label="Data source" className="max-w-[14rem] min-w-0 rounded-sm text-xs text-foreground">
          <DatabaseIcon aria-hidden="true" />
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={SAMPLE}>Sample data</SelectItem>
          {sources.map((s) => (
            <SelectItem key={s.connection_id} value={s.connection_id}>
              {s.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function EmptyState({
  examples,
  onPick,
  replays,
  onOpenReplay,
  sourceName,
}: {
  examples: string[];
  onPick: (q: string) => void;
  replays: ReplaySummary[];
  onOpenReplay?: (id: string) => void;
  /** Set when the conversation asks about the person's own database. */
  sourceName: string | null;
}) {
  return (
    <div className="py-4 md:py-10">
      <h1 className="max-w-[22ch] text-3xl font-semibold tracking-tight text-balance">
        {sourceName ? `Ask a question about ${sourceName}.` : "Ask a question about the shop's data."}
      </h1>
      <p className="mt-3 max-w-[58ch] leading-7 text-muted-foreground">
        An analyst agent plans the work, queries the database read-only, analyses the result in an
        isolated sandbox, and shows every step it took, so you can check the numbers yourself.
      </p>
      {examples.length > 0 ? (
        <ul className="mt-8 divide-y border-y" aria-label="Example questions">
          {examples.map((question) => (
            <li key={question}>
              <button
                onClick={() => onPick(question)}
                className="w-full px-1 py-3 text-left text-[15px] leading-6 hover:bg-muted/60"
              >
                {question}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {replays.length > 0 && onOpenReplay ? (
        <section className="mt-10" aria-labelledby="recorded-runs">
          <h2 id="recorded-runs" className="text-sm font-semibold">
            No access code? Watch a recorded run
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Real runs of the agent, saved with every step and file. Their answers were checked
            against the database.
          </p>
          <ul className="mt-3 divide-y border-y" aria-label="Recorded runs">
            {replays.map((r) => (
              <li key={r.id}>
                <button
                  onClick={() => onOpenReplay(r.id)}
                  className="flex w-full items-baseline justify-between gap-3 px-1 py-3 text-left hover:bg-muted/60"
                >
                  <span className="text-[15px] leading-6">{r.title}</span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{r.recorded_at}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function ReplayBanner({ replay }: { replay: ReplaySummary }) {
  return (
    <aside
      className="mb-6 rounded-sm border px-3 py-2.5 text-sm"
      aria-label="About this recorded run"
      data-testid="replay-banner"
    >
      <p>
        <span className="marked font-medium">Recorded run</span>{" "}
        <span className="text-muted-foreground">
          from {replay.recorded_at}, model {replay.model}.
        </span>
      </p>
      {replay.verified ? (
        <p className="mt-1 text-muted-foreground">Checked against the database: {replay.verified}</p>
      ) : null}
    </aside>
  );
}
