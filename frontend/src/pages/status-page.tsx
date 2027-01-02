import { useQuery } from "@tanstack/react-query";

import { PageHeader } from "../components/common/page-header";
import { Banner } from "../components/ui/banner";
import { checkBackendHealth } from "../services/health-service";

export function StatusPage() {
  const query = useQuery({ queryKey: ["health"], queryFn: async () => {
    const health = await checkBackendHealth();
    if (health.status !== "ok" || health.database !== "connected") throw new Error("Backend returned an unhealthy status.");
    return health;
  }, staleTime: 30_000, gcTime: 60_000 });
  const connectionState = query.isPending ? "loading" : query.isError ? "error" : "connected";

  return (
    <>
      <PageHeader title="Status" />
      {connectionState === "loading" && (
        <Banner tone="info">Checking backend connection...</Banner>
      )}
      {connectionState === "connected" && (
        <Banner tone="success">Backend and database are connected.</Banner>
      )}
      {connectionState === "error" && (
        <Banner tone="danger">Unable to connect to the backend or database.</Banner>
      )}
    </>
  );
}
