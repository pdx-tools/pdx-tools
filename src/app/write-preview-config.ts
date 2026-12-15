// Replace the config in pull request Build Output with this checkout's preview
// config. Pull request code then supplies only the modules and assets of a
// preview, not its bindings.
import { readFile } from "node:fs/promises";
import {
  getWorkerConfigPath,
  writeRootConfig,
  writeWorkerConfig,
} from "@cloudflare/build-output-utils";
import { loadAndParseConfig } from "@cloudflare/config";

const root = import.meta.dirname;
const buildContext = { isPreview: true, mode: "production" };
const { config } = await loadAndParseConfig(`${root}/cloudflare.config.ts`, buildContext);
const { entrypoint: _, ...worker } = config.worker!;
const { manifest } = JSON.parse(await readFile(getWorkerConfigPath(root), "utf8"));
await writeWorkerConfig({ root, config: worker, manifest });
await writeRootConfig({ root, buildContext });
