import { robotsTxt, textResponse } from "@/lib/agent-compat";

// Replaces app/robots.ts: the metadata API cannot emit Content-Signal lines.
export const dynamic = "force-static";

export function GET() {
  return textResponse(robotsTxt(), "text/plain");
}
