import { defineConfig } from "tsdown";

export default defineConfig({
  // instrumentation.ts is its own entry, loaded with --import before index.ts
  entry: ["src/index.ts", "src/instrumentation.ts"],
  platform: "node",
  format: "esm",
});
