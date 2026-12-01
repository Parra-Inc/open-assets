import { existsSync, readFileSync } from "fs";
import { resolve } from "path";
import { loadConfig } from "./manifest.mjs";
import { validateConfig } from "./validate.mjs";
import { collectDeps, toRel, LOCK_FILENAME } from "./cache.mjs";
import { checkAssets } from "./check.mjs";

const MIN_NODE_MAJOR = 24;
const REMOTE_FONT = /https?:\/\/(fonts\.googleapis\.com|fonts\.gstatic\.com|use\.typekit\.net|fonts\.bunny\.net)[^"')\s]*/i;

/**
 * Diagnose a project and its environment: Node, Chrome, assets.json,
 * template files and fonts, and assets.lock. Nothing is rendered or written.
 *
 * Each check is { status: "ok" | "warn" | "fail", label, message, fix? }.
 * Only "fail" makes `doctor` exit non-zero.
 *
 * @param {string} projectDir
 * @param {{ config?: string, toolVersion?: string, nodeVersion?: string, chromePath?: () => Promise<string|null> }} [opts]
 */
export async function runDoctor(projectDir, opts = {}) {
  const checks = [];
  const add = (status, label, message, fix) => checks.push({ status, label, message, ...(fix ? { fix } : {}) });
  const configName = opts.config || "assets.json";

  // Node
  const nodeVersion = opts.nodeVersion || process.versions.node;
  const major = parseInt(nodeVersion.split(".")[0], 10);
  if (major >= MIN_NODE_MAJOR) add("ok", "Node", `v${nodeVersion}`);
  else add("fail", "Node", `v${nodeVersion} is older than the required v${MIN_NODE_MAJOR}`, `Install Node ${MIN_NODE_MAJOR} or newer (e.g. \`nvm install ${MIN_NODE_MAJOR}\`).`);

  // Chrome
  const chromePath = opts.chromePath || defaultChromePath;
  let chrome = null;
  try {
    chrome = await chromePath();
  } catch {
    chrome = null;
  }
  if (chrome && existsSync(chrome)) add("ok", "Chrome", chrome);
  else add(
    "fail",
    "Chrome",
    chrome ? `Puppeteer expects Chrome at ${chrome}, but it is not installed` : "Puppeteer could not locate a Chrome build",
    "Run `npx puppeteer browsers install chrome`, or set PUPPETEER_EXECUTABLE_PATH to an installed Chrome."
  );

  // assets.json
  let manifest;
  try {
    manifest = loadConfig(projectDir, configName);
  } catch (err) {
    add("fail", configName, err.message, existsSync(resolve(projectDir, configName)) ? "Fix the JSON syntax error above." : "Run `npx open-assets init` to create one.");
    return summarize(checks);
  }
  const { checks: vchecks, errors } = validateConfig(manifest, projectDir);
  if (errors === 0) add("ok", configName, `${manifest.collections.length} collection(s), no problems`);
  for (const c of vchecks.filter((c) => !c.ok)) {
    add("fail", configName, c.message, `Run \`npx open-assets validate${configName !== "assets.json" ? ` --config ${configName}` : ""}\` for details${c.message.includes("not found") ? ", or `validate --fix` to drop missing templates" : ""}.`);
  }

  // Template dependencies and fonts
  const missing = new Map();
  const remoteFonts = new Set();
  const seen = new Set();
  for (const col of manifest.collections || []) {
    for (const t of col.templates || []) {
      if (!t.src) continue;
      const src = resolve(projectDir, t.src);
      if (!existsSync(src) || seen.has(src)) continue;
      seen.add(src);
      const { deps, missing: miss } = collectDeps(src);
      for (const m of miss) {
        const rel = toRel(projectDir, m);
        if (!missing.has(rel)) missing.set(rel, toRel(projectDir, src));
      }
      for (const f of [src, ...deps]) {
        if (!/\.(html?|css|svg)$/i.test(f)) continue;
        let text;
        try {
          text = readFileSync(f, "utf-8");
        } catch {
          continue;
        }
        const m = text.match(REMOTE_FONT);
        if (m) remoteFonts.add(new URL(m[0]).host);
      }
    }
  }
  if (missing.size === 0) add("ok", "Template files", `${seen.size} template(s), every referenced file exists`);
  for (const [rel, from] of missing) {
    const isFont = /\.(woff2?|ttf|otf)$/i.test(rel);
    // A warning, not a failure: gitignored inputs (UI-test captures, a built
    // stylesheet) are normal, and the render cache tolerates them too.
    add("warn", isFont ? "Fonts" : "Template files", `${rel} (referenced by ${from}) does not exist`, isFont ? "Add the font file; until then Chrome falls back to another font." : "Restore the file or fix the path; ignore this if it is generated or gitignored (e.g. UI-test captures).");
  }
  if (remoteFonts.size > 0) {
    add("warn", "Fonts", `Templates load fonts from ${[...remoteFonts].sort().join(", ")}; renders need network access and can change if the font host updates`, "Self-host the font files next to your templates for reproducible renders.");
  }

  // assets.lock
  if (!existsSync(resolve(projectDir, LOCK_FILENAME))) {
    add("warn", LOCK_FILENAME, "No lockfile yet; every render re-renders everything", "Run `npx open-assets render` and commit assets.lock.");
  } else {
    const result = checkAssets(projectDir, manifest, {}, opts.toolVersion);
    if (result.message) add("fail", LOCK_FILENAME, result.message);
    else if (result.ok) add("ok", LOCK_FILENAME, `${result.checked} output(s) up to date`);
    else add("warn", LOCK_FILENAME, `${result.problems.length} of ${result.checked} output(s) are out of date`, "Run `npx open-assets render` (or `check` to see why) and commit assets.lock.");
  }

  return summarize(checks);
}

async function defaultChromePath() {
  if (process.env.PUPPETEER_EXECUTABLE_PATH) return process.env.PUPPETEER_EXECUTABLE_PATH;
  const { executablePath } = await import("puppeteer");
  return executablePath();
}

function summarize(checks) {
  const failures = checks.filter((c) => c.status === "fail").length;
  const warnings = checks.filter((c) => c.status === "warn").length;
  return { ok: failures === 0, failures, warnings, checks };
}

/** Text for the terminal. */
export function formatDoctor(result) {
  const icon = { ok: "✓", warn: "!", fail: "✗" };
  const lines = [];
  for (const c of result.checks) {
    lines.push(`  ${icon[c.status]} ${c.label}: ${c.message}`);
    if (c.fix && c.status !== "ok") lines.push(`      ${c.fix}`);
  }
  lines.push("");
  lines.push(result.ok
    ? `  No problems found${result.warnings ? ` (${result.warnings} warning(s))` : ""}.`
    : `  ${result.failures} problem(s) found${result.warnings ? `, ${result.warnings} warning(s)` : ""}.`);
  return lines.join("\n");
}
