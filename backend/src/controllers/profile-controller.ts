import type { Request, Response } from "express";
import { prisma } from "../config/prisma.js";
import { parseProfileInput, type FullProfile, type ProfileEditStore } from "../services/profile-service.js";
import { ServiceError } from "../services/service-error.js";

// Prisma's model delegate supplies more columns than the editor needs.
const store = prisma.appUser as unknown as ProfileEditStore;

function serializeProfile(profile: FullProfile) {
  return {
    id: profile.id,
    fullName: profile.fullName,
    role: profile.role,
    avatarPath: profile.avatarPath,
    bio: profile.bio,
    credentialSummary: profile.credentialSummary,
    timeZone: profile.timeZone,
  };
}

function handleError(res: Response, error: unknown) {
  if (error instanceof ServiceError) {
    return res.status(error.status).json({
      error: { code: error.code, message: error.message, ...(error.fields ? { fields: error.fields } : {}) },
    });
  }
  console.error("Unexpected profile error:", error);
  return res.status(500).json({ error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred." } });
}

export async function getProfile(_req: Request, res: Response) {
  try {
    const { id } = res.locals.profile!;
    const saved = await store.findUnique({ where: { id } });
    // Authentication has already created or loaded the row; a miss means it went away.
    if (!saved) throw new ServiceError(404, "NOT_FOUND", "Profile not found.");
    return res.json({ profile: serializeProfile(saved) });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function handleUpdateProfile(req: Request, res: Response) {
  try {
    const { id, role } = res.locals.profile!;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const { value, errors } = parseProfileInput(body, id, role);
    if (Object.keys(errors).length > 0) {
      throw new ServiceError(400, "VALIDATION_ERROR", "Invalid input.", errors);
    }
    if (Object.keys(value).length === 0) {
      throw new ServiceError(400, "VALIDATION_ERROR", "No changes provided.");
    }
    const saved = await store.update({ where: { id }, data: value });
    return res.json({ profile: serializeProfile(saved) });
  } catch (error) {
    return handleError(res, error);
  }
}
