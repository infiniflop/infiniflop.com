/**
 * Agent-compatibility files for the marketing site: robots.txt (AI crawler
 * rules + Content Signals), llms.txt, and Markdown mirrors of public pages.
 *
 * Everything here is pure string generation so the route handlers stay thin
 * and the policy lives in one reviewable place.
 */
import {
  HOME_TAGLINE,
  PRODUCT_NAME,
  PRODUCT_URL,
  SITE_NAME,
  SOCIAL_PROFILES,
  absoluteUrl,
  markdownPath,
} from "@/lib/site";

/* -------------------------------------------------------------------------- */
/* Policy config                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Content Signals (https://contentsignals.org/) for this site.
 *
 * Policy (decided by Arav): AI training is NOT allowed on the marketing pages
 * served from this site, and IS allowed on the docs (DOCS_ORIGIN, which
 * publishes its own robots.txt from the docs repo). So this file says
 * `ai-train=no` and disallows the training-only crawlers below; search and
 * AI-input stay allowed. Changing `aiTrain` changes both.
 */
export const CONTENT_SIGNALS = {
  /** Building a search index and returning links/snippets. */
  search: true,
  /** Using content as live input to AI answers (retrieval, grounding). */
  aiInput: true,
  /** Training or fine-tuning models. */
  aiTrain: false,
} as const;

export function contentSignalValue(signals = CONTENT_SIGNALS): string {
  const yn = (v: boolean) => (v ? "yes" : "no");
  return `search=${yn(signals.search)}, ai-input=${yn(signals.aiInput)}, ai-train=${yn(signals.aiTrain)}`;
}

type CrawlerPurpose = "train" | "search" | "user";

/**
 * AI crawler tokens named in the agent-compat spec.
 * - train: collects data for model training. Allowed only if `aiTrain` is on.
 * - search: builds an AI search index.
 * - user: fetches a page because a person asked an assistant to. Vendors say
 *   robots.txt may not apply to these; real enforcement belongs in the WAF.
 * `Google-Extended` and `Applebot-Extended` are control tokens, not crawlers:
 * disallowing them opts content out of training without affecting Search.
 */
export const AI_CRAWLERS: ReadonlyArray<{ token: string; purpose: CrawlerPurpose }> = [
  { token: "GPTBot", purpose: "train" },
  { token: "OAI-SearchBot", purpose: "search" },
  { token: "ChatGPT-User", purpose: "user" },
  { token: "ClaudeBot", purpose: "train" },
  { token: "Claude-SearchBot", purpose: "search" },
  { token: "Claude-User", purpose: "user" },
  { token: "Google-Extended", purpose: "train" },
  { token: "PerplexityBot", purpose: "search" },
  { token: "Applebot-Extended", purpose: "train" },
  { token: "CCBot", purpose: "train" },
];

/**
 * Infiniview endpoints that live on other hosts (owned by the app and docs
 * repos, not this one). Linked from llms.txt for discovery only; nothing here
 * fetches them. Verify they are live before this ships: see
 * tests/agent-compat.test.mjs (CHECK_EXTERNAL=1).
 */
export const APP_ORIGIN = "https://app.infiniview.dev";
export const DOCS_ORIGIN = "https://docs.infiniview.dev";

export const AGENT_ENDPOINTS = [
  {
    title: "Infiniview docs index",
    url: `${DOCS_ORIGIN}/llms.txt`,
    note: "Curated index of the documentation as Markdown links",
    section: "docs",
  },
  {
    title: "Infiniview app index",
    url: `${APP_ORIGIN}/llms.txt`,
    note: "Orientation for agents that land on the app host",
    section: "docs",
  },
  {
    title: "MCP server",
    url: `${APP_ORIGIN}/mcp`,
    note: "Remote Model Context Protocol endpoint (OAuth 2.1)",
    section: "api",
  },
  {
    title: "OpenAPI description",
    url: `${APP_ORIGIN}/api/v1/openapi.json`,
    note: "REST API, OpenAPI 3.1",
    section: "api",
  },
  {
    title: "API catalog",
    url: `${APP_ORIGIN}/.well-known/api-catalog`,
    note: "RFC 9727 linkset pointing at the API description and docs",
    section: "api",
  },
  {
    title: "Agent sign-up (auth.md)",
    url: `${APP_ORIGIN}/auth.md`,
    note: "How an agent registers on behalf of a user (invite only during early access)",
    section: "agent",
  },
] as const;

/** Pages with a Markdown mirror. Keep in step with SITE_PATHS in site.ts. */
export const MARKDOWN_PAGES = ["/"] as const;

/**
 * Origin used for the absolute links in llms.txt and the Markdown mirror's
 * agent pointers (decided by Arav: infiniview.dev, not SITE_URL). The mirror's
 * canonical Link, robots.txt Sitemap line and sitemap.xml stay on SITE_URL so
 * they match the HTML page's canonical URL.
 */
export function agentUrl(path: string): string {
  return path === "/" ? PRODUCT_URL : `${PRODUCT_URL}${path}`;
}

/* -------------------------------------------------------------------------- */
/* Response helpers                                                           */
/* -------------------------------------------------------------------------- */

