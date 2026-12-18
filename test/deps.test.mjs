import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync, renameSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import {
  globToRegExp,
  fingerprint,
  reviewReasons,
  installDeps,
  planUpgrade,
  applyUpgrade,
  acceptPending,
  pendingImports,
  checkDeps,
  selectorMatches,
  gitUrl,
  objectPath,
  affectedOutputs,
} from "../lib/deps.mjs";
import { emptyLock, serializeLock, loadLock, saveLock } from "../lib/cache.mjs";
import { runUpgrade } from "../lib/deps-cli.mjs";
import { renderAssets } from "../lib/render.mjs";
import { createPublisher, makePng, sha } from "./helpers/git-publisher.mjs";
import { createTmpProject } from "./helpers/tmp-project.mjs";

let cacheDir;
beforeEach(() => {
  cacheDir = mkdtempSync(join(tmpdir(), "oa-cache-"));
  process.env.OPEN_ASSETS_CACHE_DIR = cacheDir;
});
afterEach(() => {
  rmSync(cacheDir, { recursive: true, force: true });
  delete process.env.OPEN_ASSETS_CACHE_DIR;
});

const RED = makePng(8, 8, [255, 0, 0]);
const BLUE = makePng(8, 8, [0, 0, 255]);
const WIDE = makePng(16, 8, [255, 0, 0]);

function consumer(pub, imports = ["exports/icon/*.png"], extra = {}) {
  const manifest = { name: "Ads", collections: [], dependencies: { pub: { git: pub.url, imports, ...extra } } };
  return { ...createTmpProject(manifest), manifest };
}

describe("helpers", () => {
  test("globs: ** spans folders, * stays in one", () => {
    expect(globToRegExp("exports/**").test("exports/a/b/c.png")).toBe(true);
    expect(globToRegExp("exports/*.png").test("exports/a/b.png")).toBe(false);
    expect(globToRegExp("exports/**/01.png").test("exports/01.png")).toBe(true);
    expect(globToRegExp("exports/shots/*/01.png").test("exports/shots/de/01.png")).toBe(true);
  });

  test("github shorthand becomes an https URL", () => {
    expect(gitUrl("github:Parra-Inc/tax-days")).toBe("https://github.com/Parra-Inc/tax-days.git");
    expect(gitUrl("git@github.com:a/b.git")).toBe("git@github.com:a/b.git");
  });

  test("fingerprint reads png size, alpha and jpeg size", () => {
    expect(fingerprint(RED)).toMatchObject({ width: 8, height: 8, format: "png", alpha: false });
    expect(fingerprint(makePng(3, 5, [0, 0, 0, 0], { alpha: true }))).toMatchObject({ width: 3, height: 5, alpha: true });
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x20, 0x00, 0x40, 0x03, 0, 0, 0, 0, 0, 0]);
    expect(fingerprint(jpeg)).toMatchObject({ format: "jpeg", width: 64, height: 32 });
  });

  test("review reasons: same shape is content, anything else is held", () => {
    const a = { width: 8, height: 8, format: "png", alpha: false, bytes: 100 };
    expect(reviewReasons(a, { ...a, bytes: 120 })).toEqual([]);
    expect(reviewReasons(a, { ...a, width: 16 })[0]).toMatch(/8×8 → 16×8, aspect ratio changed/);
    expect(reviewReasons(a, { ...a, alpha: true })).toEqual(["transparency added"]);
    expect(reviewReasons(a, { ...a, bytes: 400 })[0]).toMatch(/file size/);
    expect(reviewReasons(a, { ...a, bytes: 400 }, { bytesChange: false })).toEqual([]);
  });

  test("selectors accept dep alone, a path, or a glob", () => {
    expect(selectorMatches("pub", "pub", "exports/icon/a.png")).toBe(true);
    expect(selectorMatches("pub:icon/a.png", "pub", "exports/icon/a.png")).toBe(true);
    expect(selectorMatches("pub:exports/icon/*", "pub", "exports/icon/a.png")).toBe(true);
    expect(selectorMatches("other", "pub", "exports/icon/a.png")).toBe(false);
  });
});

