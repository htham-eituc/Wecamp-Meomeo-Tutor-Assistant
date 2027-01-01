import type { Request, Response } from "express";

import { checkDatabaseHealth } from "../services/health-service.js";

// Process liveness stays fast while the external database reconnects after sleep.
// Deployment smoke still requires the separate database-backed /health endpoint.
export function getLiveness(_request: Request, response: Response) {
  response.setHeader("Cache-Control", "no-store");
  return response.status(200).json({
    status: "alive",
    revision: process.env.RENDER_GIT_COMMIT ?? null,
  });
}

export async function getHealth(_request: Request, response: Response) {
  response.setHeader("Cache-Control", "no-store");
  try {
    await checkDatabaseHealth();

    return response.status(200).json({
      status: "ok",
      database: "connected",
      revision: process.env.RENDER_GIT_COMMIT ?? null,
    });
  } catch (error) {
    console.error("Database health check failed.", error);

    return response.status(503).json({
      status: "degraded",
      database: "unavailable",
    });
  }
}
