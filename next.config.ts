import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

export default function config(phase: string): NextConfig {
  return {
    // CLAUDE.md is this repo's only agent guide; stop `next dev` from generating AGENTS.md.
    agentRules: false,
    // page.dev.tsx and route.dev.ts files are routes under `next dev` only, so /dev/* never reaches a build.
    pageExtensions:
      phase === PHASE_DEVELOPMENT_SERVER ? ["dev.tsx", "dev.ts", "tsx", "ts"] : ["tsx", "ts"],
  };
}
