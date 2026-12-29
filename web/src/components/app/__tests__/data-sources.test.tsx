import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clerk } from "@/test-utils/clerk-mock";
import {
  ACCESS_CODE,
  CONNECTION_ID,
  REFUSED_REPORT,
  SAVED_CONNECTION,
  createFakeApi,
  type FakeApiOptions,
} from "@/test-utils/fake-api";
import { Workspace } from "../workspace";

vi.mock("@/components/ai-elements/code-block", () => ({
  CodeBlock: ({ code, language }: { code: string; language: string }) => (
    <pre data-testid={`code-${language}`}>{code}</pre>
  ),
}));

const realFetch = globalThis.fetch;
let api: ReturnType<typeof createFakeApi>;
type User = ReturnType<typeof userEvent.setup>;

function mount(options: FakeApiOptions = {}) {
  api = createFakeApi(options);
  globalThis.fetch = api.fetchImpl;
  URL.createObjectURL = vi.fn(() => "blob:fake");
  URL.revokeObjectURL = vi.fn();
  return render(<Workspace fetchImpl={api.fetchImpl} />);
}

const sent = (path: string, method = "POST") => api.requests.filter((r) => r.path === path && r.method === method);
const chatRequests = () => sent("/api/chat");

async function openSources(user: User) {
  await user.click(await screen.findByRole("button", { name: /data sources/i }));
  return within(await screen.findByRole("region", { name: /data source/i }));
}

async function fillForm(user: User, panel: ReturnType<typeof within>) {
  await user.type(panel.getByLabelText("Name"), "Warehouse");
  await user.click(panel.getByText("Advanced settings"));
  await user.type(panel.getByLabelText("Host"), "db.example.com");
  await user.type(panel.getByLabelText("Database"), "analytics");
  await user.type(panel.getByLabelText("User"), "analyst");
  await user.type(panel.getByLabelText("Password"), "s3cret");
}

beforeEach(() => {
  window.history.replaceState(null, "", "/");
});
afterEach(() => {
  globalThis.fetch = realFetch;
  vi.restoreAllMocks();
});

