import { Router, type RequestHandler } from "express";
import { prisma } from "../config/prisma.js";
import { verifySessionUser } from "../config/auth.js";
import { authenticate, requireRole } from "../middleware/auth.js";
import { billingInputError } from "../services/billing-rules.js";
import { billingJson, billingService } from "../services/billing-service.js";
import { prepaidService } from "../services/prepaid-service.js";
import { listPaymentHistory } from "../services/payment-history.js";
import { ServiceError } from "../services/service-error.js";

type Request = Parameters<RequestHandler>[0];

export function createBillingRouter(
  service = billingService, auth: RequestHandler = authenticate(verifySessionUser, prisma.appUser),
) {
  const router = Router();
  router.use("/api/billing", auth, requireRole("TUTOR"));
  const handle = (operation: (tutorId: string, request: Request) => Promise<unknown>, status = 200): RequestHandler =>
    async (request, response) => {
      try {
        const body: unknown = request.body;
        if (request.method === "POST" && (!body || typeof body !== "object" || Array.isArray(body))) {
          billingInputError("JSON object is required.");
        }
        const result = await operation(response.locals.profile!.id, request);
        response.status(status).type("json").send(billingJson(result));
      } catch (error) {
        if (error instanceof ServiceError) {
          response.status(error.status).json({ error: { code: error.code, message: error.message } });
          return;
        }
        const code = (error as { code?: string } | null)?.code;
        if (code === "P2002" || code === "P2034") {
          response.status(409).json({ error: { code: "BILLING_CONFLICT", message: "Billing changed. Refresh and try again." } });
          return;
        }
        console.error("Billing request failed.", error);
        response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Unable to complete the billing request." } });
      }
    };

  router.get("/api/billing/options", handle((id) => service.options(id)));
  router.get("/api/billing/classes/:id/enrollments", handle((id, request) =>
    service.enrollments(id, request.params.id as string, request.query.purpose === "package", request.query)));
  router.post("/api/billing/preview", handle((id, request) => service.preview(id, request.body)));
  router.post("/api/billing/bills", handle((id, request) => service.issue(id, request.body), 201));
  router.get("/api/billing/bills", handle((id, request) => service.list(id, request.query)));
  router.get("/api/billing/payments", handle((id, request) => listPaymentHistory(id, request.query)));
  router.get("/api/billing/bills/:id", handle((id, request) => service.detail(id, request.params.id as string)));
  router.post("/api/billing/bills/:id/void", handle((id, request) => service.void(id, request.params.id as string, request.body)));
  router.post("/api/billing/bills/:id/payment", handle((id, request) => service.recordPayment(id, request.params.id as string, request.body), 201));
  router.get("/api/billing/enrollments/:id/prepaid", handle((id, request) => prepaidService.history(id, request.params.id as string)));
  router.post("/api/billing/enrollments/:id/prepaid", handle((id, request) => prepaidService.record(id, request.params.id as string, request.body), 201));
  return router;
}

export const billingRouter = createBillingRouter();
