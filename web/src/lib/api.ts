import { getToken, type Me } from "./auth";
import { API_BASE_URL } from "./config";
import type {
  ConnectionCatalog,
  ConnectionInput,
  ConnectionList,
  ConnectionPublic,
  DataProfile,
  ReplayDetail,
  ReplaySummary,
  StoredRun,
  TestReport,
  ThreadSummary,
} from "./types";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Saving a database was refused: `report` says which check failed and how to fix it. */
export class ConnectionRejectedError extends ApiError {
  constructor(
    message: string,
    readonly report: TestReport,
  ) {
    super(message, 422);
  }
}

/** "Retry-After: 90" → "about 2 minutes". */
export function waitText(seconds: number): string {
  if (seconds < 60) return "a minute";
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1 ? "about a minute" : `about ${minutes} minutes`;
}

/** The token is missing, expired or was rejected: the UI should ask the person to sign in. */
export class AuthRequiredError extends ApiError {
  constructor() {
    super("Sign in to continue.", 401);
  }
}

async function request(path: string, init: RequestInit = {}, auth = false): Promise<Response> {
  const headers = new Headers(init.headers);
  if (auth) {
    const token = await getToken();
    if (!token) throw new AuthRequiredError();
    headers.set("Authorization", `Bearer ${token}`);
  }
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, { ...init, headers });
  } catch {
    throw new ApiError("Can't reach the server. Check your connection and try again.", 0);
  }
  if (response.status === 401 && auth) throw new AuthRequiredError();
  if (!response.ok) {
    let detail = `Request failed (${response.status}).`;
    let body: { detail?: unknown; report?: unknown } = {};
    try {
      body = (await response.json()) as typeof body;
      if (typeof body.detail === "string") detail = body.detail;
    } catch {
      /* not JSON */
    }
    if (response.status === 422 && isReport(body.report)) throw new ConnectionRejectedError(detail, body.report);
    const retry = Number(response.headers.get("Retry-After"));
    if (response.status === 429 && retry > 0)
      detail = `${detail.replace(/\s*Try again later\.?$/, "")} Try again in ${waitText(retry)}.`;
    throw new ApiError(detail, response.status);
  }
  return response;
}

function isReport(value: unknown): value is TestReport {
  return !!value && typeof value === "object" && Array.isArray((value as TestReport).checks);
}

const JSON_HEADERS = { "Content-Type": "application/json" };

// --- public ---------------------------------------------------------------------------
export async function getExamples(): Promise<string[]> {
  const body = (await (await request("/api/examples")).json()) as { questions: string[] };
  return body.questions;
}

/** The statistical profile of a dataset (tables, distributions, outliers, ER diagram). Public. */
export async function getProfile(dataset: string): Promise<DataProfile> {
  return (await (await request(`/api/profiles/${encodeURIComponent(dataset)}`)).json()) as DataProfile;
}

/** Recorded, checked runs anyone can watch (replay mode). */
export async function listReplays(): Promise<ReplaySummary[]> {
  const body = (await (await request("/api/replays")).json()) as { replays: ReplaySummary[] };
  return body.replays;
}

export async function getReplay(id: string): Promise<ReplayDetail> {
  return (await (await request(`/api/replays/${encodeURIComponent(id)}`)).json()) as ReplayDetail;
}

/** "What else should there be?" Anyone may send one; `website` is the hidden honeypot field. */
export async function sendSuggestion(text: string, website = ""): Promise<void> {
  await request("/api/suggestions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, website }),
  });
}

// --- authenticated --------------------------------------------------------------------
export async function getMe(): Promise<Me> {
  return (await (await request("/api/me", {}, true)).json()) as Me;
}

export async function listThreads(): Promise<ThreadSummary[]> {
  const body = (await (await request("/api/threads", {}, true)).json()) as {
    threads: ThreadSummary[];
  };
  return body.threads;
}

export async function getThread(
  threadId: string,
): Promise<{ thread: ThreadSummary; runs: StoredRun[] }> {
  const response = await request(`/api/threads/${encodeURIComponent(threadId)}`, {}, true);
  return (await response.json()) as { thread: ThreadSummary; runs: StoredRun[] };
}

export async function deleteThread(threadId: string): Promise<void> {
  await request(`/api/threads/${encodeURIComponent(threadId)}`, { method: "DELETE" }, true);
}

/**
 * A visitor's own files need the bearer token, so images cannot be plain <img src>: fetch, then
 * blob-URL. Files of recorded runs (replays) are public and are fetched without it.
 */
export async function fetchArtifact(url: string): Promise<Blob> {
  return (await request(url, {}, !url.startsWith("/api/replays/"))).blob();
}

// --- your own databases ---------------------------------------------------------------
const connectionPath = (id: string) => `/api/connections/${encodeURIComponent(id)}`;

/** Mine, including the ones in the recycle bin (`deleted_at` set). */
export async function listConnections(): Promise<ConnectionList> {
  return (await (await request("/api/connections", {}, true)).json()) as ConnectionList;
}

/** Connects and runs the safety checks without saving anything. Needs live access. */
export async function testConnection(input: ConnectionInput): Promise<TestReport> {
  const response = await request(
    "/api/connections/test",
    { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(input) },
    true,
  );
  return (await response.json()) as TestReport;
}

/** Tests and saves. Throws `ConnectionRejectedError` (with the report) when a check fails. */
export async function createConnection(input: ConnectionInput): Promise<ConnectionPublic> {
  const response = await request(
    "/api/connections",
    { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ ...input, consent: true }) },
    true,
  );
  return ((await response.json()) as { connection: ConnectionPublic }).connection;
}

export async function getConnection(
  id: string,
): Promise<{ connection: ConnectionPublic; catalog: ConnectionCatalog }> {
  const response = await request(connectionPath(id), {}, true);
  return (await response.json()) as { connection: ConnectionPublic; catalog: ConnectionCatalog };
}

export async function updateConnection(
  id: string,
  changes: { name?: string; notes?: string },
): Promise<ConnectionPublic> {
  const response = await request(
    connectionPath(id),
    { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify(changes) },
    true,
  );
  return ((await response.json()) as { connection: ConnectionPublic }).connection;
}

/** Runs the checks again and reloads the table list; a new password is saved if it works. */
export async function refreshConnection(id: string, password?: string): Promise<TestReport> {
  const response = await request(
    `${connectionPath(id)}/refresh`,
    { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(password ? { password } : {}) },
    true,
  );
  return (await response.json()) as TestReport;
}

/** To the recycle bin, together with its conversations. */
export async function trashConnection(id: string): Promise<ConnectionPublic> {
  const response = await request(connectionPath(id), { method: "DELETE" }, true);
  return ((await response.json()) as { connection: ConnectionPublic }).connection;
}

export async function restoreConnection(id: string): Promise<void> {
  await request(`${connectionPath(id)}/restore`, { method: "POST" }, true);
}
