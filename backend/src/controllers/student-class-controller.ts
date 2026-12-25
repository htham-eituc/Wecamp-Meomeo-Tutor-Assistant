import type { Request, Response } from "express";
import { ClassError } from "../services/class-service.js";
import { ServiceError } from "../services/service-error.js";
import { enrollInClass, findClassByPublicCode, listStudentClasses } from "../services/student-class-service.js";

function handleError(res: Response, error: unknown) {
  if (error instanceof ClassError || error instanceof ServiceError) {
    return res.status(error.status).json({ error: { code: error.code, message: error.message } });
  }
  console.error("Unexpected student class error:", error);
  return res.status(500).json({ error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred." } });
}

export async function handleListStudentClasses(_req: Request, res: Response) {
  try {
    return res.status(200).json({ items: await listStudentClasses(res.locals.profile!.id) });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function handleFindByCode(req: Request, res: Response) {
  try {
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const found = await findClassByPublicCode(res.locals.profile!.id, code);
    if (!found) return res.status(404).json({ error: { code: "NOT_FOUND", message: "No class matches that code." } });
    return res.status(200).json(found);
  } catch (error) {
    return handleError(res, error);
  }
}

export async function handleEnroll(req: Request, res: Response) {
  try {
    const { id, fullName } = res.locals.profile!;
    return res.status(201).json(await enrollInClass(id, fullName, req.params.id as string));
  } catch (error) {
    return handleError(res, error);
  }
}
