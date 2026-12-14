import type { NextConfig } from "next";
import { markdownPath } from "./src/lib/site";

const nextConfig: NextConfig = {
  turbopack: {
    root: process.cwd(),
  },
  agentRules: false,
  // Static discovery headers for the home page. No Accept negotiation and no
  // cache headers here, so "/" stays prerendered and CDN-cacheable.
  async headers() {
    return [
      {
        source: "/",
        headers: [
          {
            key: "Link",
            value: `<${markdownPath("/")}>; rel="alternate"; type="text/markdown", </llms.txt>; rel="describedby"; type="text/plain"`,
          },
        ],
      },
    ];
  },
};

export default nextConfig;
