import { execFileSync } from "child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  rmSync,
  readdirSync,
  statSync,
  appendFileSync,
  mkdtempSync,
} from "fs";
import { join, dirname, resolve, relative, sep, posix } from "path";
import { homedir, tmpdir } from "os";
import { createHash } from "crypto";
import { sha256, canonicalJson } from "./cache.mjs";

/**
 * Asset dependencies: import exports from other git repos.
 *
 * A project lists other repos under `dependencies` in assets.json, each with
 * a ref and the publisher's outputs it wants (globs over the publisher's
 * assets.lock output paths). `install` resolves each ref to a commit, reads
 * only the publisher's assets.lock at that commit, and fills a
 * content-addressed object cache keyed by the export's sha256. Files are then
 * copied into a gitignored imports directory, where templates reference them
 * by plain relative paths, so the render cache, locale swapping and the dev
 * server treat them like any other local file.
 *
 * Every import records its commit, the publisher's render key, its sha256
 * and a fingerprint (width, height, format, alpha, bytes). `upgrade` moves
 * refs forward and compares fingerprints: pixel-only changes are applied,
 * shape changes are held on the old commit until accepted.
 */

export const DEFAULT_IMPORTS_DIR = "imports";

export const DEFAULT_REVIEW = { dimensions: true, format: true, alpha: true, bytesChange: 0.5 };

export class DepsError extends Error {
  constructor(message) {
    super(message);
    this.name = "DepsError";
  }
}

// ── paths and config ────────────────────────────────────────────────────────

/** Root of the shared cache: OPEN_ASSETS_CACHE_DIR, else XDG, else ~/.cache. */
export function cacheRoot() {
  if (process.env.OPEN_ASSETS_CACHE_DIR) return resolve(process.env.OPEN_ASSETS_CACHE_DIR);
  const base = process.env.XDG_CACHE_HOME || join(homedir(), ".cache");
  return join(base, "open-assets");
}

/** `github:Org/repo` → https URL; anything else is passed to git as is. */
export function gitUrl(spec) {
  const m = /^github:([\w.-]+)\/([\w.-]+?)(?:\.git)?$/.exec(spec);
  if (m) return `https://github.com/${m[1]}/${m[2]}.git`;
  return spec;
}

export function importsDirOf(manifest) {
  return manifest.importsDir || DEFAULT_IMPORTS_DIR;
}

export function reviewRulesOf(manifest) {
  return { ...DEFAULT_REVIEW, ...(manifest.review || {}) };
}

/** Normalised dependency list from assets.json. */
export function depsOf(manifest) {
  const out = [];
  for (const [name, d] of Object.entries(manifest.dependencies || {})) {
    if (!/^[\w.-]+$/.test(name)) throw new DepsError(`Dependency name "${name}" may only use letters, digits, ".", "_" and "-".`);
    if (!d || typeof d.git !== "string") throw new DepsError(`Dependency "${name}" needs a "git" URL.`);
    const imports = Array.isArray(d.imports) ? d.imports : [];
    if (imports.length === 0) throw new DepsError(`Dependency "${name}" needs an "imports" list (globs over the publisher's assets.lock outputs).`);
    out.push({
      name,
      git: d.git,
      ref: d.ref || "main",
      path: (d.path || "").replace(/^\.?\/+|\/+$/g, ""),
      imports,
      spec: sha256(canonicalJson({ path: d.path || "", imports })),
    });
  }
  return out;
}

/** Glob over forward-slash paths: `**` any depth, `*` one segment, `?` one char. */
export function globToRegExp(glob) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        i++;
        if (glob[i + 1] === "/") {
          i++;
          re += "(?:.*/)?";
        } else re += ".*";
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

export function matchesAny(path, globs) {
  return globs.some((g) => globToRegExp(g).test(path));
}

/**
 * Where an import lands: <importsDir>/<dep>/<output path without a leading
 * exports/>. Outputs outside the publisher's project folder (an Xcode
 * AppIcon at ../apps/ios/...) keep their shape with each ".." written as
 * "_up", so no import is ever written outside its dependency's folder.
 */
