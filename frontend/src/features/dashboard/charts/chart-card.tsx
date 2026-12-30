import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import { Card } from "../../../components/ui";
import { cx } from "../../../lib/cx";
import "./charts.css";

type ChartCardProps = {
  title: string;
  description: string;
  linkTo: string;
  linkLabel: string;
  className?: string;
  children: ReactNode;
};

export function ChartCard({ title, description, linkTo, linkLabel, className, children }: ChartCardProps) {
  return (
    <Card as="section" className={cx("chart-card", className)} aria-label={title}>
      <div className="chart-card__head">
        <div className="chart-card__text">
          <h3 className="chart-card__title">{title}</h3>
          <p className="chart-card__desc">{description}</p>
        </div>
        <Link className="dash-link chart-card__link" to={linkTo}>
          {linkLabel}
        </Link>
      </div>
      <div className="chart-card__body">{children}</div>
    </Card>
  );
}
