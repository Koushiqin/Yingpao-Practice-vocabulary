import type { NextConfig } from "next";

const basePath = process.env.VOCAB_BASE_PATH ?? "";

if (basePath && !/^(\/[A-Za-z0-9_-]+)+$/.test(basePath)) {
  throw new Error("VOCAB_BASE_PATH must be empty or a path such as /vocabulary.");
}

const config: NextConfig = {
  basePath,
  async redirects() {
    return [{ source: "/books/import", destination: "/books/import/xlsx", permanent: true }];
  },
  agentRules: false,
  experimental: { agentUpgrade: false },
};
export default config;
