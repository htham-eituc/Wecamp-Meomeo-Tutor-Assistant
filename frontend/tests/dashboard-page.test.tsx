import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

import * as service from "../src/features/dashboard/dashboard-service";
import { DashboardPage } from "../src/pages/tutor/dashboard";

vi.mock("../src/features/dashboard/dashboard-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/features/dashboard/dashboard-service")>();
  return { ...actual, getRevenueTrend: vi.fn(actual.getRevenueTrend), getPaymentStatus: vi.fn(actual.getPaymentStatus) };
});

const real = await vi.importActual<typeof import("../src/features/dashboard/dashboard-service")>("../src/features/dashboard/dashboard-service");

beforeEach(() => {
  vi.mocked(service.getRevenueTrend).mockImplementation(real.getRevenueTrend);
  vi.mocked(service.getPaymentStatus).mockImplementation(real.getPaymentStatus);
});
afterEach(cleanup);

function renderPage() {
  return render(
    <MemoryRouter>
      <DashboardPage />
    </MemoryRouter>,
  );
}

it("puts the lessons and unpaid bills above Trends, each part in its own box", async () => {
  renderPage();
  const trends = await screen.findByRole("heading", { name: "Trends" });
  const lessons = screen.getByRole("heading", { name: "Today's lessons" });
  const unpaid = screen.getByRole("heading", { name: "Unpaid bills" });
  expect(lessons.compareDocumentPosition(trends) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(unpaid.compareDocumentPosition(trends) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(lessons.closest(".pw-card")).not.toBeNull();
  expect(unpaid.closest(".pw-card")).not.toBeNull();
  expect(lessons.closest(".pw-card")).not.toBe(unpaid.closest(".pw-card"));
  expect((await screen.findByRole("heading", { name: "Billed revenue" })).closest(".pw-card")).not.toBeNull();
  expect(screen.getByRole("heading", { name: "Payment status this month" }).closest(".pw-card")).not.toBeNull();
});

it("gives the lessons and bills boxes their shortcuts", async () => {
  renderPage();
  await screen.findByRole("heading", { name: "Trends" });
  expect(screen.getByRole("link", { name: "View calendar" }).getAttribute("href")).toBe("/tutor/calendar");
  expect((await screen.findByRole("link", { name: "View all 5 bills" })).getAttribute("href")).toBe("/tutor/tuition?status=unpaid");
  expect(screen.getByText("Showing 3 of 5")).toBeTruthy();
  const tuitionLinks = await screen.findAllByRole("link", { name: "View tuition" });
  expect(tuitionLinks.map((link) => link.getAttribute("href"))).toEqual(["/tutor/tuition", "/tutor/tuition"]);
});

it("one failing chart shows its own error with Retry and the others keep working", async () => {
  vi.mocked(service.getRevenueTrend).mockRejectedValueOnce(new Error("boom"));
  renderPage();
  expect(await screen.findByText("Could not load billed revenue")).toBeTruthy();
  expect(await screen.findByRole("img", { name: /Payment status this month/ })).toBeTruthy();
  expect(await screen.findByRole("heading", { name: "Unpaid bills" })).toBeTruthy();

  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByRole("img", { name: /Billed revenue rose from/ })).toBeTruthy();
  expect(screen.queryByText("Could not load billed revenue")).toBeNull();
});

it("shows the loading status per chart, then 'Not enough data yet' for an empty chart", async () => {
  vi.mocked(service.getPaymentStatus).mockResolvedValueOnce({ paid: 0, unpaid: 0, overdue: 0 });
  renderPage();
  expect(screen.getAllByRole("status").some((node) => node.textContent?.includes("Loading billed revenue"))).toBe(true);
  expect(screen.getAllByRole("status").some((node) => node.textContent?.includes("Loading payment status"))).toBe(true);
  const card = (await screen.findByRole("heading", { name: "Payment status this month" })).closest(".pw-card") as HTMLElement;
  expect(await within(card).findByText("Not enough data yet")).toBeTruthy();
  expect(await screen.findByRole("img", { name: /Billed revenue/ })).toBeTruthy();
});
