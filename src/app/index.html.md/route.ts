import { homeMarkdown, markdownResponse } from "@/lib/agent-compat";

// Markdown mirror of "/". Also served for `Accept: text/markdown` on "/" (see
// next.config.ts). A new page adds its own `<name>.md/route.ts` like this one
// and an entry in MARKDOWN_PAGES.
export const dynamic = "force-static";

export function GET() {
  return markdownResponse("/", homeMarkdown());
}
