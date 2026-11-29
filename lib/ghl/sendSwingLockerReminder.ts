import { deliverSwingLockerReminderEmail } from "./deliverSwingLockerReminderEmail";
import { getLockerTrackingStartedAt } from "@/lib/queries/locker-engagement";
import {
  FAILED_ACCESS_INVITE_EVENT_TYPE,
  SUCCESSFUL_ACCESS_INVITE_EVENT_TYPE,
} from "@/lib/locker-engagement";
import {
  createLockerReminderEligibilityError,
  LOCKER_REMINDER_EVENT_TYPE,
  LOCKER_REMINDER_PENDING_TIMEOUT_MS,
  LockerReminderRequestError,
  resolveLockerReminderEligibility,
  type LockerReminderCandidate,
} from "@/lib/locker-reminders";
import { resolveSwingLockerCustomerContact } from "./swingLockerContactResolution";
import { ContactResolutionError } from "./contacts";
import type { LinkedClientRow } from "./discoverStagedContacts";
import { db } from "@/lib/db";
import type { Prisma } from "@/app/generated/prisma/client";

const reminderSessionSelect = {
  id: true,
  status: true,
  lockerFirstViewedAt: true,
  client: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
      phone: true,
      ghlContactId: true,
    },
  },
  ghlSyncEvents: {
    where: {
      eventType: {
        in: [
          SUCCESSFUL_ACCESS_INVITE_EVENT_TYPE,
          FAILED_ACCESS_INVITE_EVENT_TYPE,
          LOCKER_REMINDER_EVENT_TYPE,
        ],
      },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { eventType: true, status: true, createdAt: true },
  },
  importBatches: {
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 1,
    select: { id: true },
  },
  purchaseRequests: {
    take: 1,
    select: { id: true },
  },
} satisfies Prisma.DemoSessionSelect;

type LoadedReminderSession = Prisma.DemoSessionGetPayload<{
  select: typeof reminderSessionSelect;
}>;

function toReminderCandidate(
  session: LoadedReminderSession,
  hasVerifiedSwingLockerContact: boolean,
): LockerReminderCandidate {
  return {
    id: session.id,
    status: session.status,
    lockerFirstViewedAt: session.lockerFirstViewedAt,
    client: {
      firstName: session.client.firstName,
      lastName: session.client.lastName,
      email: session.client.email,
    },
    ghlSyncEvents: session.ghlSyncEvents,
    importBatches: session.importBatches,
    hasPurchaseRequest: session.purchaseRequests.length > 0,
    hasVerifiedSwingLockerContact,
    reminderEvents: session.ghlSyncEvents
      .filter((event) => event.eventType === LOCKER_REMINDER_EVENT_TYPE)
      .map(({ status, createdAt }) => ({ status, createdAt })),
  };
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function findLinkedClients(contactIds: string[]): Promise<LinkedClientRow[]> {
  return db.golfClient.findMany({
    where: {
      ghlContactId: { in: contactIds },
    },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      ghlContactId: true,
    },
  });
}