export const CACHE_CONTROL = "public, max-age=300";

export function textResponse(
  body: string,
  contentType: "text/plain" | "text/markdown",
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(body, {
    headers: {
      "Content-Type": `${contentType}; charset=utf-8`,
      "Cache-Control": CACHE_CONTROL,
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    },
  });
}

/** Markdown mirror response; points back at the HTML page as canonical. */
export function markdownResponse(path: string, body: string): Response {
  return textResponse(body, "text/markdown", {
    Link: `<${absoluteUrl(path)}>; rel="canonical"`,
  });
}

/* -------------------------------------------------------------------------- */
/* robots.txt                                                                 */
/* -------------------------------------------------------------------------- */

export function robotsTxt(): string {
  const signal = `Content-Signal: ${contentSignalValue()}`;
  const lines: string[] = [
    "# Infiniflop Labs: crawler policy.",
    "# Search indexing and use as live input to AI answers are allowed.",
    CONTENT_SIGNALS.aiTrain
      ? "# Model training is allowed."
      : "# Model training is not allowed (ai-train=no); training-only crawlers are disallowed.",
    "# Content Signals: https://contentsignals.org/",
    "# robots.txt is a request, not access control.",
    "",
    "User-agent: *",
    signal,
    "Allow: /",
  ];

  for (const { token, purpose } of AI_CRAWLERS) {
    const blocked = purpose === "train" && !CONTENT_SIGNALS.aiTrain;
    lines.push("", `User-agent: ${token}`, signal, blocked ? "Disallow: /" : "Allow: /");
  }

  lines.push("", `Sitemap: ${absoluteUrl("/sitemap.xml")}`, "");
  return lines.join("\n");
}

/* -------------------------------------------------------------------------- */
/* llms.txt                                                                   */
/* -------------------------------------------------------------------------- */

function link(title: string, url: string, note: string): string {
  return `- [${title}](${url}): ${note}`;
}

/**
 * llms.txt per llmstxt.org: H1, blockquote summary, optional prose, then H2
 * sections of link lists. Links to our own pages point at their .md mirrors.
 * Describe behaviour only: no internal paths, model names or prompts.
 */
export function llmsTxt(): string {
  const fromSection = (section: (typeof AGENT_ENDPOINTS)[number]["section"]) =>
    AGENT_ENDPOINTS.filter((e) => e.section === section).map((e) => link(e.title, e.url, e.note));

  return [
    `# ${SITE_NAME}`,
    "",
    `> ${SITE_NAME} builds developer tools. ${PRODUCT_NAME} is AI-powered code review and security testing that probes and stress-tests code in cloud sandboxes. It scans web apps, TUIs, APIs, backends, CLIs and packages (not native apps). ${PRODUCT_NAME} is in early access and invite only.`,
    "",
    `Base URL: ${PRODUCT_URL}`,
    "",
    `This site is a single page. The product, documentation, API and MCP server live on ${PRODUCT_NAME} hosts, linked below. ${PRODUCT_NAME} accounts are invite only during early access: an agent signs up on behalf of an existing user, who approves it, and agents cannot request invites for people. Ask your user to request an invite at ${PRODUCT_URL}.`,
    "",
    "## Product",
    "",
    link(SITE_NAME, agentUrl(markdownPath("/")), "Home page as Markdown: who we are and what we are building"),
    link(PRODUCT_NAME, PRODUCT_URL, "Product site (early access, invite only)"),
    "",
    "## Docs",
    "",
    ...fromSection("docs"),
    "",
    "## API and MCP",
    "",
    ...fromSection("api"),
    "",
    "## Agent access",
    "",
    ...fromSection("agent"),
    "",
    "## Policies",
    "",
    link("robots.txt", agentUrl("/robots.txt"), `Crawler rules and Content Signals (${contentSignalValue()})`),
    link("Sitemap", agentUrl("/sitemap.xml"), "Indexable pages"),
    "",
    "## Optional",
    "",
    ...SOCIAL_PROFILES.map((url) =>
      link(url.includes("github") ? "GitHub" : "X", url, `${SITE_NAME} on ${url.includes("github") ? "GitHub" : "X"}`),
    ),
    "",
  ].join("\n");
}

/* -------------------------------------------------------------------------- */
/* Markdown mirrors                                                           */
/* -------------------------------------------------------------------------- */

/** Markdown for the home page. Copy comes from the same constants as page.tsx. */
export function homeMarkdown(): string {
  return [
    `# ${SITE_NAME}`,
    "",
    `We're building [${PRODUCT_NAME}](${PRODUCT_URL}).`,
    "",
    HOME_TAGLINE,
    "",
    `[Check out ${PRODUCT_NAME}](${PRODUCT_URL})`,
    "",
    "## Links",
    "",
    ...SOCIAL_PROFILES.map((url) => `- ${url.includes("github") ? "GitHub" : "X / Twitter"}: ${url}`),
    "",
    "## For agents",
    "",
    `- [llms.txt](${agentUrl("/llms.txt")}): index of this site and the ${PRODUCT_NAME} agent endpoints`,
    `- [robots.txt](${agentUrl("/robots.txt")}): crawler rules and Content Signals`,
    "",
  ].join("\n");
}
