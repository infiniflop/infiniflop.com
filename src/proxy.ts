import { NextResponse, type NextRequest } from "next/server";
import { homeMarkdown, markdownResponse } from "@/lib/agent-compat";
import { prefersMarkdown } from "@/lib/negotiate";
import { markdownPath } from "@/lib/site";

// Accept negotiation for the home page: `Accept: text/markdown` gets the
// Markdown mirror, everyone else gets HTML. Done here, not with a
// next.config rewrite, because header rewrites cannot parse q-values or
// compare media types.
//
// Two deliberate choices:
// - Markdown is returned directly instead of rewritten. A rewrite makes Next
//   fetch the destination over the request's own protocol, which returns 500
//   behind a TLS-terminating proxy (`X-Forwarded-Proto: https`).
// - Next overwrites `Vary` on the prerendered HTML, so the HTML cannot say it
//   varies on Accept. Rather than let a shared cache store HTML under a URL
//   that also serves Markdown, the HTML response is `private, no-store`.
//   The Markdown response is cacheable and carries `Vary: Accept`.
export function proxy(request: NextRequest) {
  if (prefersMarkdown(request.headers.get("accept"))) {
    const response = markdownResponse("/", homeMarkdown());
    response.headers.set("Vary", "Accept");
    return response;
  }
  const response = NextResponse.next();
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.append("Vary", "Accept");
  response.headers.set(
    "Link",
    `<${markdownPath("/")}>; rel="alternate"; type="text/markdown", </llms.txt>; rel="describedby"; type="text/plain"`,
  );
  return response;
}

export const config = { matcher: "/" };