export async function sendSwingLockerReminder(sessionId: number): Promise<{
  sentAt: Date;
}> {
  const trackingStartedAt = await getLockerTrackingStartedAt();
  const initialSession = await db.demoSession.findUnique({
    where: { id: sessionId },
    select: reminderSessionSelect,
  });
  if (!initialSession) {
    throw new LockerReminderRequestError(
      "Fitting session not found.",
      404,
      "session-not-found",
    );
  }

  const now = new Date();
  const initialCandidate = toReminderCandidate(initialSession, false);
  const preflight = resolveLockerReminderEligibility(
    initialCandidate,
    now,
    trackingStartedAt,
  );
  if (!preflight.eligible && preflight.reason !== "unverified-contact") {
    throw createLockerReminderEligibilityError(preflight.reason!);
  }

  let contactId: string;
  try {
    contactId = await resolveSwingLockerCustomerContact(
      initialSession.client,
      findLinkedClients,
    );
  } catch (error) {
    if (error instanceof ContactResolutionError) throw error;
    throw new LockerReminderRequestError(
      `Swing Locker contact verification failed: ${errorText(error)}`,
      502,
      "contact-verification-failed",
    );
  }

  const reservation = await db.$transaction(async (tx) => {
    const lockedRows = await tx.$queryRaw<Array<{ id: number }>>`
      SELECT id FROM DemoSession WHERE id = ${sessionId} FOR UPDATE
    `;
    if (lockedRows.length === 0) {
      throw new LockerReminderRequestError(
        "Fitting session not found.",
        404,
        "session-not-found",
      );
    }

    const currentSession = await tx.demoSession.findUnique({
      where: { id: sessionId },
      select: reminderSessionSelect,
    });
    if (!currentSession) {
      throw new LockerReminderRequestError(
        "Fitting session not found.",
        404,
        "session-not-found",
      );
    }
    if (currentSession.client.ghlContactId !== contactId) {
      throw new LockerReminderRequestError(
        "The customer's verified Swing Locker contact changed. Review the contact and try again.",
        409,
        "contact-link-changed",
      );
    }

    const reservationTime = new Date();
    const candidate = toReminderCandidate(currentSession, true);
    const eligibility = resolveLockerReminderEligibility(
      candidate,
      reservationTime,
      trackingStartedAt,
    );
    if (!eligibility.eligible || !eligibility.customerEmail) {
      throw createLockerReminderEligibilityError(eligibility.reason!);
    }

    const stalePendingBefore = new Date(
      reservationTime.getTime() - LOCKER_REMINDER_PENDING_TIMEOUT_MS,
    );
    await tx.ghlSyncEvent.updateMany({
      where: {
        demoSessionId: sessionId,
        eventType: LOCKER_REMINDER_EVENT_TYPE,
        status: "pending",
        createdAt: { lte: stalePendingBefore },
      },
      data: {
        status: "error",
        message: "Pending reminder attempt expired before delivery completed.",
      },
    });

    const event = await tx.ghlSyncEvent.create({
      data: {
        demoSessionId: sessionId,
        ghlContactId: contactId,
        eventType: LOCKER_REMINDER_EVENT_TYPE,
        status: "pending",
        message: "Reminder email delivery is pending.",
      },
      select: { id: true },
    });

    return {
      eventId: event.id,
      candidate,
      customerEmail: eligibility.customerEmail,
    };
  });

  try {
    await deliverSwingLockerReminderEmail({
      sessionId: reservation.candidate.id,
      firstName: reservation.candidate.client.firstName,
      customerEmail: reservation.customerEmail,
      contactId,
    });
  } catch (error) {
    const message = errorText(error);
    try {
      await db.ghlSyncEvent.update({
        where: { id: reservation.eventId },
        data: {
          status: "error",
          message: `Reminder email failed: ${message}`,
        },
      });
    } catch (recordError) {
      console.error(
        `[sendSwingLockerReminder] Delivery failed and event #${reservation.eventId} could not be updated:`,
        errorText(recordError),
      );
      throw new LockerReminderRequestError(
        "GHL reminder delivery failed and the attempt could not be recorded. A retry will be available after the pending attempt expires.",
        502,
        "delivery-and-event-update-failed",
      );
    }
    console.error(
      `[sendSwingLockerReminder] Reminder delivery failed for fitting #${sessionId}:`,
      message,
    );
    throw new LockerReminderRequestError(
      `The reminder email could not be sent: ${message}`,
      502,
      "delivery-failed",
    );
  }

  const sentAt = new Date();
  try {
    await db.ghlSyncEvent.update({
      where: { id: reservation.eventId },
      data: {
        status: "success",
        createdAt: sentAt,
        message:
          "GHL accepted the reminder email. Inbox delivery is not confirmed.",
      },
    });
  } catch (error) {
    console.error(
      `[sendSwingLockerReminder] GHL accepted a reminder for fitting #${sessionId}, but event #${reservation.eventId} could not be updated:`,
      errorText(error),
    );
    throw new LockerReminderRequestError(
      "GHL accepted the reminder email, but its result could not be recorded. Do not retry until the pending attempt expires.",
      502,
      "success-event-update-failed",
    );
  }

  return { sentAt };
}

export function getContactResolutionHttpStatus(
  error: ContactResolutionError,
): number {
  return error.code === "lookup_unavailable" ? 502 : 422;
}
