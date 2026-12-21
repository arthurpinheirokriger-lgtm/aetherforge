import type { LocationRewrite } from "@tanstack/react-router";

/**
 * Path-based previews keep `/{port_id}` in the browser URL. The router must
 * strip it before matching, or the page is Not Found. Some hosts also leave
 * that prefix on the request the server sees.
 */
const PATH_BASED_PREVIEW_HOSTS = new Set([
  "preview.grok.genai.mil",
  "preview.grok.mil",
  "preview.grokgsac.com",
]);

const PORT_ID_PREFIX = /^\/hds-[a-z0-9]+-\d+-[a-z0-9]+(?=\/|$)/i;

export function portIdPrefix(pathname: string): string | undefined {
  return PORT_ID_PREFIX.exec(pathname)?.[0];
}

export function previewPathPrefix(hostname: string, pathname: string): string | undefined {
  if (!PATH_BASED_PREVIEW_HOSTS.has(hostname.toLowerCase())) return undefined;
  return portIdPrefix(pathname);
}

export function prefixRewrite(prefix: string): LocationRewrite {
  return {
    input: ({ url }) => {
      if (url.pathname === prefix) url.pathname = "/";
      else if (url.pathname.startsWith(`${prefix}/`))
        url.pathname = url.pathname.slice(prefix.length) || "/";
      return url;
    },
    output: ({ url }) => {
      if (url.pathname === prefix || url.pathname.startsWith(`${prefix}/`)) return url;
      url.pathname = `${prefix}${url.pathname}`;
      return url;
    },
  };
}

export function previewPathRewrite(): LocationRewrite | undefined {
  if (typeof window === "undefined") return undefined;
  const prefix = portIdPrefix(window.location.pathname);
  return prefix ? prefixRewrite(prefix) : undefined;
}
