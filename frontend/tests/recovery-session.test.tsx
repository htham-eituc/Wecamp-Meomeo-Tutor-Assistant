import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "./test-utils";
import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import { AuthProvider } from "../src/auth/auth-provider";
import { useAuth } from "../src/auth/auth-context";

const sdk = vi.hoisted(() => ({
  session: null as Session | null,
  listener: null as ((event: AuthChangeEvent, session: Session | null) => void) | null,
}));
vi.mock("../src/lib/supabase", () => {
  const auth = {
    initialize: async () => ({ error: null }),
    getSession: async () => ({ data: { session: sdk.session }, error: null }),
    onAuthStateChange: (listener: typeof sdk.listener) => {
      sdk.listener = listener;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    },
  };
  return { supabase: { auth }, authClient: () => ({ auth }), oauthCallbackError: "" };
});
vi.mock("../src/services/api", () => ({ apiRequest: vi.fn(async () => ({ profile: null })), ApiError: class extends Error {} }));

function session(id: string): Session {
  return { user: { id: "user" }, access_token: `header.${btoa(JSON.stringify({ session_id: id }))}.signature` } as Session;
}
function Status() {
  const { initialized, recovering } = useAuth();
  return <p>{!initialized ? "initializing" : recovering ? "recovery" : "normal"}</p>;
}
beforeEach(() => { sessionStorage.clear(); sdk.session = session("recovery-session"); });
afterEach(cleanup);

it("restores recovery after refresh and focus, but clears it for a new sign-in", async () => {
  const page = render(<AuthProvider><Status /></AuthProvider>);
  await screen.findByText("normal");
  act(() => { sdk.listener!("PASSWORD_RECOVERY", sdk.session); });
  expect(screen.getByText("recovery")).toBeTruthy();
  page.unmount();
  render(<AuthProvider><Status /></AuthProvider>);
  await screen.findByText("recovery");
  act(() => { sdk.listener!("SIGNED_IN", sdk.session); });
  expect(screen.getByText("recovery")).toBeTruthy();
  act(() => { sdk.listener!("SIGNED_IN", session("different-session")); });
  expect(screen.getByText("normal")).toBeTruthy();
  expect(sessionStorage.length).toBe(0);
});

it("clears recovery when signed out", async () => {
  render(<AuthProvider><Status /></AuthProvider>);
  await screen.findByText("normal");
  act(() => { sdk.listener!("PASSWORD_RECOVERY", sdk.session); });
  act(() => { sdk.listener!("SIGNED_OUT", null); });
  expect(screen.getByText("normal")).toBeTruthy();
  expect(sessionStorage.length).toBe(0);
});
