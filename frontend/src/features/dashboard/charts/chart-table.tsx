type ChartTableProps = {
  caption: string;
  /** First is the row header column, the rest are value columns. */
  headers: string[];
  rows: { label: string; cells: string[] }[];
};

/** The same numbers as the chart, as a real table inside a keyboard-friendly disclosure. */
export function ChartTable({ caption, headers, rows }: ChartTableProps) {
  return (
    <details className="chart__details">
      <summary className="chart__summary">View as table</summary>
      <table className="chart__table">
        <caption>{caption}</caption>
        <thead>
          <tr>
            {headers.map((header) => (
              <th key={header} scope="col">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label}>
              <th scope="row">{row.label}</th>
              {row.cells.map((cell, index) => (
                <td key={index}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
