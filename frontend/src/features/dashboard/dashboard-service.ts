import { authedRequest } from "../../services/authed";
import { MOCK_STATS, mockLessons, mockTrends, mockUnpaidBills } from "./fixtures";
import type {
  DashboardLesson,
  DashboardLinks,
  DashboardStats,
  MonthlyRevenue,
  PaymentStatusSplit,
  Trends,
  UnpaidBill,
} from "./types";

/** Where each link on the dashboard goes. The target pages do not read filters from the URL yet. */
export const DASHBOARD_LINKS: DashboardLinks = {
  students: "/tutor/students",
  attendance: "/tutor/attendance",
  calendar: "/tutor/calendar",
  tuition: "/tutor/tuition",
  unpaidTuition: "/tutor/tuition?status=unpaid",
  billedTuition: "/tutor/tuition?period=this-month",
};

type Providers = {
  stats: () => Promise<DashboardStats>;
  lessons: () => Promise<DashboardLesson[]>;
  unpaidBills: () => Promise<UnpaidBill[]>;
  trends: () => Promise<Trends>;
};

/**
 * The one place that picks where each section's data comes from.
 * To move a section to the backend, add its function to `apiProviders` and set it to "api".
 */
const SOURCES: Record<keyof Providers, "mock" | "api"> = {
  stats: "api",
  lessons: "api",
  unpaidBills: "api",
  trends: "api",
};

const MOCK_DELAY_MS = 250;
const wait = () => new Promise((resolve) => setTimeout(resolve, MOCK_DELAY_MS));

const mockProviders: Providers = {
  async stats() {
    await wait();
    return MOCK_STATS;
  },
  async lessons() {
    await wait();
    return mockLessons(new Date());
  },
  async unpaidBills() {
    await wait();
    return mockUnpaidBills(new Date());
  },
  async trends() {
    await wait();
    return mockTrends(new Date());
  },
};

/** The backend answers in the same shapes as ./types, so nothing is mapped here. */
const apiProviders: Partial<Providers> = {
  stats: () => authedRequest<DashboardStats>("/api/dashboard/stats"),
  lessons: () => authedRequest<DashboardLesson[]>("/api/dashboard/lessons"),
  unpaidBills: () => authedRequest<UnpaidBill[]>("/api/dashboard/unpaid-bills"),
  trends: () => authedRequest<Trends>("/api/dashboard/trends"),
};

function provider<K extends keyof Providers>(section: K): Providers[K] {
  if (SOURCES[section] === "api") {
    const real = apiProviders[section];
    if (!real) throw new Error(`No API provider for dashboard section "${section}".`);
    return real as Providers[K];
  }
  return mockProviders[section];
}

export const getDashboardStats = (): Promise<DashboardStats> => provider("stats")();
/** Lessons from today onward. The page splits them into today and later this week. */
export const getDashboardLessons = (): Promise<DashboardLesson[]> => provider("lessons")();
/** All unpaid bills, in any order. */
export const getUnpaidBills = (): Promise<UnpaidBill[]> => provider("unpaidBills")();

/** The trend series. Charts load them one by one below, so one failure stays in its own card. */
export const getTrends = (): Promise<Trends> => provider("trends")();
/** Billed revenue for the last 6 months, oldest first. */
export const getRevenueTrend = async (): Promise<MonthlyRevenue[]> => (await getTrends()).revenueByMonth;
/** What was billed this month, split by payment status. */
export const getPaymentStatus = async (): Promise<PaymentStatusSplit> => (await getTrends()).paymentStatusThisMonth;
