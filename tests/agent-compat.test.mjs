/**
 * Black-box checks for the agent-compat files, run against the production
 * build served by `next start`: robots.txt (+ Content Signals), llms.txt, the
 * Markdown mirror (/index.md) and the cacheable home page, with status codes and
 * content types.
 *
 *   pnpm verify:agent                  build, then run these checks
 *   pnpm test:agent                    run against an existing build
 *   CHECK_EXTERNAL=1 pnpm test:agent   also probe the Infiniview URLs linked from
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
const PRODUCT_URL = "https://infiniview.dev";
const SIGNAL = "search=yes, ai-input=yes, ai-train=no";
// Decided policy: no AI training on marketing pages (this site), so ai-train=no.
// Training-only tokens are disallowed; search and user-triggered tokens stay
// allowed. Docs (docs.infiniview.dev) allow training via the docs repo.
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

describe("metadata images", () => {
  async function pixels(path) {
    const res = await get(path);
    assert.equal(res.status, 200, path);
    assert.equal(res.headers.get("content-type"), "image/png");
    const sharp = createRequire(require.resolve("next/package.json"))("sharp");
    return sharp(await res.arrayBuffer()).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  }

  it("keeps the maskable icon's mark inside the manifest's 40% safe radius", async () => {
    const { icons } = await (await get("/manifest.webmanifest")).json();
    const icon = icons.find(({ purpose }) => purpose === "maskable");
    assert.ok(icon);
    const { data, info: { width, height } } = await pixels(icon.src);
    assert.equal(icon.sizes, `${width}x${height}`);
    const radius = Math.min(width, height) * 0.4;
    const background = data.readUInt32BE(0);
    let mark = 0;
    let clipped = 0;
    for (let i = 0; i < width * height; i++) {
      if (data.readUInt32BE(i * 4) === background) continue;
      mark++;
      const x = i % width + 0.5 - width / 2;
      const y = Math.floor(i / width) + 0.5 - height / 2;
      if (x * x + y * y > radius * radius) clipped++;
    }
    assert.ok(mark > 0);
    assert.equal(clipped, 0, `${clipped} mark pixels outside the safe zone`);
  });

  it("renders the domain in both share card footers with at least 4.5:1 contrast", async () => {
    const linear = (byte) => {
      const c = byte / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    for (const path of ["/opengraph-image", "/twitter-image"]) {
      const { data, info: { width, height } } = await pixels(path);
      // The bottom tenth contains only the domain on a solid background.
      let darkest = 1;
      let lightest = 0;
      for (let i = Math.floor(height * 0.9) * width * 4; i < data.length; i += 4) {
        const l = 0.2126 * linear(data[i]) + 0.7152 * linear(data[i + 1]) + 0.0722 * linear(data[i + 2]);
        darkest = Math.min(darkest, l);
        lightest = Math.max(lightest, l);
      }
      const ratio = (lightest + 0.05) / (darkest + 0.05);
      assert.ok(ratio >= 4.5, `${path} footer contrast ${ratio}:1`);
    }
  });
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
    for (const name of ["Product", "Docs", "Policies"]) {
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

  it("points product entries at infiniview.dev and only at URLs verified live", () => {
    const urls = new Set(links.map((l) => l.url));
    for (const url of [
      PRODUCT_URL,
      `${PRODUCT_URL}/llms.txt`,
      `${PRODUCT_URL}/pricing`,
      "https://docs.infiniview.dev/",
    ]) {
      assert.ok(urls.has(url), `missing product link: ${url}`);
    }
    // Not live as of Dec 10 2026 (302 to /preview, or 404): keep out until they resolve.
    assert.doesNotMatch(text, /app\.infiniview\.dev|docs\.infiniview\.dev\/llms\.txt/);
  });

  it("links the Markdown home page at /index.md on the canonical infiniflop.com", () => {
    assert.ok(links.some((l) => l.url === `${SITE_URL}/index.md`), "missing /index.md link");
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

  // Off-site checks need network and the Infiniview hosts to be live, so they are
  // opt-in. Redirects are not followed: a login redirect must not count as OK.
  const HTML = /^text\/html(?:\s*;|$)/;
  const EXTERNAL = {
    [PRODUCT_URL]: { status: 200, type: HTML },
    [`${PRODUCT_URL}/llms.txt`]: { status: 200, type: /^text\/(?:plain|markdown)(?:\s*;|$)/, body: /^# \S/ },
    [`${PRODUCT_URL}/pricing`]: { status: 200, type: HTML },
    "https://docs.infiniview.dev/": { status: 200, type: HTML },
  };

  it("optionally checks each Infiniview URL is live and well-formed (CHECK_EXTERNAL=1)", { skip: !process.env.CHECK_EXTERNAL }, async () => {
    const failures = [];
    const hosts = /^https:\/\/(?:docs\.)?infiniview\.dev(?:\/|$)/;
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
    assert.deepEqual(failures, [], "Infiniview URLs linked from llms.txt that are not live or well-formed");
  });

  it("has an external expectation for every Infiniview link in llms.txt", () => {
    for (const l of links.filter((l) => /^https:\/\/(?:docs\.)?infiniview\.dev(?:\/|$)/.test(l.url))) {
      assert.ok(EXTERNAL[l.url], `add an EXTERNAL expectation for ${l.url}`);
    }
  });
});

describe("Markdown mirror", () => {
  it("serves /index.md as text/markdown with a canonical Link", async () => {
    const res = await get("/index.md");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "text/markdown; charset=utf-8");
    assert.match(res.headers.get("cache-control") ?? "", /public.*max-age=300/);
    assert.equal(res.headers.get("link"), `<${SITE_URL}>; rel="canonical"`);
    const md = await res.text();
    assert.match(md, /^# Infiniflop Labs\n/);
    assert.match(md, /\[Infiniview\]\(https:\/\/infiniview\.dev\)/);
    assert.doesNotMatch(md, /<[a-z][\s\S]*>/i, "no HTML tags in Markdown");
  });

  it("answers HEAD for /index.md", async () => {
    const res = await get("/index.md", { method: "HEAD" });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "text/markdown; charset=utf-8");
    assert.equal(await res.text(), "");
  });

  it("mirrors the page copy (tagline shared with page.tsx)", async () => {
    const site = readFileSync(new URL("src/lib/site.ts", root), "utf8");
    const tagline = site.match(/HOME_TAGLINE =\s*"([^"]+)"/)?.[1];
    assert.ok(tagline, "could not read HOME_TAGLINE from src/lib/site.ts");
    const html = await (await get("/")).text();
    const md = await (await get("/index.md")).text();
    assert.ok(html.includes(tagline), "tagline missing from HTML");
    assert.ok(md.includes(tagline), "tagline missing from Markdown");
  });

  it("returns 404 for a mirror that does not exist", async () => {
    assert.equal((await get("/nope.md")).status, 404);
  });
});

describe("HTML home page", () => {
  const varyTokens = (res) =>
    (res.headers.get("vary") ?? "").split(",").map((t) => t.trim().toLowerCase());

  it("advertises the mirror and llms.txt in Link headers and <link> tags", async () => {
    const res = await get("/");
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /^text\/html/);
    const link = res.headers.get("link") ?? "";
    assert.match(link, /<\/index\.md>; rel="alternate"; type="text\/markdown"/);
    assert.match(link, /<\/llms\.txt>; rel="describedby"/);
    assert.match(await res.text(), /<link rel="alternate" type="text\/markdown" href="https:\/\/infiniflop\.com\/index\.md"\/>/);
  });

  // No content negotiation on "/": every Accept gets the same cacheable HTML.
  it("ignores Accept: text/markdown and stays CDN-cacheable", async () => {
    for (const accept of ["text/markdown", "text/markdown, text/html;q=0.5", "text/html", "*/*"]) {
      const res = await get("/", { headers: { Accept: accept } });
      assert.equal(res.status, 200, accept);
      assert.match(res.headers.get("content-type") ?? "", /^text\/html/, accept);
      const cc = (res.headers.get("cache-control") ?? "").toLowerCase();
      assert.doesNotMatch(cc, /\bno-store\b|\bprivate\b|\bno-cache\b/, `${accept}: Cache-Control: ${cc}`);
      assert.ok(!varyTokens(res).includes("accept"), `${accept}: Vary: ${res.headers.get("vary")}`);
    }
  });
});
