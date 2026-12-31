import cors from "cors";
import express from "express";
import { chatRouter } from './routes/chat-routes.js';

import { env } from "./config/env.js";
import { createLessonNoteRouter } from "./routes/lesson-note-routes.js";
import { healthRouter } from "./routes/health-routes.js";
import { profileRouter } from "./routes/profile-routes.js";
import { rosterRouter } from "./routes/roster-routes.js";
import { classRouter } from "./routes/class-routes.js";
import { studentClassRouter } from "./routes/student-class-routes.js";
import { studentPortalRouter } from "./routes/student-portal-routes.js";

import { attendanceRouter } from "./routes/attendance-routes.js";
import { schedulingRouter } from "./routes/scheduling-routes.js";
import { billingRouter } from "./routes/billing-routes.js";
import { dashboardRouter } from "./routes/dashboard-routes.js";

import { notificationRouter } from "./routes/notification-routes.js";

export const app = express();

app.use(cors({ origin: env.clientOrigin }));
app.use(chatRouter);
app.use(createLessonNoteRouter());
app.use(attendanceRouter);
app.use(express.json());
app.use(healthRouter);
app.use(profileRouter);
app.use(rosterRouter);
app.use(classRouter);
app.use(studentClassRouter);
app.use(studentPortalRouter);

app.use(schedulingRouter);
app.use(billingRouter);
app.use(dashboardRouter);

app.use(notificationRouter);
