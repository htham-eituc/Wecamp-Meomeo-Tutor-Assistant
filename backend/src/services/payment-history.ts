import { prisma } from "../config/prisma.js";
import { Prisma, type PaymentMethod } from "../generated/prisma/client.js";
import { billingId, billingInputError, billingMonth, billingText, vietnamMidnight } from "./billing-rules.js";

type Receipt = {
  id: string;
  kind: "BILL" | "PREPAID";
  reference: string;
  student: string;
  className: string;
  paidAt: Date;
  amount: bigint;
  method: PaymentMethod;
  note: string | null;
  sessions: number | null;
};

export async function listPaymentHistory(tutorId: string, input: Record<string, unknown>, db = prisma) {
  const classId = input.classId === undefined ? undefined : billingId(input.classId);
  const studentId = input.studentId === undefined ? undefined : billingId(input.studentId);
  const month = input.month === undefined ? undefined : billingMonth(input.month);
  const page = input.page === undefined ? 1 : Number(input.page);
  const pageSize = input.pageSize === undefined ? 25 : Number(input.pageSize);
  if (!Number.isInteger(page) || page < 1 || page > 100000 || ![10, 20, 25, 50].includes(pageSize)) {
    return billingInputError("Choose a valid page and page size.");
  }
  const sort = input.sort ?? "issued";
  const direction = input.direction ?? "desc";
  if (direction !== "asc" && direction !== "desc") return billingInputError("Choose a valid sort direction.");
  if (sort !== "issued" && sort !== "reference" && sort !== "student" && sort !== "total") {
    return billingInputError("Choose a valid sort column.");
  }
  const column = { issued: Prisma.sql`"paidAt"`, reference: Prisma.sql`reference`,
    student: Prisma.sql`student`, total: Prisma.sql`amount` }[sort];
  const order = Prisma.sql`${column} ${direction === "asc" ? Prisma.sql`ASC` : Prisma.sql`DESC`}, kind, id`;
  const search = billingText(input.search, "Search", false);
  const pattern = search ? `%${search.replace(/[\\%_]/g, "\\$&")}%` : undefined;
  const idPrefix = search?.replace(/^BILL-/i, "");
  const matchesId = idPrefix && /^[0-9a-f-]{1,36}$/i.test(idPrefix)
    ? Prisma.sql`OR id::text LIKE ${idPrefix.toLowerCase() + "%"}` : Prisma.empty;
  const rows = await db.$queryRaw<Array<(Receipt & { total: number }) | { id: null; total: number }>>`
    WITH owned_enrollments AS (
      SELECT e.id, s.full_name AS student, c.name AS "className"
      FROM public.enrollments e
      JOIN public.classes c ON c.id = e.class_id
      JOIN public.students s ON s.id = e.student_id
      WHERE c.tutor_id = ${tutorId}::uuid
        ${classId ? Prisma.sql`AND c.id = ${classId}::uuid` : Prisma.empty}
        ${studentId ? Prisma.sql`AND e.student_id = ${studentId}::uuid` : Prisma.empty}
    ), receipts AS (
      SELECT b.id, CASE WHEN item.id IS NULL THEN 'BILL' ELSE 'PREPAID' END AS kind, 'BILL-' || upper(left(b.id::text, 8)) AS reference,
        e.student, e."className", p.paid_at AS "paidAt", p.amount, p.method, p.note, item.package_sessions AS sessions
      FROM owned_enrollments e
      JOIN public.bills b ON b.enrollment_id = e.id
      JOIN public.payments p ON p.bill_id = b.id
      LEFT JOIN public.bill_items item ON item.bill_id = b.id AND item.item_type = 'PREPAID_PACKAGE'
      WHERE b.status = 'ISSUED'
    ), filtered AS (
      SELECT * FROM receipts WHERE true
        ${month ? Prisma.sql`AND "paidAt" >= ${vietnamMidnight(month.start)} AND "paidAt" < ${vietnamMidnight(month.next)}` : Prisma.empty}
        ${pattern ? Prisma.sql`AND (student ILIKE ${pattern} OR reference ILIKE ${pattern} ${matchesId})` : Prisma.empty}
    ), paged AS (
      SELECT * FROM filtered ORDER BY ${order}
      LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
    )
    SELECT paged.*, totals.total
    FROM (SELECT count(*)::int AS total FROM filtered) totals
    LEFT JOIN paged ON true
    ORDER BY ${order}
  `;
  const items: Receipt[] = [];
  let total = 0;
  for (const { total: count, ...receipt } of rows) {
    total = count;
    if (receipt.id !== null) items.push(receipt);
  }
  return { items, total };
}
