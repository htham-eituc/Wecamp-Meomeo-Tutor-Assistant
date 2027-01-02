import { useServerQuery } from "../../hooks/use-server-query";

export type SectionState<T> =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; data: T };

export function useSection<T>(section: string, load: () => Promise<T>): { state: SectionState<T>; retry: () => void } {
  const query = useServerQuery(["dashboard", section], load, { staleTime: section === "trends" ? 300_000 : 60_000 });
  const state: SectionState<T> = query.data !== undefined ? { status: "ready", data: query.data }
    : query.isError ? { status: "error" } : { status: "loading" };
  return { state, retry: () => { void query.refetch(); } };
}
