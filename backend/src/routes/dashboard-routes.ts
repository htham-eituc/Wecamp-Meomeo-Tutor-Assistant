import { Router, type RequestHandler } from "express";
import { prisma } from "../config/prisma.js";
import { verifySessionUser } from "../config/auth.js";
import { authenticate, requireRole } from "../middleware/auth.js";
import { dashboardService } from "../services/dashboard-service.js";
import { ServiceError } from "../services/service-error.js";

export function createDashboardRouter(
  service = dashboardService, auth: RequestHandler = authenticate(verifySessionUser, prisma.appUser),
) {
  const router = Router();
  router.use("/api/dashboard", auth, requireRole("TUTOR"));
  const handle = (operation: (tutorId: string) => Promise<unknown>): RequestHandler =>
    async (_request, response) => {
      try {
        response.json(await operation(response.locals.profile!.id));
      } catch (error) {
        if (error instanceof ServiceError) {
          response.status(error.status).json({ error: { code: error.code, message: error.message } });
          return;
        }
        console.error("Dashboard request failed.", error);
        response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Unable to load the dashboard." } });
      }
    };

  router.get("/api/dashboard/stats", handle((id) => service.stats(id)));
  router.get("/api/dashboard/lessons", handle((id) => service.lessons(id)));
  router.get("/api/dashboard/unpaid-bills", handle((id) => service.unpaidBills(id)));
  router.get("/api/dashboard/trends", handle((id) => service.trends(id)));
  return router;
}

export const dashboardRouter = createDashboardRouter();
