import { StatusBadge, type StatusName } from "../../components/ui";
import { formatDMY, parseISO } from "../../lib/date";
import { formatQuantity, formatVND } from "../../lib/format";
import type { BillStatusDto } from "./student-portal-api";
import type { StudentBill } from "./student-portal-service";

const BILL_STATUS: Record<BillStatusDto, StatusName> = { PAID: "paid", UNPAID: "unpaid" };
const METHOD_LABELS = { CASH: "Cash", BANK_TRANSFER: "Bank transfer" } as const;

const day = (iso: string) => formatDMY(parseISO(iso.slice(0, 10)));

/** One tuition bill: itemized charges, adjustments, the payment and what is still owed. */
export function BillCard({ bill }: { bill: StudentBill }) {
  return (
    <section className="pw-fee student-bill" aria-label={`Bill for ${bill.className}, ${day(bill.periodStartsOn)} to ${day(bill.periodEndsOn)}`}>
      <header className="pw-fee__head">
        <div>
          <h3 className="pw-fee__title">{bill.className}</h3>
          <p className="pw-fee__month pw-num">
            {day(bill.periodStartsOn)} – {day(bill.periodEndsOn)}
          </p>
        </div>
        <StatusBadge status={BILL_STATUS[bill.status]} />
      </header>
      {bill.note && <p className="student-bill__note">{bill.note}</p>}
      <div className="pw-fee__scroll">
        <table className="pw-table">
          <caption className="pw-visually-hidden">{`Charges for ${bill.className}`}</caption>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Item</th>
              <th scope="col" className="pw-table__num">Qty</th>
              <th scope="col" className="pw-table__num">Unit price</th>
              <th scope="col" className="pw-table__num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {bill.items.map((item) => (
              <tr key={item.id}>
                <td className="pw-num">{item.date ? day(item.date) : "-"}</td>
                <td>{item.description}</td>
                <td className="pw-table__num pw-num">{formatQuantity(item.quantity)}</td>
                <td className="pw-table__num pw-num">{formatVND(item.unitAmount)}</td>
                <td className="pw-table__num pw-num">{formatVND(item.amount)}</td>
              </tr>
            ))}
            {bill.adjustments.map((adjustment) => (
              <tr key={adjustment.id}>
                <td>-</td>
                <td>{adjustment.description}</td>
                <td colSpan={2} />
                <td className="pw-table__num pw-num">{formatVND(adjustment.amount)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={4}>Total</th>
              <td className="pw-table__num pw-num">{formatVND(bill.total)}</td>
            </tr>
            <tr>
              <th scope="row" colSpan={4}>
                Paid
                {bill.payment && (
                  <span className="student-bill__payment">
                    {" "}· {formatDMY(new Date(bill.payment.paidAt))} · {METHOD_LABELS[bill.payment.method]}
                  </span>
                )}
              </th>
              <td className="pw-table__num pw-num">{formatVND(bill.paid)}</td>
            </tr>
            <tr className="pw-table__due">
              <th scope="row" colSpan={4}>Remaining</th>
              <td className="pw-table__num pw-num">{formatVND(bill.remaining)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
