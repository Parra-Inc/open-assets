import { execFileSync } from "child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from "fs";
import { join, dirname } from "path";
import { tmpdir } from "os";
import { pathToFileURL } from "url";
import { deflateSync, crc32 } from "zlib";
import { createHash } from "crypto";

/** A solid-colour PNG, RGB or RGBA, for import fixtures. */
export function makePng(width, height, rgba = [255, 0, 0, 255], { alpha = false } = {}) {
  const channels = alpha ? 4 : 3;
  const row = Buffer.alloc(1 + width * channels);
  for (let x = 0; x < width; x++) {
    for (let c = 0; c < channels; c++) row[1 + x * channels + c] = rgba[c];
  }
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = alpha ? 6 : 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export function sha(buf) {
  return `sha256:${createHash("sha256").update(buf).digest("hex")}`;
}

const GIT_ENV = { ...process.env, PATH: `${process.env.PATH}:/opt/homebrew/bin:/usr/local/bin`, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };

function git(dir, args) {
  return execFileSync("git", ["-C", dir, ...args], { env: GIT_ENV, stdio: ["ignore", "pipe", "pipe"] }).toString().trim();
}

/**
 * A publisher repo on disk, reachable as a file:// URL. `publish` writes
 * exports plus an assets.lock that records them (as open-assets render
 * would) and commits.
 */
export function createPublisher({ sub = "" } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "oa-pub-"));
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["config", "uploadpack.allowFilter", "true"]);
  git(dir, ["config", "uploadpack.allowAnySHA1InWant", "true"]);
  const root = join(dir, sub);
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "assets.json"), JSON.stringify({ name: "Pub", collections: [] }, null, 2));

  const write = (rel, content) => {
    const p = join(dir, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, content);
  };

  return {
    dir,
    url: pathToFileURL(dir).href,
    git: (args) => git(dir, args),
    write,
    /**
     * @param {Record<string, Buffer|{png: Buffer, locale?: string}>} files - output path → bytes
     * @param {{ commitExports?: boolean, message?: string }} [opts]
     * @returns {string} commit sha
     */
    publish(files, { commitExports = true, message = "publish" } = {}) {
      const outputs = {};
      for (const [rel, v] of Object.entries(files)) {
        const png = Buffer.isBuffer(v) ? v : v.png;
        const locale = Buffer.isBuffer(v) ? undefined : v.locale;
        const full = sub ? `${sub}/${rel}` : rel;
        if (commitExports) write(full, png);
        outputs[rel] = { collection: "c", template: "t", key: sha(Buffer.concat([Buffer.from(rel), png])), png: sha(png), renderer: 1, ...(locale ? { locale } : {}) };
      }
      write(sub ? `${sub}/assets.lock` : "assets.lock", JSON.stringify({ lockfileVersion: 2, renderer: 1, tool: "test", fingerprint: null, files: {}, templates: {}, strings: {}, outputs }, null, 2));
      git(dir, ["add", "-A"]);
      git(dir, ["commit", "-q", "-m", message, "--allow-empty"]);
      return git(dir, ["rev-parse", "HEAD"]);
    },
    commitAll(message = "change") {
      git(dir, ["add", "-A"]);
      git(dir, ["commit", "-q", "-m", message]);
      return git(dir, ["rev-parse", "HEAD"]);
    },
    head: () => git(dir, ["rev-parse", "HEAD"]),
    read: (rel) => readFileSync(join(dir, rel)),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}
