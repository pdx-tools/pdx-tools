import { bindings, defineConfig } from "cf/config";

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
    compatibilityDate: "2026-12-16",
    entrypoint: "./server.ts",
    observability: { enabled: true, headSamplingRate: 1 },
  };

  // Previews run pull request code, so they get an account without production
  // resources. Their Hyperdrive reaches the production database as a read-only
  // role.
  if (isPreview) {
    return {
      accountId: "47ab718a0197cc22db7001a5f8384992",
      worker: {
        ...worker,
        // Part of every Preview URL, so keep it short.
        name: "pdx",
        env: {
          CF_VERSION_METADATA: bindings.versionMetadata(),
          PDX_DB: bindings.hyperdrive({
            id: "495e079084624b14a1ad389befc4793e",
            dev: { connectionString: stack.database },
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
        // Local development ignores undeclared entries in `.dev.vars`, and a
        // deploy fails if the Worker lacks a declared secret.
        PARSE_API_ENDPOINT: bindings.secret(),
        PARSE_API_SA_KEY: bindings.secret(),
        SENTRY_HOST: bindings.secret(),
        SENTRY_PROJECT_ID: bindings.secret(),
        SESSION_SECRET: bindings.secret(),
        STEAM_API_KEY: bindings.secret(),
      },
    },
  };
});
