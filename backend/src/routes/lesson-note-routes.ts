import { json, Router, type RequestHandler } from "express";
import { prisma } from "../config/prisma.js";
import { verifySessionUser } from "../config/auth.js";
import { authenticate, requireRole } from "../middleware/auth.js";
import { createLessonNoteService } from "../services/lesson-note-service.js";
import { ServiceError } from "../services/service-error.js";

export function createLessonNoteRouter(
  service = createLessonNoteService(prisma),
  auth: RequestHandler = authenticate(verifySessionUser, prisma.appUser),
) {
  const router = Router();
  const guard = [auth, requireRole("TUTOR")];
  const single = "/api/sessions/:lessonId/students/:studentId/note";
  const handle = (studentView = false): RequestHandler => async (req, res) => {
    const { lessonId, studentId } = req.params as Record<string, string>;
    const userId = res.locals.profile!.id;
    try {
      const result = studentView ? await service.studentFeedback(userId, lessonId) : req.method === "PUT"
        ? await service.save(userId, lessonId, studentId, req.body)
        : await service.read(userId, lessonId, studentId);
      res.json(result);
    } catch (error) {
      const failure = error instanceof ServiceError ? error
        : new ServiceError(500, "INTERNAL_ERROR", "Unable to access feedback.");
      res.status(failure.status).json({ error: { code: failure.code, message: failure.message } });
    }
  };
  router.get("/api/student/sessions/:lessonId/note", auth, requireRole("STUDENT"), handle(true));
  const parse = json({ limit: "32kb" });
  router.get("/api/sessions/:lessonId/notes", guard, handle());
  router.get(single, guard, handle());
  const parseNote: RequestHandler = (req, res, next) => parse(req, res, error => {
    // Body parser exceptions may contain the original feedback.
    if (error) res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Invalid JSON body." } });
    else next();
  });
  router.put(single, guard, parseNote, handle());
  return router;
}
