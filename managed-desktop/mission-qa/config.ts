import { tailwindPlugins } from "../vite/tailwind";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";
import { playwright } from "vite-plus/test/browser-playwright";
import webConfig from "../vite.config";

export default defineConfig(async (env) => {
  const base = typeof webConfig === "function" ? await webConfig(env) : await webConfig;
  return {
    resolve: base.resolve ?? {},
    define: base.define ?? {},
    plugins: [react({ compiler: true }), tailwindPlugins(false)],
    server: { ...base.server, host: "127.0.0.1", warmup: { clientFiles: [] } },

    optimizeDeps: {
      entries: ["mission-qa/*.browser.test.jsx"],
      include: [
        "@base-ui/react/dialog",
        "@base-ui/react/scroll-area",
        "@base-ui/react/toast",
        "@dnd-kit/sortable",
        "culori/css",
        "culori/fn",
        "lucide",
        "morphicons/react",
        "use-sync-external-store/with-selector",
        "zustand/vanilla/shallow",
        "react",
        "react-dom/client",
        "effect/PartitionedSemaphore",
        "effect/Request",
        "effect/RequestResolver",
        "vite-plus/test/browser",
      ],
    },
    test: {
      api: { host: "127.0.0.1", port: 0, strictPort: false },
      include: ["mission-qa/*.browser.test.jsx"],
      browser: {
        enabled: true,
        headless: true,
        provider: playwright(),
        instances: [{ browser: "chromium" }],
      },
    },
  };
});
