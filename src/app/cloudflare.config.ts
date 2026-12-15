import { bindings, defineConfig } from "cf/config";

// Local stacks select their resources with Vite's mode. Other modes, such as
// development and production, use the production Worker.
const stacks: Record<string, { suffix: string; database: string }> = {
  "local-secondary": {
    suffix: "-secondary",
    database: "postgres://app_user:mercantilismbaby2@localhost:5532/postgres",
  },
  test: {
    suffix: "-test",
    database: "postgres://app_user:mercantilismbaby@localhost:5433/postgres",
  },
};

export default defineConfig(({ isPreview, mode }) => {
  const stack = (mode && stacks[mode]) || {
    suffix: "",
    database: "postgres://app_user:mercantilismbaby2@localhost:5432/postgres",
  };
  const worker = {
    name: "pdx-tools-workers",
    compatibilityDate: "2026-09-18",
    entrypoint: "./server.ts",
    observability: { enabled: true, headSamplingRate: 1 },
  };

  // Database grants restrict previews to reads. Previews read saves through
  // the production Worker and omit R2 and analytics bindings.
  if (isPreview) {
    return {
      worker: {
        ...worker,
        env: {
          CF_VERSION_METADATA: bindings.versionMetadata(),
          PDX_DB: bindings.hyperdrive({
            id: "f14dd112a27640509aa5e711f63104c0",
            dev: { connectionString: stack.database },
          }),
          PREVIEW_SAVES: bindings.worker({
            worker: "pdx-tools-workers",
            exportName: "PreviewSaves",
          }),
        },
      },
    };
  }

  return {
    worker: {
      ...worker,
      name: `pdx-tools-workers${stack.suffix}`,
      env: {
        CF_VERSION_METADATA: bindings.versionMetadata(),
        MEDIA_BUCKET: bindings.r2({ name: `pdx-media${stack.suffix}` }),
        PDX_DB: bindings.hyperdrive({
          id: "52bcc7b655d44776a6e42672fd11b388",
          dev: { connectionString: stack.database },
        }),
        PDX_METRICS: bindings.analyticsEngineDataset({ name: "pdx_metrics" }),
        SAVE_BUCKET: bindings.r2({ name: `pdx-saves${stack.suffix}` }),
        SESSION_COOKIE_NAME:
          mode === "local-secondary" ? bindings.text("sid_secondary") : undefined,
        // Declared so that local development reads them from `.dev.vars`.
        PARSE_API_ENDPOINT: bindings.secret(),
        PARSE_API_SA_KEY: bindings.secret(),
        SENTRY_HOST: bindings.secret(),
        SENTRY_PROJECT_ID: bindings.secret(),
        SESSION_SECRET: bindings.secret(),
        STEAM_API_KEY: bindings.secret(),
        STEAM_LOGIN_ADDRESS: bindings.secret(),
      },
    },
  };
});
