import type { NextConfig } from "next";

// `Accept` values that ask for Markdown. Clients that list text/markdown get the
// Markdown mirror of the page; everything else (including `*/*`) gets HTML.
const WANTS_MARKDOWN = { type: "header", key: "accept", value: ".*text/markdown.*" } as const;

const nextConfig: NextConfig = {
  turbopack: {
    root: process.cwd(),
  },
  agentRules: false,
  async rewrites() {
    return {
      beforeFiles: [
        { source: "/", has: [WANTS_MARKDOWN], destination: "/index.html.md" },
      ],
    };
  },
  async headers() {
    return [
      // The home page varies on Accept, so caches must key on it.
      { source: "/", headers: [{ key: "Vary", value: "Accept" }] },
      // Point agents at the Markdown mirror and llms.txt from the HTML page.
      {
        source: "/",
        missing: [WANTS_MARKDOWN],
        headers: [
          {
            key: "Link",
            value:
              '</index.html.md>; rel="alternate"; type="text/markdown", </llms.txt>; rel="describedby"; type="text/plain"',
          },
        ],
      },
    ];
  },
};

export default nextConfig;
