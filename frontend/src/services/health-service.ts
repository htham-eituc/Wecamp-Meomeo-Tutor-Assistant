import { apiRequest } from "./api";

export type HealthResponse = {
  status: "ok" | "degraded";
  database: "connected" | "unavailable";
};

export async function checkBackendHealth(): Promise<HealthResponse> {
  return apiRequest<HealthResponse>("/health");
}
