import { getAppUrl } from "@/lib/url/getAppBaseUrl";
import { renderSwingLockerReminderEmail } from "@/lib/email/renderSwingLockerReminderEmail";
import { ghlFetch } from "./client";

export interface SwingLockerReminderMessage {
  type: "Email";
  contactId: string;
  locationId: string;
  subject: string;
  html: string;
  message: string;
  emailTo: string;
}

export interface SwingLockerReminderEmailInput {
  sessionId: number;
  firstName: string | null;
  customerEmail: string;
  contactId: string;
}

export interface SwingLockerReminderEmailDependencies {
  getLocationId: () => string;
  getAppUrl: (path: string) => string;
  sendEmail: (message: SwingLockerReminderMessage) => Promise<void>;
}

export function createSwingLockerReminderEmailDeliverer(
  dependencies: SwingLockerReminderEmailDependencies,
): (input: SwingLockerReminderEmailInput) => Promise<void> {
  return async (input) => {
    const resultsUrl = dependencies.getAppUrl(
      `/swing-locker/dashboard/sessions/${input.sessionId}`,
    );
    try {
      const url = new URL(resultsUrl);
      if (url.protocol !== "https:" && url.protocol !== "http:") {
        throw new Error("Unsupported URL protocol.");
      }
    } catch {
      throw new Error(
        "APP_BASE_URL must be configured as an absolute URL before sending Swing Locker reminders.",
      );
    }

    const { subject, html, text } = renderSwingLockerReminderEmail({
      firstName: input.firstName,
      resultsUrl,
    });

    await dependencies.sendEmail({
      type: "Email",
      contactId: input.contactId,
      locationId: dependencies.getLocationId(),
      subject,
      html,
      message: text,
      emailTo: input.customerEmail,
    });
  };
}

function getLocationId(): string {
  const locationId = process.env.GHL_SWINGLOCKER_LOCATION_ID;
  if (!locationId) {
    throw new Error("Missing GHL_SWINGLOCKER_LOCATION_ID environment variable.");
  }
  return locationId;
}

const deliverEmail = createSwingLockerReminderEmailDeliverer({
  getLocationId,
  getAppUrl,
  sendEmail: async (message) => {
    await ghlFetch<unknown>("/conversations/messages", {
      method: "POST",
      body: JSON.stringify(message),
    });
  },
});

export async function deliverSwingLockerReminderEmail(
  input: SwingLockerReminderEmailInput,
): Promise<void> {
  await deliverEmail(input);
}
