import { barHeight, bandLayout, maxValue } from "./chart-math";
import { ChartTable } from "./chart-table";
import { useElementWidth } from "./use-element-width";
import "./charts.css";

export type BarDatum = { label: string; value: number };

type BarChartProps = {
  data: BarDatum[];
  /** The one bar the reader should look at. -1 for none. */
  highlightIndex: number;
  /** Direct label on each bar. */
  formatValue: (value: number) => string;
  /** Value in the table. Defaults to formatValue. */
  formatTableValue?: (value: number) => string;
  ariaLabel: string;
  caption: string;
  labelHeader: string;
  valueHeader: string;
};

const HEIGHT = 208;
const TOP = 28;
const BOTTOM = 30;
const SIDE = 4;
/** Rough width of one character of the 12 px value label. */
const CHAR_WIDTH = 7;

export function BarChart({
  data,
  highlightIndex,
  formatValue,
  formatTableValue,
  ariaLabel,
  caption,
  labelHeader,
  valueHeader,
}: BarChartProps) {
  const { ref, width } = useElementWidth<HTMLElement>();
  const plotHeight = HEIGHT - TOP - BOTTOM;
  const max = maxValue(data.map((datum) => datum.value));
  const { starts, bandWidth } = bandLayout(data.length, width - SIDE * 2, 8);
  const tableFormat = formatTableValue ?? formatValue;
  // A full amount like "18.400.000 ₫" is wider than a bar on a small screen. Then only the
  // highlighted bar is labelled; every value stays in the table and in the bar's tooltip.
  const labelsFit = data.every((datum) => formatValue(datum.value).length * CHAR_WIDTH <= bandWidth + 8);

  return (
    <figure className="chart" ref={ref}>
      <svg className="chart__svg" role="img" aria-label={ariaLabel} viewBox={`0 0 ${width} ${HEIGHT}`} width={width} height={HEIGHT}>
        <line className="chart__baseline" x1={SIDE} x2={width - SIDE} y1={HEIGHT - BOTTOM} y2={HEIGHT - BOTTOM} />
        {data.map((datum, index) => {
          const height = barHeight(datum.value, max, plotHeight);
          const x = SIDE + starts[index];
          const y = HEIGHT - BOTTOM - height;
          const current = index === highlightIndex;
          const isLast = index === data.length - 1;
          return (
            <g key={datum.label}>
              <rect
                className={current ? "chart__bar chart__bar--current" : "chart__bar"}
                x={x}
                y={y}
                width={bandWidth}
                height={height}
                rx={3}
              >
                <title>{`${datum.label}: ${tableFormat(datum.value)}`}</title>
              </rect>
              {(labelsFit || current) && (
                <text
                  className="chart__text"
                  x={labelsFit || !isLast ? x + bandWidth / 2 : x + bandWidth}
                  y={y - 6}
                  textAnchor={labelsFit || !isLast ? "middle" : "end"}
                >
                  {formatValue(datum.value)}
                </text>
              )}
              <text
                className={current ? "chart__text" : "chart__text chart__text--muted"}
                x={x + bandWidth / 2}
                y={HEIGHT - 8}
                textAnchor="middle"
              >
                {datum.label}
              </text>
            </g>
          );
        })}
      </svg>
      <ChartTable
        caption={caption}
        headers={[labelHeader, valueHeader]}
        rows={data.map((datum) => ({ label: datum.label, cells: [tableFormat(datum.value)] }))}
      />
    </figure>
  );
}
