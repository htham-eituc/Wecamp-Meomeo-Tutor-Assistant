import { useId } from "react";

import { percentLabel, stackedSegments } from "./chart-math";
import { ChartTable } from "./chart-table";
import { useElementWidth } from "./use-element-width";
import "./charts.css";

/** How a segment is drawn. Told apart by lightness and pattern, never by hue. */
export type SegmentLook = "solid" | "light" | "hatch";

export type StackedSegment = { label: string; value: number; look: SegmentLook };

type StackedBarProps = {
  segments: StackedSegment[];
  formatValue: (value: number) => string;
  formatTableValue?: (value: number) => string;
  totalLabel: string;
  ariaLabel: string;
  caption: string;
  headers: [string, string, string];
};

const BAR_HEIGHT = 40;

function swatchClass(look: SegmentLook): string {
  return `chart__seg chart__seg--${look}`;
}

export function StackedBar({ segments, formatValue, formatTableValue, totalLabel, ariaLabel, caption, headers }: StackedBarProps) {
  const { ref, width } = useElementWidth<HTMLElement>();
  const patternId = useId();
  const layout = stackedSegments(segments.map((segment) => segment.value), width - 2);
  const total = segments.reduce((sum, segment) => sum + (segment.value > 0 ? segment.value : 0), 0);
  const tableFormat = formatTableValue ?? formatValue;

  return (
    <figure className="chart" ref={ref}>
      <p className="chart__total">
        <span className="chart__total-label">{totalLabel}</span> <strong className="pw-num">{formatValue(total)}</strong>
      </p>
      <svg className="chart__svg" role="img" aria-label={ariaLabel} viewBox={`0 0 ${width} ${BAR_HEIGHT + 2}`} width={width} height={BAR_HEIGHT + 2}>
        <defs>
          <pattern id={patternId} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect className="chart__hatch-bg" width="8" height="8" />
            <line className="chart__hatch-line" x1="0" y1="0" x2="0" y2="8" />
          </pattern>
        </defs>
        {segments.map((segment, index) =>
          layout[index].width > 0 ? (
            <rect
              key={segment.label}
              className={swatchClass(segment.look)}
              x={1 + layout[index].x}
              y={1}
              width={layout[index].width}
              height={BAR_HEIGHT}
              style={segment.look === "hatch" ? { fill: `url(#${patternId})` } : undefined}
            />
          ) : null,
        )}
      </svg>
      <ul className="chart__legend">
        {segments.map((segment, index) => (
          <li key={segment.label} className="chart__legend-item">
            <svg className="chart__swatch" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
              <rect
                className={swatchClass(segment.look)}
                x="1"
                y="1"
                width="18"
                height="18"
                style={segment.look === "hatch" ? { fill: `url(#${patternId})` } : undefined}
              />
            </svg>
            <span>
              <span className="chart__legend-name">{segment.label}</span>{" "}
              <span className="pw-num">{formatValue(segment.value)}</span>{" "}
              <span className="chart__text--muted-html">({percentLabel(layout[index].share)})</span>
            </span>
          </li>
        ))}
      </ul>
      <ChartTable
        caption={caption}
        headers={headers}
        rows={[
          ...segments.map((segment, index) => ({
            label: segment.label,
            cells: [tableFormat(segment.value), percentLabel(layout[index].share)],
          })),
          { label: "Total", cells: [tableFormat(total), total > 0 ? "100%" : "0%"] },
        ]}
      />
    </figure>
  );
}
