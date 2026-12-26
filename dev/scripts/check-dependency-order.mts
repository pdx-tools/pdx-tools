#!/usr/bin/env node

// Check that the dependency tables of each Cargo.toml are sorted by name.
// rustfmt does not format manifests, and Clippy does not check their order.

import { execFileSync } from "child_process";
import { readFileSync } from "fs";

const manifests = execFileSync("git", ["ls-files", "Cargo.toml", "**/Cargo.toml"], {
  encoding: "utf8",
})
  .trim()
  .split("\n");

const problems: string[] = [];
for (const manifest of manifests) {
  let inDependencies = false;
  let previous = "";
  for (const [index, line] of readFileSync(manifest, "utf8").split(/\r?\n/).entries()) {
    const table = line.match(/^\[(.+)\]/)?.[1];
    if (table !== undefined) {
      inDependencies = table.endsWith("dependencies");
      previous = "";
      continue;
    }

    const name = line.match(/^([\w-]+)[\w.]*\s*=/)?.[1];
    if (!inDependencies || name === undefined) continue;
    if (name < previous) {
      problems.push(`${manifest}:${index + 1}: ${name} must come before ${previous}`);
    }
    previous = name;
  }
}

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
