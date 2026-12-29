// Extract only fields accepted by the API. Never forward the raw URL or echo parse errors.
export function parsePostgresUrl(input: string) {
  const raw = input.trim();
  if (!/^postgres(?:ql)?:\/\//i.test(raw) || /[\s#\\]/.test(raw)) return null;
  try {
    const url = new URL(raw);
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const username = decodeURIComponent(url.username);
    const password = decodeURIComponent(url.password);
    const database = decodeURIComponent(url.pathname.slice(1));
    const port = url.port || "5432";
    if (!host || /[,%]/.test(host) || !username || !password || !database || database.includes("/")) return null;
    if (Number(port) < 1024 || raw.includes("@/") || raw.split("@").length !== 2) return null;
    const params = url.searchParams;
    const modes = params.getAll("sslmode");
    if (modes.length > 1 || modes.some((mode) => !["verify-full", "verify-ca", "require"].includes(mode))) return null;
    // Never silently redirect to another server or drop an override for credentials.
    const keys = [...params.keys()];
    if (keys.some((key) => !["sslmode", "channel_binding", "schema", "application_name", "connect_timeout"].includes(key))) return null;
    const schema = params.get("schema");
    return {
      fields: { host, port, username, password, database, ...(schema ? { schema } : {}) },
      extraOptions: keys.some((key) => key !== "sslmode" && key !== "schema"),
    };
  } catch {
    return null;
  }
}
