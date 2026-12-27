import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: ["src/index.ts", "src/overlay.ts"],
    format: ["esm"],
    dts: true,
    clean: true,
    sourcemap: true,
  },
  test: {
    include: ["test/**/*.test.ts"],
  },
});
