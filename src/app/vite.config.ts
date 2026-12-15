import { defineConfig } from "vite";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import { reactRouter } from "@react-router/dev/vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig(() => ({
  resolve: {
    tsconfigPaths: true,
  },
  server: {
    headers: {
      "Cross-Origin-Embedder-Policy": "require-corp",
      "Cross-Origin-Opener-Policy": "same-origin",
    },
  },
  // The default, iife, inlines a worker's dynamic imports, so the map workers
  // would load the timelapse encoder before the map shows.
  worker: {
    format: "es",
  },
  plugins: [
    // Keep local R2 and other dev state where earlier versions stored it
    cloudflare({ persistState: { path: ".wrangler/state" } }),
    tailwindcss(),
    reactRouter(),
  ].concat(
    process.env.PDX_RELEASE
      ? [
          sentryVitePlugin({
            telemetry: false,
            authToken: process.env.SENTRY_AUTH_TOKEN,
            org: process.env.SENTRY_ORG,
            project: process.env.SENTRY_PROJECT,
            // Also drop maps the plugin would keep, like those of web workers
            sourcemaps: { delete: true },
          }),
        ]
      : [],
  ),
}));