export function importPath(projectDir, manifest, dep, relOut) {
  const parts = relOut
    .replace(/\\/g, "/")
    .replace(/^exports\//, "")
    .split("/")
    .filter((p) => p !== "" && p !== ".")
    .map((p) => (p === ".." ? "_up" : p));
  return join(projectDir, importsDirOf(manifest), dep, ...parts);
}

// ── fingerprints ────────────────────────────────────────────────────────────

/** Shape of an image file: what upgrades compare to decide if a human looks. */
export function fingerprint(buf) {
  const fp = { width: null, height: null, format: "unknown", alpha: null, bytes: buf.length };
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) {
    fp.format = "png";
    fp.width = buf.readUInt32BE(16);
    fp.height = buf.readUInt32BE(20);
    const colorType = buf[25];
    let alpha = colorType === 4 || colorType === 6;
    // A tRNS chunk gives palette or RGB images transparency.
    let off = 8;
    while (!alpha && off + 8 <= buf.length) {
      const len = buf.readUInt32BE(off);
      const type = buf.toString("latin1", off + 4, off + 8);
      if (type === "tRNS") alpha = true;
      if (type === "IDAT" || type === "IEND") break;
      off += 12 + len;
    }
    fp.alpha = alpha;
  } else if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    fp.format = "jpeg";
    fp.alpha = false;
    let off = 2;
    while (off + 9 < buf.length) {
      if (buf[off] !== 0xff) break;
      const marker = buf[off + 1];
      const len = buf.readUInt16BE(off + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        fp.height = buf.readUInt16BE(off + 5);
        fp.width = buf.readUInt16BE(off + 7);
        break;
      }
      off += 2 + len;
    }
  } else if (/^\s*<(\?xml|svg)/.test(buf.subarray(0, 200).toString("utf-8"))) {
    fp.format = "svg";
  } else if (buf.length > 12 && buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") {
    fp.format = "webp";
  }
  return fp;
}

/**
 * Why a change needs a human, or [] when it is pixels only.
 * @returns {string[]}
 */
export function reviewReasons(oldFp, newFp, rules = DEFAULT_REVIEW) {
  const reasons = [];
  if (rules.dimensions && (oldFp.width !== newFp.width || oldFp.height !== newFp.height)) {
    const ratio = (f) => (f.width && f.height ? f.width / f.height : null);
    const a = ratio(oldFp);
    const b = ratio(newFp);
    const aspect = a && b && Math.abs(a - b) / a > 0.001 ? ", aspect ratio changed" : "";
    reasons.push(`${oldFp.width}×${oldFp.height} → ${newFp.width}×${newFp.height}${aspect}`);
  }
  if (rules.format && oldFp.format !== newFp.format) reasons.push(`format ${oldFp.format} → ${newFp.format}`);
  if (rules.alpha && oldFp.alpha !== newFp.alpha) reasons.push(newFp.alpha ? "transparency added" : "transparency removed");
  if (typeof rules.bytesChange === "number" && oldFp.bytes > 0) {
    const change = Math.abs(newFp.bytes - oldFp.bytes) / oldFp.bytes;
    if (change > rules.bytesChange) reasons.push(`file size ${fmtBytes(oldFp.bytes)} → ${fmtBytes(newFp.bytes)}`);
  }
  return reasons;
}

