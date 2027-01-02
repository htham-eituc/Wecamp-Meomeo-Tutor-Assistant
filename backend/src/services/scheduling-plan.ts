export class SchedulingError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
export interface SlotInput {
  date: string; start: string; end: string;
  weekdays?: number[]; count?: number; until?: string;
}
export interface ScheduleInput extends SlotInput { additionalSlots?: SlotInput[] }
export interface Interval { startsAt: Date; endsAt: Date }
export function overlaps(a: Interval, b: Interval) {
  return a.startsAt < b.endsAt && b.startsAt < a.endsAt;
}
export function invalid(message: string): never { throw new SchedulingError(400, 'VALIDATION_ERROR', message); }
export function parseDate(value: unknown): Date {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) invalid('Use YYYY-MM-DD dates.');
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value) invalid('Invalid date.');
  return date;
}
export function parseInterval(input: { startsAt: string; endsAt: string }): Interval {
  const parse = (value: unknown) => {
    if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)$/.test(value)) invalid('Use ISO timestamps with a timezone.');
    parseDate(value.slice(0, 10));
    if (!/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value.slice(11))) invalid('Invalid timestamp time.');
    const result = new Date(value);
    if (!Number.isFinite(+result)) invalid('Invalid timestamp.');
    return result;
  };
  const startsAt = parse(input.startsAt), endsAt = parse(input.endsAt);
  if (endsAt <= startsAt || +endsAt - +startsAt > 86400000) invalid('End must follow start within 24 hours.');
  return { startsAt, endsAt };
}
export function localDay(date: Date) { return new Date(+date + 7 * 3600000).toISOString().slice(0, 10); }
export function buildSchedule(input: ScheduleInput, flexible = false) {
  if (input?.additionalSlots === undefined) return expand(input, flexible ? 1 : undefined);
  if (!flexible) invalid('Multiple slots require a Flexible Private class.');
  if (!Array.isArray(input.additionalSlots) || input.additionalSlots.length > 103)
    invalid('Choose at most 104 slots per schedule.');
  const intervals = expand(input, 1);
  for (const [index, slot] of input.additionalSlots.entries()) {
    if (!slot || typeof slot !== 'object' || 'additionalSlots' in slot)
      invalid('Each slot requires its own date, time and optional weekly settings.');
    intervals.push(...expand(slot, index + 2));
    if (intervals.length > 104) invalid('Choose at most 104 slots including repetitions.');
  }
  return intervals.sort((a, b) => +a.startsAt - +b.startsAt);
}

function expand(input: SlotInput, slotNumber?: number) {
  if (!input || typeof input !== 'object') invalid('Schedule is required.');
  const first = parseDate(input.date);
  for (const time of [input.start, input.end]) if (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) invalid('Use HH:mm times.');
  if (input.end <= input.start) invalid('End must follow start on the same day.');
  const recurring = input.weekdays !== undefined;
  if (recurring && (!Array.isArray(input.weekdays) || !input.weekdays.length || input.weekdays.some(d => !Number.isInteger(d) || d < 1 || d > 7) || new Set(input.weekdays).size !== input.weekdays.length)) invalid('Choose unique weekdays from 1 to 7.');
  if (recurring && ((input.count === undefined) === (input.until === undefined))) invalid('Choose either count or end date.');
  if (!recurring && (input.count !== undefined || input.until !== undefined)) invalid('Weekdays are required for recurrence.');
  if (input.count !== undefined && (!Number.isInteger(input.count) || input.count < 1 || input.count > 104)) invalid('Count must be 1 to 104.');
  const until = input.until === undefined ? undefined : parseDate(input.until);
  if (until && (+until < +first || +until - +first > 731 * 86400000)) invalid('End date must be within two years of start.');
  const result: (Interval & { weekday: number; slotNumber?: number })[] = [];
  for (let i = 0; i < 732; i++) {
    const date = new Date(+first + i * 86400000);
    if (until && date > until) break;
    const weekday = date.getUTCDay() || 7;
    if (!recurring || input.weekdays!.includes(weekday)) {
      const day = date.toISOString().slice(0, 10);
      result.push({ ...parseInterval({ startsAt: `${day}T${input.start}:00+07:00`, endsAt: `${day}T${input.end}:00+07:00` }), weekday, ...(slotNumber && { slotNumber }) });
      if (result.length > 104) invalid('At most 104 lessons per schedule.');
      if (!recurring || result.length === input.count) break;
    }
  }
  if (!result.length || (input.count !== undefined && result.length !== input.count)) invalid('No complete schedule fits the selected range.');
  return result;
}
