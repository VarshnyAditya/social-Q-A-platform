import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    globalSetup: ["./tests/globalSetup.js"],
    setupFiles: ["./tests/setupEnv.js"],
    // One shared in-memory replica set; run files serially so tests never
    // see each other's data.
    fileParallelism: false,
    testTimeout: 20000,
    hookTimeout: 120000,
  },
});