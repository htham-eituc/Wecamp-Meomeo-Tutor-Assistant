import { prisma } from "../config/prisma.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { include as attendanceInclude, roster } from "./attendance-service.js";
import { validMakeUps } from "./participation.js";
import { fromDbDate } from "./enrollment-rules.js";
import {
  attendanceRate, currentMonth, lastMonths, localDate, localTime, money, paymentSplit, remainingWeek, todayDbDate,
} from "./dashboard-rules.js";

type Db = Pick<PrismaClient, "$transaction" | "student" | "bill" | "lessonParticipant" | "lessonSession">;

const lessonStatus = { SCHEDULED: "scheduled", COMPLETED: "completed", CANCELLED: "cancelled" } as const;

export function createDashboardService(db: Db = prisma, clock = () => new Date()) {
  /** Issued bills of this tutor's classes. Void bills never count. */
  const issued = (tutorId: string) => ({ status: "ISSUED", enrollment: { class: { tutorId } } }) as const;

  return {
    async stats(tutorId: string) {
      const now = clock();
      const month = currentMonth(now);
      const [students, marks, billed, unpaid] = await db.$transaction([
        db.student.count({ where: { tutorId, status: "ACTIVE" } }),
        db.lessonParticipant.groupBy({
          by: ["attendanceStatus"],
          where: {
            attendanceStatus: { not: "PENDING" },
            lessonSession: { tutorId, status: "COMPLETED", startsAt: { gte: month.start, lt: month.end } },
          },
          _count: { _all: true },
        }),
        db.bill.aggregate({
          where: { ...issued(tutorId), issuedAt: { gte: month.start, lt: month.end } },
          _sum: { totalAmount: true },
        }),
        db.bill.aggregate({
          where: { ...issued(tutorId), payment: { is: null } },
          _count: { _all: true },
          _sum: { totalAmount: true },
        }),
      ]);
      const counts = Object.fromEntries(marks.map((row) => [row.attendanceStatus, row._count._all]));
      return {
        activeStudents: students,
        attendanceRate: attendanceRate(counts),
        billedRevenue: money(billed._sum.totalAmount),
        unpaidCount: unpaid._count._all,
        unpaidAmount: money(unpaid._sum.totalAmount),
      };
    },

    async lessons(tutorId: string) {
      const now = clock();
      const week = remainingWeek(now);
      const lessons = await db.lessonSession.findMany({
        where: { tutorId, class: { tutorId }, startsAt: { gte: week.start, lt: week.end } },
        include: attendanceInclude,
        orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      });
      // The same roster the attendance page shows, so both screens agree on who is in a lesson.
      const valid = await validMakeUps(db, lessons.flatMap((lesson) => lesson.participants), now);
      return lessons.map((lesson) => ({
        id: lesson.id,
        classId: lesson.classId,
        date: localDate(lesson.startsAt),
        startTime: localTime(lesson.startsAt),
        endTime: localTime(lesson.endsAt),
        className: lesson.class.name,
        studentCount: roster(lesson, now, valid).length,
        status: lessonStatus[lesson.status],
        attendanceStarted: lesson.participants.some((participant) => participant.attendanceStatus !== "PENDING"),
      }));
    },

    async unpaidBills(tutorId: string) {
      const bills = await db.bill.findMany({
        where: { ...issued(tutorId), payment: { is: null } },
        select: {
          id: true, periodStartsOn: true, periodEndsOn: true, totalAmount: true,
          enrollment: { select: { student: { select: { fullName: true } }, class: { select: { name: true } } } },
        },
        orderBy: [{ periodEndsOn: "asc" }, { id: "asc" }],
      });
      return bills.map((bill) => ({
        id: bill.id,
        studentName: bill.enrollment.student.fullName,
        className: bill.enrollment.class.name,
        period: fromDbDate(bill.periodStartsOn).slice(0, 7),
        amount: money(bill.totalAmount),
        // Bills have no due date column yet, so the end of the billing period stands in for it.
        dueDate: fromDbDate(bill.periodEndsOn),
      }));
    },

    async trends(tutorId: string) {
      const now = clock();
      const months = lastMonths(now, 6);
      const earlier = months.slice(0, -1);
      const current = months[months.length - 1];
      const today = todayDbDate(now);
      const thisMonth = { ...issued(tutorId), issuedAt: { gte: current.start, lt: current.end } };
      const sum = { totalAmount: true } as const;
      const results = await db.$transaction([
        ...earlier.map((month) =>
          db.bill.aggregate({ where: { ...issued(tutorId), issuedAt: { gte: month.start, lt: month.end } }, _sum: sum })),
        db.bill.aggregate({ where: { ...thisMonth, payment: { isNot: null } }, _sum: sum }),
        db.bill.aggregate({ where: { ...thisMonth, payment: { is: null }, periodEndsOn: { lt: today } }, _sum: sum }),
        db.bill.aggregate({ where: { ...thisMonth, payment: { is: null }, periodEndsOn: { gte: today } }, _sum: sum }),
      ]);
      const split = paymentSplit({
        paid: results[earlier.length]._sum.totalAmount,
        overdue: results[earlier.length + 1]._sum.totalAmount,
        notDue: results[earlier.length + 2]._sum.totalAmount,
      });
      return {
        revenueByMonth: months.map((month, index) => ({
          month: month.month,
          label: month.label,
          // The current month is the sum of its three parts, so the chart and the split cannot disagree.
          amount: index < earlier.length ? money(results[index]._sum.totalAmount) : split.paid + split.unpaid + split.overdue,
        })),
        paymentStatusThisMonth: split,
      };
    },
  };
}

export const dashboardService = createDashboardService();
