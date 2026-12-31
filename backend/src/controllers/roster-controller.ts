import { globalSearch, searchQuery } from "../services/search-service.js";
import type { Request, RequestHandler, Response } from "express";
import { StudentStatus } from "../generated/prisma/client.js";
import { ServiceError } from "../services/service-error.js";
import { createEnrollment, listClassOptions, listEnrollments, updateEnrollment } from "../services/enrollment-service.js";
import {
  acceptInvitation, createInvitation, getInviteStatus, openInvitation, requestCorrection,
} from "../services/invitation-service.js";
import { createStudent, deleteStudent, getStudent, listStudents, updateStudent } from "../services/student-service.js";

function fail(res: Response, error: unknown) {
  if (error instanceof ServiceError) {
    return res.status(error.status).json({
      error: { lessons: error.lessons, code: error.code, message: error.message, ...(error.fields ? { fields: error.fields } : {}) },
    });
  }
  console.error("Unexpected roster error:", error);
  return res.status(500).json({ error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred." } });
}

/** Runs a handler and reports ServiceError as the API's error body. */
function handle(run: (req: Request, res: Response) => Promise<void>): RequestHandler {
  return async (req, res) => {
    try {
      await run(req, res);
    } catch (error) {
      fail(res, error);
    }
  };
}

const tutorId = (res: Response) => res.locals.profile!.id;
const viewer = (res: Response) => ({ userId: res.locals.profile!.id, email: res.locals.email ?? null });
const body = (req: Request): Record<string, unknown> =>
  req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};
const param = (req: Request, name: string) => String(req.params[name]);

export const handleSearch = handle(async (req, res) => {
  res.json(await globalSearch(tutorId(res), req.query.q, req.query.studentId));
});

export const handleListStudents = handle(async (req, res) => {
  const status = req.query.status;
  if (status !== undefined && status !== StudentStatus.ACTIVE && status !== StudentStatus.ARCHIVED) {
    throw new ServiceError(400, "VALIDATION_ERROR", "Status must be ACTIVE or ARCHIVED.");
  }
  const search = req.query.search;
  const query = search === undefined || (typeof search === "string" && !search.trim()) ? "" : searchQuery(search);
  res.status(200).json({ items: await listStudents(tutorId(res), status as StudentStatus | undefined, query) });
});
export const handleGetStudent = handle(async (req, res) => {
  res.status(200).json(await getStudent(tutorId(res), param(req, "id")));
});
export const handleCreateStudent = handle(async (req, res) => {
  res.status(201).json(await createStudent(tutorId(res), body(req)));
});
export const handleUpdateStudent = handle(async (req, res) => {
  res.status(200).json(await updateStudent(tutorId(res), param(req, "id"), body(req)));
});
export const handleDeleteStudent = handle(async (req, res) => {
  await deleteStudent(tutorId(res), param(req, "id"));
  res.status(204).end();
});

export const handleListClassOptions = handle(async (_req, res) => {
  res.status(200).json({ items: await listClassOptions(tutorId(res)) });
});
export const handleListEnrollments = handle(async (req, res) => {
  res.status(200).json({ items: await listEnrollments(tutorId(res), param(req, "id")) });
});
export const handleCreateEnrollment = handle(async (req, res) => {
  res.status(201).json(await createEnrollment(tutorId(res), param(req, "id"), body(req)));
});
export const handleUpdateEnrollment = handle(async (req, res) => {
  res.status(200).json(await updateEnrollment(tutorId(res), param(req, "id"), body(req)));
});

export const handleInviteStatus = handle(async (req, res) => {
  res.status(200).json(await getInviteStatus(tutorId(res), param(req, "id")));
});
export const handleCreateInvitation = handle(async (req, res) => {
  res.status(201).json(await createInvitation(tutorId(res), param(req, "id"), body(req)));
});

export const handleOpenInvitation = handle(async (req, res) => {
  res.status(200).json(await openInvitation(viewer(res), param(req, "token")));
});
export const handleAcceptInvitation = handle(async (req, res) => {
  res.status(200).json(await acceptInvitation(viewer(res), param(req, "token")));
});
export const handleInvitationCorrection = handle(async (req, res) => {
  res.status(200).json(await requestCorrection(viewer(res), param(req, "token"), body(req).note));
});
