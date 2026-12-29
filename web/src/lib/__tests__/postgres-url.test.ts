import { describe, expect, it } from "vitest";
import { parsePostgresUrl } from "@/lib/postgres-url";

describe("parsePostgresUrl", () => {
  it("decodes credentials once and accepts Neon options", () => {
    expect(parsePostgresUrl(" postgres://my%40user:p%25%23%3A%2F@db.example.com/db%201?sslmode=require&channel_binding=require ")).toEqual({
      fields: { host: "db.example.com", username: "my@user", password: "p%#:/", port: "5432", database: "db 1" },
      extraOptions: true,
    });
  });
  it("handles IPv6 and explicit schemas", () => {
    expect(parsePostgresUrl("postgresql://u:p@[2001:db8::1]:6543/db?schema=reports")?.fields)
      .toMatchObject({ host: "2001:db8::1", port: "6543", schema: "reports" });
  });
  it.each(["https://u:p@h/db", "postgres://u@h/db", "postgres://u:p@h", "postgres://u:p@h:80/db",
    "postgres://u:p@h/db?sslmode=disable", "postgres://u:p@h/db?host=other",
    "postgres://u:%xx@h/db", "postgres://u:p@h/db#fragment"])("rejects %s", (value) => {
    expect(parsePostgresUrl(value)).toBeNull();
  });
});