function fmtBytes(n) {
  if (n >= 1048576) return `${(n / 1048576).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

// ── object cache ────────────────────────────────────────────────────────────

function hexOf(hash) {
  return hash.replace(/^sha256:/, "");
}

export function objectPath(hash) {
  const hex = hexOf(hash);
  return join(cacheRoot(), "objects", hex.slice(0, 2), hex.slice(2));
}

export function hasObject(hash) {
  return Boolean(hash) && existsSync(objectPath(hash));
}

export function readObject(hash) {
  return readFileSync(objectPath(hash));
}

/** Store bytes by their sha256. @returns {string} "sha256:..." */
export function putObject(buf) {
  const hash = sha256(buf);
  const path = objectPath(hash);
  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, buf);
    renameSync(tmp, path);
  }
  return hash;
}

// ── git ─────────────────────────────────────────────────────────────────────

// Homebrew's bin is often missing from non-login shells, and git-lfs lives there.
const EXTRA_PATH = ["/opt/homebrew/bin", "/usr/local/bin"].filter((p) => !(process.env.PATH || "").split(":").includes(p));
const GIT_ENV = {
  ...process.env,
  PATH: [process.env.PATH, ...EXTRA_PATH].filter(Boolean).join(":"),
  GIT_TERMINAL_PROMPT: "0",
  GIT_LFS_SKIP_SMUDGE: "1",
};

function git(args, opts = {}) {
  try {
    return execFileSync("git", args, { env: GIT_ENV, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 512 * 1024 * 1024, ...opts });
  } catch (err) {
    const stderr = err.stderr ? err.stderr.toString().trim() : err.message;
    const e = new DepsError(`git ${args.filter((a) => !a.startsWith("--git-dir")).join(" ")} failed: ${stderr}`);
    e.stderr = stderr;
    throw e;
  }
}

const SHA_RE = /^[0-9a-f]{40}$/;

/**
 * One publisher repo, mirrored as a bare partial clone in the cache. Only
 * commits and trees are fetched up front; file contents arrive on demand.
 */
export class GitSource {
  constructor(spec) {
    this.spec = spec;
    this.url = gitUrl(spec);
    const slug = this.url.replace(/^[a-z]+:\/\//, "").replace(/[^\w.-]+/g, "_").slice(-60);
    const id = createHash("sha256").update(this.url).digest("hex").slice(0, 10);
    this.dir = join(cacheRoot(), "git", `${slug}-${id}.git`);
    this.fetched = new Set();
  }

  ensureRepo() {
    if (existsSync(join(this.dir, "HEAD"))) return;
    mkdirSync(this.dir, { recursive: true });
    git(["init", "--bare", "-q", this.dir]);
    git(["--git-dir", this.dir, "remote", "add", "origin", this.url]);
  }

  /** Commit a ref points at now (network). A full sha is returned as is. */
  resolveRef(ref) {
    if (SHA_RE.test(ref)) return ref;
    let out;
    try {
      out = git(["ls-remote", this.url, ref, `refs/tags/${ref}^{}`]).toString();
    } catch (err) {
      throw new DepsError(authHint(this.spec, err.stderr || err.message));
    }
    const lines = out.trim().split("\n").filter(Boolean).map((l) => l.split("\t"));
    // Prefer a peeled tag, then an exact branch or tag, then anything.
    const pick =
      lines.find((l) => l[1] === `refs/tags/${ref}^{}`) ||
      lines.find((l) => l[1] === `refs/heads/${ref}`) ||
      lines.find((l) => l[1] === `refs/tags/${ref}`) ||
      lines.find((l) => l[1] === ref) ||
      lines[0];
    if (!pick) throw new DepsError(`Ref "${ref}" not found in ${this.spec}.`);
    return pick[0];
  }

  hasCommit(sha) {
    try {
      git(["--git-dir", this.dir, "cat-file", "-e", `${sha}^{commit}`]);
      return true;
    } catch {
      return false;
    }
  }

  /** Fetch one commit's history-less tree, without file contents. */
  fetch(sha) {
    this.ensureRepo();
    if (this.fetched.has(sha) || this.hasCommit(sha)) {
      this.fetched.add(sha);
      return;
    }
    try {
      git(["--git-dir", this.dir, "fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", sha]);
    } catch (err) {
      const msg = err.stderr || err.message;
      if (/not our ref|unadvertised|couldn't find remote ref|no such remote ref/i.test(msg)) {
        throw new DepsError(`Commit ${sha.slice(0, 12)} is no longer in ${this.spec} (force-pushed or deleted?).`);
      }
      throw new DepsError(authHint(this.spec, msg));
    }
    this.fetched.add(sha);
  }

  /** A file's bytes at a commit, or null when the commit does not track it. */
  read(sha, path) {
    this.fetch(sha);
    if (!this.tracked(sha, path)) return null;
    return git(["--git-dir", this.dir, "cat-file", "blob", `${sha}:${path}`]);
  }

  tracked(sha, path) {
    this.fetch(sha);
    const out = git(["--git-dir", this.dir, "ls-tree", sha, "--", path]).toString().trim();
    return out.length > 0 && / blob /.test(out);
  }

  /**
   * Bytes of a Git LFS object named by a pointer file at a commit. The LFS
   * oid is the sha256 of the content, so a cached object needs no fetch.
   */
  readLfs(sha, path, oid, size) {
    const cached = `sha256:${oid}`;
    if (hasObject(cached)) return readObject(cached);
    try {
      git(["--git-dir", this.dir, "lfs", "version"]);
    } catch {
      throw new DepsError(`${path} in ${this.spec} is stored in Git LFS. Install git-lfs (brew install git-lfs) to import it.`);
    }
    // smudge downloads exactly this object; lfs fetch would scan every
    // blob of a blob-less clone looking for pointers.
    const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize ${size}\n`;
    let buf;
    try {
      buf = git(["--git-dir", this.dir, "lfs", "smudge", path], { input: pointer, stdio: ["pipe", "pipe", "pipe"], env: { ...GIT_ENV, GIT_LFS_SKIP_SMUDGE: "0" } });
    } catch (err) {
      const lines = (err.stderr || err.message).split("\n").filter((l) => l && !/^Downloading /.test(l));
      throw new DepsError(`Could not fetch ${path} from Git LFS in ${this.spec}: ${lines.join(" ") || "unknown error"}`);
    }
    if (sha256(buf) !== cached) throw new DepsError(`Git LFS object for ${path} in ${this.spec} does not match its pointer.`);
    return buf;
  }

  /** Check a commit out into a fresh temp directory. Caller removes it. */
  checkout(sha) {
    this.fetch(sha);
    const dest = mkdtempSync(join(tmpdir(), "oa-dep-"));
    rmSync(dest, { recursive: true, force: true });
    git(["--git-dir", this.dir, "worktree", "add", "-q", "--detach", dest, sha]);
    return {
      dir: dest,
      remove: () => {
        try {
          git(["--git-dir", this.dir, "worktree", "remove", "--force", dest]);
        } catch {
          rmSync(dest, { recursive: true, force: true });
        }
      },
    };
  }
}

