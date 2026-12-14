import { homeMarkdown, markdownResponse } from "@/lib/agent-compat";

// Markdown mirror of "/". A separate URL, not Accept negotiation on "/", so the
// home page stays cacheable on the CDN. A new page adds its own
// `<name>.md/route.ts` like this one and an entry in MARKDOWN_PAGES.
export const dynamic = "force-static";

export function GET() {
  return markdownResponse("/", homeMarkdown());
}
