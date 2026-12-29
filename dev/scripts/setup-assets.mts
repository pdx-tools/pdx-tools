#!/usr/bin/env node

import { execFile } from "child_process";
import { promisify } from "util";
import { readdir, access, mkdir, writeFile, copyFile, readFile, rm, stat } from "fs/promises";
import { join, dirname, resolve } from "path";
import { fileURLToPath } from "url";

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const projectRoot = resolve(__dirname, "..", "..");

// Helper functions
const exists = async (path: string) => {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
};

const runImageMontage = async (
  sourceDir: string,
  outputPath: string,
  size?: string,
  lossless = false,
) => {
  try {
    const args = ["run", "-p", "pdx-assets", "--", "images", "montage", sourceDir, outputPath];
    if (size) {
      args.push("--size", size);
    }
    if (lossless) {
      args.push("--lossless");
    }
    const { stdout, stderr } = await execFileAsync("cargo", args, {
      cwd: projectRoot,
      encoding: "utf-8",
    });
    if (stderr) {
      console.warn(`Warning from image montage: ${stderr}`);
    }
    process.stdout.write(stdout);
  } catch (error) {
    console.error("Image montage failed");
    console.error(`Error: ${(error as Error).message}`);
    throw error;
  }
};

const createFileIfEmpty = async (filePath: string, content: string) => {
  const fileExists = await exists(filePath);
  if (!fileExists) {
    await writeFile(filePath, content);
    console.log(`Created placeholder: ${filePath}`);
    return;
  }

  try {
    const stats = await stat(filePath);
    if (stats.size === 0) {
      await writeFile(filePath, content);
      console.log(`Created placeholder: ${filePath}`);
    }
  } catch (error) {
    console.warn(`Could not check file size for ${filePath}: ${(error as Error).message}`);
    await writeFile(filePath, content);
  }
};

const touchFile = async (filePath: string) => {
  if (!(await exists(filePath))) {
    await writeFile(filePath, "");
  }
};

const findLatestBundle = async (game: string) => {
  const gameAssetsDir = join(projectRoot, "assets/game", game);

  if (!(await exists(gameAssetsDir))) {
    return null;
  }

  const contents = await readdir(gameAssetsDir);
  const versions = contents
    .filter((item) => item !== "common" && /^\d+\.\d+$/.test(item))
    .sort((a, b) => {
      const [aMajor, aMinor] = a.split(".").map(Number);
      const [bMajor, bMinor] = b.split(".").map(Number);
      return bMajor === aMajor ? bMinor - aMinor : bMajor - aMajor;
    });

  // Find the latest version that has common/images directory
  for (const version of versions) {
    const commonImagesDir = join(gameAssetsDir, version, "common", "images");
    if (await exists(commonImagesDir)) {
      return { version, path: commonImagesDir };
    }
  }

  return null;
};

/**
 * Copies `src` to `dest` only when their bytes differ. Cargo build scripts
 * watch the asset directories, so a new modification time on an unchanged
 * file causes a long release rebuild.
 */
const copyIfChanged = async (src: string, dest: string) => {
  const [srcStat, destStat] = await Promise.all([stat(src), stat(dest).catch(() => null)]);
  if (destStat && srcStat.size === destStat.size) {
    const [a, b] = await Promise.all([readFile(src), readFile(dest)]);
    if (a.equals(b)) {
      return;
    }
  }
  await copyFile(src, dest);
};

/**
 * Copies `src` into `dest` with `copyIfChanged`. With `prune`, entries in
 * `dest` that are not in `src` are removed.
 */
const syncDirectory = async (src: string, dest: string, { prune = false } = {}) => {
  await mkdir(dest, { recursive: true });
  const entries = await readdir(src, { withFileTypes: true });

  for (const entry of entries) {
    const srcPath = join(src, entry.name);
    const destPath = join(dest, entry.name);

    if (entry.isDirectory()) {
      await syncDirectory(srcPath, destPath, { prune });
    } else {
      await copyIfChanged(srcPath, destPath);
    }
  }

  if (prune) {
    const names = new Set(entries.map((entry) => entry.name));
    for (const name of await readdir(dest)) {
      if (!names.has(name)) {
        await rm(join(dest, name), { recursive: true, force: true });
      }
    }
  }
};

