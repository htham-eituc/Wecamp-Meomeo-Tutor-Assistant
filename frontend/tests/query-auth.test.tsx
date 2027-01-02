import { getComposerDraftStore, resetComposerDrafts } from "../src/features/messaging/composer-drafts";
import { appearanceStore } from "../src/stores/appearance-store";
import type { MessagingService } from "../src/features/messaging/messaging-service";
import type { DocumentNode } from "@wecamp/messaging";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryClientProvider } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import { act, cleanup, fireEvent, render, screen, waitFor } from "./test-utils";
import { AuthProvider } from "../src/auth/auth-provider";
import { MfaGate } from "../src/auth/mfa-gate";
import { useAuth } from "../src/auth/auth-context";
import { createQueryClient, queryKeys } from "../src/lib/query-client";
import { apiRequest, ApiError } from "../src/services/api";

const auth = vi.hoisted(() => ({
  current: null as Session | null,
  changed: undefined as ((event: string, session: Session | null) => void) | undefined,
  signOut: vi.fn(),
}));
vi.mock("../src/lib/supabase", () => {
  const client = { auth: {
    initialize: async () => ({ error: null }),
    getSession: async () => ({ data: { session: auth.current }, error: null }),
    onAuthStateChange: (listener: typeof auth.changed) => { auth.changed = listener; return { data: { subscription: { unsubscribe: () => undefined } } }; },
    signOut: auth.signOut,
  } };
  return { supabase: client, authClient: () => client, oauthCallbackError: "" };
});
vi.mock("../src/services/api", async importOriginal => ({ ...await importOriginal<typeof import("../src/services/api")>(), apiRequest: vi.fn() }));
const request = vi.mocked(apiRequest);
const privateDoc: DocumentNode = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Private draft" }] }] };
const session = (id: string, token = id) => ({ user: { id }, access_token: token } as Session);
const profile = (id: string) => ({ profile: { id, role: "TUTOR", fullName: id, avatarPath: null, bio: null, credentialSummary: null, timeZone: "Asia/Ho_Chi_Minh" } });

function Account() {
  const state = useAuth();
  return <>
    <p>{state.loading ? "loading account" : state.profile?.fullName ?? "signed out"}</p>
    <button onClick={() => { void state.signOut().catch(() => undefined); }}>Logout</button>
  </>;
}
beforeEach(() => {
  auth.current = session("alice");
  auth.signOut.mockReset().mockResolvedValue({ error: null });
  request.mockReset().mockImplementation(async (_path, init) => profile(new Headers(init?.headers).get("Authorization")!.slice(7)));
  localStorage.clear();
  void appearanceStore.persist.rehydrate();
  resetComposerDrafts();
});
afterEach(() => { cleanup(); resetComposerDrafts(); });

it("shares /api/me between auth and the MFA gate and clears private caches on logout", async () => {
  const client = createQueryClient();
  render(<QueryClientProvider client={client}><AuthProvider><MfaGate><Account /></MfaGate></AuthProvider></QueryClientProvider>);
  await screen.findByText("alice");
  expect(request).toHaveBeenCalledTimes(1);
  client.setQueryData(queryKeys.resource("alice", "students"), ["private student"]);
  const drafts = getComposerDraftStore({} as MessagingService, "conversation");
  drafts.getState().setDoc(privateDoc);
  appearanceStore.setState({ themeChoice: "dark", sidebarCollapsed: true });
  fireEvent.click(screen.getByRole("button", { name: "Logout" }));
  await screen.findByText("signed out");
  expect(client.getQueryData(queryKeys.resource("alice", "students"))).toBeUndefined();
  expect(client.getQueryCache().getAll().some(query => query.queryKey[1] === "alice")).toBe(false);
  expect(drafts.getState().doc).toBeUndefined();
  drafts.getState().setDoc(privateDoc);
  expect(drafts.getState().doc).toBeUndefined();
  expect(appearanceStore.getState()).toMatchObject({ themeChoice: "dark", sidebarCollapsed: true });
  client.clear();
});

it("account switching never exposes the previous profile or cached records while the new account loads", async () => {
  const client = createQueryClient();
  render(<QueryClientProvider client={client}><AuthProvider><Account /></AuthProvider></QueryClientProvider>);
  await screen.findByText("alice");
  client.setQueryData(queryKeys.resource("alice", "students"), ["private student"]);
  const drafts = getComposerDraftStore({} as MessagingService, "conversation");
  drafts.getState().setDoc(privateDoc);
  appearanceStore.setState({ themeChoice: "dark", sidebarCollapsed: true });
  let finish!: (value: ReturnType<typeof profile>) => void;
  request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  act(() => auth.changed!("SIGNED_IN", session("bob")));
  expect(screen.queryByText("alice")).toBeNull();
  expect(screen.getByText("loading account")).toBeTruthy();
  expect(client.getQueryData(queryKeys.resource("alice", "students"))).toBeUndefined();
  await act(async () => finish(profile("bob")));
  await screen.findByText("bob");
  expect(client.getQueryCache().getAll().some(query => query.queryKey[1] === "alice")).toBe(false);
  expect(drafts.getState().doc).toBeUndefined();
  drafts.getState().setDoc(privateDoc);
  expect(drafts.getState().doc).toBeUndefined();
  expect(appearanceStore.getState()).toMatchObject({ themeChoice: "dark", sidebarCollapsed: true });
  client.clear();
});

it("a failed logout retains the current account and its cache", async () => {
  const client = createQueryClient();
  auth.signOut.mockResolvedValue({ error: new Error("offline") });
  render(<QueryClientProvider client={client}><AuthProvider><Account /></AuthProvider></QueryClientProvider>);
  await screen.findByText("alice");
  client.setQueryData(queryKeys.resource("alice", "students"), ["private student"]);
  const drafts = getComposerDraftStore({} as MessagingService, "conversation");
  drafts.getState().setDoc(privateDoc);
  appearanceStore.setState({ themeChoice: "dark", sidebarCollapsed: true });
  fireEvent.click(screen.getByRole("button", { name: "Logout" }));
  await waitFor(() => expect(auth.signOut).toHaveBeenCalledTimes(1));
  expect(screen.getByText("alice")).toBeTruthy();
  expect(client.getQueryData(queryKeys.resource("alice", "students"))).toEqual(["private student"]);
  expect(drafts.getState().doc).toEqual(privateDoc);
  client.clear();
});

it("token renewal revalidates the profile without losing it on network errors and respects access denial", async () => {
  const client = createQueryClient();
  render(<QueryClientProvider client={client}><AuthProvider><Account /></AuthProvider></QueryClientProvider>);
  await screen.findByText("alice");
  const drafts = getComposerDraftStore({} as MessagingService, "conversation");
  drafts.getState().setDoc(privateDoc);
  request.mockRejectedValueOnce(new Error("offline"));
  act(() => auth.changed!("TOKEN_REFRESHED", session("alice", "renewed")));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(drafts.getState().doc).toEqual(privateDoc);
  expect(screen.getByText("alice")).toBeTruthy();
  request.mockRejectedValueOnce(new ApiError(403, "Access revoked"));
  act(() => auth.changed!("TOKEN_REFRESHED", session("alice", "revoked")));
  await screen.findByText("signed out");
  expect(screen.queryByText("alice")).toBeNull();
  client.clear();
});