describe("lockfile", () => {
  test("stays v2 without dependencies and becomes v3 with them", () => {
    const lock = emptyLock("1.0.0");
    expect(JSON.parse(serializeLock(lock)).lockfileVersion).toBe(2);
    expect(JSON.parse(serializeLock(lock)).dependencies).toBeUndefined();
    lock.dependencies = { pub: { git: "x", ref: "main", resolved: "a", imports: {} } };
    const out = JSON.parse(serializeLock(lock));
    expect(out.lockfileVersion).toBe(3);
    expect(out.dependencies.pub.git).toBe("x");
  });

  test("reads v3 as current and refuses v4", () => {
    const { dir, cleanup } = createTmpProject({ name: "x", collections: [] });
    try {
      writeFileSync(join(dir, "assets.lock"), JSON.stringify({ lockfileVersion: 3, outputs: {}, dependencies: { a: { imports: {} } } }));
      const { lock, from } = loadLock(dir, "1");
      expect(from).toBeNull();
      expect(lock.dependencies.a).toBeDefined();
      writeFileSync(join(dir, "assets.lock"), JSON.stringify({ lockfileVersion: 4, outputs: {} }));
      expect(() => loadLock(dir, "1")).toThrow(/reads up to v3/);
    } finally {
      cleanup();
    }
  });
});

