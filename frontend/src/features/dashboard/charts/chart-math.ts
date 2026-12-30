/** Pure maths for the dashboard charts. No React and no DOM, so it can be unit tested. */

/** Left edge and width of each of `count` equal slots across `width`, with `gap` between them. */
export function bandLayout(count: number, width: number, gap: number): { starts: number[]; bandWidth: number } {
  if (count <= 0 || width <= 0) return { starts: [], bandWidth: 0 };
  const bandWidth = Math.max(0, (width - gap * (count - 1)) / count);
  return { starts: Array.from({ length: count }, (_, index) => index * (bandWidth + gap)), bandWidth };
}

/** The largest value, never below zero. Used as the top of a bar chart scale. */
export function maxValue(values: readonly number[]): number {
  return values.reduce((max, value) => (Number.isFinite(value) && value > max ? value : max), 0);
}

/** True when there is nothing worth drawing: no values, or every value is zero. */
export function isAllZero(values: readonly number[]): boolean {
  return values.every((value) => !Number.isFinite(value) || value === 0);
}

/** A bar's height in pixels. A value above zero is always at least 2 px tall so it stays visible. */
export function barHeight(value: number, max: number, plotHeight: number): number {
  if (!(value > 0) || !(max > 0)) return 0;
  return Math.max(2, (value / max) * plotHeight);
}

/** A 0 to 1 rate as a 0 to 100 width, clamped so a bad value never overflows its track. */
export function clampPercent(rate: number): number {
  if (!Number.isFinite(rate)) return 0;
  return Math.min(100, Math.max(0, rate * 100));
}

/** Short Vietnamese dong for chart labels: 18.5M, 950K, 1.2B. */
export function shortVnd(amount: number): string {
  const value = Number.isFinite(amount) ? Math.round(amount) : 0;
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  const trim = (n: number) => String(Math.round(n * 10) / 10);
  if (abs >= 1_000_000_000) return `${sign}${trim(abs / 1_000_000_000)}B`;
  if (abs >= 1_000_000) return `${sign}${trim(abs / 1_000_000)}M`;
  if (abs >= 1_000) return `${sign}${trim(abs / 1_000)}K`;
  return `${sign}${abs}`;
}

/** 0.923 becomes "92%". */
export function percentLabel(rate: number): string {
  return `${Math.round((Number.isFinite(rate) ? rate : 0) * 100)}%`;
}

export type StackSegment = { x: number; width: number; share: number };

/** Splits `width` between the values. A zero total gives zero-width segments. Negative values count as zero. */
export function stackedSegments(values: readonly number[], width: number): StackSegment[] {
  const clean = values.map((value) => (Number.isFinite(value) && value > 0 ? value : 0));
  const total = clean.reduce((sum, value) => sum + value, 0);
  let x = 0;
  return clean.map((value) => {
    const share = total > 0 ? value / total : 0;
    const segment = { x, width: share * width, share };
    x += segment.width;
    return segment;
  });
}

export type TrendDescription = {
  subject: string;
  /** "month" or "week". */
  unit: string;
  first: number;
  last: number;
  count: number;
  format: (value: number) => string;
};

/** One sentence that states the main finding, for the chart's aria-label. */
export function describeTrend({ subject, unit, first, last, count, format }: TrendDescription): string {
  const span = `over ${count} ${unit}${count === 1 ? "" : "s"}`;
  if (last > first) return `${subject} rose from ${format(first)} to ${format(last)} ${span}`;
  if (last < first) return `${subject} fell from ${format(first)} to ${format(last)} ${span}`;
  return `${subject} stayed at ${format(last)} ${span}`;
}
