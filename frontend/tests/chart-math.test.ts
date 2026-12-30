import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bandLayout,
  barHeight,
  describeTrend,
  isAllZero,
  clampPercent,
  maxValue,
  percentLabel,
  shortVnd,
  stackedSegments,
} from "../src/features/dashboard/charts/chart-math.ts";

test("shortVnd shortens to B, M and K and keeps small numbers", () => {
  assert.equal(shortVnd(18_500_000), "18.5M");
  assert.equal(shortVnd(18_400_000), "18.4M");
  assert.equal(shortVnd(14_000_000), "14M");
  assert.equal(shortVnd(950_000), "950K");
  assert.equal(shortVnd(1_200_000_000), "1.2B");
  assert.equal(shortVnd(999), "999");
  assert.equal(shortVnd(0), "0");
  assert.equal(shortVnd(Number.NaN), "0");
  assert.equal(shortVnd(-2_500_000), "-2.5M");
});

test("clampPercent turns a rate into a width and never overflows", () => {
  assert.equal(clampPercent(0.5), 50);
  assert.equal(clampPercent(1.4), 100);
  assert.equal(clampPercent(-0.2), 0);
  assert.equal(clampPercent(Number.NaN), 0);
});

test("percentLabel rounds to a whole percent", () => {
  assert.equal(percentLabel(0.923), "92%");
  assert.equal(percentLabel(1), "100%");
  assert.equal(percentLabel(0), "0%");
  assert.equal(percentLabel(Number.NaN), "0%");
});

test("bar maths handles empty data, a single bar and all zeros", () => {
  assert.deepEqual(bandLayout(0, 300, 8), { starts: [], bandWidth: 0 });
  const single = bandLayout(1, 300, 8);
  assert.equal(single.bandWidth, 300);
  assert.deepEqual(single.starts, [0]);
  const six = bandLayout(6, 340, 8);
  assert.equal(six.starts.length, 6);
  assert.ok(Math.abs(six.starts[5] + six.bandWidth - 340) < 1e-9);

  assert.equal(maxValue([]), 0);
  assert.equal(maxValue([3, 9, 4]), 9);
  assert.equal(barHeight(50, 100, 150), 75);
  assert.equal(barHeight(0, 100, 150), 0);
  assert.equal(barHeight(5, 0, 150), 0);
  assert.equal(barHeight(1, 1_000_000, 150), 2, "a tiny value stays visible");
  assert.equal(isAllZero([]), true);
  assert.equal(isAllZero([0, 0, 0]), true);
  assert.equal(isAllZero([0, 1]), false);
});

test("stackedSegments splits the width by share, and copes with zero or negative values", () => {
  const parts = stackedSegments([50, 25, 25], 200);
  assert.deepEqual(parts.map((p) => p.width), [100, 50, 50]);
  assert.deepEqual(parts.map((p) => p.x), [0, 100, 150]);
  assert.equal(parts[0].share, 0.5);
  assert.deepEqual(stackedSegments([0, 0, 0], 200).map((p) => p.width), [0, 0, 0]);
  assert.deepEqual(stackedSegments([-5, 10], 100).map((p) => p.width), [0, 100]);
  assert.deepEqual(stackedSegments([], 100), []);
});

test("describeTrend states the main finding", () => {
  const base = { subject: "Billed revenue", unit: "month", count: 6, format: shortVnd };
  assert.equal(describeTrend({ ...base, first: 14_200_000, last: 18_500_000 }), "Billed revenue rose from 14.2M to 18.5M over 6 months");
  assert.equal(describeTrend({ ...base, first: 18_000_000, last: 9_000_000 }), "Billed revenue fell from 18M to 9M over 6 months");
  assert.equal(describeTrend({ ...base, first: 5, last: 5, count: 1 }), "Billed revenue stayed at 5 over 1 month");
});
