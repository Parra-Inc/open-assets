import { readFileSync, existsSync } from "fs";
import { join } from "path";
import { loadLock, saveLock, serializeLock, LOCK_FILENAME } from "./cache.mjs";
import { loadConfig, saveConfig } from "./manifest.mjs";
import {
  DepsError,
  depsOf,
  installDeps,
  materialize,
  planUpgrade,
  applyUpgrade,
  acceptPending,
  pendingImports,
  localDate,
  GitSource,
  selectOutputs,
} from "./deps.mjs";

/**
 * Command-level wrappers for asset dependencies: load the lock, run the
 * operation, save the lock only when it changed, and format output.
 */

function readLock(projectDir, version) {
  const { lock } = loadLock(projectDir, version);
  const path = join(projectDir, LOCK_FILENAME);
  const before = existsSync(path) ? readFileSync(path, "utf-8") : null;
  return { lock, before };
}

function writeIfChanged(projectDir, lock, before) {
  if (serializeLock(lock) === before) return false;
  saveLock(projectDir, lock);
  return true;
}

/**
 * Restore imports before a render or the dev server. A no-op for projects
 * without dependencies; offline when the lock and cache already cover them.
 */
export async function prepareImports(projectDir, manifest, version, log) {
  if (!manifest.dependencies || Object.keys(manifest.dependencies).length === 0) return null;
  const { lock, before } = readLock(projectDir, version);
  const stats = await installDeps(projectDir, manifest, lock, { log });
  writeIfChanged(projectDir, lock, before);
  if (log && (stats.fetched || stats.rendered || stats.materialized)) {
    log(`  Imports: ${stats.materialized} restored, ${stats.fetched} fetched, ${stats.rendered} rendered from source`);
  }
  return stats;
}

export async function runInstall(projectDir, manifest, version, log) {
  const { lock, before } = readLock(projectDir, version);
  const stats = await installDeps(projectDir, manifest, lock, { log });
  const wrote = writeIfChanged(projectDir, lock, before);
  const held = pendingImports(lock).length;
  const imports = Object.values(lock.dependencies || {}).reduce((n, d) => n + Object.keys(d.imports || {}).length, 0);
  return { ...stats, imports, held, lockWritten: wrote };
}

export function formatInstall(r) {
  const lines = [`\n  ${r.imports} import${r.imports === 1 ? "" : "s"} from ${r.deps} repo${r.deps === 1 ? "" : "s"}`];
  const parts = [];
  if (r.materialized) parts.push(`${r.materialized} written`);
  if (r.fetched) parts.push(`${r.fetched} fetched`);
  if (r.rendered) parts.push(`${r.rendered} rendered from source`);
  lines.push(`  ${parts.length ? parts.join(", ") : "everything already in place, no network used"}`);
  if (r.lockWritten) lines.push(`  Updated ${LOCK_FILENAME}`);
  if (r.held) lines.push(`  ${r.held} held for review: open-assets review`);
  return lines.join("\n") + "\n";
}

const ORDER = ["review", "breaking", "content", "added", "unchanged"];

export async function runOutdated(projectDir, manifest, version, opts = {}) {
  const { lock } = readLock(projectDir, version);
  return planUpgrade(projectDir, manifest, lock, { only: opts.only, log: opts.log });
}

export function formatOutdated(report) {
  const rows = [["dep", "locked", "latest", "changed imports"]];
  for (const d of report) {
    const changed = d.rows.filter((r) => r.status !== "unchanged");
    const flagged = changed.filter((r) => r.status === "review" || r.status === "breaking").length;
    const text = changed.length === 0 ? "up to date" : `${changed.length}${flagged ? ` (${flagged} need${flagged === 1 ? "s" : ""} review)` : ""}`;
    rows.push([d.name, d.locked.slice(0, 7), d.latest.slice(0, 7), text]);
  }
  return "\n" + table(rows) + "\n";
}