const updateCommonImages = async (game: string) => {
  console.log(`🖼️  Updating ${game} common images from latest bundle...`);

  const latestBundle = await findLatestBundle(game);
  if (!latestBundle) {
    console.log(`  ⚠️  No compiled ${game} bundle with images found, skipping image update`);
    return;
  }

  console.log(`  📦 Found latest bundle: ${latestBundle.version}`);

  const commonImagesDir = join(projectRoot, "assets/game", game, "common/images");

  // Copy subdirectories from latest bundle
  const bundleImagesDir = latestBundle.path;
  const bundleEntries = await readdir(bundleImagesDir, { withFileTypes: true });

  for (const entry of bundleEntries) {
    if (entry.isDirectory()) {
      const srcPath = join(bundleImagesDir, entry.name);
      const destPath = join(commonImagesDir, entry.name);
      // EU5 flag shards are authoritative. Prune that directory so a newer
      // bundle with fewer shards cannot leave stale indexes behind. Other
      // common image directories contain checked-in fallbacks that an asset
      // bundle may not include, so they must remain additive.
      const prune = game === "eu5" && entry.name === "flags";
      await syncDirectory(srcPath, destPath, { prune });
      console.log(`  📁 Synced directory: ${entry.name}`);
    }
  }

  console.log("  ✅ Common images updated successfully");
};

// Main script
async function setupAssets() {
  // Update common images from latest bundle first
  await updateCommonImages("eu4");

  const gitignoreContent = await readFile(join(projectRoot, ".gitignore"), "utf-8");
  const eu4ImagePaths = gitignoreContent
    .split("\n")
    .filter((line) => line.startsWith("assets/game/eu4/common/images") && !line.includes("*"))
    .map((line) => line.trim())
    .filter(Boolean);

  for (const imagePath of eu4ImagePaths) {
    const fullPath = join(projectRoot, imagePath);
    await mkdir(fullPath, { recursive: true });
  }

  // Copy over the REB flag which is the only one that is statically imported
  const rebSource = join(projectRoot, "assets/game/eu4/common/images/REB.png");
  const rebDest = join(projectRoot, "assets/game/eu4/common/images/flags/REB.png");
  if (await exists(rebSource)) {
    await mkdir(dirname(rebDest), { recursive: true });
    await copyIfChanged(rebSource, rebDest);
  }

  // Create empty token files for devs without them (touch equivalent)
  console.log("🔑 Creating token placeholders...");
  await mkdir(join(projectRoot, "assets/tokens"), { recursive: true });
  const games = ["eu4", "eu5", "ck3", "hoi4", "imperator", "vic3"];
  for (const game of games) {
    const binFile = join(projectRoot, "assets/tokens", `${game}.bin`);
    const txtFile = join(projectRoot, "assets/tokens", `${game}.txt`);

    await touchFile(binFile);
    await touchFile(txtFile);
  }

  // Create DLC spritesheet.
  console.log("🎨 Creating DLC spritesheet...");
  const dlcDir = join(projectRoot, "src/app/app/features/eu4/components/dlc-list");
  const dlcImagesDir = join(dlcDir, "dlc-images");

  if (await exists(dlcImagesDir)) {
    const dlcImages = (await readdir(dlcImagesDir)).sort();

    await runImageMontage(dlcImagesDir, join(dlcDir, "dlc-sprites.webp"), undefined, true);

    // Generate DLC sprites JSON
    const dlcData = Object.fromEntries(
      dlcImages.map((image, index) => {
        const name = image.replace(/\.[^/.]+$/, ""); // Remove extension
        return [name, index];
      }),
    );
    await writeFile(join(dlcDir, "dlc-sprites.json"), JSON.stringify(dlcData));
  }

  // Create icons spritesheet.
  console.log("🎯 Creating icons spritesheet...");
  const iconsDir = join(projectRoot, "src/app/app/features/eu4/components/icons");

  if (await exists(iconsDir)) {
    const iconFiles = (await readdir(iconsDir)).filter((file) => file.endsWith(".png")).sort();

    await runImageMontage(iconsDir, join(iconsDir, "icons.webp"), "32x32");

    // Generate icons JSON
    const iconsData = Object.fromEntries(
      iconFiles.map((icon, index) => {
        const name = icon.replace(/\.[^/.]+$/, "").replace("icon_", ""); // Remove extension and 'icon_' prefix
        return [name, index];
      }),
    );
    await writeFile(join(iconsDir, "icons.json"), JSON.stringify(iconsData));
  }

  // Create asset directories and placeholder files for development
  console.log("📦 Creating EU4 asset placeholders for development...");

  // Ensure directories exist
  const imageDirectories = [
    "achievements",
    "advisors",
    "buildings",
    "flags",
    "personalities",
    "tc-investments",
  ];

  for (const dir of imageDirectories) {
    await mkdir(join(projectRoot, "assets/game/eu4/common/images", dir), { recursive: true });
  }

  // Create empty webp placeholder files (touch -a equivalent)
  const webpFiles = [
    "assets/game/eu4/common/images/achievements/achievements.webp",
    "assets/game/eu4/common/images/advisors/advisors.webp",
    "assets/game/eu4/common/images/buildings/global.webp",
    "assets/game/eu4/common/images/buildings/westerngfx.webp",
    "assets/game/eu4/common/images/flags/flags_x8.webp",
    "assets/game/eu4/common/images/flags/flags_x64.webp",
    "assets/game/eu4/common/images/flags/flags_x128.webp",
    "assets/game/eu4/common/images/personalities/personalities.webp",
    "assets/game/eu4/common/images/tc-investments/investments.webp",
  ];

  for (const webpFile of webpFiles) {
    const fullPath = join(projectRoot, webpFile);
    await touchFile(fullPath);
  }

  // Create JSON placeholder files with empty object
  const jsonFiles = [
    "assets/game/eu4/common/images/achievements/achievements.json",
    "assets/game/eu4/common/images/advisors/advisors.json",
    "assets/game/eu4/common/images/buildings/global.json",
    "assets/game/eu4/common/images/buildings/westerngfx.json",
    "assets/game/eu4/common/images/flags/flags.json",
    "assets/game/eu4/common/images/personalities/personalities.json",
    "assets/game/eu4/common/images/tc-investments/investments.json",
  ];

  for (const jsonFile of jsonFiles) {
    await createFileIfEmpty(join(projectRoot, jsonFile), "{}");
  }
}