function authHint(spec, msg) {
  const auth = /authentication|permission denied|could not read username|repository not found|403|401/i.test(msg);
  return auth
    ? `Cannot read ${spec}: ${msg.split("\n")[0]}. Check you have access (for GitHub run \`gh auth login\` and \`gh auth setup-git\`).`
    : `Cannot reach ${spec}: ${msg.split("\n")[0]}`;
}

/** Publisher's assets.lock at a commit, parsed (memoised per run). */
function publisherLock(src, dep, sha, memo) {
  const id = `${src.url}\0${sha}\0${dep.path}`;
  if (memo.has(id)) return memo.get(id);
  const lockPath = posix.join(dep.path || ".", "assets.lock").replace(/^\.\//, "");
  const buf = src.read(sha, lockPath);
  if (!buf) throw new DepsError(`${dep.name}: no assets.lock at ${lockPath} in ${dep.git}@${sha.slice(0, 12)}. Is "path" right, and has that repo run open-assets render?`);
  let lock;
  try {
    lock = JSON.parse(buf.toString("utf-8"));
  } catch (err) {
    throw new DepsError(`${dep.name}: assets.lock at ${sha.slice(0, 12)} is not valid JSON (${err.message}).`);
  }
  memo.set(id, lock);
  return lock;
}

/** Publisher outputs that an import list selects, sorted. */
export function selectOutputs(pubLock, globs) {
  return Object.keys(pubLock.outputs || {})
    .filter((rel) => matchesAny(rel, globs))
    .sort();
}

// ── fetching one export ─────────────────────────────────────────────────────

/**
 * Ensure the bytes of one publisher output at a commit are in the object
 * cache, and return their hash. Order: cache hit by the publisher's recorded
 * hash, then the committed file, then a render of that one output from the
 * publisher's own config at that commit (for gitignored exports).
 */
async function ensureExport(ctx, dep, src, sha, relOut, out) {
  if (out.png && hasObject(out.png)) return { hash: out.png, via: "cache" };
  const alias = aliasFor(out.key);
  if (alias && hasObject(alias)) return { hash: alias, via: "cache" };

  const filePath = posix.join(dep.path || ".", relOut).replace(/^\.\//, "");
  let blob = src.read(sha, filePath);
  let via = "git";
  if (blob && blob.length < 1024 && blob.subarray(0, 40).toString("utf-8").startsWith("version https://git-lfs")) {
    const text = blob.toString("utf-8");
    const oid = /^oid sha256:([0-9a-f]{64})$/m.exec(text);
    const size = /^size (\d+)$/m.exec(text);
    if (!oid || !size) throw new DepsError(`${dep.name}: ${relOut} is a Git LFS pointer without a sha256 oid and size.`);
    blob = src.readLfs(sha, posix.normalize(filePath), oid[1], size[1]);
    via = "lfs";
  }
  if (blob) {
    const hash = putObject(blob);
    if (!out.png || hash === out.png) return { hash, via };
    ctx.log(`  ${dep.name}: committed ${relOut} differs from its assets.lock (stale export), rendering it instead`);
  }
  return { hash: await renderExport(ctx, dep, src, sha, relOut, out), via: "render" };
}

/** Rendered results whose bytes differ from the publisher's but whose pixels match. */
function aliasFile(key) {
  return key ? join(cacheRoot(), "aliases", hexOf(key)) : null;
}

function aliasFor(key) {
  const f = aliasFile(key);
  if (!f || !existsSync(f)) return null;
  return readFileSync(f, "utf-8").trim();
}

async function renderExport(ctx, dep, src, sha, relOut, out) {
  if (!out.key) throw new DepsError(`${dep.name}: ${relOut} has no render key in the publisher's assets.lock, so it cannot be rendered on demand.`);
  const job = await checkoutFor(ctx, dep, src, sha);
  const { planAssets } = await import("./plan.mjs");
  const { FileHasher, loadLock } = await import("./cache.mjs");
  const { renderAssets, toolVersion } = await import("./render.mjs");
  const { loadConfig } = await import("./manifest.mjs");

  const pubDir = join(job.dir, dep.path || "");
  const outDir = join(job.dir, ".oa-dep-out");
  const filters = { collection: out.collection, template: out.template, locale: out.locale, output: outDir };
  const cannot = (why) =>
    new DepsError(
      `${dep.name}: rendering ${relOut} at ${sha.slice(0, 12)} would not reproduce the publisher's render key (${why}). ` +
        `Its inputs are missing from the repo (gitignored captures?) or its open-assets renderer differs. ` +
        `Ask the publisher to commit this export.`
    );
  let manifest, item;
  try {
    manifest = loadConfig(pubDir);
    const { lock } = loadLock(pubDir, toolVersion());
    const plan = planAssets(pubDir, manifest, filters, { lock, hasher: new FileHasher(pubDir, { persist: false }) });
    if (plan.error) throw cannot(plan.error);
    item = plan.planned.find((i) => i.key === out.key);
  } catch (err) {
    throw err instanceof DepsError ? err : cannot(err.message);
  }
  if (!item) throw cannot("no output with that key");
  ctx.log(`  ${dep.name}: rendering ${relOut} from its source at ${sha.slice(0, 12)} (export is not committed)`);
  const renderer = await ctx.renderer();
  const res = await renderAssets(pubDir, manifest, filters, {
    renderVariants: renderer.renderVariants,
    runXcodeOutput: renderer.runXcodeOutput,
    closeBrowser: async () => {},
    persistStatCache: false,
  });
  if (res.error) throw new DepsError(`${dep.name}: rendering ${relOut} failed: ${res.error}`);
  const buf = readFileSync(item.outPath);
  const hash = putObject(buf);
  if (out.png && hash !== out.png) {
    // Same render key, different bytes (another machine's PNG encoder or
    // fonts). Remember it, so this key resolves without rendering again.
    const f = aliasFile(out.key);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, hash);
  }
  return hash;
}

async function checkoutFor(ctx, dep, src, sha) {
  const id = `${src.url}\0${sha}`;
  if (!ctx.checkouts.has(id)) ctx.checkouts.set(id, src.checkout(sha));
  return ctx.checkouts.get(id);
}

function newContext(opts = {}) {
  const ctx = {
    log: opts.log || (() => {}),
    memo: new Map(),
    sources: new Map(),
    checkouts: new Map(),
    rendererModule: null,
    renderer: async () => {
      if (opts.renderer) return opts.renderer;
      if (!ctx.rendererModule) ctx.rendererModule = await import("./renderer.mjs");
      return ctx.rendererModule;
    },
    source(dep) {
      if (!ctx.sources.has(dep.git)) ctx.sources.set(dep.git, new GitSource(dep.git));
      return ctx.sources.get(dep.git);
    },
    async close() {
      for (const c of ctx.checkouts.values()) c.remove();
      ctx.checkouts.clear();
      if (ctx.rendererModule && !opts.keepBrowser) await ctx.rendererModule.closeBrowser();
    },
  };
  return ctx;
}

/** Lock record for one import. */
async function importEntry(ctx, dep, src, sha, relOut, out) {
  const { hash, via } = await ensureExport(ctx, dep, src, sha, relOut, out);
  const fp = fingerprint(readObject(hash));
  const entry = { commit: sha, key: out.key || null, sha256: hash, ...fp };
  if (out.locale) entry.locale = out.locale;
  return { entry, via };
}

// ── install ─────────────────────────────────────────────────────────────────

/**
 * Make every configured import available on disk and in the lock.
 *
 * With a lock that already covers the config and every object cached, this
 * touches no network at all. A ref that changed in assets.json, a new import
 * glob, or a missing object resolves just what is needed. Existing imports
 * stay on their locked commit: only `upgrade` moves them.
 *
 * @returns {Promise<{ changed: boolean, fetched: number, rendered: number, materialized: number, deps: number }>}
 */
export async function installDeps(projectDir, manifest, lock, opts = {}) {
  const deps = depsOf(manifest);
  const ctx = newContext(opts);
  const stats = { changed: false, fetched: 0, rendered: 0, materialized: 0, deps: deps.length };
  lock.dependencies = lock.dependencies || {};
  try {
    for (const dep of deps) {
      let entry = lock.dependencies[dep.name];
      const sameSource = entry && entry.git === dep.git && entry.ref === dep.ref;
      if (!sameSource) {
        entry = { git: dep.git, ref: dep.ref, resolved: null, spec: null, imports: {} };
        lock.dependencies[dep.name] = entry;
        stats.changed = true;
      }
      if (dep.path) entry.path = dep.path;
      else delete entry.path;
      const src = ctx.source(dep);

      // Make sure pinned imports still match the globs and have their bytes.
      for (const [rel, imp] of Object.entries(entry.imports)) {
        if (!matchesAny(rel, dep.imports)) {
          delete entry.imports[rel];
          stats.changed = true;
          continue;
        }
        if (hasObject(imp.sha256)) continue;
        const pub = publisherLock(src, dep, imp.commit, ctx.memo);
        const out = (pub.outputs || {})[rel];
        if (!out) throw new DepsError(`${dep.name}: ${rel} is not in its assets.lock at ${imp.commit.slice(0, 12)}.`);
        const { entry: fresh, via } = await importEntry(ctx, dep, src, imp.commit, rel, out);
        count(stats, via);
        if (fresh.sha256 !== imp.sha256) {
          if (via === "render" && aliasFor(out.key) === fresh.sha256) {
            // Re-rendered here with identical inputs; keep the lock as is.
          } else {
            throw new DepsError(`${dep.name}: ${rel} at ${imp.commit.slice(0, 12)} hashes to ${fresh.sha256}, but assets.lock records ${imp.sha256}.`);
          }
        }
      }

      if (entry.spec !== dep.spec || !entry.resolved) {
        const sha = entry.resolved || src.resolveRef(dep.ref);
        const pub = publisherLock(src, dep, sha, ctx.memo);
        const selected = selectOutputs(pub, dep.imports);
        if (selected.length === 0) {
          throw new DepsError(`${dep.name}: no outputs in its assets.lock match ${dep.imports.join(", ")}. Run \`open-assets imports ${dep.name}\` to list them.`);
        }
        for (const rel of selected) {
          if (entry.imports[rel]) continue;
          const { entry: fresh, via } = await importEntry(ctx, dep, src, sha, rel, pub.outputs[rel]);
          entry.imports[rel] = fresh;
          count(stats, via);
        }
        entry.resolved = sha;
        entry.spec = dep.spec;
        stats.changed = true;
      }
    }
    for (const name of Object.keys(lock.dependencies)) {
      if (!deps.some((d) => d.name === name)) {
        delete lock.dependencies[name];
        stats.changed = true;
      }
    }
  } finally {
    await ctx.close();
  }
  stats.materialized = materialize(projectDir, manifest, lock, opts);
  return stats;
}

function count(stats, via) {
  if (via === "git" || via === "lfs") stats.fetched++;
  if (via === "render") stats.rendered++;
}

/**
 * Copy every locked import from the object cache into the imports
 * directory, rewriting only files whose bytes differ, and remove files the
 * lock no longer lists.
 * @returns {number} files written
 */
export function materialize(projectDir, manifest, lock, opts = {}) {
  const root = join(projectDir, importsDirOf(manifest));
  const want = new Map();
  for (const [name, entry] of Object.entries(lock.dependencies || {})) {
    for (const [rel, imp] of Object.entries(entry.imports || {})) {
      want.set(importPath(projectDir, manifest, name, rel), imp.sha256);
    }
  }
  if (want.size === 0 && !existsSync(root)) return 0;
  let written = 0;
  for (const [path, hash] of want) {
    if (existsSync(path) && sha256(readFileSync(path)) === hash) continue;
    if (!hasObject(hash)) throw new DepsError(`Import ${relative(projectDir, path)} is not in the cache. Run \`open-assets install\`.`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, readObject(hash));
    written++;
  }
  if (existsSync(root)) pruneDir(root, want);
  if (want.size > 0) ensureIgnored(projectDir, manifest, opts.log);
  return written;
}

function pruneDir(dir, want) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      pruneDir(p, want);
      if (readdirSync(p).length === 0) rmSync(p, { recursive: true });
    } else if (!want.has(p)) {
      rmSync(p);
    }
  }
}

