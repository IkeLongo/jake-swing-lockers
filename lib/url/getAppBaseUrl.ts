/** Returns the configured app base URL without a trailing slash. */
export function getAppBaseUrl(): string {
  const raw = process.env.APP_BASE_URL?.trim();
  if (!raw || !/^https?:\/\//i.test(raw)) {
    throw new Error("APP_BASE_URL must be configured as an absolute HTTP(S) URL.");
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("APP_BASE_URL must be configured as an absolute HTTP(S) URL.");
  }
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username || url.password || raw.includes("?") || raw.includes("#")
  ) {
    throw new Error("APP_BASE_URL must be an HTTP(S) URL without credentials, query, or fragment.");
  }

  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  const isLoopback =
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname === "0.0.0.0" ||
    /^127(?:\.\d{1,3}){3}$/.test(hostname) ||
    hostname === "[::]" ||
    hostname === "[::1]" ||
    /^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(hostname);
  if (process.env.NODE_ENV === "production" && (url.protocol !== "https:" || isLoopback)) {
    throw new Error("APP_BASE_URL must use HTTPS and a non-localhost host in production.");
  }

  return url.href.replace(/\/+$/, "");
}

/** Builds an absolute app URL for a path. */
export function getAppUrl(path: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${getAppBaseUrl()}${normalizedPath}`;
}
