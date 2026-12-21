#!/usr/bin/env node

// Compile the EU4 and EU5 games in the Steam libraries before the dev server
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

// The optimized compiler takes more than a minute to build. Find out if there
// is a game to compile with the debug build, which the asset setup also uses.
const installed = pdxAssets([], ["installed"], "pipe");
if (installed.status !== 0) {
  console.warn("Could not look for installed games. Continuing without them");
} else if (installed.stdout.trim() === "") {
  console.log("No EU4 or EU5 installation found. Only the pages for those saves need one");
} else {
  const compile = pdxAssets(["--release"], ["compile", "--refresh"], "inherit");
  if (compile.status !== 0) {
    console.warn("Could not compile the installed games. Continuing without them");
  }
}
