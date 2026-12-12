import { useEffect, useState } from "react";

import {
  ConnectionStatus,
  type ConnectionState,
} from "./components/connection-status";
import "./index.css";
import { checkBackendHealth } from "./services/health-service";

function App() {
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
    <main className="app">
      <p className="eyebrow">Wecamp Meomeo Tutor Assistant</p>
      <h1>Frontend skeleton is running</h1>
      <p>
        React and TypeScript are ready. The application can now communicate
        with the Express server.
      </p>
      <ConnectionStatus state={connectionState} />
    </main>
  );
}

export default App;
