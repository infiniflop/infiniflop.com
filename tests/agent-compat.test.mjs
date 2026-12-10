/**
 * Black-box checks for the agent-compat files, run against the production
 * build served by `next start`: robots.txt (+ Content Signals), llms.txt, the
 * Markdown mirror and Accept negotiation, with status codes and content types.
 *
 *   pnpm verify:agent                  build, then run these checks
 *   pnpm test:agent                    run against an existing build
 *   CHECK_EXTERNAL=1 pnpm test:agent   also probe the app/docs endpoints linked from
 *                                      llms.txt (needs network; run before merging)
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { after, before, describe, it } from "node:test";

const root = new URL("..", import.meta.url);
const require = createRequire(import.meta.url);

const SITE_URL = "https://infiniflop.com";
const SIGNAL = "search=yes, ai-input=yes, ai-train=no";
// Expected policy while ai-train=no. Training-only tokens are disallowed;
// search and user-triggered tokens stay allowed.
const TRAIN_ONLY = ["GPTBot", "ClaudeBot", "Google-Extended", "Applebot-Extended", "CCBot"];
const ALLOWED = ["OAI-SearchBot", "ChatGPT-User", "Claude-SearchBot", "Claude-User", "PerplexityBot"];

let server;
let base;
let serverLog = "";

async function get(path, init) {
  return fetch(new URL(path, base), { redirect: "manual", ...init });
}

/**
 * Split a robots.txt into { agents: [...], rules: [[name, value], ...] } groups.
 * A new group starts at a User-agent line that follows a rule, with or without
 * a blank line between them (RFC 9309), so a dropped separator cannot merge
 * two groups.
 */
function parseRobots(text) {
  const groups = [];
  const sitemaps = [];
  let current = null;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const idx = line.indexOf(":");
    assert.ok(idx > 0, `unparseable robots.txt line: ${raw}`);
    const name = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (name === "sitemap") {
      sitemaps.push(value);
    } else if (name === "user-agent") {
      if (!current || current.rules.length > 0) groups.push((current = { agents: [], rules: [] }));
      current.agents.push(value);
    } else {
      assert.ok(current, `rule before any User-agent: ${raw}`);
      current.rules.push([name, value]);
    }
  }
  return { groups, sitemaps };
}

before(async () => {
  assert.ok(
    existsSync(new URL(".next/BUILD_ID", root)),
    "no production build found: run `pnpm verify:agent` (or `pnpm build` first)",
  );
  const nextBin = require.resolve("next/dist/bin/next");
  // -p 0 lets the OS pick the port, so there is no check-then-bind race.
  server = spawn(process.execPath, [nextBin, "start", "-H", "127.0.0.1", "-p", "0"], {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout.on("data", (d) => (serverLog += d));
  server.stderr.on("data", (d) => (serverLog += d));

  const deadline = Date.now() + 30_000;
  for (;;) {
    if (server.exitCode !== null) assert.fail(`next start exited early:\n${serverLog}`);
    const m = /Local:\s+(http:\/\/127\.0\.0\.1:\d+)/.exec(serverLog);
    if (m) {
      base = m[1];
      try {
        if ((await fetch(`${base}/robots.txt`)).status === 200) break;
      } catch {
        // not accepting connections yet
      }
    }
    assert.ok(Date.now() < deadline, `next start did not become ready:\n${serverLog}`);
    await new Promise((r) => setTimeout(r, 150));
  }
});

after(() => {
  server?.kill("SIGTERM");
});

describe("robots.txt", () => {
  it("is served as cacheable text/plain", async () => {
    const res = await get("/robots.txt");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "text/plain; charset=utf-8");
    assert.match(res.headers.get("cache-control") ?? "", /public.*max-age=300/);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  });

  it("answers HEAD with the same headers", async () => {
    const res = await get("/robots.txt", { method: "HEAD" });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "text/plain; charset=utf-8");
  });

  it("allows everyone by default and carries the Content Signal", async () => {
    const { groups } = parseRobots(await (await get("/robots.txt")).text());
    const star = groups.find((g) => g.agents.includes("*"));
    assert.ok(star, "missing `User-agent: *` group");
    assert.deepEqual(star.rules, [
      ["content-signal", SIGNAL],
      ["allow", "/"],
    ]);
  });

  it("has an explicit group per AI crawler with exactly the expected directives", async () => {
    const { groups } = parseRobots(await (await get("/robots.txt")).text());
    for (const token of [...TRAIN_ONLY, ...ALLOWED]) {
      const matches = groups.filter((g) => g.agents.includes(token));
      assert.equal(matches.length, 1, `expected exactly one group for ${token}`);
      assert.deepEqual(matches[0].agents, [token], `${token} group must not be shared`);
      // Groups do not inherit from `*`, so each repeats the signal.
      assert.deepEqual(
        matches[0].rules,
        [
          ["content-signal", SIGNAL],
          TRAIN_ONLY.includes(token) ? ["disallow", "/"] : ["allow", "/"],
        ],
        token,
      );
    }
  });

  it("parses groups strictly (a missing blank line cannot merge two groups)", () => {
    const { groups } = parseRobots("User-agent: A\nDisallow: /\nUser-agent: B\nAllow: /\n");
    assert.deepEqual(groups.map((g) => g.agents), [["A"], ["B"]]);
  });

  it("links the sitemap by absolute URL", async () => {
    const { sitemaps } = parseRobots(await (await get("/robots.txt")).text());
    assert.deepEqual(sitemaps, [`${SITE_URL}/sitemap.xml`]);
  });

  it("still serves sitemap.xml as XML", async () => {
    const res = await get("/sitemap.xml");
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /xml/);
    assert.match(await res.text(), /<loc>https:\/\/infiniflop\.com<\/loc>/);
  });
});

