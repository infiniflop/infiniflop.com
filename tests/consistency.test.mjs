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

test("og-image colour constants mirror the dark @theme tokens in globals.css", () => {
  const css = read("src/app/globals.css");
  const theme = css.slice(css.indexOf("@theme"), css.indexOf("}", css.indexOf("@theme")));
  const token = (name) => theme.match(new RegExp(`--color-${name}:\\s*(#[0-9a-f]{6})`, "i"))?.[1];
  const og = read("src/lib/og-image.tsx");
  const constant = (name) => og.match(new RegExp(`const ${name} = "(#[0-9a-f]{6})"`, "i"))?.[1];
  const pairs = {
    BG: "bg",
    BORDER: "border",
    TEXT: "text",
    TEXT_SECONDARY: "text-secondary",
    TEXT_MUTED: "text-muted",
    LIME: "lime",
  };
  for (const [ogName, cssName] of Object.entries(pairs)) {
    assert.ok(constant(ogName), `og-image.tsx is missing ${ogName}`);
    assert.equal(constant(ogName).toLowerCase(), token(cssName)?.toLowerCase(), ogName);
  }
});
