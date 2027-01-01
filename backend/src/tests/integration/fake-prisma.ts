import { randomUUID } from "node:crypto";

/**
 * A small in-memory stand-in for the Prisma client, covering only the queries the roster
 * routes make. Integration tests use it so they never touch the shared Supabase database.
 */
type Row = Record<string, unknown>;
type Where = Record<string, unknown>;
type Tables = Record<string, Row[]>;
type SortFields = Record<string, "asc" | "desc">;
type OrderBy = SortFields | SortFields[];

/** relation name -> [table, foreign key on this row] for each model. */
const RELATIONS: Record<string, Record<string, [string, string]>> = {
  student: { tutor: ["appUser", "tutorId"] },
  class: { tutor: ["appUser", "tutorId"] },
  enrollment: { class: ["class", "classId"], student: ["student", "studentId"] },
  invitation: { student: ["student", "studentId"] },
  studentAccess: { user: ["appUser", "userId"], student: ["student", "studentId"] },
};

/** _count relations: child table and the child's key pointing back at this row. */
const COUNTS: Record<string, Record<string, [string, string]>> = {
  student: { access: ["studentAccess", "studentId"], enrollments: ["enrollment", "studentId"] },
  class: { enrollments: ["enrollment", "classId"], lessonSessions: ["lessonSession", "classId"] },
};

/** List relations: child table and the child's key pointing back at this row. */
const LISTS: Record<string, Record<string, [string, string]>> = {
  student: { access: ["studentAccess", "studentId"], invitations: ["invitation", "studentId"] },
  class: {
    enrollments: ["enrollment", "classId"],
    recurringSchedules: ["recurringSchedule", "classId"],
    pricingTerms: ["pricingTerm", "classId"],
  },
};

const DEFAULTS: Record<string, () => Row> = {
  student: () => ({ status: "ACTIVE", phone: null, email: null, parentName: null, parentPhone: null, parentEmail: null, notes: null }),
  invitation: () => ({ status: "PENDING", acceptedAt: null, correctionNote: null }),
  lessonSession: () => ({}),
  notificationOutbox: () => ({}),
  enrollment: () => ({ participationEndsAt: null, cancelledAt: null, endsOn: null, fixedFeeSnapshot: null }),
  studentAccess: () => ({}),
  appUser: () => ({}),
  class: () => ({}),
  pricingTerm: () => ({}),
};

const comparable = (value: unknown) => (value instanceof Date ? value.getTime() : value) as number | string;

