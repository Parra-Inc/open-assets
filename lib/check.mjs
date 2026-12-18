import { existsSync } from "fs";
import { join, resolve } from "path";
import { FileHasher, loadLock, LOCK_FILENAME, LOCKFILE_VERSION } from "./cache.mjs";
import { planAssets, explain } from "./plan.mjs";
import { checkDeps } from "./deps.mjs";

/**
 * Drift detection for CI. Recomputes every render key from the inputs and
 * compares it with assets.lock, without rendering or launching a browser.
 *
 * Fails when:
 *  - assets.lock is missing, corrupt, older than this CLI (needs upgrading)
 *    or newer than it (the CLI needs bumping)
 *  - an input changed and the output was not re-rendered (key mismatch)
 *  - an output is not in the lock at all
 *  - an output file exists but differs from the hash in the lock (edited by
 *    hand). Missing output files are fine by default, since exports/ is
 *    usually gitignored; pass requireOutputs to fail on them too.
 *
 * @param {string} projectDir
 * @param {object} manifest
 * @param {{ requireOutputs?: boolean, output?: string, collection?: string, tag?: string }} options
 * @param {string} toolVersion
 * @returns {{ ok: boolean, problems: { path: string, reasons: string[] }[], message?: string, checked: number }}
 */
export function checkAssets(projectDir, manifest, options, toolVersion) {
  if (!existsSync(join(projectDir, LOCK_FILENAME))) {
    return {
      ok: false,
      problems: [],
      checked: 0,
      message: `No ${LOCK_FILENAME} in ${projectDir}. Run \`open-assets render\` and commit ${LOCK_FILENAME}.`,
    };
  }

  let lock, from;
  try {
    ({ lock, from } = loadLock(projectDir, toolVersion));
  } catch (err) {
    return { ok: false, problems: [], checked: 0, message: err.message };
  }
  if (from !== null && from !== undefined) {
    return {
      ok: false,
      problems: [],
      checked: 0,
      message:
        `${LOCK_FILENAME} is lockfile v${from}; this open-assets writes v${LOCKFILE_VERSION}. ` +
        `It needs upgrading: run \`open-assets render\` and commit ${LOCK_FILENAME}.`,
    };
  }

  // Never persist the stat cache from CI runs.
  const hasher = new FileHasher(projectDir, { persist: false });
  // A project that only imports (no collections yet) still has its
  // dependencies checked.
  const noCollections = !Array.isArray(manifest.collections) || manifest.collections.length === 0;
  const plan = noCollections && manifest.dependencies
    ? { planned: [], files: {}, strings: {}, trusted: [] }
    : planAssets(projectDir, manifest, { ...options, force: false, trustLockForMissing: true }, { lock, hasher });
  if (plan.error) return { ok: false, problems: [], checked: 0, message: plan.error };

  const previous = { files: lock.files || {}, strings: lock.strings || {} };
  const problems = [];
  for (const item of plan.planned) {
    const prev = item.lockEntry;
    let reasons;
    if (!prev || prev.key !== item.key) {
      reasons = explain({ ...item, status: "render" }, previous, plan);
    } else if (item.onDisk === null) {
      if (options.requireOutputs) reasons = ["output file is missing"];
    } else if (item.onDisk !== prev.png) {
      reasons = ["output file differs from assets.lock (edited by hand?)"];
    }
    if (reasons && reasons.length > 0) problems.push({ path: item.relOut, reasons });
  }

  // copy-source outputs: the copy must still match its source.
  let copies = 0;
  for (const [rel, out] of Object.entries(lock.outputs || {})) {
    if (!out || !out.copy) continue;
    copies++;
    const src = hasher.hash(resolve(projectDir, out.copy));
    const dest = hasher.hash(resolve(projectDir, rel));
    const reasons = [];
    if (src && src !== out.png) reasons.push(`${out.copy} changed since it was copied`);
    if (dest && dest !== out.png) reasons.push("output file differs from assets.lock (edited by hand?)");
    else if (!dest && options.requireOutputs) reasons.push("output file is missing");
    if (reasons.length > 0) problems.push({ path: rel, reasons });
  }

  if (manifest.dependencies || lock.dependencies) {
    problems.push(...checkDeps(projectDir, manifest, lock));
  }

  return { ok: problems.length === 0, problems, checked: plan.planned.length + copies, trusted: plan.trusted };
}

/** Render a check result as the text CI prints. */
export function formatCheck(result) {
  if (result.message) return `✗ ${result.message}`;
  const note = result.trusted && result.trusted.length > 0
    ? `\n  ${result.trusted.length} input file(s) are not in this checkout (gitignored?) and were taken from ${LOCK_FILENAME}`
    : "";
  if (result.ok) return `✓ ${result.checked} output(s) match ${LOCK_FILENAME}${note}`;
  const width = Math.max(...result.problems.map((p) => p.path.length));
  const lines = [`✗ ${result.problems.length} output(s) are out of date with ${LOCK_FILENAME}`];
  for (const p of result.problems) {
    lines.push(`  ${p.path.padEnd(width)}   ${p.reasons.join("; ")}`);
  }
  lines.push(`Run \`npx open-assets render\` and commit ${LOCK_FILENAME}.${note}`);
  return lines.join("\n");
}
