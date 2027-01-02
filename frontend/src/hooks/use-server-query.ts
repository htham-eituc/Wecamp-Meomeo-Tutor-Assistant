import { useCallback, useContext, type SetStateAction } from "react";
import { useMutation, useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { AuthContext } from "../auth/auth-context";
import { cacheEpoch, queryKeys } from "../lib/query-client";

export function useAccountId() {
  const auth = useContext(AuthContext);
  // Standalone component tests and the UI playground have no auth provider.
  return auth?.session?.user?.id ?? auth?.profile?.id ?? "anonymous";
}

type Options = {
  enabled?: boolean;
  staleTime?: number;
  gcTime?: number;
  refetchInterval?: number | false;
  refetchOnWindowFocus?: boolean;
};

/** Keys are [account, authUserId, resource, ...identity/filter parameters]. */
export function useServerQuery<T>(key: QueryKey, load: (signal: AbortSignal) => Promise<T>, options: Options = {}) {
  const userId = useAccountId();
  const client = useQueryClient();
  const epoch = cacheEpoch(client);
  const queryKey = queryKeys.resource(userId, ...key);
  const query = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const result = await load(signal);
      // Services without AbortSignal support must still discard cancelled results.
      signal.throwIfAborted();
      return result;
    },
    ...options,
  });
  function setData(next: SetStateAction<T | undefined>) {
    if (epoch !== cacheEpoch(client)) return;
    // A response started before this successful write must not replace it later.
    void client.cancelQueries({ queryKey, exact: true });
    client.setQueryData<T>(queryKey, next);
  }
  return { ...query, setData };
}

/** Preserve existing multi-step validation and error handling around a write. */
export function useServerAction(resources: readonly QueryKey[]) {
  const userId = useAccountId();
  const client = useQueryClient();
  const epoch = cacheEpoch(client);
  const mutation = useMutation({
    mutationFn: async (action: () => Promise<unknown>) => {
      if (epoch !== cacheEpoch(client)) throw new Error("The signed-in account changed.");
      const result = await action();
      if (epoch !== cacheEpoch(client)) throw new Error("The signed-in account changed.");
      return result;
    },
    onSuccess: async () => {
      if (epoch !== cacheEpoch(client)) return;
      await Promise.all(resources.map(key => client.invalidateQueries({ queryKey: queryKeys.resource(userId, ...key) })));
    },
  });
  const { mutateAsync } = mutation;
  return useCallback(<T,>(action: () => Promise<T>): Promise<T> => mutateAsync(action) as Promise<T>, [mutateAsync]);
}

export function useInvalidate() {
  const userId = useAccountId();
  const client = useQueryClient();
  return useCallback((...keys: QueryKey[]) => Promise.all(keys.map(key => client.invalidateQueries({ queryKey: queryKeys.resource(userId, ...key) }))), [client, userId]);
}

export function useServerRead() {
  const client = useQueryClient();
  const userId = useAccountId();
  return <T,>(key: QueryKey, load: (signal: AbortSignal) => Promise<T>, staleTime = 0) => client.fetchQuery({
    queryKey: queryKeys.resource(userId, ...key),
    queryFn: async ({ signal }) => { const result = await load(signal); signal.throwIfAborted(); return result; },
    staleTime,
  });
}
