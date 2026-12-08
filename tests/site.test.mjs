// Run with: pnpm test (Node's built-in runner; .ts imports use Node type stripping).
import { test } from "node:test";
import assert from "node:assert/strict";
import { SITE_URL, SITE_PATHS, absoluteUrl, pageMetadata } from "../src/lib/site.ts";

test("absoluteUrl returns the bare origin for the root", () => {
  assert.equal(absoluteUrl("/"), SITE_URL);
});

test("absoluteUrl appends nested paths to the origin", () => {
  assert.equal(absoluteUrl("/about"), `${SITE_URL}/about`);
});

test("every sitemap path is absolute-rooted and unique", () => {
  for (const path of SITE_PATHS) assert.ok(path.startsWith("/"), path);
  assert.equal(new Set(SITE_PATHS).size, SITE_PATHS.length);
});

test("pageMetadata keeps canonical and og:url on the same path", () => {
  const meta = pageMetadata({ path: "/about", title: "About" });
  assert.equal(meta.alternates.canonical, "/about");
  assert.equal(meta.openGraph.url, "/about");
  assert.equal(meta.openGraph.title, "About | Infiniflop Labs");
});

test("pageMetadata omits title on the home page", () => {
  const meta = pageMetadata({ path: "/" });
  assert.equal("title" in meta, false);
  assert.equal(meta.openGraph.title, "Infiniflop Labs");
});
