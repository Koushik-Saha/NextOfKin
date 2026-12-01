import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // CLAUDE.md is this repo's only agent guide; stop `next dev` from generating AGENTS.md.
  agentRules: false,
};

export default nextConfig;
