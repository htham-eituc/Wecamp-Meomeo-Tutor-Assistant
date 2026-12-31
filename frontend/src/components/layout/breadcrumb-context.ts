import { createContext } from "react";

export type BreadcrumbContextValue = {
  pageLabel?: string;
  setPageLabel: (label?: string) => void;
};

export const BreadcrumbContext = createContext<BreadcrumbContextValue | null>(null);
