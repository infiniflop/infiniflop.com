// Run pnpm exec playwright install chromium once, then pnpm build && pnpm test.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { after, before, it } from "node:test";
import next from "next";
import { chromium } from "playwright";

const app = next({ dev: false });
const server = createServer(app.getRequestHandler());
let browser;

before(async () => {
  await app.prepare();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  server.close();
  await app.close();
});

async function home(t, options, init) {
  const page = await browser.newPage(options);
  t.after(() => page.close());
  if (init) await page.addInitScript(init);
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  if (options.javaScriptEnabled !== false) {
    await page.getByRole("button", { name: /Switch to/ }).waitFor();
  }
  return page;
}

// WCAG relative luminance for the opaque sRGB colors returned by getComputedStyle.
function luminance(rgb) {
  const [, ...channels] = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(rgb);
  const [r, g, b] = channels.map((channel) => {
    const c = Number(channel) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

for (const colorScheme of ["light", "dark"]) {
  it(`keeps the Infiniview link and footer text legible in ${colorScheme} mode`, async (t) => {
    const page = await home(t, { colorScheme });
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).colorScheme), colorScheme);
    const colors = await page.locator("main > a, footer a, footer span").evaluateAll(
      (elements) => elements.map((el) => ({
        text: el.textContent,
        color: getComputedStyle(el).color,
        background: getComputedStyle(el.closest("footer") ? document.body : el).backgroundColor,
      })),
    );
    assert.equal(colors.length, 4);
    const failures = [];
    for (const { text, color, background } of colors) {
      const fg = luminance(color);
      const bg = luminance(background);
      const ratio = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
      if (ratio < 4.5) failures.push(`${text}: ${ratio.toFixed(2)}:1`);
    }
    assert.deepEqual(failures, []);
  });
}

it("honors reduced motion on hover, press and scroll", async (t) => {
  const page = await home(t, { reducedMotion: "reduce" });
  const link = page.getByRole("link", { name: /Check out Infiniview/i });
  await link.hover();
  await page.mouse.down();
  const styles = await link.evaluate((el) => {
    const { translate, scale, transform } = getComputedStyle(el);
    return { translate, scale, transform, scroll: getComputedStyle(document.documentElement).scrollBehavior };
  });
  assert.deepEqual(styles, { translate: "none", scale: "none", transform: "none", scroll: "auto" });
});

it("uses the system theme and supports keyboard toggling when storage is blocked", async (t) => {
  const page = await home(t, { colorScheme: "light" }, () => {
    Object.defineProperty(window, "localStorage", {
      get() { throw new DOMException("Storage blocked", "SecurityError"); },
    });
  });
  const button = page.getByRole("button");
  assert.equal(await button.getAttribute("aria-label"), "Switch to dark mode");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await page.getByRole("button", { name: "Switch to light mode" }).waitFor();
  assert.ok(await button.evaluate((el) => el === document.activeElement));
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).colorScheme), "dark");
});

it("keeps the empty theme control out of the tab order without JavaScript", async (t) => {
  const page = await home(t, { javaScriptEnabled: false });
  await page.keyboard.press("Tab");
  assert.equal(await page.locator(":focus").textContent(), "Infiniview");
});
