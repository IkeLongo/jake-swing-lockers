import { parseEmailStrict } from "@/lib/imports/customer-identifiers";
import { renderPurchaseRequestCustomerEmail } from "@/lib/email/renderPurchaseRequestCustomerEmail";
import { renderPurchaseRequestInternalEmail } from "@/lib/email/renderPurchaseRequestInternalEmail";
import type { PurchaseRequestDetail } from "@/lib/queries/purchase-requests";
import { ghlFetch } from "./client";
import { upsertContact } from "./contacts";

// ── Types ─────────────────────────────────────────────────────────────────────

export interface DeliverPurchaseRequestEmailsResult {
  customerDelivered: boolean;
  internalDelivered: boolean;
  customerError?: string;
  internalError?: string;
}

interface AssignedStaffNotificationRecipient {
  name: string | null;
  email: string | null;
  isActive: boolean;
}

interface PurchaseRequestEmailMessage {
  contactId: string;
  locationId: string;
  subject: string;
  html: string;
  message: string;
  emailTo: string;
}

export interface PurchaseRequestEmailDeliveryDependencies {
  getDetail: (purchaseRequestId: number) => Promise<PurchaseRequestDetail | null>;
  getAssignedStaff: (
    demoSessionId: number
  ) => Promise<AssignedStaffNotificationRecipient | null>;
  getLocationId: () => string;
  getInternalNotifyEmail: () => string;
  syncCustomerContact: (golfClientId: number) => Promise<void>;
  getCustomerContactId: (golfClientId: number) => Promise<string | null>;
  upsertContact: (email: string) => Promise<{ id: string }>;
  sendEmail: (message: PurchaseRequestEmailMessage) => Promise<void>;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function getLocationId(): string {
  const id = process.env.GHL_SWINGLOCKER_LOCATION_ID;
  if (!id) throw new Error("Missing GHL_SWINGLOCKER_LOCATION_ID environment variable.");
  return id;
}

function getInternalNotifyEmail(): string {
  const email = process.env.GHL_SWINGLOCKER_INTERNAL_ADMIN_NOTIFY_EMAIL;
  if (!email) {
    throw new Error(
      "Missing GHL_SWINGLOCKER_INTERNAL_ADMIN_NOTIFY_EMAIL environment variable."
    );
  }
  return email;
}

function getEmailAddress(rawEmail: string | null | undefined): string | null {
  if (!rawEmail) return null;
  const parsed = parseEmailStrict(rawEmail);
  return parsed.ok ? parsed.value : null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function productionDependencies(): PurchaseRequestEmailDeliveryDependencies {
  return {
    getDetail: async (purchaseRequestId) => {
      const { getPurchaseRequestDetail } = await import("@/lib/queries/purchase-requests");
      return getPurchaseRequestDetail(purchaseRequestId);
    },
    getAssignedStaff: async (demoSessionId) => {
      const { db } = await import("@/lib/db");
      const session = await db.demoSession.findUnique({
        where: { id: demoSessionId },
        select: {
          assignedStaffUser: {
            select: { name: true, email: true, isActive: true },
          },
        },
      });
      return session?.assignedStaffUser ?? null;
    },
    getLocationId,
    getInternalNotifyEmail,
    syncCustomerContact: async (golfClientId) => {
      const { syncGolfClientContact } = await import("./syncGolfClientContact");
      return syncGolfClientContact(golfClientId);
    },
    getCustomerContactId: async (golfClientId) => {
      const { db } = await import("@/lib/db");
      const client = await db.golfClient.findUnique({
        where: { id: golfClientId },
        select: { ghlContactId: true },
      });
      return client?.ghlContactId ?? null;
    },
    upsertContact: async (email) => upsertContact({ email }),
    sendEmail: async (message) => {
      await ghlFetch<unknown>("/conversations/messages", {
        method: "POST",
        body: JSON.stringify({ type: "Email", ...message }),
      });
    },
  };
}

// ── Orchestrator ──────────────────────────────────────────────────────────────

/**
 * Create the delivery workflow with explicit dependencies so it can be tested
 * without contacting GHL or sending real email.
 */
export function createPurchaseRequestEmailDeliverer(
  dependencies: PurchaseRequestEmailDeliveryDependencies
): (
  purchaseRequestId: number,
  mode?: "submitted" | "updated"
) => Promise<DeliverPurchaseRequestEmailsResult> {
  return async (
    purchaseRequestId: number,
    mode: "submitted" | "updated" = "submitted"
  ): Promise<DeliverPurchaseRequestEmailsResult> => {
    const result: DeliverPurchaseRequestEmailsResult = {
      customerDelivered: false,
      internalDelivered: false,
    };

    const detail = await dependencies.getDetail(purchaseRequestId);
    if (!detail) {
      console.error(
        `[deliverPurchaseRequestEmails] Purchase request #${purchaseRequestId} not found — skipping email delivery.`
      );
      return result;
    }

    const emailItems = detail.items.map((item) => ({
      clubType: item.clubType,
      brand: item.brand,
      model: item.model,
      estimatedPrice: item.estimatedPrice,
    }));

    // ── Customer confirmation email ──────────────────────────────────────────
    if (detail.client.email) {
      try {
        await dependencies.syncCustomerContact(detail.golfClientId);
        const contactId = await dependencies.getCustomerContactId(detail.golfClientId);
        if (!contactId) {
          throw new Error(
            `GHL contact could not be resolved for golfClientId=${detail.golfClientId}`
          );
        }

        const { subject, html, text } = renderPurchaseRequestCustomerEmail({
          firstName: detail.client.firstName,
          items: emailItems,
          estimatedSubtotal: detail.estimatedSubtotal,
          notes: detail.notes,
          mode,
        });

        await dependencies.sendEmail({
          contactId,
          locationId: dependencies.getLocationId(),
          subject,
          html,
          message: text,
          emailTo: detail.client.email,
        });

        result.customerDelivered = true;
      } catch (error) {
        const message = errorMessage(error);
        console.error(
          `[deliverPurchaseRequestEmails] Customer email failed for request #${purchaseRequestId}:`,
          message
        );
        result.customerError = message;
      }
    } else {
      console.warn(
        `[deliverPurchaseRequestEmails] Skipping customer email — no email address on golfClientId=${detail.golfClientId}.`
      );
    }

    // ── Resolve the fitting owner independently of business-recipient config ──
    const internalFailures: string[] = [];
    let assignedStaff: AssignedStaffNotificationRecipient | null = null;
    let assignedStaffLookupFailed = false;
    try {
      assignedStaff = await dependencies.getAssignedStaff(detail.demoSessionId);
    } catch (error) {
      assignedStaffLookupFailed = true;
      const message = errorMessage(error);
      console.error(
        `[deliverPurchaseRequestEmails] Assigned staff lookup failed for request #${purchaseRequestId}:`,
        message
      );
      internalFailures.push(`Assigned staff lookup failed: ${message}`);
    }

    const assignedStaffName = assignedStaffLookupFailed
      ? "Unavailable"
      : assignedStaff?.name?.trim() || (assignedStaff ? "Assigned staff" : "Unassigned");
    const internalRecipients = new Map<string, string>();

    try {
      const businessEmail = getEmailAddress(dependencies.getInternalNotifyEmail());
      if (!businessEmail) {
        throw new Error("Configured business notification email is invalid.");
      }
      internalRecipients.set(businessEmail, "business");
    } catch (error) {
      const message = errorMessage(error);
      console.error(
        `[deliverPurchaseRequestEmails] Business recipient is unavailable for request #${purchaseRequestId}:`,
        message
      );
      internalFailures.push(`Business notification recipient unavailable: ${message}`);
    }

    if (assignedStaff) {
      if (!assignedStaff.isActive) {
        console.warn(
          `[deliverPurchaseRequestEmails] Assigned staff user for request #${purchaseRequestId} is inactive; skipping staff notification.`
        );
      } else {
        const staffEmail = getEmailAddress(assignedStaff.email);
        if (!staffEmail) {
          console.warn(
            `[deliverPurchaseRequestEmails] Assigned staff user for request #${purchaseRequestId} has no valid email; skipping staff notification.`
          );
        } else if (!internalRecipients.has(staffEmail)) {
          internalRecipients.set(staffEmail, "assigned staff");
        }
      }
    }

    let internalTemplate: ReturnType<typeof renderPurchaseRequestInternalEmail> | null = null;
    if (internalRecipients.size > 0) {
      try {
        internalTemplate = renderPurchaseRequestInternalEmail({
          purchaseRequestId: detail.id,
          demoSessionId: detail.demoSessionId,
          submittedAt: detail.createdAt,
          updatedAt: detail.updatedAt,
          client: detail.client,
          items: emailItems,
          estimatedSubtotal: detail.estimatedSubtotal,
          notes: detail.notes,
          assignedStaffName,
          mode,
        });
      } catch (error) {
        const message = errorMessage(error);
        console.error(
          `[deliverPurchaseRequestEmails] Internal email rendering failed for request #${purchaseRequestId}:`,
          message
        );
        internalFailures.push(`Internal email rendering failed: ${message}`);
      }
    }

    for (const [email, recipient] of internalRecipients) {
      if (!internalTemplate) break;
      try {
        const contact = await dependencies.upsertContact(email);
        await dependencies.sendEmail({
          contactId: contact.id,
          locationId: dependencies.getLocationId(),
          subject: internalTemplate.subject,
          html: internalTemplate.html,
          message: internalTemplate.text,
          emailTo: email,
        });
      } catch (error) {
        const message = errorMessage(error);
        console.error(
          `[deliverPurchaseRequestEmails] ${recipient} email failed for request #${purchaseRequestId}:`,
          message
        );
        internalFailures.push(`${recipient} email failed: ${message}`);
      }
    }

    result.internalDelivered =
      internalRecipients.size > 0 && internalFailures.length === 0;
    if (internalFailures.length > 0) {
      result.internalError = internalFailures.join("; ");
    }

    return result;
  };
}

/**
 * Deliver purchase request confirmation emails for a newly submitted request
 * or existing staff update. Email side effects never block request persistence.
 */
export async function deliverPurchaseRequestEmails(
  purchaseRequestId: number,
  mode: "submitted" | "updated" = "submitted"
): Promise<DeliverPurchaseRequestEmailsResult> {
  return createPurchaseRequestEmailDeliverer(productionDependencies())(
    purchaseRequestId,
    mode
  );
}
