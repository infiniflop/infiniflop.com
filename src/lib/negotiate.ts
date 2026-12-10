/**
 * Content negotiation for the Markdown mirror. Used by src/proxy.ts so the
 * rewrite and the discovery headers always make the same decision.
 *
 * Markdown is chosen only when the client names `text/markdown` explicitly
 * (never via a wildcard, so browsers and `*\/*` keep getting HTML), with a
 * non-zero quality at least as high as the quality it gives `text/html`.
 * Media types are compared case-insensitively and in full, so
 * `text/markdown-extra` does not match.
 */
type Range = { type: string; q: number };

function parseAccept(header: string): Range[] {
  const ranges: Range[] = [];
  for (const part of header.split(",")) {
    const [rawType, ...params] = part.split(";");
    const type = rawType.trim().toLowerCase();
    if (!type) continue;
    let q = 1;
    for (const p of params) {
      const m = /^\s*q\s*=\s*(\d(?:\.\d{0,3})?)\s*$/i.exec(p);
      if (m) q = Math.min(1, Math.max(0, Number(m[1])));
    }
    ranges.push({ type, q });
  }
  return ranges;
}

/** Quality the client gives `target`: most specific matching range wins. */
function qualityFor(ranges: Range[], target: string): number {
  const [major] = target.split("/");
  for (const wanted of [target, `${major}/*`, "*/*"]) {
    const hit = ranges.find((r) => r.type === wanted);
    if (hit) return hit.q;
  }
  return 0;
}

export function prefersMarkdown(accept: string | null): boolean {
  if (!accept) return false;
  const ranges = parseAccept(accept);
  const explicit = ranges.find((r) => r.type === "text/markdown");
  if (!explicit || explicit.q <= 0) return false;
  return explicit.q >= qualityFor(ranges, "text/html");
}
