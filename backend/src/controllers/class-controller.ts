import { schedulingService, SchedulingError } from "../services/scheduling-service.js";
import type { Request, Response } from "express";
import { ClassStatus } from "../generated/prisma/client.js";
import {
  createClass, updateClass, updateOwnedClass, archiveClass, generatePublicCode, getClass, listClasses, listClassEnrollments,
  serializeClass, ClassError,
  type CreateClassInput, type UpdateClassInput,
} from "../services/class-service.js";

function handleError(res: Response, error: unknown) {
  if (error instanceof SchedulingError) {
    return res.status(error.status).json({ error: { code: error.code, message: error.message } });
  }
  if (error instanceof ClassError) {
    return res.status(error.status).json({
      error: { code: error.code, message: error.message, ...(error.fields ? { fields: error.fields } : {}) },
    });
  }
  console.error("Unexpected class error:", error);
  return res.status(500).json({ error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred." } });
}

export async function handleUpcomingLessons(req: Request, res: Response) {
  try {
    const items = await schedulingService.upcoming(res.locals.profile!.id, req.params.id as string);
    return res.json({ items });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function handleCreateClass(req: Request, res: Response) {
  try {
    const tutorId = res.locals.profile!.id;
    const input: CreateClassInput = req.body;
    const cls = req.body.schedule
      ? await getClass(tutorId, await schedulingService.saveClassSchedule(tutorId, req.body.schedule,
          { create: input }, tx => createClass(tutorId, input, tx)))
      : await createClass(tutorId, input);
    return res.status(201).json(serializeClass(cls));
  } catch (error) {
    return handleError(res, error);
  }
}

export async function handleUpdateClass(req: Request, res: Response) {
  try {
    const tutorId = res.locals.profile!.id;
    const input: UpdateClassInput = req.body;
    const classId = req.params.id as string;
    const cls = req.body.schedule
      ? await getClass(tutorId, await schedulingService.saveClassSchedule(tutorId, req.body.schedule,
          { classId, update: input }, tx => updateOwnedClass(tx, tutorId, classId, input)))
      : await updateClass(tutorId, classId, input);
    return res.status(200).json(serializeClass(cls));
  } catch (error) {
    return handleError(res, error);
  }
}

export async function handleArchiveClass(req: Request, res: Response) {
  try {
    const tutorId = res.locals.profile!.id;
    const cls = await archiveClass(tutorId, req.params.id as string);
    return res.status(200).json(serializeClass(cls));
  } catch (error) {
    return handleError(res, error);
  }
}

export async function handleGeneratePublicCode(req: Request, res: Response) {
  try {
    const tutorId = res.locals.profile!.id;
    const cls = await generatePublicCode(tutorId, req.params.id as string);
    return res.status(200).json(serializeClass(cls));
  } catch (error) {
    return handleError(res, error);
  }
}

export async function handleGetClass(req: Request, res: Response) {
  try {
    const tutorId = res.locals.profile!.id;
    const cls = await getClass(tutorId, req.params.id as string);
    return res.status(200).json(serializeClass(cls));
  } catch (error) {
    return handleError(res, error);
  }
}

export async function handleListClassEnrollments(req: Request, res: Response) {
  try {
    return res.json(await listClassEnrollments(res.locals.profile!.id, req.params.id as string));
  } catch (error) {
    return handleError(res, error);
  }
}

export async function handleListClasses(req: Request, res: Response) {
  try {
    const tutorId = res.locals.profile!.id;
    const status = req.query.status as ClassStatus | undefined;
    if (status && !Object.values(ClassStatus).includes(status)) {
      return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Invalid status filter." } });
    }
    const classes = await listClasses(tutorId, status);
    return res.status(200).json({ items: classes.map(serializeClass) });
  } catch (error) {
    return handleError(res, error);
  }
}
