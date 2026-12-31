import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import { GlobalSearch } from "../src/components/layout/global-search";
import { authedRequest } from "../src/services/authed";

vi.mock("../src/services/authed");
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it("debounces input, groups matches and links to the Vietnam calendar date", async () => {
  vi.mocked(authedRequest).mockResolvedValue({
    students: [{ id: "s", fullName: "Minh" }],
    classes: [{ id: "c", name: "Algebra", subject: "Math", status: "DRAFT" }],
    sessions: [{ id: "l", className: "Math", startsAt: "2026-12-25T18:00:00Z" }],
    notes: [],
  });
  const user = userEvent.setup();
  render(<MemoryRouter><GlobalSearch /></MemoryRouter>);
  await user.click(screen.getByRole("button", { name: "Global search" }));
  const input = screen.getByRole("searchbox");
  expect(document.activeElement).toBe(input);
  await user.type(input, " minhh");
  expect(authedRequest).not.toHaveBeenCalled();
  const lesson = await screen.findByRole("link", { name: /^Math/ });
  expect(lesson.getAttribute("href")).toBe("/tutor/calendar?calendarDate=2026-12-26");
  expect(screen.getByRole("link", { name: "Minh" }).getAttribute("href")).toBe("/tutor/students");
  expect(authedRequest).toHaveBeenCalledTimes(1);
  expect(vi.mocked(authedRequest).mock.calls[0][0]).toBe("/api/search?q=minhh");
  const filter = screen.getByLabelText("Filter by record type");
  await user.selectOptions(filter, "classes");
  expect(screen.getByRole("link", { name: /Algebra/ }).getAttribute("href")).toBe("/tutor/classes/c");
  expect(screen.queryByRole("link", { name: "Minh" })).toBeNull();
  await user.selectOptions(filter, "notes");
  expect(screen.getByText("No matches found.")).toBeTruthy();
  await user.selectOptions(filter, "sessions");
  expect(authedRequest).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole("link", { name: /Math/ }));
  expect(screen.queryByRole("dialog")).toBeNull();
});