/** Imports are reproducible from the lock, so keep them out of git. */
function ensureIgnored(projectDir, manifest, log) {
  const dir = importsDirOf(manifest);
  try {
    git(["-C", projectDir, "rev-parse", "--is-inside-work-tree"]);
  } catch {
    return;
  }
  try {
    git(["-C", projectDir, "check-ignore", "-q", `${dir}/x`]);
    return;
  } catch {
    // Not ignored yet.
  }
  const gi = join(projectDir, ".gitignore");
  const prefix = existsSync(gi) && !readFileSync(gi, "utf-8").endsWith("\n") ? "\n" : "";
  appendFileSync(gi, `${prefix}# open-assets imports (restored from assets.lock by open-assets install)\n${dir}/\n`);
  if (log) log(`  Added ${dir}/ to .gitignore`);
}

// ── outdated and upgrade ────────────────────────────────────────────────────

/**
 * Compare every import with the latest commit of its ref, fetching only
 * changed exports. Pure planning: the lock is not modified.
 *
 * @returns {Promise<{ name: string, locked: string, latest: string, rows: object[] }[]>}
 *   rows: { rel, status: "unchanged"|"content"|"review"|"breaking"|"added"|"removed", reasons, next }
 */
export async function planUpgrade(projectDir, manifest, lock, opts = {}) {
  const deps = depsOf(manifest).filter((d) => !opts.only || opts.only.length === 0 || opts.only.includes(d.name));
  if (opts.only) {
    for (const n of opts.only) {
      if (!deps.some((d) => d.name === n)) throw new DepsError(`No dependency named "${n}" in assets.json.`);
    }
  }
  const rules = reviewRulesOf(manifest);
  const ctx = newContext(opts);
  const report = [];
  try {
    for (const dep of deps) {
      const entry = (lock.dependencies || {})[dep.name];
      if (!entry || !entry.resolved) throw new DepsError(`${dep.name} is not installed yet. Run \`open-assets install\`.`);
      const src = ctx.source(dep);
      const latest = src.resolveRef(dep.ref);
      const pub = publisherLock(src, dep, latest, ctx.memo);
      const outputs = pub.outputs || {};
      const rows = [];
      for (const [rel, imp] of Object.entries(entry.imports || {})) {
        const out = outputs[rel];
        if (!out) {
          rows.push({ rel, status: "breaking", reasons: [imp.locale ? `export or locale ${imp.locale} removed upstream` : "export removed or renamed upstream"], next: null });
          continue;
        }
        const sameBytes = out.png && (out.png === imp.sha256 || aliasFor(out.key) === imp.sha256);
        if (sameBytes || (out.key && out.key === imp.key)) {
          rows.push({ rel, status: "unchanged", reasons: [], next: { ...imp, commit: latest, key: out.key || imp.key } });
          continue;
        }
        const { entry: next } = await importEntry(ctx, dep, src, latest, rel, out);
        if (next.sha256 === imp.sha256) {
          rows.push({ rel, status: "unchanged", reasons: [], next });
          continue;
        }
        const reasons = reviewReasons(imp, next, rules);
        rows.push({ rel, status: reasons.length > 0 ? "review" : "content", reasons, next });
      }
      for (const rel of selectOutputs(pub, dep.imports)) {
        if ((entry.imports || {})[rel]) continue;
        const { entry: next } = await importEntry(ctx, dep, src, latest, rel, outputs[rel]);
        rows.push({ rel, status: "added", reasons: [], next });
      }
      rows.sort((a, b) => (a.rel < b.rel ? -1 : 1));
      report.push({ name: dep.name, locked: entry.resolved, latest, rows });
    }
  } finally {
    await ctx.close();
  }
  return report;
}

