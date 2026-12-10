/**
 * Black-box checks for the agent-compat files, run against the production
 * build served by `next start`: robots.txt (+ Content Signals), llms.txt, the
 * Markdown mirror and Accept negotiation, with status codes and content types.
 *
 *   pnpm verify:agent                  build, then run these checks
 *   pnpm test:agent                    run against an existing build
 *   CHECK_EXTERNAL=1 pnpm test:agent   also fetch every off-site llms.txt link
 *                                      (needs network; run before merging)
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import net from "node:net";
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

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

async function get(path, init) {
  return fetch(new URL(path, base), { redirect: "manual", ...init });
}

/** Split a robots.txt into { agents: [...], rules: [[name, value], ...] } groups. */
function parseRobots(text) {
  const groups = [];
  const sitemaps = [];
  let current = null;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) {
      current = null;
      continue;
    }
    const idx = line.indexOf(":");
    assert.ok(idx > 0, `unparseable robots.txt line: ${raw}`);
    const name = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (name === "sitemap") {
      sitemaps.push(value);
    } else if (name === "user-agent") {
      if (!current) groups.push((current = { agents: [], rules: [] }));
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
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  const nextBin = require.resolve("next/dist/bin/next");
  server = spawn(process.execPath, [nextBin, "start", "-H", "127.0.0.1", "-p", String(port)], {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout.on("data", (d) => (serverLog += d));
  server.stderr.on("data", (d) => (serverLog += d));

  const deadline = Date.now() + 30_000;
  for (;;) {
    if (server.exitCode !== null) assert.fail(`next start exited early:\n${serverLog}`);
    try {
      if ((await fetch(`${base}/robots.txt`)).status === 200) break;
    } catch {
      // not listening yet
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

  it("has an explicit group per AI crawler, repeating the signal (groups do not inherit)", async () => {
    const { groups } = parseRobots(await (await get("/robots.txt")).text());
    for (const token of [...TRAIN_ONLY, ...ALLOWED]) {
      const matches = groups.filter((g) => g.agents.includes(token));
      assert.equal(matches.length, 1, `expected exactly one group for ${token}`);
      const rules = Object.fromEntries(matches[0].rules);
      assert.equal(rules["content-signal"], SIGNAL, `${token} signal`);
      assert.equal(
        rules.disallow === "/" ? "block" : rules.allow === "/" ? "allow" : "other",
        TRAIN_ONLY.includes(token) ? "block" : "allow",
        `${token} access`,
      );
    }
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

  it("optionally resolves every off-site link (CHECK_EXTERNAL=1)", { skip: !process.env.CHECK_EXTERNAL }, async () => {
    const failures = [];
    for (const l of links.filter((l) => !l.url.startsWith(SITE_URL))) {
      try {
        const res = await fetch(l.url, { redirect: "follow", signal: AbortSignal.timeout(15_000) });
        if (res.status >= 400) failures.push(`${l.url} -> ${res.status}`);
      } catch (err) {
        failures.push(`${l.url} -> ${err.message}`);
      }
    }
    assert.deepEqual(failures, [], "off-site llms.txt links that do not resolve yet");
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

  it("returns Markdown for Accept: text/markdown, varying on Accept", async () => {
    const res = await get("/", { headers: { Accept: "text/markdown, text/html;q=0.5" } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "text/markdown; charset=utf-8");
    assert.match(res.headers.get("vary") ?? "", /\bAccept\b/);
    assert.match(await res.text(), /^# Infiniflop Labs\n/);
  });

  it("keeps HTML for browsers and for Accept: */*", async () => {
    for (const accept of ["*/*", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"]) {
      const res = await get("/", { headers: { Accept: accept } });
      assert.match(res.headers.get("content-type") ?? "", /^text\/html/, accept);
    }
  });
});
