import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { WeekGrid } from "../src/components/ui";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 28, 9, 30));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const line = (container: HTMLElement) => container.querySelector<HTMLElement>(".pw-week__now");

it("marks the current time in today's column and moves it on", () => {
  const { container } = render(<WeekGrid sessions={[]} startHour={8} endHour={22} hourHeight={60} />);
  expect(line(container)?.style.top).toBe("90px");
  expect(line(container)?.closest(".pw-week__col")?.classList.contains("is-today")).toBe(true);
  act(() => void vi.advanceTimersByTime(60_000));
  expect(line(container)?.style.top).toBe("91px");
});

it("shows no line in another week or outside the visible hours", () => {
  const other = render(<WeekGrid sessions={[]} weekStart="2026-12-14" />);
  expect(line(other.container)).toBeNull();
  const late = render(<WeekGrid sessions={[]} startHour={10} endHour={22} />);
  expect(line(late.container)).toBeNull();
});