describe("Data sources panel", () => {
  it("asks visitors who are signed out to sign in first", async () => {
    const user = userEvent.setup();
    clerk.autoSignIn = false;
    mount();
    const panel = await openSources(user);
    expect(panel.getByText(/to connect your own database/i)).toBeInTheDocument();
    expect(panel.queryByRole("button", { name: /add a database/i })).not.toBeInTheDocument();
  });

  it("says so when the server has the feature turned off", async () => {
    const user = userEvent.setup();
    clerk.signIn();
    mount({ connections: "disabled" });
    const panel = await openSources(user);
    expect(await panel.findByText(/not enabled on this server/i)).toBeInTheDocument();
    expect(panel.queryByRole("button", { name: /add a database/i })).not.toBeInTheDocument();
  });

  it("lists saved databases and opens one with its checks and tables", async () => {
    const user = userEvent.setup();
    clerk.signIn();
    mount({ connections: [SAVED_CONNECTION], liveAccess: true });
    const panel = await openSources(user);
    const list = within(await panel.findByRole("list", { name: /your databases/i }));
    expect(list.getByText("Warehouse")).toBeInTheDocument();
    expect(list.getByText("db.example.com/analytics/public")).toBeInTheDocument();
    expect(list.getByText("Ready")).toBeInTheDocument();

    await user.click(list.getByRole("button", { name: /warehouse/i }));
    expect(await panel.findByRole("table", { name: /columns of invoices/i })).toBeInTheDocument();
    expect(panel.getByText(/revenue = paid invoices/i)).toBeInTheDocument();
    expect(panel.getByRole("list", { name: /safety checks/i })).toBeInTheDocument();
    await user.click(panel.getByRole("button", { name: "paid_invoices" }));
    expect(panel.getByText(/view · row count unknown/i)).toBeInTheDocument();
  });

  it("imports a masked URL, blocks invalid replacements and uses advanced edits", async () => {
    const user = userEvent.setup();
    clerk.signIn();
    mount({ connections: [], liveAccess: true });
    const panel = await openSources(user);
    await user.click(await panel.findByRole("button", { name: /add a database/i }));
    await user.type(panel.getByLabelText("Name"), "Passenger data");
    const input = panel.getByLabelText("Connection string");
    expect(input).toHaveAttribute("type", "password");
    const uri = "postgresql://reader:p%40ss@db.example.com:6432/trips?sslmode=require";
    await user.click(input);
    await user.paste(uri);
    const test = panel.getByRole("button", { name: /test connection/i });
    await user.click(test);
    expect(sent("/api/connections/test")[0].body).toMatchObject({
      host: "db.example.com", port: 6432, username: "reader", password: "p@ss",
      database: "trips", schema: "public", tls_mode: "verify-full",
    });
    await user.clear(input);
    await user.paste("invalid");
    await user.click(test);
    expect(sent("/api/connections/test")).toHaveLength(1);
    await user.clear(input);
    await user.paste(uri);
    await user.click(panel.getByText("Advanced settings"));
    await user.type(panel.getByLabelText("Database"), "_new");
    await user.click(panel.getByRole("checkbox"));
    await user.click(panel.getByRole("button", { name: /^save$/i }));
    expect(sent("/api/connections")[0].body).toMatchObject({ database: "trips_new", password: "p@ss" });
  });

  it("checks the form before contacting anything", async () => {
    const user = userEvent.setup();
    clerk.signIn();
    mount({ connections: [], liveAccess: true });
    const panel = await openSources(user);
    await user.click(await panel.findByRole("button", { name: /add a database/i }));
    expect(panel.getByText(/use a read-only user/i)).toBeInTheDocument();
    await user.click(panel.getByRole("button", { name: /test connection/i }));
    expect(panel.getByText("Give it a name.")).toBeInTheDocument();
    expect(panel.getByLabelText("Host")).toHaveAttribute("aria-invalid", "true");
    await user.clear(panel.getByLabelText("Port"));
    await user.type(panel.getByLabelText("Port"), "80");
    expect(panel.getByText(/port from 1024 to 65535/i)).toBeInTheDocument();
    expect(sent("/api/connections/test")).toHaveLength(0);
  });

  it("a test shows each safety check and the tables left out, without saving", async () => {
    const user = userEvent.setup();
    clerk.signIn();
    mount({ connections: [], liveAccess: true });
    const panel = await openSources(user);
    await user.click(await panel.findByRole("button", { name: /add a database/i }));
    await fillForm(user, panel);
    await user.click(panel.getByRole("button", { name: /test connection/i }));

    const result = within(await panel.findByRole("group", { name: /connection test result/i }));
    expect(result.getByText(/the user is read-only/i)).toBeInTheDocument();
    expect(result.getAllByText(/^passed:/i).length).toBe(8);
    expect(result.getByText("Cannot change any table")).toBeInTheDocument();
    expect(result.getByText(/MixedCase/)).toBeInTheDocument();
    const [request] = sent("/api/connections/test");
    expect(request.body).toMatchObject({
      engine: "postgres",
      name: "Warehouse",
      host: "db.example.com",
      port: 5432,
      schema: "public",
      tls_mode: "verify-full",
      password: "s3cret",
    });
    expect(sent("/api/connections")).toHaveLength(0);
  });

  it("saving needs consent, and a refusal shows the failed check and the fix script", async () => {
    const user = userEvent.setup();
    clerk.signIn();
    mount({ connections: [], liveAccess: true, createRejected: REFUSED_REPORT });
    const panel = await openSources(user);
    await user.click(await panel.findByRole("button", { name: /add a database/i }));
    await fillForm(user, panel);
    const save = panel.getByRole("button", { name: /^save$/i });
    expect(save).toBeDisabled();
    await user.click(panel.getByRole("checkbox", { name: /previews of query results are sent to the ai model/i }));
    expect(save).toBeEnabled();
    await user.click(save);

    expect(await panel.findByRole("alert")).toHaveTextContent(/can change data/i);
    expect(panel.getByText("Can INSERT into public.orders.")).toBeInTheDocument();
    expect(panel.getAllByText(/^failed:/i)).toHaveLength(1);
    expect(panel.getByTestId("fix-script")).toHaveTextContent(/GRANT SELECT ON ALL TABLES/);
    expect(panel.getByText(/run this as an admin, then connect with that user/i)).toBeInTheDocument();
    expect(sent("/api/connections")[0].body).toMatchObject({ consent: true });
  });

  it("a saved database opens at its details and joins the list", async () => {
    const user = userEvent.setup();
    clerk.signIn();
    mount({ connections: [], liveAccess: true });
    const panel = await openSources(user);
    await user.click(await panel.findByRole("button", { name: /add a database/i }));
    await fillForm(user, panel);
    await user.click(panel.getByRole("checkbox"));
    await user.click(panel.getByRole("button", { name: /^save$/i }));
    expect(await panel.findByRole("table", { name: /columns of invoices/i })).toBeInTheDocument();
    await user.click(panel.getByRole("button", { name: /back to data sources/i }));
    expect(await panel.findByRole("list", { name: /your databases/i })).toHaveTextContent("Warehouse");
  });

  it("testing without the access code asks for it instead of contacting the database", async () => {
    const user = userEvent.setup();
    clerk.signIn();
    mount({ connections: [] });
    const panel = await openSources(user);
    await user.click(await panel.findByRole("button", { name: /add a database/i }));
    await fillForm(user, panel);
    await user.click(panel.getByRole("button", { name: /test connection/i }));
    await user.type(await screen.findByLabelText("Access code", { selector: "input" }), ACCESS_CODE);
    await user.click(screen.getByRole("button", { name: /unlock live questions/i }));
    expect(sent("/api/connections/test")).toHaveLength(0);
    // With the code, the same button now runs the test.
    await user.click(panel.getByRole("button", { name: /test connection/i }));
    await waitFor(() => expect(sent("/api/connections/test")).toHaveLength(1));
  });

  it("deleting moves a database to the recycle bin, where it can be restored", async () => {
    const user = userEvent.setup();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    clerk.signIn();
    mount({ connections: [SAVED_CONNECTION], liveAccess: true });
    const panel = await openSources(user);
    await user.click(await panel.findByRole("button", { name: /warehouse/i }));
    await user.click(await panel.findByRole("button", { name: /^delete$/i }));
    expect(window.confirm).toHaveBeenCalledWith(expect.stringMatching(/restore it for 7 days/i));

    const bin = within(await panel.findByRole("list", { name: /deleted databases/i }));
    expect(bin.getByText(/deleted for good on 8 dec 2026/i)).toBeInTheDocument();
    expect(panel.queryByRole("list", { name: /your databases/i })).not.toBeInTheDocument();

    await user.click(bin.getByRole("button", { name: /restore "warehouse"/i }));
    expect(await panel.findByRole("list", { name: /your databases/i })).toHaveTextContent("Warehouse");
    expect(sent(`/api/connections/${CONNECTION_ID}/restore`)).toHaveLength(1);
  });

  it("a failing re-check is shown and marks the database as needing attention", async () => {
    const user = userEvent.setup();
    clerk.signIn();
    mount({ connections: [SAVED_CONNECTION], liveAccess: true, connectionReport: REFUSED_REPORT });
    const panel = await openSources(user);
    await user.click(await panel.findByRole("button", { name: /warehouse/i }));
    await user.click(await panel.findByRole("button", { name: /run the check again/i }));
    expect(await panel.findByRole("group", { name: /check result/i })).toHaveTextContent(/can change data/i);
    expect(await panel.findByText("Needs attention")).toBeInTheDocument();
  });
});