describe("install", () => {
  test("restores committed exports, records fingerprints, and needs no network the second time", async () => {
    const pub = createPublisher();
    const sha1 = pub.publish({ "exports/icon/64.png": RED, "exports/banner/1280.png": BLUE });
    const c = consumer(pub);
    try {
      const lock = emptyLock("t");
      const stats = await installDeps(c.dir, c.manifest, lock);
      expect(stats.fetched).toBe(1);
      const entry = lock.dependencies.pub;
      expect(entry.resolved).toBe(sha1);
      expect(Object.keys(entry.imports)).toEqual(["exports/icon/64.png"]);
      expect(entry.imports["exports/icon/64.png"]).toMatchObject({ commit: sha1, sha256: sha(RED), width: 8, height: 8, format: "png", alpha: false });
      const file = join(c.dir, "imports/pub/icon/64.png");
      expect(readFileSync(file).equals(RED)).toBe(true);
      saveLock(c.dir, lock);

      // The publisher disappears; a fresh install from the lock still works.
      renameSync(pub.dir, pub.dir + "-gone");
      rmSync(join(c.dir, "imports"), { recursive: true });
      const again = loadLock(c.dir, "t").lock;
      const s2 = await installDeps(c.dir, c.manifest, again);
      expect(s2).toMatchObject({ fetched: 0, rendered: 0, changed: false, materialized: 1 });
      expect(readFileSync(file).equals(RED)).toBe(true);

      // With neither cache nor repo, it fails naming the problem.
      expect(existsSync(objectPath(sha(RED)))).toBe(true);
      rmSync(cacheDir, { recursive: true, force: true });
      await expect(installDeps(c.dir, c.manifest, again)).rejects.toThrow(/Cannot reach|no longer/);
      renameSync(pub.dir + "-gone", pub.dir);
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });

  test("a subfolder publisher, and imports removed from the globs are pruned", async () => {
    const pub = createPublisher({ sub: "marketing" });
    pub.publish({ "exports/icon/64.png": RED, "exports/icon/32.png": BLUE });
    const c = consumer(pub, ["exports/icon/*.png"], { path: "marketing" });
    try {
      const lock = emptyLock("t");
      await installDeps(c.dir, c.manifest, lock);
      expect(existsSync(join(c.dir, "imports/pub/icon/32.png"))).toBe(true);
      c.manifest.dependencies.pub.imports = ["exports/icon/64.png"];
      await installDeps(c.dir, c.manifest, lock);
      expect(Object.keys(lock.dependencies.pub.imports)).toEqual(["exports/icon/64.png"]);
      expect(existsSync(join(c.dir, "imports/pub/icon/32.png"))).toBe(false);
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });

  test("an import list that matches nothing is an error that says how to list outputs", async () => {
    const pub = createPublisher();
    pub.publish({ "exports/icon/64.png": RED });
    const c = consumer(pub, ["exports/nope/*.png"]);
    try {
      await expect(installDeps(c.dir, c.manifest, emptyLock("t"))).rejects.toThrow(/open-assets imports pub/);
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });
});

describe("upgrade", () => {
  test("pixel changes apply, shape changes and removals are held until accepted", async () => {
    const pub = createPublisher();
    const first = pub.publish({ "exports/icon/64.png": RED, "exports/shot/01.png": RED, "exports/shot/02.png": RED });
    const c = consumer(pub, ["exports/**"]);
    try {
      const lock = emptyLock("t");
      await installDeps(c.dir, c.manifest, lock);

      const second = pub.publish({ "exports/icon/64.png": BLUE, "exports/shot/01.png": WIDE, "exports/shot/03.png": RED });
      const report = await planUpgrade(c.dir, c.manifest, lock);
      const status = Object.fromEntries(report[0].rows.map((r) => [r.rel, r.status]));
      expect(status).toEqual({
        "exports/icon/64.png": "content",
        "exports/shot/01.png": "review",
        "exports/shot/02.png": "breaking",
        "exports/shot/03.png": "added",
      });
      expect(report[0].latest).toBe(second);

      applyUpgrade(lock, report);
      const imps = lock.dependencies.pub.imports;
      expect(imps["exports/icon/64.png"]).toMatchObject({ commit: second, sha256: sha(BLUE) });
      expect(imps["exports/shot/01.png"]).toMatchObject({ commit: first, sha256: sha(RED) });
      expect(imps["exports/shot/01.png"].pending).toMatchObject({ commit: second, width: 16, reasons: [expect.stringMatching(/8×8 → 16×8/)] });
      expect(imps["exports/shot/02.png"].pending).toMatchObject({ removed: true });
      expect(pendingImports(lock)).toHaveLength(2);

      // Affected outputs follow the lock's recorded template dependencies.
      const manifest = { ...c.manifest, collections: [{ id: "ads", templates: [{ name: "sq", src: "assets/sq.html" }] }] };
      lock.templates = { "assets/sq.html": ["imports/pub/shot/01.png"] };
      lock.outputs = { "exports/ads/sq.png": { collection: "ads", template: "sq" } };
      expect(affectedOutputs(c.dir, manifest, lock, join(c.dir, "imports/pub/shot/01.png"))).toEqual(["exports/ads/sq.png"]);

      const accepted = acceptPending(lock, ["pub:shot/01.png"], "2026-12-17");
      expect(accepted).toEqual([{ dep: "pub", rel: "exports/shot/01.png", removed: false }]);
      expect(imps["exports/shot/01.png"]).toMatchObject({ commit: second, width: 16, reviewed: "2026-12-17" });
      expect(imps["exports/shot/01.png"].pending).toBeUndefined();

      acceptPending(lock, true, "2026-12-17");
      expect(imps["exports/shot/02.png"]).toBeUndefined();
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });

  test("runUpgrade writes the lock and the imports, and --accept works offline", async () => {
    const pub = createPublisher();
    pub.publish({ "exports/icon/64.png": RED });
    const c = consumer(pub);
    try {
      const lock = emptyLock("t");
      await installDeps(c.dir, c.manifest, lock);
      saveLock(c.dir, lock);
      pub.publish({ "exports/icon/64.png": WIDE });

      const r = await runUpgrade(c.dir, c.manifest, "t", {});
      expect(r.held).toHaveLength(1);
      expect(readFileSync(join(c.dir, "imports/pub/icon/64.png")).equals(RED)).toBe(true);

      renameSync(pub.dir, pub.dir + "-gone");
      const a = await runUpgrade(c.dir, c.manifest, "t", { acceptOnly: true, accept: ["pub"] });
      expect(a.accepted).toHaveLength(1);
      expect(readFileSync(join(c.dir, "imports/pub/icon/64.png")).equals(WIDE)).toBe(true);
      expect(loadLock(c.dir, "t").lock.dependencies.pub.imports["exports/icon/64.png"].reviewed).toBeDefined();
      renameSync(pub.dir + "-gone", pub.dir);
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });

  test("an unchanged repo reports everything unchanged without fetching files", async () => {
    const pub = createPublisher();
    pub.publish({ "exports/icon/64.png": RED });
    const c = consumer(pub);
    try {
      const lock = emptyLock("t");
      await installDeps(c.dir, c.manifest, lock);
      pub.write("README.md", "docs only");
      pub.commitAll();
      const report = await planUpgrade(c.dir, c.manifest, lock);
      expect(report[0].rows.map((r) => r.status)).toEqual(["unchanged"]);
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });
});

describe("check", () => {
  test("flags edited imports, stale renders and config drift", async () => {
    const pub = createPublisher();
    pub.publish({ "exports/icon/64.png": RED });
    const c = consumer(pub);
    try {
      const lock = emptyLock("t");
      await installDeps(c.dir, c.manifest, lock);
      expect(checkDeps(c.dir, c.manifest, lock)).toEqual([]);

      writeFileSync(join(c.dir, "imports/pub/icon/64.png"), BLUE);
      lock.files = { "imports/pub/icon/64.png": sha(BLUE) };
      const problems = checkDeps(c.dir, c.manifest, lock);
      expect(problems[0].reasons.join(" ")).toMatch(/differs from assets.lock.*different version/);

      c.manifest.dependencies.pub.ref = "v2";
      expect(checkDeps(c.dir, c.manifest, lock).map((p) => p.path)).toContain("dependencies.pub");
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });
});

describe("render on miss", () => {
  // A fake renderer stands in for Chromium: it returns a PNG of the
  // requested size, so the publisher's plan and keys are real.
  const fake = {
    renderVariants: async (_dir, _src, _w, _h, variants) => variants.map((v) => makePng(v.width, v.height, [0, 128, 0])),
    runXcodeOutput: async () => "",
    closeBrowser: async () => {},
  };

  test("a gitignored export is rendered from the publisher's source at the locked commit", async () => {
    const pub = createPublisher();
    const manifest = {
      name: "Pub",
      collections: [{ id: "icon", sourceSize: { width: 64, height: 64 }, templates: [{ name: "icon", src: "assets/icon.html" }], export: [{ name: "32", size: { width: 32, height: 32 } }] }],
    };
    pub.write("assets.json", JSON.stringify(manifest, null, 2));
    pub.write("assets/icon.html", "<html><body style='background:green'></body></html>");
    pub.write(".gitignore", "exports/\n");
    const prev = process.cwd();
    process.chdir(pub.dir);
    try {
      const r = await renderAssets(pub.dir, manifest, { output: join(pub.dir, "exports") }, { ...fake, persistStatCache: false });
      expect(r.error).toBeUndefined();
    } finally {
      process.chdir(prev);
    }
    const commit = pub.commitAll("render");
    expect(pub.git(["ls-files"])).not.toMatch(/exports\//);

    const c = consumer(pub, ["exports/icon/32.png"]);
    const logs = [];
    try {
      const lock = emptyLock("t");
      const stats = await installDeps(c.dir, c.manifest, lock, { renderer: fake, log: (m) => logs.push(m) });
      expect(stats.rendered).toBe(1);
      expect(logs.join("\n")).toMatch(/rendering exports\/icon\/32.png from its source/);
      expect(lock.dependencies.pub.imports["exports/icon/32.png"]).toMatchObject({ commit, width: 32, height: 32 });
      expect(existsSync(join(c.dir, "imports/pub/icon/32.png"))).toBe(true);

      // Cached by hash: the next install renders nothing.
      const s2 = await installDeps(c.dir, c.manifest, lock, { renderer: fake });
      expect(s2.rendered).toBe(0);
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });
});
