// Guards values that are duplicated outside src/lib/site.ts against drift.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PRODUCT_URL, SOCIAL_PROFILES, THEME_COLOR } from "../src/lib/site.ts";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("THEME_COLOR mirrors --color-bg in globals.css (dark default, then light)", () => {
  const bgs = [...read("src/app/globals.css").matchAll(/--color-bg:\s*(#[0-9a-f]{6})/gi)].map(
    (m) => m[1].toLowerCase(),
  );
  assert.deepEqual(bgs, [THEME_COLOR.dark, THEME_COLOR.light]);
});

test("home page links match PRODUCT_URL and SOCIAL_PROFILES", () => {
  const page = read("src/app/page.tsx");
  const hrefs = new Set([...page.matchAll(/href="([^"]+)"/g)].map((m) => m[1]));
  assert.ok(hrefs.has(PRODUCT_URL), `missing ${PRODUCT_URL}`);
  for (const url of SOCIAL_PROFILES) assert.ok(hrefs.has(url), `missing ${url}`);
});
