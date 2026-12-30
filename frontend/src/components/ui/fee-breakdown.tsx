import { cx } from "../../lib/cx";
import { formatVND } from "../../lib/format";
import { Badge } from "./badge";
import { StatusBadge } from "./status-badge";

export type FeeRow = {
  date: string;
  label: string;
  rate: number;
  kind?: "makeup" | "absent";
  /** Set to false for a session that is shown but not charged. */
  counted?: boolean;
};

type FeeBreakdownProps = {
  student: string;
  month: string;
  rows: FeeRow[];
  paid?: number;
  className?: string;
};

export function FeeBreakdown({ student, month, rows, paid = 0, className }: FeeBreakdownProps) {
  const total = rows.reduce((sum, row) => sum + (row.counted === false ? 0 : row.rate), 0);
  const due = Math.max(total - paid, 0);

  return (
    <section className={cx("pw-fee", className)}>
      <header className="pw-fee__head">
        <div>
          <h3 className="pw-fee__title">{student}</h3>
          <p className="pw-fee__month">{month}</p>
        </div>
        <StatusBadge status={due === 0 ? "paid" : paid > 0 ? "partial" : "unpaid"} />
      </header>
      <div className="pw-fee__scroll">
        <table className="pw-table">
          <caption className="pw-visually-hidden">
            {`Session-by-session fee breakdown for ${student}, ${month}`}
          </caption>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Session</th>
              <th scope="col" className="pw-table__num">Rate</th>
              <th scope="col" className="pw-table__num">Charged</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => {
              const counted = row.counted !== false;
              return (
                <tr key={index}>
                  <td className="pw-num">{row.date}</td>
                  <td>
                    <span className="pw-table__session">
                      {row.label}
                      {row.kind === "makeup" && (
                        <Badge tone="makeup" icon="repeat">Make-up</Badge>
                      )}
                      {row.kind === "absent" && (
                        <Badge tone="neutral" icon="x">Absent, not charged</Badge>
                      )}
                    </span>
                  </td>
                  <td className="pw-table__num pw-num">{formatVND(row.rate)}</td>
                  <td className="pw-table__num pw-num">{counted ? formatVND(row.rate) : "-"}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={3}>Total</th>
              <td className="pw-table__num pw-num">{formatVND(total)}</td>
            </tr>
            <tr>
              <th scope="row" colSpan={3}>Paid</th>
              <td className="pw-table__num pw-num">{formatVND(paid)}</td>
            </tr>
            <tr className="pw-table__due">
              <th scope="row" colSpan={3}>Balance due</th>
              <td className="pw-table__num pw-num">{formatVND(due)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
