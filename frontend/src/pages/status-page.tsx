import { useEffect, useState } from "react";

import { PageHeader } from "../components/common/page-header";
import { Banner } from "../components/ui/banner";
import { checkBackendHealth } from "../services/health-service";

type ConnectionState = "loading" | "connected" | "error";

export function StatusPage() {
  const [connectionState, setConnectionState] =
    useState<ConnectionState>("loading");

  useEffect(() => {
    async function verifyBackendHealth() {
      try {
        const health = await checkBackendHealth();

        if (health.status !== "ok" || health.database !== "connected") {
          throw new Error("Backend returned an unhealthy status.");
        }

        setConnectionState("connected");
      } catch {
        setConnectionState("error");
      }
    }

    void verifyBackendHealth();
  }, []);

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