/**
 * Apply a planned upgrade: unchanged, content and added imports move to the
 * latest commit; review and breaking ones stay on their commit with the
 * proposed change stored as `pending` until accepted.
 */
export function applyUpgrade(lock, report) {
  for (const dep of report) {
    const entry = lock.dependencies[dep.name];
    for (const row of dep.rows) {
      const cur = entry.imports[row.rel];
      if (row.status === "unchanged" || row.status === "content" || row.status === "added") {
        const next = { ...row.next };
        // A reviewed stamp only survives while the shape it approved stands.
        if (cur && cur.reviewed && row.status === "unchanged") next.reviewed = cur.reviewed;
        delete next.pending;
        entry.imports[row.rel] = next;
      } else {
        cur.pending = row.status === "breaking"
          ? { removed: true, commit: dep.latest, reasons: row.reasons }
          : { ...stripPending(row.next), reasons: row.reasons };
      }
    }
    entry.resolved = dep.latest;
  }
}

function stripPending(e) {
  const { pending, reviewed, ...rest } = e;
  return rest;
}

/** Every held import: { dep, rel, current, pending }. */
export function pendingImports(lock) {
  const out = [];
  for (const [name, entry] of Object.entries(lock.dependencies || {})) {
    for (const [rel, imp] of Object.entries(entry.imports || {})) {
      if (imp.pending) out.push({ dep: name, rel, current: imp, pending: imp.pending });
    }
  }
  return out;
}

