const GHL_BASE = "https://services.leadconnectorhq.com";
const GHL_VERSION = "2021-07-28";

// ── Typed error for GHL duplicate-contact responses ───────────────────────────

export class GhlDuplicateContactError extends Error {
  readonly contactId: string;
  readonly matchingField: string | undefined;

  constructor(contactId: string, matchingField?: string) {
    super(
      `GHL duplicate contact: existing contactId=${contactId}` +
        (matchingField ? ` (matched on ${matchingField})` : "")
    );
    this.name = "GhlDuplicateContactError";
    this.contactId = contactId;
    this.matchingField = matchingField;
  }
}

export class GhlApiError extends Error {
  constructor(
    readonly status: number,
    statusText: string,
    body: string,
  ) {
    super(`GHL API error: ${status} ${statusText} — ${body}`);
    this.name = "GhlApiError";
  }
}

export class GhlConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GhlConfigurationError";
  }
}

export function isDefiniteGhlNoMutation(error: unknown): boolean {
  return error instanceof GhlConfigurationError || error instanceof GhlDuplicateContactError ||
    (error instanceof GhlApiError && [400, 401, 403, 404, 422, 429].includes(error.status));
}

function getToken(): string {
  const token = process.env.GHL_SWINGLOCKER_PRIVATE_TOKEN;
  if (!token) {
    throw new GhlConfigurationError("Missing GHL_SWINGLOCKER_PRIVATE_TOKEN environment variable.");
  }
  return token;
}

function guardOpportunityReadOnly(path: string, options: RequestInit): RequestInit {
  if (process.env.GHL_OPPORTUNITY_READ_ONLY !== "true") return options;

  const opportunityRead =
    /^\/opportunities\/search(?:\?[^#]*)?$/.test(path) ||
    /^\/opportunities\/pipelines\?locationId=[^#]*$/.test(path) ||
    /^\/opportunities\/[a-zA-Z0-9_-]+$/.test(path) ||
    /^\/contacts\/lookup\?[^#]*$/.test(path) ||
    /^\/contacts\/(?!lookup$)[a-zA-Z0-9_-]+$/.test(path);
  const headers = new Headers(options.headers);
  if (
    (options.method ?? "GET").toUpperCase() !== "GET" ||
    !opportunityRead ||
    options.body != null ||
    ["x-http-method-override", "x-http-method", "x-method-override"].some(
      (header) => headers.has(header),
    )
  ) {
    throw new GhlConfigurationError(
      "GHL opportunity read-only mode blocks this request.",
    );
  }
  return { ...options, redirect: "error" };
}

export async function ghlFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const guardedOptions = guardOpportunityReadOnly(path, options);
  const token = getToken();

  const url = `${GHL_BASE}${path}`;

  const res = await fetch(url, {
    method: "GET",
    ...guardedOptions,
    headers: {
      "Authorization": `Bearer ${token}`,
      "Version": GHL_VERSION,
      "Content-Type": "application/json",
      ...(guardedOptions.headers ?? {}),
    },
  });

  if (!res.ok) {
    // Try to parse as JSON to detect structured GHL errors
    let parsed: Record<string, unknown> | null = null;
    let rawBody = "";
    try {
      rawBody = await res.text();
      parsed = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      // ignore parse failures
    }

    // Detect duplicate contact error
    if (
      res.status === 400 &&
      typeof parsed?.message === "string" &&
      parsed.message.includes("does not allow duplicated contacts") &&
      typeof (parsed?.meta as Record<string, unknown> | undefined)?.contactId === "string"
    ) {
      const meta = parsed.meta as Record<string, unknown>;
      throw new GhlDuplicateContactError(
        meta.contactId as string,
        typeof meta.matchingField === "string" ? meta.matchingField : undefined
      );
    }

    throw new GhlApiError(res.status, res.statusText, rawBody);
  }

  return res.json() as Promise<T>;
}

/** Normalize a display name for fuzzy matching against env key candidates. */
export function normalizeName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

// ── Multi-account fetch factory ───────────────────────────────────────────────

export type GhlFetchFn = <T>(path: string, options?: RequestInit) => Promise<T>;

/**
 * Create a ghlFetch-compatible function bound to a specific API token.
 * Use this to call a GHL subaccount other than the default SwingLocker account.
 *
 * The returned function preserves GhlDuplicateContactError detection.
 */
export function makeGhlFetch(token: string): GhlFetchFn {
  return async function<T>(path: string, options: RequestInit = {}): Promise<T> {
    const guardedOptions = guardOpportunityReadOnly(path, options);
    const url = `${GHL_BASE}${path}`;

    const res = await fetch(url, {
      method: "GET",
      ...guardedOptions,
      headers: {
        "Authorization": `Bearer ${token}`,
        "Version": GHL_VERSION,
        "Content-Type": "application/json",
        ...(guardedOptions.headers ?? {}),
      },
    });

    if (!res.ok) {
      let parsed: Record<string, unknown> | null = null;
      let rawBody = "";
      try {
        rawBody = await res.text();
        parsed = JSON.parse(rawBody) as Record<string, unknown>;
      } catch {
        // ignore parse failures
      }

      if (
        res.status === 400 &&
        typeof parsed?.message === "string" &&
        parsed.message.includes("does not allow duplicated contacts") &&
        typeof (parsed?.meta as Record<string, unknown> | undefined)?.contactId === "string"
      ) {
        const meta = parsed.meta as Record<string, unknown>;
        throw new GhlDuplicateContactError(
          meta.contactId as string,
          typeof meta.matchingField === "string" ? meta.matchingField : undefined
        );
      }

      throw new GhlApiError(res.status, res.statusText, rawBody);
    }

    return res.json() as Promise<T>;
  };
}
