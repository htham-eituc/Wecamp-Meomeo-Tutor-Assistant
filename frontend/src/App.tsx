import { useEffect, useState } from "react";
import "./index.css";

type ConnectionState = "loading" | "connected" | "error";

type HealthResponse = {
  status: string;
};

function App() {
  const [connectionState, setConnectionState] =
    useState<ConnectionState>("loading");

  useEffect(() => {
    async function checkBackendHealth() {
      try {
        const response = await fetch("/health");

        if (!response.ok) {
          throw new Error("Backend health check failed.");
        }

        const data = (await response.json()) as HealthResponse;

        if (data.status !== "ok") {
          throw new Error("Backend returned an unhealthy status.");
        }

        setConnectionState("connected");
      } catch {
        setConnectionState("error");
      }
    }

    void checkBackendHealth();
  }, []);

  const statusMessage = {
    loading: "Checking backend connection...",
    connected: "Backend is connected.",
    error: "Unable to connect to the backend.",
  }[connectionState];

  return (
    <main className="app">
      <p className="eyebrow">Wecamp Meomeo Tutor Assistant</p>
      <h1>Frontend skeleton is running</h1>
      <p>
        React and TypeScript are ready. The application can now communicate
        with the Express server.
      </p>
      <p className={`status status--${connectionState}`}>{statusMessage}</p>
    </main>
  );
}

export default App;