export function createFakePrisma(tables: Tables) {
  const table = (name: string) => (tables[name] ??= []);

  function related(model: string, row: Row, relation: string): Row | undefined {
    const [target, key] = RELATIONS[model]?.[relation] ?? [];
    return target ? table(target).find((r) => r.id === row[key!]) : undefined;
  }

  function matchValue(actual: unknown, expected: unknown): boolean {
    if (expected === null) return actual === null || actual === undefined;
    if (expected instanceof Date) return comparable(actual) === expected.getTime();
    if (typeof expected === "object") {
      const { mode, ...ops } = expected as Record<string, unknown>;
      // Like PostgreSQL: a case-insensitive "equals" is an ILIKE, wildcards included.
      if (mode === "insensitive") {
        const pattern = String(ops.equals).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".");
        return typeof actual === "string" && new RegExp(`^${pattern}$`, "i").test(actual);
      }
      return Object.entries(ops).every(([op, value]) => {
        if (op === "in") return (value as unknown[]).includes(actual);
        if (op === "notIn") return !(value as unknown[]).includes(actual);
        if (op === "not") return !matchValue(actual, value);
        if (op === "equals") return matchValue(actual, value);
        if (actual === null || actual === undefined) return false;
        if (op === "gte") return comparable(actual) >= comparable(value);
        if (op === "lte") return comparable(actual) <= comparable(value);
        if (op === "gt") return comparable(actual) > comparable(value);
        if (op === "lt") return comparable(actual) < comparable(value);
        throw new Error(`fake-prisma: unsupported operator ${op}`);
      });
    }
    return actual === expected;
  }

  function matches(model: string, row: Row, where: Where = {}): boolean {
    return Object.entries(where).every(([key, expected]) => {
      if (expected === undefined) return true;
      if (key === "OR") return (expected as Where[]).some((w) => matches(model, row, w));
      if (key === "AND") return (expected as Where[]).every((w) => matches(model, row, w));
      if (RELATIONS[model]?.[key]) {
        const target = RELATIONS[model][key][0];
        const other = related(model, row, key);
        return Boolean(other) && matches(target, other!, expected as Where);
      }
      return matchValue(row[key], expected);
    });
  }

  function shape(model: string, row: Row, args: { include?: Row; select?: Row } = {}): Row {
    const spec = args.select ?? args.include;
    const out: Row = args.select ? {} : { ...row };
    for (const [key, value] of Object.entries(spec ?? {})) {
      if (!value) continue;
      if (key === "_count") {
        const counts: Row = {};
        for (const [name, selection] of Object.entries((value as { select: Row }).select)) {
          if (!selection) continue;
          const [child, fk] = COUNTS[model]![name]!;
          const where = (selection as { where?: Where }).where;
          counts[name] = table(child).filter((r) => r[fk] === row.id && matches(child, r, where)).length;
        }
        out._count = counts;
      } else if (LISTS[model]?.[key]) {
        const [child, fk] = LISTS[model][key];
        const query = value as { where?: Where; orderBy?: OrderBy; take?: number; select?: Row };
        const rows = table(child).filter((r) => r[fk] === row.id && matches(child, r, query.where));
        out[key] = order(rows, query.orderBy).slice(0, query.take).map((r) => shape(child, r, { select: query.select }));
      } else if (RELATIONS[model]?.[key]) {
        const other = related(model, row, key);
        const target = RELATIONS[model][key][0];
        out[key] = other && (value === true ? { ...other } : shape(target, other, value as Row));
      } else if (args.select) {
        out[key] = row[key];
      }
    }
    return out;
  }

  function order(rows: Row[], orderBy?: OrderBy) {
    if (!orderBy) return rows;
    const fields = (Array.isArray(orderBy) ? orderBy : [orderBy]).flatMap(field => Object.entries(field));
    return [...rows].sort((a, b) => {
      for (const [key, direction] of fields) {
        const left = comparable(a[key]);
        const right = comparable(b[key]);
        const sign = direction === "desc" ? -1 : 1;
        if (left > right) return sign;
        if (left < right) return -sign;
      }
      return 0;
    });
  }

  function delegate(model: string) {
    const find = (where?: Where) => table(model).filter((row) => matches(model, row, where));
    return {
      findMany: async (args: { where?: Where; orderBy?: OrderBy; include?: Row; select?: Row } = {}) =>
        order(find(args.where), args.orderBy).map((row) => shape(model, row, args)),
      findFirst: async (args: { where?: Where; orderBy?: OrderBy; include?: Row; select?: Row } = {}) => {
        const row = order(find(args.where), args.orderBy)[0];
        return row ? shape(model, row, args) : null;
      },
      findUnique: async (args: { where: Where; include?: Row; select?: Row }) => {
        const row = find(args.where)[0];
        return row ? shape(model, row, args) : null;
      },
      count: async (args: { where?: Where } = {}) => find(args.where).length,
      create: async (args: { data: Row; include?: Row; select?: Row }) => {
        const now = new Date();
        const row = { id: randomUUID(), createdAt: now, updatedAt: now, ...DEFAULTS[model]?.(), ...args.data };
        table(model).push(row);
        return shape(model, row, args);
      },
      update: async (args: { where: Where; data: Row; include?: Row; select?: Row }) => {
        const row = find(args.where)[0];
        if (!row) throw new Error(`fake-prisma: ${model} not found for update`);
        Object.assign(row, args.data, { updatedAt: new Date() });
        return shape(model, row, args);
      },
      updateMany: async (args: { where: Where; data: Row }) => {
        const rows = find(args.where);
        rows.forEach((row) => Object.assign(row, args.data));
        return { count: rows.length };
      },
      upsert: async (args: { where: Where; create: Row; update: Row }) => {
        const row = find(args.where)[0];
        if (row) return Object.assign(row, args.update);
        const created = { createdAt: new Date(), ...args.create };
        table(model).push(created);
        return created;
      },
      delete: async (args: { where: Where }) => {
        const row = find(args.where)[0];
        tables[model] = table(model).filter((r) => r !== row);
        return row;
      },
    };
  }

  const client: Record<string, unknown> = {
    $executeRaw: async () => 0,
  };
  for (const model of Object.keys(DEFAULTS)) client[model] = delegate(model);
  // Transactions run straight through: these tests make one request at a time.
  client.$transaction = async (run: (tx: unknown) => Promise<unknown>) => run(client);
  return client;
}
