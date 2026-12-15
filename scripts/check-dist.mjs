#!/usr/bin/env node
/**
 * Pre-publish guard for the `zelnum` npm package.
 *
 * Verifies that the built artefacts, the package manifest and the source
 * version stamp all agree, that the published surface stays on the apex domain,
 * and that a git tag matches the package version when one is present.
 *
 * Run with `npm run check:dist`, or `GITHUB_REF=refs/tags/v0.1.0 npm run check:dist`
 * to exercise the tag assertion the way CI does.
 */

import { readFile, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join, relative } from "node:path";
import process from "node:process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const distDir = join(root, "dist");

const failures = [];
const notes = [];

function check(condition, message) {
  if (condition) {
    notes.push(`ok   ${message}`);
  } else {
    failures.push(message);
  }
}

async function readText(...segments) {
  return await readFile(join(root, ...segments), "utf8");
}

async function exists(...segments) {
  try {
    await stat(join(root, ...segments));
    return true;
  } catch {
    return false;
  }
}

// --- manifest ---------------------------------------------------------------

const pkg = JSON.parse(await readText("package.json"));

check(pkg.name === "zelnum", "package name is the bare brand name `zelnum`");
check(/^\d+\.\d+\.\d+$/.test(pkg.version), `package version looks like semver (${pkg.version})`);
check(pkg.license === "MIT", "license is MIT");
check(pkg.homepage === "https://zelnum.com", "homepage is the apex domain");
check(pkg.engines?.node === ">=22", "engines.node is >=22");
check(
  pkg.dependencies === undefined || Object.keys(pkg.dependencies).length === 0,
  "package has no runtime dependencies",
);
check(Array.isArray(pkg.files) && pkg.files.includes("dist"), "`files` publishes dist/");
check(
  pkg.exports?.["."]?.import?.default === "./dist/index.js" &&
    pkg.exports?.["."]?.require?.default === "./dist/index.cjs",
  "exports map points at dual ESM/CJS entry points",
);

// --- version stamp ----------------------------------------------------------

const sourceVersion = (await readText("src", "version.ts")).match(
  /export const VERSION = "([^"]+)"/,
)?.[1];
check(
  sourceVersion === pkg.version,
  `src/version.ts VERSION (${sourceVersion}) matches package.json (${pkg.version})`,
);

// --- build artefacts --------------------------------------------------------

const artefacts = ["index.js", "index.cjs", "index.d.ts", "index.d.cts"];
for (const artefact of artefacts) {
  check(await exists("dist", artefact), `dist/${artefact} exists`);
}

const esm = await readText("dist", "index.js");
const cjs = await readText("dist", "index.cjs");

check(esm.includes(`"${pkg.version}"`), `ESM bundle carries version ${pkg.version}`);
check(cjs.includes(`"${pkg.version}"`), `CJS bundle carries version ${pkg.version}`);

// Load both bundles for real. Text matching would happily pass on a bundle whose
// exports are broken, which is exactly the failure this guard exists to catch.
const require = createRequire(import.meta.url);
const esmModule = await import(pathToFileURL(join(distDir, "index.js")).href);
const cjsModule = require(join(distDir, "index.cjs"));

for (const [label, loaded] of [
  ["ESM", esmModule],
  ["CJS", cjsModule],
]) {
  check(typeof loaded.Zelnum === "function", `${label} bundle exports the Zelnum class`);
  check(typeof loaded.ZelnumError === "function", `${label} bundle exports ZelnumError`);
  check(
    typeof loaded.errorForStatus === "function",
    `${label} bundle exports errorForStatus`,
  );
  check(loaded.VERSION === pkg.version, `${label} bundle reports version ${pkg.version}`);
  check(
    Array.isArray(loaded.SERIES) && loaded.SERIES.includes("phone"),
    `${label} bundle exports the SERIES tuple`,
  );

  const client = new loaded.Zelnum("check-dist-key", { baseUrl: "http://127.0.0.1:1" });
  check(
    client.version === pkg.version,
    `${label} bundle constructs a client reporting version ${pkg.version}`,
  );
}

const dts = await readText("dist", "index.d.ts");
for (const name of [
  "class Zelnum",
  "class ZelnumError",
  "class ResultExpiredError",
  "errorForStatus",
]) {
  check(dts.includes(name), `index.d.ts declares ${name}`);
}

// --- published surface must stay on the apex domain -------------------------

const published = [
  ["package.json", JSON.stringify(pkg)],
  ["README.md", await readText("README.md")],
  ["CHANGELOG.md", await readText("CHANGELOG.md")],
  ["dist/index.js", esm],
];

for (const [label, text] of published) {
  check(!text.includes("app.zelnum.com"), `${label} does not market the app subdomain`);
  check(!text.includes("www.zelnum.com"), `${label} does not use the www alias`);
  check(
    !/\b(zn|sk|ck)-?_[A-Za-z0-9]{16,}\b/.test(text),
    `${label} contains no API-key-shaped secret`,
  );
}

check(
  published.some(([, text]) => text.includes("https://zelnum.com")),
  "the apex domain is present in the published surface",
);

// --- tag / version agreement ------------------------------------------------

const ref = process.env.GITHUB_REF ?? "";
if (ref.startsWith("refs/tags/")) {
  const tag = ref.slice("refs/tags/".length);
  check(tag === `v${pkg.version}`, `tag ${tag} matches package version v${pkg.version}`);
} else {
  notes.push("skip tag assertion (GITHUB_REF is not a tag)");
}

// --- report -----------------------------------------------------------------

for (const note of notes) console.log(note);

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed:`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log(`\nAll checks passed for ${pkg.name}@${pkg.version} (${relative(process.cwd(), distDir)}).`);
