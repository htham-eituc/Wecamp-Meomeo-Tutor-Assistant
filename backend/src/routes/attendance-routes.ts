import { json, Router, type Request, type RequestHandler } from "express";
import { verifySessionUser } from "../config/auth.js";
import { prisma } from "../config/prisma.js";
import { authenticate, requireRole } from "../middleware/auth.js";
import { createAttendanceService } from "../services/attendance-service.js";
import { ServiceError } from "../services/service-error.js";

export function createAttendanceRouter(service = createAttendanceService(prisma),
  auth: RequestHandler = authenticate(verifySessionUser, prisma.appUser)) {
  const router = Router();
  const tutor = requireRole("TUTOR");
  const handle = (action: (tutorId: string, req: Request) => Promise<unknown>): RequestHandler =>
    async (req, res) => {
      try {
        res.json(await action(res.locals.profile!.id, req));
      } catch (error) {
        if (error instanceof ServiceError) {
          res.status(error.status).json({ error: { code: error.code, message: error.message } });
          return;
        }
        res.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Unable to process attendance." } });
      }
    };
  const path = "/api/sessions/:id/attendance";
  router.get("/api/attendance", auth, tutor, handle((id, req) => service.list(id, req.query)));
  router.get(path, auth, tutor, handle((id, req) => service.detail(id, req.params.id as string)));
  // Parse after authorization and avoid Express's development HTML error page.
  const parse = json({ limit: "2mb" });
  const parseRoster: RequestHandler = (req, res, next) => {
    parse(req, res, (error?: { status?: number }) => {
      if (!error) return next();
      const status = error.status === 413 ? 413 : 400;
      res.status(status).json({ error: { code: "VALIDATION_ERROR", message: "Invalid or oversized JSON roster." } });
    });
  };
  router.put(path, auth, tutor, parseRoster, handle((id, req) => service.save(id, req.params.id as string, req.body)));
  return router;
}

export const attendanceRouter = createAttendanceRouter();
