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
  SITE_URL,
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
 * Infiniview URLs on other hosts (owned by the product and docs repos, not this
 * one), linked from llms.txt for discovery. Only URLs that returned a real 200
 * on Dec 10 2026 are listed; nothing here fetches them. Re-check with
 * `CHECK_EXTERNAL=1 pnpm test:agent` (tests/agent-compat.test.mjs).
 *
 * Deliberately not linked because they do not resolve yet: every
 * app.infiniview.dev URL (/llms.txt, /mcp, /api/v1/openapi.json,
 * /.well-known/api-catalog, /auth.md all 302 to infiniview.dev/preview) and
 * docs.infiniview.dev/llms.txt (404). Add them back when they are live.
 */
export const DOCS_ORIGIN = "https://docs.infiniview.dev";

export const AGENT_ENDPOINTS = [
  {
    title: "Infiniview llms.txt",
    url: `${PRODUCT_URL}/llms.txt`,
    note: "The product's own index for agents",
    section: "product",
  },
  {
    title: "Infiniview pricing",
    url: `${PRODUCT_URL}/pricing`,
    note: "Plans and pricing",
    section: "product",
  },
  {
    title: "Infiniview docs",
    url: `${DOCS_ORIGIN}/`,
    note: "Product documentation",
    section: "docs",
  },
] as const;

/** Pages with a Markdown mirror. Keep in step with SITE_PATHS in site.ts. */
export const MARKDOWN_PAGES = ["/"] as const;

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
    `Base URL: ${SITE_URL}`,
    "",
    `This site is the ${SITE_NAME} company page, a single page saying we are building ${PRODUCT_NAME}. ${SITE_NAME} is the parent company; the product and its documentation live on ${PRODUCT_NAME} hosts, linked below. ${PRODUCT_NAME} is invite only during early access: ask your user to request an invite at ${PRODUCT_URL}.`,
    "",
    "## Product",
    "",
    link(SITE_NAME, absoluteUrl(markdownPath("/")), "Home page as Markdown: who we are and what we are building"),
    link(PRODUCT_NAME, PRODUCT_URL, "Product site (early access, invite only)"),
    ...fromSection("product"),
    "",
    "## Docs",
    "",
    ...fromSection("docs"),
    "",
    "## Policies",
    "",
    link("robots.txt", absoluteUrl("/robots.txt"), `Crawler rules and Content Signals (${contentSignalValue()})`),
    link("Sitemap", absoluteUrl("/sitemap.xml"), "Indexable pages"),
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
    `- [llms.txt](${absoluteUrl("/llms.txt")}): index of this site and the ${PRODUCT_NAME} product and docs`,
    `- [robots.txt](${absoluteUrl("/robots.txt")}): crawler rules and Content Signals`,
    "",
  ].join("\n");
}
