import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {
    root: process.cwd(),
  },
  agentRules: false,
  async headers() {
    // "/" is content-negotiated by src/proxy.ts. This reaches the Markdown
    // response; Next overwrites Vary on the prerendered HTML (see the todo test).
    return [{ source: "/", headers: [{ key: "Vary", value: "Accept" }] }];
  },
};

export default nextConfig;
