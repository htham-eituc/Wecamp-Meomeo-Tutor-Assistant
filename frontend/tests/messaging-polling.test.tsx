import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";

import { usePolling } from "../src/features/messaging/use-polling";

function Probe({ callback, enabled }: { callback: () => void; enabled: boolean }) {
  usePolling(callback, 1000, enabled);
  return null;
}

function setHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event("visibilitychange"));
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setHidden(false);
});

it("polls on an interval, pauses while the tab is hidden and stops when disabled or unmounted", () => {
  vi.useFakeTimers();
  const callback = vi.fn();
  const view = render(<Probe callback={callback} enabled />);
  vi.advanceTimersByTime(3000);
  expect(callback).toHaveBeenCalledTimes(3);

  setHidden(true);
  callback.mockClear();
  vi.advanceTimersByTime(3000);
  expect(callback).not.toHaveBeenCalled();

  setHidden(false); // one immediate refresh when the tab returns
  expect(callback).toHaveBeenCalledTimes(1);

  callback.mockClear();
  view.rerender(<Probe callback={callback} enabled={false} />);
  vi.advanceTimersByTime(3000);
  expect(callback).not.toHaveBeenCalled();

  view.rerender(<Probe callback={callback} enabled />);
  view.unmount();
  vi.advanceTimersByTime(3000);
  expect(callback).not.toHaveBeenCalled();
});
