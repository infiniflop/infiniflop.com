import { NextResponse, type NextRequest } from "next/server";
import { prefersMarkdown } from "@/lib/negotiate";
import { markdownPath } from "@/lib/site";

// Accept negotiation for the home page: `Accept: text/markdown` gets the
// Markdown mirror, everyone else gets HTML. Done here, not with a
// next.config rewrite, because header rewrites cannot parse q-values or
// compare media types.
//
// Known gap: Next overwrites `Vary` on the prerendered HTML, so only the
// Markdown response reliably carries `Vary: Accept`. On Vercel the proxy runs
// before the cache, so the two representations are cached under different
// paths; a shared cache that ignores routing would need `Vary: Accept` on the
// HTML too. tests/agent-compat.test.mjs tracks this as a todo.
export function proxy(request: NextRequest) {
  const markdown = prefersMarkdown(request.headers.get("accept"));
  const response = markdown
    ? NextResponse.rewrite(new URL(markdownPath("/"), request.url))
    : NextResponse.next();
  response.headers.append("Vary", "Accept");
  if (!markdown) {
    response.headers.set(
      "Link",
      `<${markdownPath("/")}>; rel="alternate"; type="text/markdown", </llms.txt>; rel="describedby"; type="text/plain"`,
    );
  }
  return response;
}

export const config = { matcher: "/" };
