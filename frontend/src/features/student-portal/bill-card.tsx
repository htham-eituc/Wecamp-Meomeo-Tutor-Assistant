import { StatusBadge, type StatusName } from "../../components/ui";
import { useNarrowScreen } from "../../hooks/use-narrow-screen";
import { formatDMY, parseISO } from "../../lib/date";
import { formatQuantity, formatVND } from "../../lib/format";
import type { BillStatusDto } from "./student-portal-api";
import type { StudentBill } from "./student-portal-service";

const BILL_STATUS: Record<BillStatusDto, StatusName> = { PAID: "paid", UNPAID: "unpaid" };
const METHOD_LABELS = { CASH: "Cash", BANK_TRANSFER: "Bank transfer" } as const;

const day = (iso: string) => formatDMY(parseISO(iso.slice(0, 10)));

/** One tuition bill: itemized charges, adjustments, the payment and what is still owed. */
export function BillCard({ bill }: { bill: StudentBill }) {
  // A phone has no room for five columns: keep the amounts in view and move the rest under the item.
  const narrow = useNarrowScreen();
  const labelSpan = narrow ? 1 : 4;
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
      {bill.status === "UNPAID" && (
        <p className="student-bill__pay">
          Issued on <span className="pw-num">{formatDMY(new Date(bill.issuedAt))}</span>. Pay your tutor directly by bank
          transfer or cash. This bill changes to Paid once your tutor records the payment.
        </p>
      )}
      <div className="pw-fee__scroll">
        <table className="pw-table">
          <caption className="pw-visually-hidden">{`Charges for ${bill.className}`}</caption>
          <thead>
            <tr>
              {!narrow && <th scope="col">Date</th>}
              <th scope="col">Item</th>
              {!narrow && <th scope="col" className="pw-table__num">Qty</th>}
              {!narrow && <th scope="col" className="pw-table__num">Unit price</th>}
              <th scope="col" className="pw-table__num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {bill.items.map((item) => (
              <tr key={item.id}>
                {!narrow && <td className="pw-num">{item.date ? day(item.date) : "-"}</td>}
                <td>
                  {item.description}
                  {narrow && (
                    <div className="student-bill__detail pw-num">
                      {item.date && `${day(item.date)} · `}
                      <span>{formatQuantity(item.quantity)} × {formatVND(item.unitAmount)}</span>
                    </div>
                  )}
                </td>
                {!narrow && <td className="pw-table__num pw-num">{formatQuantity(item.quantity)}</td>}
                {!narrow && <td className="pw-table__num pw-num">{formatVND(item.unitAmount)}</td>}
                <td className="pw-table__num pw-num">{formatVND(item.amount)}</td>
              </tr>
            ))}
            {bill.adjustments.map((adjustment) => (
              <tr key={adjustment.id}>
                {!narrow && <td>-</td>}
                <td>{adjustment.description}</td>
                {!narrow && <td colSpan={2} />}
                <td className="pw-table__num pw-num">{formatVND(adjustment.amount)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={labelSpan}>Total</th>
              <td className="pw-table__num pw-num">{formatVND(bill.total)}</td>
            </tr>
            <tr>
              <th scope="row" colSpan={labelSpan}>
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
              <th scope="row" colSpan={labelSpan}>Remaining</th>
              <td className="pw-table__num pw-num">{formatVND(bill.remaining)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
