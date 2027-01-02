import { EmptyState } from "../../components/common/empty-state";
import { formatVND } from "../../lib/format";
import { BarChart } from "./charts/bar-chart";
import { ChartCard } from "./charts/chart-card";
import { describeTrend, isAllZero } from "./charts/chart-math";
import { StackedBar } from "./charts/stacked-bar";
import { DASHBOARD_LINKS, getTrends } from "./dashboard-service";
import { SectionBody } from "./section-body";
import type { MonthlyRevenue, PaymentStatusSplit } from "./types";
import { useSection } from "./use-section";

const NOT_ENOUGH_DATA = <EmptyState title="Not enough data yet" body="This chart fills in as you bill and teach." art={null} />;

function RevenueChart() {
  const { state, retry } = useSection("trends", getTrends);
  return (
    <ChartCard
      title="Billed revenue"
      description="What you billed each month over the last 6 months."
      linkTo={DASHBOARD_LINKS.tuition}
      linkLabel="View tuition"
    >
      <SectionBody<MonthlyRevenue[]>
        name="billed revenue"
        state={state.status === "ready" ? { status: "ready", data: state.data.revenueByMonth } : state}
        onRetry={retry}
        isEmpty={(data) => data.length === 0 || isAllZero(data.map((point) => point.amount))}
        empty={NOT_ENOUGH_DATA}
      >
        {(data) => (
          <BarChart
            data={data.map((point) => ({ label: point.label, value: point.amount }))}
            highlightIndex={data.length - 1}
            formatValue={formatVND}
            ariaLabel={describeTrend({
              subject: "Billed revenue",
              unit: "month",
              first: data[0].amount,
              last: data[data.length - 1].amount,
              count: data.length,
              format: formatVND,
            })}
            caption="Billed revenue by month"
            labelHeader="Month"
            valueHeader="Billed"
          />
        )}
      </SectionBody>
    </ChartCard>
  );
}

function PaymentStatusChart() {
  const { state, retry } = useSection("trends", getTrends);
  return (
    <ChartCard
      title="Payment status this month"
      description="How this month's billed tuition splits between paid, unpaid and overdue."
      linkTo={DASHBOARD_LINKS.tuition}
      linkLabel="View tuition"
    >
      <SectionBody<PaymentStatusSplit>
        name="payment status"
        state={state.status === "ready" ? { status: "ready", data: state.data.paymentStatusThisMonth } : state}
        onRetry={retry}
        isEmpty={(data) => isAllZero([data.paid, data.unpaid, data.overdue])}
        empty={NOT_ENOUGH_DATA}
      >
        {(data) => (
          <StackedBar
            segments={[
              { label: "Paid", value: data.paid, look: "solid" },
              { label: "Unpaid", value: data.unpaid, look: "light" },
              { label: "Overdue", value: data.overdue, look: "hatch" },
            ]}
            formatValue={formatVND}
            totalLabel="Total billed"
            ariaLabel={`Payment status this month: Paid ${formatVND(data.paid)}, unpaid ${formatVND(data.unpaid)}, overdue ${formatVND(data.overdue)}, total ${formatVND(data.paid + data.unpaid + data.overdue)}`}
            caption="Billed tuition this month by payment status"
            headers={["Status", "Amount", "Share"]}
          />
        )}
      </SectionBody>
    </ChartCard>
  );
}

/** Two small charts side by side. Each loads on its own, so one failing chart does not break the others. */
export function TrendsSection() {
  return (
    <section className="trends" aria-labelledby="dash-trends-title">
      <h2 id="dash-trends-title" className="dash-section__title">
        Trends
      </h2>
      <div className="trends__grid">
        <RevenueChart />
        <PaymentStatusChart />
      </div>
    </section>
  );
}
