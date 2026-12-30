import { StatCard } from "../../components/ui";
import { formatVND } from "../../lib/format";
import type { StudentBill } from "./student-portal-service";

/** What the student still owes. It stands out, with the next step, only while a bill is unpaid. */
export function RemainingCard({ bills }: { bills: StudentBill[] }) {
  const remaining = bills.reduce((sum, bill) => sum + bill.remaining, 0);
  const unpaid = bills.filter((bill) => bill.status === "UNPAID").length;
  const due = remaining > 0;
  const hint = due
    ? `${unpaid} unpaid ${unpaid === 1 ? "bill" : "bills"} · Pay your tutor directly`
    : bills.length === 0 ? "No bills yet" : "All settled";
  return (
    <StatCard
      label="Remaining"
      value={formatVND(remaining)}
      hint={hint}
      icon={due ? "alert" : "wallet"}
      tone={due ? "accent" : undefined}
      className={due ? "student-stat--due" : undefined}
    />
  );
}
