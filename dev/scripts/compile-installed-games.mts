#!/usr/bin/env node

// Compile the installed games that pdx-assets supports before the dev server
// starts. The games are optional, so no result here stops the server.

import { spawnSync } from "child_process";
import { resolve } from "path";

const projectRoot = resolve(import.meta.dirname, "..", "..");

const pdxAssets = (cargoArgs: string[], args: string[], stdout: "pipe" | "inherit") =>
  spawnSync("cargo", ["run", ...cargoArgs, "--package", "pdx-assets", "--", ...args], {
    cwd: projectRoot,
    encoding: "utf-8",
    stdio: ["ignore", stdout, "inherit"],
  });

// An optimized compiler is slow to build. Find out if there is a game to compile
// with the debug build, which the asset setup also uses.
const installed = pdxAssets([], ["installed"], "pipe");
if (installed.status !== 0) {
  console.warn("Could not look for installed games. Continuing without them");
  process.exit();
}

const games = installed.stdout.split(/\r?\n/).filter((path) => path !== "");
if (games.length === 0) {
  console.log(
    "No EU4, EU5, HOI4, or Vic3 installation found. Only the pages for those saves need one",
  );
}

// The wasm-dev profile compiles the same assets as the release profile, but
// builds faster.
for (const game of games) {
  const refresh = pdxAssets(["--profile", "wasm-dev"], ["refresh", game], "inherit");
  if (refresh.status !== 0) {
    console.warn(`Could not compile ${game}. Continuing without it`);
  }
}
