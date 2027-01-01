import { studentBookingService } from "../services/student-booking-service.js";
import { SchedulingError } from "../services/scheduling-plan.js";
import { Router, type RequestHandler, type Request } from "express";
import { prisma } from "../config/prisma.js";
import { verifySessionUser } from "../config/auth.js";
import { authenticate, requireRole } from "../middleware/auth.js";
import { ServiceError } from "../services/service-error.js";
import { studentPortalService, type StudentPortalService } from "../services/student-portal-service.js";
import { getStudentTutorProfile } from '../services/tutor-profile-service.js';

/**
 * Student-only portal routes. The account id always comes from the verified
 * session, never from the request, so a student can only read their own records.
 */
export function createStudentPortalRouter(
  service: StudentPortalService = studentPortalService,
  auth: RequestHandler = authenticate(verifySessionUser, prisma.appUser),
  tutorProfile = getStudentTutorProfile,
) {
  const router = Router();
  const guard = [auth, requireRole("STUDENT")];

  const handle = (operation: (userId: string, req: Request) => Promise<unknown>): RequestHandler => async (req, res) => {
    try {
      return res.status(200).json(await operation(res.locals.profile!.id, req));
    } catch (error) {
      if (error instanceof ServiceError || error instanceof SchedulingError) {
        return res.status(error.status).json({ error: { code: error.code, message: error.message } });
      }
      console.error("Student portal request failed:", error);
      return res.status(500).json({ error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred." } });
    }
  };

  router.get("/api/student/link-status", ...guard, handle((userId) => service.linkStatus(userId)));
  router.get('/api/student/tutors/:id', ...guard, handle((userId, req) => tutorProfile(userId, String(req.params.id))));
  router.get("/api/student/lessons", ...guard, handle((userId, req) => service.lessons(userId, req.query)));
  router.get("/api/student/bills", ...guard, handle((userId, req) => service.bills(userId, req.query)));
  router.get("/api/student/availability", ...guard, handle(userId => studentBookingService.list(userId)));
  router.post("/api/student/bookings", ...guard, handle((userId, req) => studentBookingService.book(userId, req.body)));
  router.delete("/api/student/bookings/:id", ...guard, handle((userId, req) => studentBookingService.cancel(userId, String(req.params.id))));
  return router;
}

export const studentPortalRouter = createStudentPortalRouter();
