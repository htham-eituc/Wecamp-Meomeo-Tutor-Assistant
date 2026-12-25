import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fetchClasses } from "../src/services/class-service";

const auth = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock("../src/lib/supabase", () => ({ authClient: () => ({ auth }) }));
const fetchMock = vi.fn<typeof fetch>();
const emptyList = () => Response.json({ items: [] });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  auth.getSession.mockResolvedValue({ data: { session: { access_token: "account-one" } } });
});
afterEach(() => vi.unstubAllGlobals());

it("shares concurrent reads and fetches fresh data after completion", async () => {
  let finish!: (value: Response) => void;
  fetchMock.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const first = fetchClasses();
  const second = fetchClasses();
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  finish(emptyList());
  expect(await first).toEqual([]);
  expect(await second).toEqual([]);
  fetchMock.mockResolvedValueOnce(emptyList());
  await fetchClasses();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("keeps requests for different filters and sessions separate", async () => {
  const resolvers: Array<(value: Response) => void> = [];
  fetchMock.mockImplementation(() => new Promise((resolve) => { resolvers.push(resolve); }));
  const first = fetchClasses();
  const filtered = fetchClasses("DRAFT");
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  auth.getSession.mockResolvedValue({ data: { session: { access_token: "account-two" } } });
  const otherAccount = fetchClasses();
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
  resolvers.forEach((resolve) => resolve(emptyList()));
  await Promise.all([first, filtered, otherAccount]);
});

it("discards failed requests so a retry can succeed", async () => {
  let fail!: (reason: Error) => void;
  fetchMock.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
  const rejection = expect(Promise.all([fetchClasses(), fetchClasses()])).rejects.toThrow("Network unavailable");
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  fail(new Error("Network unavailable"));
  await rejection;
  fetchMock.mockResolvedValueOnce(emptyList());
  expect(await fetchClasses()).toEqual([]);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
