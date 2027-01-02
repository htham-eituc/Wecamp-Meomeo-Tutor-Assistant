import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import App from "./App";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "./lib/query-client";
import { applyTheme } from "./lib/theme";
import { appearanceStore } from "./stores/appearance-store";
import "./styles/tokens.css";
import "./styles/components.css";
import "./styles/global.css";

applyTheme(appearanceStore.getState().themeChoice ?? "light");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}><BrowserRouter>
      <App />
    </BrowserRouter></QueryClientProvider>
  </StrictMode>,
);