/** Does `dep:path` (globs allowed, dep alone means all of it) select this import? */
export function selectorMatches(selector, dep, rel) {
  const [d, ...rest] = selector.replace(/^oa:/, "").split(":");
  const p = rest.join(":");
  if (d !== dep && !globToRegExp(d).test(dep)) return false;
  if (!p) return true;
  return globToRegExp(p).test(rel) || globToRegExp(p).test(rel.replace(/^exports\//, ""));
}

/**
 * Accept held imports: a held change replaces the import and is stamped
 * reviewed; a held removal drops the import.
 * @param {string[]|true} selectors - true accepts every held import
 * @param {string} today - local date YYYY-MM-DD
 * @returns {object[]} accepted { dep, rel, removed }
 */
export function acceptPending(lock, selectors, today) {
  const accepted = [];
  for (const p of pendingImports(lock)) {
    if (selectors !== true && !selectors.some((s) => selectorMatches(s, p.dep, p.rel))) continue;
    const imports = lock.dependencies[p.dep].imports;
    if (p.pending.removed) {
      delete imports[p.rel];
      accepted.push({ dep: p.dep, rel: p.rel, removed: true });
    } else {
      const { reasons, ...next } = p.pending;
      imports[p.rel] = { ...next, reviewed: today };
      accepted.push({ dep: p.dep, rel: p.rel, removed: false });
    }
  }
  return accepted;
}

/** Local calendar date, never UTC. */
export function localDate(d = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// ── checks ──────────────────────────────────────────────────────────────────

/**
 * Problems with the dependency section of a lock, for `check`. Verifies the
 * lock covers assets.json, every materialized import matches its locked
 * hash, and the hash each render recorded for an import file is the locked
 * one (so committed renders were made from the locked imports).
 * @returns {{ path: string, reasons: string[] }[]}
 */
export function checkDeps(projectDir, manifest, lock) {
  const problems = [];
  let deps;
  try {
    deps = depsOf(manifest);
  } catch (err) {
    return [{ path: "assets.json", reasons: [err.message] }];
  }
  const locked = lock.dependencies || {};
  for (const dep of deps) {
    const entry = locked[dep.name];
    if (!entry) {
      problems.push({ path: `dependencies.${dep.name}`, reasons: ["not in assets.lock: run `open-assets install`"] });
      continue;
    }
    if (entry.git !== dep.git || entry.ref !== dep.ref || entry.spec !== dep.spec || (entry.path || "") !== dep.path) {
      problems.push({ path: `dependencies.${dep.name}`, reasons: ["assets.json changed since assets.lock was written: run `open-assets install`"] });
    }
    for (const [rel, imp] of Object.entries(entry.imports || {})) {
      const abs = importPath(projectDir, manifest, dep.name, rel);
      const relPath = relative(projectDir, abs).split(sep).join("/");
      const reasons = [];
      if (existsSync(abs) && sha256(readFileSync(abs)) !== imp.sha256) reasons.push("file differs from assets.lock: run `open-assets install`");
      const recorded = (lock.files || {})[relPath];
      if (recorded && recorded !== imp.sha256) reasons.push("outputs were rendered from a different version of this import: run `open-assets render`");
      if (reasons.length) problems.push({ path: relPath, reasons });
    }
  }
  for (const name of Object.keys(locked)) {
    if (!deps.some((d) => d.name === name)) problems.push({ path: `dependencies.${name}`, reasons: ["in assets.lock but not assets.json: run `open-assets install`"] });
  }
  return problems;
}

/**
 * Outputs of this project that use an import, from the lock's recorded
 * template dependencies and per-locale files.
 */
export function affectedOutputs(projectDir, manifest, lock, importAbs) {
  const rel = relative(projectDir, importAbs).split(sep).join("/");
  const srcByTemplate = new Map();
  for (const col of manifest.collections || []) {
    for (const t of col.templates || []) srcByTemplate.set(`${col.id}\0${t.name}`, t.src.replace(/^\.\//, ""));
  }
  const out = [];
  for (const [path, o] of Object.entries(lock.outputs || {})) {
    const src = srcByTemplate.get(`${o.collection}\0${o.template}`);
    const deps = (lock.templates || {})[src] || [];
    if (deps.includes(rel) || (o.locale && deps.some((d) => sameButLocale(d, rel, o.locale)))) out.push(path);
  }
  return out.sort();
}

/**
 * A template references the source-language file and swaps one path segment
 * for the locale at render time, so `screenshots/de/01.png` is used by the de
 * output of a template that references `screenshots/en/01.png`.
 */
function sameButLocale(dep, rel, locale) {
  const a = dep.split("/");
  const b = rel.split("/");
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    if (b[i] !== locale && b[i] !== locale.split("-")[0]) return false;
    diff++;
  }
  return diff === 1;
}
