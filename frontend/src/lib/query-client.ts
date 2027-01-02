import { QueryClient } from "@tanstack/react-query";

export const queryKeys = {
  account: (userId: string) => ["account", userId] as const,
  resource: (userId: string, ...parts: readonly unknown[]) => ["account", userId, ...parts] as const,
};

export const cacheTimes = {
  reference: 5 * 60_000,
  standard: 60_000,
  live: 15_000,
  signedUrl: 240_000,
};

const epochs = new WeakMap<QueryClient, number>();
export const cacheEpoch = (client: QueryClient) => epochs.get(client) ?? 0;
export function clearAccountCache(client: QueryClient) {
  epochs.set(client, cacheEpoch(client) + 1);
  client.clear();
}

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: cacheTimes.standard,
        gcTime: 10 * 60_000,
        // Avoid retry storms and focus traffic against the connection-limited API.
        retry: false,
        refetchOnWindowFocus: false,
        refetchOnReconnect: true,
        refetchIntervalInBackground: false,
      },
      // Writes can be non-idempotent. Only explicit user retries may repeat them.
      mutations: { retry: false, gcTime: 0 },
    },
  });
}

export const queryClient = createQueryClient();
