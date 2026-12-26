import { Router } from "express";
import { prisma } from "../config/prisma.js";
import { verifySessionUser } from "../config/auth.js";
import { authenticate } from "../middleware/auth.js";
import { getProfile, handleUpdateProfile } from "../controllers/profile-controller.js";
export const profileRouter = Router();
const auth = authenticate(verifySessionUser, prisma.appUser);
profileRouter.get("/api/me", auth, getProfile);
// Owners edit their own profile. Role and id stay with Supabase Auth and onboarding.
profileRouter.patch("/api/me", auth, handleUpdateProfile);
// Explicit application registration, after choosing a role on onboarding.
// This does not proxy Supabase signup, token creation, or session management.
profileRouter.post("/api/me/profile", authenticate(verifySessionUser, prisma.appUser, true), getProfile);
