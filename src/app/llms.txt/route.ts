import { llmsTxt, textResponse } from "@/lib/agent-compat";

export const dynamic = "force-static";

export function GET() {
  return textResponse(llmsTxt(), "text/plain");
}
