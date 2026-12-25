import type { ReactNode } from "react";

import { Banner, Button } from "../../components/ui";
import type { SectionState } from "./use-section";

type SectionProps<T> = {
  name: string;
  state: SectionState<T>;
  onRetry: () => void;
  isEmpty: (data: T) => boolean;
  empty: ReactNode;
  children: (data: T) => ReactNode;
};

/** Shows one section's loading, error, empty or ready state. */
export function SectionBody<T>({ name, state, onRetry, isEmpty, empty, children }: SectionProps<T>) {
  if (state.status === "loading") return <p role="status">Loading {name}…</p>;
  if (state.status === "error") {
    return (
      <Banner
        tone="danger"
        title={`Could not load ${name}`}
        action={
          <Button variant="secondary" size="sm" onClick={onRetry}>
            Retry
          </Button>
        }
      />
    );
  }
  return isEmpty(state.data) ? empty : children(state.data);
}
