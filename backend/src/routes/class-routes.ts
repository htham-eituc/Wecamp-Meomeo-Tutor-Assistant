import { Router } from "express";
import { prisma } from "../config/prisma.js";
import { verifySessionUser } from "../config/auth.js";
import { authenticate, requireRole } from "../middleware/auth.js";
import {
  handleCreateClass, handleUpdateClass, handleArchiveClass, handleGeneratePublicCode,
  handleGetClass, handleListClasses, handleListClassEnrollments, handleUpcomingLessons,
} from "../controllers/class-controller.js";

export const classRouter = Router();

const auth = authenticate(verifySessionUser, prisma.appUser);
const tutorOnly = requireRole("TUTOR");

classRouter.get("/api/classes", auth, tutorOnly, handleListClasses);
classRouter.get("/api/classes/:id", auth, tutorOnly, handleGetClass);
classRouter.get("/api/classes/:id/enrollments", auth, tutorOnly, handleListClassEnrollments);
classRouter.get("/api/classes/:id/upcoming", auth, tutorOnly, handleUpcomingLessons);
classRouter.post("/api/classes", auth, tutorOnly, handleCreateClass);
classRouter.patch("/api/classes/:id", auth, tutorOnly, handleUpdateClass);
classRouter.post("/api/classes/:id/archive", auth, tutorOnly, handleArchiveClass);
classRouter.post("/api/classes/:id/public-code", auth, tutorOnly, handleGeneratePublicCode);
