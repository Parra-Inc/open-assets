import { existsSync, readFileSync, writeFileSync, mkdirSync, copyFileSync, readdirSync } from "fs";
import { resolve, join, dirname, basename } from "path";
import { fileURLToPath } from "url";
import { ASSET_TYPES } from "./init.mjs";

const GALLERY_DIR = fileURLToPath(new URL("../templates/", import.meta.url));
const SCHEMA_URL = "https://unpkg.com/@open-assets/open-assets/schema/assets.schema.json";

/** Short names for gallery collections (templates/assets.json ids). */
const GALLERY_ALIASES = {
  og: "og-image",
  twitter: "twitter-card",
  ipad: "ipad-screenshots",
  mac: "mac-screenshots",
};

function galleryManifest() {
  const p = join(GALLERY_DIR, "assets.json");
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf-8")) : { collections: [] };
}

/**
 * Every template `new` can scaffold: the `init` presets and the gallery
 * collections from open-assets.dev/templates.
 * @returns {{ name: string, label: string, source: "preset" | "gallery" }[]}
 */
export function listNewTemplates() {
  const out = Object.entries(ASSET_TYPES).map(([name, t]) => ({ name, label: t.label, source: "preset" }));
  const aliasOf = Object.fromEntries(Object.entries(GALLERY_ALIASES).map(([a, id]) => [id, a]));
  for (const col of galleryManifest().collections) {
    out.push({ name: aliasOf[col.id] || col.id, label: col.label, source: "gallery" });
  }
  return out;
}

/**
 * Scaffold a template into a project: write its files and append its
 * collection to assets.json (created when missing). Never overwrites a file
 * or reuses a collection id.
 *
 * @param {string} projectDir
 * @param {string} name - a name from listNewTemplates()
 * @param {{ config?: string, id?: string, platforms?: string[] }} [opts]
 * @returns {{ collection: object, created: string[] }}
 */
export function scaffoldTemplate(projectDir, name, opts = {}) {
  const configName = opts.config || "assets.json";
  const configPath = resolve(projectDir, configName);
  const manifest = existsSync(configPath)
    ? JSON.parse(readFileSync(configPath, "utf-8"))
    : { $schema: SCHEMA_URL, version: 1, name: basename(resolve(projectDir)), publicDir: "public", command: "npx open-assets render", collections: [] };
  manifest.collections ??= [];

  const files = []; // [relPath, write(absPath)]
  let collection;

  if (ASSET_TYPES[name]) {
    const preset = ASSET_TYPES[name];
    collection = preset.collection(opts.platforms && opts.platforms.length > 0 ? opts.platforms : ["ios"]);
    const appName = manifest.name || basename(resolve(projectDir));
    for (const [rel, fn] of Object.entries(preset.files)) {
      files.push([rel, (abs) => writeFileSync(abs, fn(appName))]);
    }
  } else {
    const id = GALLERY_ALIASES[name] || name;
    const source = galleryManifest().collections.find((c) => c.id === id);
    if (!source) {
      const names = listNewTemplates().map((t) => t.name).join(", ");
      throw new Error(`Unknown template "${name}". Available: ${names}`);
    }
    collection = structuredClone(source);
    const dirs = new Set();
    for (const t of collection.templates) {
      files.push([t.src, (abs) => copyFileSync(join(GALLERY_DIR, t.src), abs)]);
      dirs.add(dirname(t.src));
    }
    // Gallery templates share assets/styles.css; a project that already has
    // one keeps it.
    const shared = "assets/styles.css";
    if (existsSync(join(GALLERY_DIR, shared)) && !existsSync(resolve(projectDir, shared))) {
      files.push([shared, (abs) => copyFileSync(join(GALLERY_DIR, shared), abs)]);
    }
    // Images and other files that sit beside the templates.
    for (const d of dirs) {
      for (const f of readdirSync(join(GALLERY_DIR, d))) {
        const rel = `${d}/${f}`;
        if (!files.some(([r]) => r === rel)) files.push([rel, (abs) => copyFileSync(join(GALLERY_DIR, rel), abs)]);
      }
    }
  }

  if (opts.id) collection.id = opts.id;
  if (manifest.collections.some((c) => c.id === collection.id)) {
    throw new Error(`${configName} already has a collection "${collection.id}". Pass --id <new-id> to add another copy.`);
  }
  const clashes = files.map(([rel]) => rel).filter((rel) => existsSync(resolve(projectDir, rel)));
  if (clashes.length > 0) {
    throw new Error(`Would overwrite existing file(s): ${clashes.join(", ")}`);
  }

  const created = [];
  for (const [rel, write] of files) {
    const abs = resolve(projectDir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    write(abs);
    created.push(rel);
  }
  manifest.collections.push(collection);
  writeFileSync(configPath, JSON.stringify(manifest, null, 2) + "\n");
  return { collection, created };
}
