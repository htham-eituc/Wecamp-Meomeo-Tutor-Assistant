import { beforeEach, expect, it, vi } from "vitest";

import { authedRequest } from "../src/services/authed";
import {
  getDashboardLessons,
  getDashboardStats,
  getPaymentStatus,
  getRevenueTrend,
  getUnpaidBills,
} from "../src/features/dashboard/dashboard-service";
import type { Trends } from "../src/features/dashboard/types";

vi.mock("../src/services/authed", () => ({ authedRequest: vi.fn() }));

const request = vi.mocked(authedRequest);
const trends: Trends = {
  revenueByMonth: [{ month: "2026-12", label: "Dec", amount: 900_000 }],
  paymentStatusThisMonth: { paid: 600_000, unpaid: 0, overdue: 300_000 },
};

beforeEach(() => {
  request.mockReset();
});

it("each section reads its own dashboard endpoint and returns the body as it is", async () => {
  const stats = { activeStudents: 3, attendanceRate: 0.5, billedRevenue: 900_000, unpaidCount: 1, unpaidAmount: 300_000 };
  request.mockImplementation(async (path: string) => {
    switch (path) {
      case "/api/dashboard/stats": return stats;
      case "/api/dashboard/lessons": return [];
      case "/api/dashboard/unpaid-bills": return [];
      default: return trends;
    }
  });
  expect(await getDashboardStats()).toBe(stats);
  expect(await getDashboardLessons()).toEqual([]);
  expect(await getUnpaidBills()).toEqual([]);
  expect(request.mock.calls.map(([path]) => path)).toEqual([
    "/api/dashboard/stats",
    "/api/dashboard/lessons",
    "/api/dashboard/unpaid-bills",
  ]);
});

it("both charts are cut from the one trends response", async () => {
  request.mockResolvedValue(trends);
  expect(await getRevenueTrend()).toBe(trends.revenueByMonth);
  expect(await getPaymentStatus()).toBe(trends.paymentStatusThisMonth);
  expect(request.mock.calls.every(([path]) => path === "/api/dashboard/trends")).toBe(true);
});

it("a failed request reaches the caller, so the section can show its own error", async () => {
  request.mockImplementation(async () => { throw new Error("Unable to load the dashboard."); });
  const message = await getDashboardStats().then(() => "resolved", (error: Error) => error.message);
  expect(message).toBe("Unable to load the dashboard.");
});
