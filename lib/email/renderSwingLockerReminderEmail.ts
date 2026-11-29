export interface RenderSwingLockerReminderEmailOptions {
  firstName: string | null;
  resultsUrl: string;
}

export interface RenderedSwingLockerReminderEmail {
  subject: string;
  html: string;
  text: string;
}

const SUBJECT = "Your Swing Locker results are waiting";
const LOGO_URL =
  "https://assets.cdn.filesafe.space/K7Jmh3bFCGbetaJy8jQv/media/6a04f8f0f7d455340c78ebad.png";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function renderSwingLockerReminderEmail({
  firstName,
  resultsUrl,
}: RenderSwingLockerReminderEmailOptions): RenderedSwingLockerReminderEmail {
  const greeting = firstName?.trim() ? `Hi ${firstName.trim()},` : "Hi,";
  const safeGreeting = escapeHtml(greeting);
  const safeUrl = escapeHtml(resultsUrl);
  const text = [
    greeting,
    "",
    "Just a friendly reminder that your golf fitting results are available in your Swing Locker.",
    "",
    "Explore your performance data, review your club results, and discover your recommended equipment whenever it's convenient for you.",
    "",
    `View My Swing Locker: ${resultsUrl}`,
    "",
    "If you have any questions about your fitting or equipment recommendations, we'd be happy to help.",
    "",
    "See you on the course,",
    "",
    "JL Golf Sales",
  ].join("\n");

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <title>${SUBJECT}</title>
</head>
<body style="margin:0; padding:0; background-color:#f3f4f6; font-family:Arial, Helvetica, sans-serif;">
  <div style="display:none; max-height:0; overflow:hidden; mso-hide:all;">
    Your golf fitting results are ready to explore.&nbsp;&#847;&zwnj;&#847;&zwnj;
  </div>
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background-color:#f3f4f6;">
    <tr>
      <td align="center" style="padding:32px 16px;">
        <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:520px; background-color:#ffffff; border-radius:8px; overflow:hidden;">
          <tr>
            <td align="center" style="padding:24px 20px; background-color:#ffffff;">
              <img src="${LOGO_URL}" width="300" style="display:block; max-width:100%; height:auto; margin:0 auto; border:0; outline:none; text-decoration:none;" alt="JL Golf Sales" />
            </td>
          </tr>
          <tr>
            <td style="padding:0 24px;"><div style="height:1px; background-color:#e5e7eb;"></div></td>
          </tr>
          <tr>
            <td style="padding:32px 32px 24px 32px;">
              <p style="margin:0 0 16px 0; font-size:16px; line-height:1.6; color:#111827;">${safeGreeting}</p>
              <p style="margin:0 0 16px 0; font-size:15px; line-height:1.6; color:#374151;">
                Just a friendly reminder that your golf fitting results are available in your Swing Locker.
              </p>
              <p style="margin:0 0 24px 0; font-size:15px; line-height:1.6; color:#374151;">
                Explore your performance data, review your club results, and discover your recommended equipment whenever it's convenient for you.
              </p>
              <table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:0 auto 24px auto;">
                <tr>
                  <td align="center" bgcolor="#12372a" style="border-radius:6px; background-color:#12372a;">
                    <a href="${safeUrl}" style="display:inline-block; padding:14px 24px; border:1px solid #12372a; border-radius:6px; color:#f8f7f3; font-family:Arial, Helvetica, sans-serif; font-size:15px; font-weight:700; line-height:1.2; text-align:center; text-decoration:none;">
                      View My Swing Locker
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 24px 0; font-size:14px; line-height:1.6; color:#374151;">
                If you have any questions about your fitting or equipment recommendations, we'd be happy to help.
              </p>
              <p style="margin:0; font-size:14px; line-height:1.6; color:#374151;">
                See you on the course,<br /><br />
                <strong>JL Golf Sales</strong>
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:0 24px;"><div style="height:1px; background-color:#e5e7eb;"></div></td>
          </tr>
          <tr>
            <td>
              <div style="padding:24px 24px 32px 24px; background-color:#ffffff; font-family:Arial, Helvetica, sans-serif; text-align:center;">
                <p style="margin:0 0 16px 0; font-size:12px; line-height:1.6; color:#6b7280;">
                  You received this email because JL Golf Sales shared fitting results with you through Swing Locker.
                </p>
                <p style="margin:0; font-size:12px; line-height:1.6; color:#9ca3af;">JL Golf Sales</p>
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject: SUBJECT, html, text };
}
