/**
 * Content negotiation for the Markdown mirror (RFC 9110 section 12.5.1),
 * used by src/proxy.ts.
 *
 * Markdown is chosen only when the client names `text/markdown` explicitly
 * (never via a wildcard, so browsers and `*\/*` keep getting HTML), with a
 * non-zero quality at least as high as the quality it gives `text/html`.
 *
 * Both representations we offer have no media-type parameters, so a range
 * with parameters before `q` (e.g. `text/html;level=1`) does not match them.
 * A range with a malformed weight is discarded. Commas and semicolons inside
 * quoted parameter values do not split anything.
 */
type Range = { type: string; q: number };

/** Split on `sep`, ignoring separators inside double-quoted strings. */
function splitUnquoted(input: string, sep: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quoted && ch === "\\") {
      current += ch + (input[++i] ?? "");
    } else if (ch === '"') {
      quoted = !quoted;
      current += ch;
    } else if (ch === sep && !quoted) {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts;
}

// qvalue = ( "0" [ "." 0*3DIGIT ] ) / ( "1" [ "." 0*3("0") ] )
const QVALUE = /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/;

function parseAccept(header: string): Range[] {
  const ranges: Range[] = [];
  for (const entry of splitUnquoted(header, ",")) {
    const [rawType, ...params] = splitUnquoted(entry, ";");
    const type = rawType.trim().toLowerCase();
    if (!/^[a-z0-9!#$&^_.+*-]+\/[a-z0-9!#$&^_.+*-]+$/.test(type)) continue;
    let q = 1;
    let valid = true;
    let matchesOffered = true;
    for (const raw of params) {
      const eq = raw.indexOf("=");
      const name = (eq < 0 ? raw : raw.slice(0, eq)).trim().toLowerCase();
      if (name === "q") {
        const value = eq < 0 ? "" : raw.slice(eq + 1).trim();
        if (!QVALUE.test(value)) valid = false;
        else q = Number(value);
        break; // anything after q is an accept-ext, not a media parameter
      }
      matchesOffered = false; // a media parameter our parameterless types lack
    }
    if (valid && matchesOffered) ranges.push({ type, q });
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