export async function runUpgrade(projectDir, manifest, version, opts = {}) {
  const { lock, before } = readLock(projectDir, version);
  let report = [];
  if (!opts.acceptOnly) {
    // Pull everything in first, so an upgrade of a fresh checkout works.
    await installDeps(projectDir, manifest, lock, { log: opts.log });
    report = await planUpgrade(projectDir, manifest, lock, { only: opts.only, log: opts.log });
    if (!opts.dryRun) applyUpgrade(lock, report);
  }
  let accepted = [];
  if (!opts.dryRun && (opts.acceptAll || (opts.accept && opts.accept.length))) {
    accepted = acceptPending(lock, opts.acceptAll ? true : opts.accept, localDate());
    if (!opts.acceptAll && accepted.length === 0) {
      throw new DepsError(`Nothing held matches ${opts.accept.join(", ")}. Held imports: ${pendingImports(lock).map((p) => `${p.dep}:${p.rel}`).join(", ") || "none"}.`);
    }
  }
  let wrote = false;
  if (!opts.dryRun) {
    materialize(projectDir, manifest, lock, { log: opts.log });
    wrote = writeIfChanged(projectDir, lock, before);
  }
  return { report, accepted, held: pendingImports(lock), lockWritten: wrote, dryRun: Boolean(opts.dryRun) };
}

export function formatUpgrade(r) {
  const lines = [];
  const rows = [];
  for (const d of r.report) {
    for (const row of [...d.rows].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status))) {
      if (row.status === "unchanged") continue;
      const label = { review: "needs review", breaking: "breaking", content: "content", added: "added" }[row.status];
      const result = row.status === "review" || row.status === "breaking" ? "held" : r.dryRun ? "would apply" : "applied";
      rows.push([d.name, row.rel, label, result, row.reasons.join("; ")]);
    }
  }
  const unchanged = r.report.reduce((n, d) => n + d.rows.filter((x) => x.status === "unchanged").length, 0);
  if (rows.length) lines.push("\n" + table(rows));
  if (r.report.length) lines.push(`\n  ${unchanged} unchanged${rows.length ? "" : ", everything up to date"}`);
  for (const a of r.accepted) lines.push(`  Accepted ${a.dep}:${a.rel}${a.removed ? " (removed)" : ""}`);
  if (r.held.length) lines.push(`  ${r.held.length} held on the old commit. Review: open-assets review`);
  if (r.lockWritten) lines.push(`  Updated ${LOCK_FILENAME}. Run open-assets render to update outputs that use changed imports.`);
  return lines.join("\n") + "\n";
}

/** Add a dependency to assets.json, then install it. */
export async function runAddDep(projectDir, configName, name, git, opts, version, log) {
  const manifest = loadConfig(projectDir, configName);
  manifest.dependencies = manifest.dependencies || {};
  if (manifest.dependencies[name] && !opts.force) throw new DepsError(`"${name}" is already a dependency. Edit assets.json or pass --force.`);
  const entry = { git, ref: opts.ref || "main" };
  if (opts.path) entry.path = opts.path;
  if (!opts.import || opts.import.length === 0) {
    const available = listAvailable({ name, ...entry, imports: ["**"] });
    throw new DepsError(
      `Pass --import with globs over the outputs ${name} publishes. It has ${available.length}:\n` +
        available.slice(0, 40).map((p) => `    ${p}`).join("\n") +
        (available.length > 40 ? `\n    ... and ${available.length - 40} more` : "")
    );
  }
  entry.imports = opts.import;
  manifest.dependencies[name] = entry;
  depsOf(manifest);
  saveConfig(projectDir, configName, manifest);
  return runInstall(projectDir, manifest, version, log);
}

/** Output paths a dependency's publisher has at the tip of its ref. */
export function listAvailable(depLike) {
  const dep = depsOf({ dependencies: { [depLike.name]: { ...depLike, imports: depLike.imports || ["**"] } } })[0];
  const src = new GitSource(dep.git);
  const sha = src.resolveRef(dep.ref);
  const path = [dep.path, "assets.lock"].filter(Boolean).join("/");
  const buf = src.read(sha, path);
  if (!buf) throw new DepsError(`No ${path} in ${dep.git} at ${dep.ref}.`);
  return selectOutputs(JSON.parse(buf.toString("utf-8")), dep.imports);
}

function table(rows) {
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => (r[i] || "").length)));
  return rows.map((r) => "  " + r.map((c, i) => (c || "").padEnd(widths[i])).join("  ").trimEnd()).join("\n");
}
