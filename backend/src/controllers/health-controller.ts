import type { Request, Response } from "express";

import { checkDatabaseHealth } from "../services/health-service.js";

export async function getHealth(_request: Request, response: Response) {
  try {
    await checkDatabaseHealth();

    return response.status(200).json({
      status: "ok",
      database: "connected",
    });
  } catch (error) {
    console.error("Database health check failed.", error);

    return response.status(503).json({
      status: "degraded",
      database: "unavailable",
    });
  }
}
