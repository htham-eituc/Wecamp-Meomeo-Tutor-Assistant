import { afterEach, expect, it, vi } from "vitest";
import { focusManager, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "./test-utils";
import { useServerQuery } from "../src/hooks/use-server-query";
import { createQueryClient } from "../src/lib/query-client";

function Probe({ load, enabled }: { load: () => Promise<number>; enabled: boolean }) {
  useServerQuery(["polling-probe"], load, { enabled, staleTime: 0, refetchInterval: 1000, refetchOnWindowFocus: true });
  return null;
}
afterEach(() => { cleanup(); vi.useRealTimers(); focusManager.setFocused(undefined); });
it("query polling pauses while hidden, catches up on focus, and stops when disabled or unmounted", async () => {
  vi.useFakeTimers();
  const client = createQueryClient();
  const load = vi.fn().mockResolvedValue(1);
  const element = (enabled: boolean) => <QueryClientProvider client={client}><Probe load={load} enabled={enabled} /></QueryClientProvider>;
  const view = render(element(true));
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(load).toHaveBeenCalledTimes(4);
  focusManager.setFocused(false);
  load.mockClear();
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(load).not.toHaveBeenCalled();
  await act(async () => { focusManager.setFocused(true); });
  expect(load).toHaveBeenCalledTimes(1);
  view.rerender(element(false));
  load.mockClear();
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(load).not.toHaveBeenCalled();
  view.unmount();
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(load).not.toHaveBeenCalled();
  client.clear();
});
