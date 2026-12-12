export type HealthResponse = {
  status: "ok" | "degraded";
  database: "connected" | "unavailable";
};

export async function checkBackendHealth(): Promise<HealthResponse> {
  const response = await fetch("/health");
  const data = (await response.json()) as HealthResponse;

  if (!response.ok) {
    throw new Error("Backend health check failed.");
  }

  return data;
}
