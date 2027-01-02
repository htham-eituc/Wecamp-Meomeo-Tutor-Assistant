import { useAccountId, useServerQuery } from "../../hooks/use-server-query";
import { useQueryClient } from "@tanstack/react-query";
import { cacheEpoch, cacheTimes, queryKeys } from "../../lib/query-client";
import { fetchClasses, type ClassItem } from "../../services/class-service";

export function useClasses() {
  const query = useServerQuery(["classes", "list"], signal => fetchClasses(undefined, signal), { staleTime: cacheTimes.reference });
  const save = useSaveClass();
  return { ...query, save };
}

/** A single-class response cannot seed a complete list or replace its seat counts. */
export function useSaveClass() {
  const client = useQueryClient();
  const userId = useAccountId();
  const epoch = cacheEpoch(client);
  return (item: ClassItem) => {
    if (epoch !== cacheEpoch(client)) return;
    const queryKey = queryKeys.resource(userId, "classes", "list");
    void client.cancelQueries({ queryKey, exact: true });
    if (!client.getQueryData(queryKey)) {
      void client.invalidateQueries({ queryKey });
      return;
    }
    client.setQueryData<ClassItem[]>(queryKey, current => {
      if (!current) return undefined; // A detail response cannot seed a complete list.
      const previous = current.find(cls => cls.id === item.id);
      const saved = previous ? { ...item, enrollmentCount: previous.enrollmentCount } : item;
      return [saved, ...current.filter(cls => cls.id !== item.id)];
    });
  };
}