describe("llms.txt", () => {
  let text;
  let links;

  before(async () => {
    const res = await get("/llms.txt");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "text/plain; charset=utf-8");
    assert.match(res.headers.get("cache-control") ?? "", /public.*max-age=300/);
    text = await res.text();
    links = [...text.matchAll(/^- \[([^\]]+)\]\(([^)\s]+)\)(?:: (.+))?$/gm)].map((m) => ({
      title: m[1],
      url: m[2],
      note: m[3],
    }));
  });

  it("follows the llmstxt.org shape: H1, blockquote summary, Base URL, H2 link sections", () => {
    const lines = text.split("\n");
    assert.match(lines[0], /^# \S/, "first line must be an H1");
    assert.equal(text.match(/^# /gm).length, 1, "exactly one H1");
    assert.match(lines[2], /^> \S/, "blockquote summary follows the H1");
    assert.ok(lines.includes(`Base URL: ${SITE_URL}`), "Base URL line");
    const sections = [...text.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
    for (const name of ["Product", "Docs", "API and MCP", "Agent access", "Policies"]) {
      assert.ok(sections.includes(name), `missing section: ${name}`);
    }
    assert.ok(links.length >= 8, "expected a populated link list");
    assert.ok(text.endsWith("\n"), "trailing newline");
  });

  it("only uses absolute https links, with a description on each", () => {
    for (const l of links) {
      assert.match(l.url, /^https:\/\//, `link must be absolute https: ${l.url}`);
      assert.ok(l.note, `link needs a description: ${l.url}`);
    }
  });

  it("points at the Infiniview app and docs hosts for agent discovery", () => {
    const urls = new Set(links.map((l) => l.url));
    for (const url of [
      "https://app.infiniview.dev/auth.md",
      "https://app.infiniview.dev/.well-known/api-catalog",
      "https://app.infiniview.dev/mcp",
      "https://app.infiniview.dev/api/v1/openapi.json",
      "https://app.infiniview.dev/llms.txt",
      "https://docs.infiniview.dev/llms.txt",
    ]) {
      assert.ok(urls.has(url), `missing discovery link: ${url}`);
    }
  });

  it("serves every on-site link with a sensible status and content type", async () => {
    const own = links.filter((l) => l.url.startsWith(`${SITE_URL}/`) || l.url === SITE_URL);
    assert.ok(own.length >= 3, "expected several on-site links");
    for (const l of own) {
      const res = await get(new URL(l.url).pathname);
      assert.equal(res.status, 200, `${l.url} -> ${res.status}`);
      const type = res.headers.get("content-type") ?? "";
      if (l.url.endsWith(".md")) assert.equal(type, "text/markdown; charset=utf-8", l.url);
      else if (l.url.endsWith(".txt")) assert.equal(type, "text/plain; charset=utf-8", l.url);
      else if (l.url.endsWith(".xml")) assert.match(type, /xml/, l.url);
    }
  });

  it("never claims quantum safety", () => {
    assert.doesNotMatch(text, /quantum/i);
  });

  // Off-site checks need network and the app/docs repos to be live, so they are
  // opt-in. Redirects are not followed: a login redirect must not count as OK.
  const EXTERNAL = {
    "https://docs.infiniview.dev/llms.txt": { status: 200, type: /^text\/(?:plain|markdown)(?:\s*;|$)/, body: /^# \S/ },
    "https://app.infiniview.dev/llms.txt": { status: 200, type: /^text\/(?:plain|markdown)(?:\s*;|$)/, body: /^# \S/ },
    "https://app.infiniview.dev/auth.md": { status: 200, type: /^text\/markdown(?:\s*;|$)/, body: /\S/ },
    "https://app.infiniview.dev/.well-known/api-catalog": {
      status: 200,
      type: /^application\/linkset\+json(?:\s*;|$)/,
      json: (j) => Array.isArray(j.linkset),
    },
    "https://app.infiniview.dev/api/v1/openapi.json": {
      status: 200,
      type: /^application\/json(?:\s*;|$)/,
      json: (j) => typeof j.openapi === "string" && /^3\.1/.test(j.openapi),
    },
    // Unauthenticated MCP must challenge, pointing at protected-resource metadata (RFC 9728).
    "https://app.infiniview.dev/mcp": { status: 401, wwwAuthenticate: /^Bearer\b[^]*\bresource_metadata="https:\/\/[^"\s]+"/i },
  };

  it("optionally checks each app/docs endpoint is live and well-formed (CHECK_EXTERNAL=1)", { skip: !process.env.CHECK_EXTERNAL }, async () => {
    const failures = [];
    const hosts = /^https:\/\/(app|docs)\.infiniview\.dev\//;
    for (const l of links.filter((l) => hosts.test(l.url))) {
      const want = EXTERNAL[l.url];
      if (!want) {
        failures.push(`${l.url}: no expectation defined in EXTERNAL`);
        continue;
      }
      try {
        const res = await fetch(l.url, { redirect: "manual", signal: AbortSignal.timeout(15_000) });
        const type = res.headers.get("content-type") ?? "";
        if (res.status !== want.status) failures.push(`${l.url}: status ${res.status}, want ${want.status}`);
        else if (want.type && !want.type.test(type)) failures.push(`${l.url}: content-type ${type}`);
        else if (want.wwwAuthenticate && !want.wwwAuthenticate.test(res.headers.get("www-authenticate") ?? "")) {
          failures.push(`${l.url}: missing WWW-Authenticate resource_metadata challenge`);
        } else if (want.body && !want.body.test(await res.text())) failures.push(`${l.url}: unexpected body`);
        else if (want.json && !want.json(await res.json())) failures.push(`${l.url}: unexpected JSON shape`);
      } catch (err) {
        failures.push(`${l.url}: ${err.message}`);
      }
    }
    assert.deepEqual(failures, [], "app/docs endpoints linked from llms.txt that are not live or well-formed yet");
  });

  it("has an external expectation for every app/docs link in llms.txt", () => {
    for (const l of links.filter((l) => /^https:\/\/(app|docs)\.infiniview\.dev\//.test(l.url))) {
      assert.ok(EXTERNAL[l.url], `add an EXTERNAL expectation for ${l.url}`);
    }
  });
});

describe("Markdown mirror", () => {
  it("serves /index.html.md as text/markdown with a canonical Link", async () => {
    const res = await get("/index.html.md");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "text/markdown; charset=utf-8");
    assert.match(res.headers.get("cache-control") ?? "", /public.*max-age=300/);
    assert.equal(res.headers.get("link"), `<${SITE_URL}>; rel="canonical"`);
    const md = await res.text();
    assert.match(md, /^# Infiniflop Labs\n/);
    assert.match(md, /\[Infiniview\]\(https:\/\/infiniview\.dev\)/);
    assert.doesNotMatch(md, /<[a-z][\s\S]*>/i, "no HTML tags in Markdown");
  });

  it("mirrors the page copy (tagline shared with page.tsx)", async () => {
    const site = readFileSync(new URL("src/lib/site.ts", root), "utf8");
    const tagline = site.match(/HOME_TAGLINE =\s*"([^"]+)"/)?.[1];
    assert.ok(tagline, "could not read HOME_TAGLINE from src/lib/site.ts");
    const html = await (await get("/")).text();
    const md = await (await get("/index.html.md")).text();
    assert.ok(html.includes(tagline), "tagline missing from HTML");
    assert.ok(md.includes(tagline), "tagline missing from Markdown");
  });

  it("returns 404 for a mirror that does not exist", async () => {
    assert.equal((await get("/nope.md")).status, 404);
  });
});

describe("HTML page discovery and Accept negotiation", () => {
  it("advertises the mirror and llms.txt in Link headers and <link> tags", async () => {
    const res = await get("/", { headers: { Accept: "text/html" } });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /^text\/html/);
    const link = res.headers.get("link") ?? "";
    assert.match(link, /<\/index\.html\.md>; rel="alternate"; type="text\/markdown"/);
    assert.match(link, /<\/llms\.txt>; rel="describedby"/);
    assert.match(await res.text(), /<link rel="alternate" type="text\/markdown" href="https:\/\/infiniflop\.com\/index\.html\.md"\/>/);
  });

  const varyTokens = (res) =>
    (res.headers.get("vary") ?? "").split(",").map((t) => t.trim().toLowerCase());

  it("returns Markdown for Accept: text/markdown, cacheable and varying on Accept", async () => {
    const res = await get("/", { headers: { Accept: "text/markdown, text/html;q=0.5" } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "text/markdown; charset=utf-8");
    assert.ok(varyTokens(res).includes("accept"), `Vary: ${res.headers.get("vary")}`);
    assert.equal(res.headers.get("link"), `<${SITE_URL}>; rel="canonical"`);
    assert.match(await res.text(), /^# Infiniflop Labs\n/);
  });

  // Next overwrites Vary on prerendered HTML, so the HTML must not be storable
  // by a shared cache unless it varies on Accept (exact token, not Accept-Encoding).
  it("HTML for / either varies on Accept or is not storable by shared caches", async () => {
    const res = await get("/", { headers: { Accept: "text/html" } });
    const cc = (res.headers.get("cache-control") ?? "").toLowerCase();
    assert.ok(
      varyTokens(res).includes("accept") || /\bno-store\b|\bprivate\b/.test(cc),
      `Vary: ${res.headers.get("vary")}; Cache-Control: ${cc}`,
    );
  });

  it("serves Markdown for GET and HEAD behind a TLS-terminating proxy", async () => {
    const headers = { Accept: "text/markdown", "X-Forwarded-Proto": "https", "X-Forwarded-Host": "infiniflop.com" };
    const get_ = await get("/", { headers });
    assert.equal(get_.status, 200);
    assert.equal(get_.headers.get("content-type"), "text/markdown; charset=utf-8");
    const head = await get("/", { method: "HEAD", headers });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get("content-type"), "text/markdown; charset=utf-8");
    assert.equal(await head.text(), "");
  });

  const negotiation = [
    // [Accept header, expected representation]
    ["text/markdown", "md"],
    ["Text/Markdown", "md"],
    ["text/markdown;q=0.9, text/html;q=0.8", "md"],
    ["text/html, text/markdown", "md"], // explicit and tied: markdown
    ["text/html;q=1, text/markdown;q=0.1", "html"],
    ["text/html, text/markdown;q=0", "html"],
    ["text/markdown-extra, text/html", "html"],
    ["text/html;level=1, text/markdown;q=0.5", "md"], // no level=1 HTML on offer
    ['text/html;profile="a,text/markdown,b"', "html"], // quoted comma is not a separator
    ["text/html, text/markdown;q=0.0000", "html"], // malformed weight: range discarded
    ["text/html, text/markdown;q=1.5", "html"],
    ["text/*", "html"],
    ["*/*", "html"],
    ["text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", "html"],
  ];
  for (const [accept, want] of negotiation) {
    it(`Accept: ${accept} -> ${want}`, async () => {
      const res = await get("/", { headers: { Accept: accept } });
      assert.equal(res.status, 200);
      const type = res.headers.get("content-type") ?? "";
      if (want === "md") assert.equal(type, "text/markdown; charset=utf-8");
      else assert.match(type, /^text\/html/);
    });
  }

  it("serves HTML when there is no Accept header", async () => {
    const res = await get("/", { headers: { Accept: "" } });
    assert.match(res.headers.get("content-type") ?? "", /^text\/html/);
  });
});
