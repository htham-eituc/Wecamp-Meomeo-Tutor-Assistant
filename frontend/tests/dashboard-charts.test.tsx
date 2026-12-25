import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

import { BarChart } from "../src/features/dashboard/charts/bar-chart";
import { shortVnd } from "../src/features/dashboard/charts/chart-math";
import { StackedBar } from "../src/features/dashboard/charts/stacked-bar";
import { mockTrends } from "../src/features/dashboard/fixtures";

afterEach(cleanup);

const data = [
  { label: "Oct", value: 14_200_000 },
  { label: "Nov", value: 16_900_000 },
  { label: "Dec", value: 18_500_000 },
];

it("the table alternative shows the same numbers as the bar labels", async () => {
  render(
    <BarChart
      data={data}
      highlightIndex={2}
      formatValue={shortVnd}
      ariaLabel="Billed revenue rose from 14.2M to 18.5M over 3 months"
      caption="Billed revenue by month"
      labelHeader="Month"
      valueHeader="Billed"
    />,
  );
  const chart = screen.getByRole("img", { name: "Billed revenue rose from 14.2M to 18.5M over 3 months" });
  const labels = Array.from(chart.querySelectorAll("text")).map((node) => node.textContent);
  for (const datum of data) {
    expect(labels).toContain(shortVnd(datum.value));
    expect(labels).toContain(datum.label);
  }

  const toggle = screen.getByText("View as table");
  await userEvent.click(toggle);
  const table = screen.getByRole("table", { name: "Billed revenue by month" });
  const rows = within(table).getAllByRole("row").slice(1);
  expect(rows.map((row) => within(row).getByRole("rowheader").textContent)).toEqual(["Oct", "Nov", "Dec"]);
  expect(rows.map((row) => within(row).getByRole("cell").textContent)).toEqual(["14.2M", "16.9M", "18.5M"]);
  expect(within(table).getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Month", "Billed"]);
});

it("the payment status bar names each segment with its amount and a total, in text", async () => {
  render(
    <StackedBar
      segments={[
        { label: "Paid", value: 12_150_000, look: "solid" },
        { label: "Unpaid", value: 3_450_000, look: "light" },
        { label: "Overdue", value: 2_800_000, look: "hatch" },
      ]}
      formatValue={shortVnd}
      totalLabel="Total billed"
      ariaLabel="Payment status this month"
      caption="Billed tuition by payment status"
      headers={["Status", "Amount", "Share"]}
    />,
  );
  const text = document.querySelector(".chart__legend")!.textContent!;
  expect(text).toContain("Paid 12.2M");
  expect(text).toContain("Unpaid 3.5M");
  expect(text).toContain("Overdue 2.8M");
  expect(document.querySelector(".chart__total")!.textContent).toContain("18.4M");
  await userEvent.click(screen.getByText("View as table"));
  const rows = within(screen.getByRole("table")).getAllByRole("row");
  expect(rows).toHaveLength(5);
});

it("mock trends are deterministic, ordered, and labelled from today", () => {
  const a = mockTrends(new Date(2026, 11, 25));
  const b = mockTrends(new Date(2026, 11, 25));
  expect(a).toEqual(b);
  expect(a.revenueByMonth.map((m) => m.label)).toEqual(["Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]);
  expect(a.revenueByMonth[5].month).toBe("2026-12");
  const c = mockTrends(new Date(2027, 0, 10));
  expect(c.revenueByMonth.map((m) => m.label)).toEqual(["Aug", "Sep", "Oct", "Nov", "Dec", "Jan"]);
  const split = a.paymentStatusThisMonth;
  expect(split.paid + split.unpaid + split.overdue).toBe(a.revenueByMonth[5].amount);
});

it("the dashboard trends section shows revenue and payment status, each with its own link and table", async () => {
  const { TrendsSection } = await import("../src/features/dashboard/trends-section");
  render(
    <MemoryRouter>
      <TrendsSection />
    </MemoryRouter>,
  );
  expect(await screen.findByRole("img", { name: /Billed revenue rose from 14\.2M to 18\.4M over 6 months/ })).toBeTruthy();
  expect(await screen.findByRole("img", { name: /Payment status this month/ })).toBeTruthy();
  expect(screen.getAllByRole("link", { name: "View tuition" })).toHaveLength(2);
  expect(screen.queryByText(/attendance/i)).toBeNull();
  expect(screen.getAllByText("View as table")).toHaveLength(2);
  expect(screen.queryByText("Trends")).not.toBeNull();
});