describe("Choosing the data source of a conversation", () => {
  it("sends the chosen database with the question, then locks the choice", async () => {
    const user = userEvent.setup();
    clerk.signIn();
    mount({ connections: [SAVED_CONNECTION], liveAccess: true });
    await user.click(await screen.findByRole("combobox", { name: /data source/i }));
    await user.click(await screen.findByRole("option", { name: "Warehouse" }));

    expect(await screen.findByRole("heading", { name: /ask a question about warehouse/i })).toBeInTheDocument();
    // The shop's example questions do not apply to someone else's database.
    expect(screen.queryByRole("list", { name: /example questions/i })).not.toBeInTheDocument();

    await user.type(screen.getByRole("textbox", { name: /your question/i }), "How many invoices are paid?{Enter}");
    await waitFor(() => expect(chatRequests()).toHaveLength(1));
    expect(chatRequests()[0].body).toMatchObject({ connection_id: CONNECTION_ID });
    expect(screen.queryByRole("combobox", { name: /data source/i })).not.toBeInTheDocument();
    expect(screen.getByTestId("thread-source")).toHaveTextContent("Warehouse");
  });

  it("the sample data is the default and sends no connection id", async () => {
    const user = userEvent.setup();
    clerk.signIn();
    mount({ connections: [SAVED_CONNECTION], liveAccess: true });
    expect(await screen.findByRole("combobox", { name: /data source/i })).toHaveTextContent("Sample data");
    await user.click(await screen.findByRole("button", { name: /why did revenue drop/i }));
    await waitFor(() => expect(chatRequests()).toHaveLength(1));
    expect(chatRequests()[0].body).not.toHaveProperty("connection_id");
  });

  it("databases that fail their checks are not offered", async () => {
    clerk.signIn();
    mount({ connections: [{ ...SAVED_CONNECTION, usable: false }], liveAccess: true });
    await screen.findByRole("heading", { name: /ask a question about the shop/i });
    await waitFor(() => expect(sent("/api/connections", "GET")).toHaveLength(1));
    expect(screen.queryByRole("combobox", { name: /data source/i })).not.toBeInTheDocument();
  });

  it("the data profile of a user's database lists its tables instead of the sample profile", async () => {
    const user = userEvent.setup();
    clerk.signIn();
    mount({ connections: [SAVED_CONNECTION], liveAccess: true });
    await user.click(await screen.findByRole("combobox", { name: /data source/i }));
    await user.click(await screen.findByRole("option", { name: "Warehouse" }));
    await user.click(screen.getByRole("button", { name: /data profile/i }));
    const panel = within(await screen.findByRole("region", { name: /data profile/i }));
    expect(await panel.findByRole("table", { name: /columns of invoices/i })).toBeInTheDocument();
    expect(panel.getByText(/coming soon/i)).toBeInTheDocument();
    expect(api.requests.some((r) => r.path === "/api/profiles/sample")).toBe(false);
  });

  it("a source problem from the server links to the data sources panel", async () => {
    const user = userEvent.setup();
    clerk.signIn();
    mount({
      connections: [SAVED_CONNECTION],
      liveAccess: true,
      chatStatus: { status: 409, detail: "'Warehouse' is no longer read-only: Can INSERT into public.orders." },
    });
    await user.click(await screen.findByRole("combobox", { name: /data source/i }));
    await user.click(await screen.findByRole("option", { name: "Warehouse" }));
    await user.type(screen.getByRole("textbox", { name: /your question/i }), "Total?{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(/no longer read-only/i);
    await user.click(screen.getByRole("button", { name: /open data sources/i }));
    const panel = within(await screen.findByRole("region", { name: /data source/i }));
    expect(await panel.findByRole("button", { name: /run the check again/i })).toBeInTheDocument();
  });

  it("'Ask about this database' starts a new conversation pointed at it", async () => {
    const user = userEvent.setup();
    clerk.signIn();
    mount({ connections: [SAVED_CONNECTION], liveAccess: true });
    const panel = await openSources(user);
    await user.click(await panel.findByRole("button", { name: /warehouse/i }));
    await user.click(await panel.findByRole("button", { name: /ask about this database/i }));

    expect(await screen.findByRole("heading", { name: /ask a question about warehouse/i })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /data source/i })).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: /data source/i })).toHaveTextContent("Warehouse");
    await user.type(screen.getByRole("textbox", { name: /your question/i }), "How many invoices?{Enter}");
    await waitFor(() => expect(chatRequests()).toHaveLength(1));
    expect(chatRequests()[0].body).toMatchObject({ connection_id: CONNECTION_ID });
  });

  it("a database that failed its check cannot be asked about", async () => {
    const user = userEvent.setup();
    clerk.signIn();
    mount({ connections: [{ ...SAVED_CONNECTION, usable: false }], liveAccess: true });
    const panel = await openSources(user);
    await user.click(await panel.findByRole("button", { name: /warehouse/i }));
    expect(await panel.findByText(/cannot be asked about/i)).toBeInTheDocument();
    expect(panel.queryByRole("button", { name: /ask about this database/i })).not.toBeInTheDocument();
  });

  it("the data profile can switch between the sample and a saved database", async () => {
    const user = userEvent.setup();
    clerk.signIn();
    mount({ connections: [SAVED_CONNECTION], liveAccess: true });
    await user.click(await screen.findByRole("button", { name: /data profile/i }));
    const region = () => within(screen.getByRole("region", { name: /data profile/i }));
    // Follows the conversation: a new one asks about the sample.
    expect(await region().findByText(/orders from a synthetic shop/i)).toBeInTheDocument();
    const chooser = await region().findByRole("combobox", { name: /data to profile/i });
    expect(chooser).toHaveTextContent("Sample data");

    await user.click(chooser);
    await user.click(await screen.findByRole("option", { name: "Warehouse" }));
    expect(await region().findByRole("table", { name: /columns of invoices/i })).toBeInTheDocument();
    // Only the profile changed: the conversation still asks about the sample.
    expect(screen.getByRole("combobox", { name: /data source/i })).toHaveTextContent("Sample data");

    await user.click(region().getByRole("combobox", { name: /data to profile/i }));
    await user.click(await screen.findByRole("option", { name: "Sample data" }));
    expect(await region().findByText(/orders from a synthetic shop/i)).toBeInTheDocument();
  });

  it("the data profile offers no chooser to someone without saved databases", async () => {
    const user = userEvent.setup();
    clerk.signIn();
    mount({ connections: [], liveAccess: true });
    await waitFor(() => expect(sent("/api/connections", "GET")).toHaveLength(1));
    await user.click(await screen.findByRole("button", { name: /data profile/i }));
    const panel = within(await screen.findByRole("region", { name: /data profile/i }));
    expect(await panel.findByText(/orders from a synthetic shop/i)).toBeInTheDocument();
    expect(panel.queryByRole("combobox", { name: /data to profile/i })).not.toBeInTheDocument();
  });

  it("history marks conversations about a user's database", async () => {
    clerk.signIn();
    mount({
      connections: [SAVED_CONNECTION],
      threads: [
        { thread_id: "t1", title: "Paid invoices", created_at: "2026-12-01T09:00:00Z", updated_at: "2026-12-01T09:00:00Z", connection_id: CONNECTION_ID },
        { thread_id: "t2", title: "Returns", created_at: "2026-12-01T09:00:00Z", updated_at: "2026-12-01T09:00:00Z", connection_id: null },
      ],
    });
    const nav = within(await screen.findByRole("navigation", { name: /workspace/i }));
    const item = await nav.findByRole("button", { name: /^paid invoices/i });
    await waitFor(() => expect(item).toHaveTextContent(/asks about warehouse/i));
    expect(nav.getByRole("button", { name: /^returns/i })).not.toHaveTextContent(/asks about/i);
  });
});