async function setupAssetEu5() {
  const gameDir = join(projectRoot, "assets", "game", "eu5");
  await mkdir(gameDir, { recursive: true });
  const bundleFiles = ["game.zip", "map.zip", "loc-en.zip"];
  const versions = (await readdir(gameDir)).filter((name) => /^\d+\.\d+$/.test(name));
  let hasCompiledBundle = false;
  const emptyVersions: string[] = [];
  for (const version of versions) {
    const sizes = await Promise.all(
      bundleFiles.map((name) =>
        stat(join(gameDir, version, name))
          .then((info) => info.size)
          .catch(() => null),
      ),
    );
    if (sizes.every((size) => size !== null && size > 0)) hasCompiledBundle = true;
    if (sizes.every((size) => size === 0)) emptyVersions.push(version);
  }
  // Empty placeholders let the app build without EU5 game data. Remove them
  // after a compile, because the app would load them for saves of that version.
  if (hasCompiledBundle) {
    for (const version of emptyVersions) {
      for (const name of bundleFiles) await rm(join(gameDir, version, name));
    }
  } else {
    const versionDir = join(gameDir, "1.0");
    await mkdir(versionDir, { recursive: true });
    for (const name of bundleFiles) await touchFile(join(versionDir, name));
  }

  // Sync compiled images (the flag and goods atlases) from the latest versioned bundle
  // into the unversioned `common/images` dir the frontend imports from.
  await updateCommonImages("eu5");

  // The EU5 flags component discovers the alphabetically sharded atlases in
  // this directory. Lay down one empty shard so asset-free development builds
  // exercise the same import path as compiled assets.
  const flagsDir = join(projectRoot, "assets", "game", "eu5", "common", "images", "flags");
  await mkdir(flagsDir, { recursive: true });
  for (const webp of ["flags-00_x72.webp", "flags-00_x144.webp"]) {
    await touchFile(join(flagsDir, webp));
  }
  await createFileIfEmpty(join(flagsDir, "flags-00.json"), "{}");

  const goodsDir = join(projectRoot, "assets", "game", "eu5", "common", "images", "goods");
  await mkdir(goodsDir, { recursive: true });
  for (const webp of ["goods_x32.webp", "goods_x128.webp"]) {
    await touchFile(join(goodsDir, webp));
  }
  await createFileIfEmpty(join(goodsDir, "goods.json"), "{}");
}

await setupAssets();
await setupAssetEu5();
