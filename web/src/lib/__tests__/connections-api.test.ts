import { afterEach, describe, expect, it } from "vitest";
import { ApiError, ConnectionRejectedError, createConnection, refreshConnection, testConnection, waitText } from "@/lib/api";
import { setTokenProvider } from "@/lib/auth";
import type { ConnectionInput } from "@/lib/types";
import { REFUSED_REPORT } from "@/test-utils/fake-api";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const INPUT: ConnectionInput = {
  engine: "postgres",
  name: "W",
  host: "db.example.com",
  port: 5432,
  database: "d",
  username: "u",
  password: "p",
  schema: "public",
  tls_mode: "require",
  notes: "",
};

function answer(status: number, body: unknown, headers: Record<string, string> = {}) {
  const calls: { url: string; init?: RequestInit }[] = [];
  setTokenProvider(async () => "tok");
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
  }) as typeof fetch;
  return calls;
}

describe("connection API client", () => {
  it("a refused save carries the report, so the form can show the fix", async () => {
    answer(422, { detail: REFUSED_REPORT.message, report: REFUSED_REPORT });
    const error = await createConnection(INPUT).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConnectionRejectedError);
    expect((error as ConnectionRejectedError).report.fix_script).toMatch(/GRANT SELECT/);
    expect((error as ConnectionRejectedError).message).toBe(REFUSED_REPORT.message);
  });

  it("a 422 without a report (bad field) stays a plain error", async () => {
    answer(422, { detail: [{ msg: "bad" }] });
    const error = await testConnection(INPUT).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).not.toBeInstanceOf(ConnectionRejectedError);
  });

  it("a rate limit says when to try again", async () => {
    answer(429, { detail: "Too many connection attempts. Try again later." }, { "Retry-After": "300" });
    await expect(testConnection(INPUT)).rejects.toThrow(
      "Too many connection attempts. Try again in about 5 minutes.",
    );
  });

  it("saving sends consent; a refresh sends the new password only when given", async () => {
    const calls = answer(200, { connection: {} });
    await createConnection(INPUT);
    expect(JSON.parse(String(calls[0].init?.body))).toMatchObject({ consent: true, password: "p" });
    await refreshConnection("3f2b8c1e-5a6d-4e7f-9a0b-1c2d3e4f5a6b");
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({});
    expect(new Headers(calls[1].init?.headers).get("Authorization")).toBe("Bearer tok");
  });

  it("waits read naturally", () => {
    expect(waitText(30)).toBe("a minute");
    expect(waitText(60)).toBe("about a minute");
    expect(waitText(61)).toBe("about 2 minutes");
  });
});
