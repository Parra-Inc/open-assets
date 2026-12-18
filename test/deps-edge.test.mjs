import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync, mkdirSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { execFileSync } from "child_process";
import { checkDeps, installDeps, planUpgrade, applyUpgrade, acceptPending, depsOf, matchesAny, objectPath, reviewRulesOf } from "../lib/deps.mjs";
import { emptyLock, saveLock, loadLock } from "../lib/cache.mjs";
import { runUpgrade, runInstall } from "../lib/deps-cli.mjs";
import { checkAssets } from "../lib/check.mjs";
import { buildReview } from "../lib/review.mjs";
import { createPublisher, makePng, sha } from "./helpers/git-publisher.mjs";
import { createTmpProject } from "./helpers/tmp-project.mjs";
import { runCli } from "./helpers/run-cli.mjs";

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
const GREEN = makePng(8, 8, [0, 255, 0]);
const TALL = makePng(8, 16, [255, 0, 0]);

function project(pub, imports = ["exports/**"], extra = {}, rest = {}) {
  const manifest = { name: "Ads", collections: [], dependencies: { pub: { git: pub.url, imports, ...extra } }, ...rest };
  return { ...createTmpProject(manifest), manifest };
}

const cli = (dir, args) => runCli(args, { cwd: dir, env: { OPEN_ASSETS_CACHE_DIR: cacheDir }, timeout: 30000 });

describe("config validation", () => {
  test("rejects bad names, missing git and empty imports", () => {
    expect(() => depsOf({ dependencies: { "a b": { git: "x", imports: ["*"] } } })).toThrow(/may only use/);
    expect(() => depsOf({ dependencies: { a: { imports: ["*"] } } })).toThrow(/needs a "git"/);
    expect(() => depsOf({ dependencies: { a: { git: "x" } } })).toThrow(/needs an "imports"/);
    expect(depsOf({ dependencies: { a: { git: "x", imports: ["*"], path: "./marketing/" } } })[0]).toMatchObject({ ref: "main", path: "marketing" });
  });

  test("glob edge cases", () => {
    expect(matchesAny("exports/a.b.png", ["exports/a.b.png"])).toBe(true);
    expect(matchesAny("exports/aXb.png", ["exports/a.b.png"])).toBe(false);
    expect(matchesAny("exports/x/01.png", ["exports/?/0?.png"])).toBe(true);
    expect(matchesAny("other/x.png", ["exports/**"])).toBe(false);
  });

  test("review rules merge with defaults", () => {
    expect(reviewRulesOf({ review: { alpha: false } })).toEqual({ dimensions: true, format: true, alpha: false, bytesChange: 0.5 });
  });
});

describe("import paths", () => {
  test("outputs outside the publisher folder stay inside the dependency folder", async () => {
    const { importPath } = await import("../lib/deps.mjs");
    const m = { importsDir: "imports" };
    const at = (...parts) => join("/p", "imports", "td", ...parts);
    expect(importPath("/p", m, "td", "../apps/ios/AppIcon.appiconset/AppIcon.png")).toBe(at("_up", "apps", "ios", "AppIcon.appiconset", "AppIcon.png"));
    expect(importPath("/p", m, "td", "../../../../etc/x.png")).toBe(at("_up", "_up", "_up", "_up", "etc", "x.png"));
    expect(importPath("/p", m, "td", "/abs/./x.png")).toBe(at("abs", "x.png"));
    expect(importPath("/p", m, "td", "exports/icon/1024.png")).toBe(at("icon", "1024.png"));
  });

  test("an Xcode icon output recorded as ../ is imported from the repo and restored safely", async () => {
    const pub = createPublisher({ sub: "assets" });
    pub.write("apps/ios/AppIcon.png", RED);
    pub.publish({ "exports/icon.png": BLUE });
    const lock = JSON.parse(pub.read("assets/assets.lock").toString());
    lock.outputs["../apps/ios/AppIcon.png"] = { collection: "c", template: "t", key: sha(Buffer.from("k")), png: sha(RED) };
    pub.write("assets/assets.lock", JSON.stringify(lock));
    pub.commitAll("xcode output");
    const c = project(pub, ["../apps/ios/*.png"], { path: "assets" });
    try {
      const l = emptyLock("t");
      await installDeps(c.dir, c.manifest, l);
      expect(readFileSync(join(c.dir, "imports/pub/_up/apps/ios/AppIcon.png")).equals(RED)).toBe(true);
      expect(existsSync(join(c.dir, "apps"))).toBe(false);
      expect(checkDeps(c.dir, c.manifest, l)).toEqual([]);
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });
});

describe("refs", () => {
  test("follows an annotated tag, a branch and a pinned sha", async () => {
    const pub = createPublisher();
    const first = pub.publish({ "exports/icon.png": RED });
    pub.git(["tag", "-a", "v1", "-m", "v1"]);
    pub.git(["branch", "stable"]);
    const second = pub.publish({ "exports/icon.png": BLUE });
    try {
      for (const [ref, want] of [["v1", first], ["stable", first], ["main", second], [first, first]]) {
        const c = project(pub, ["exports/icon.png"], { ref });
        const lock = emptyLock("t");
        await installDeps(c.dir, c.manifest, lock);
        expect([ref, lock.dependencies.pub.resolved]).toEqual([ref, want]);
        c.cleanup();
      }
    } finally {
      pub.cleanup();
    }
  });

  test("an unknown ref is a clear error", async () => {
    const pub = createPublisher();
    pub.publish({ "exports/icon.png": RED });
    const c = project(pub, ["exports/icon.png"], { ref: "nope" });
    try {
      await expect(installDeps(c.dir, c.manifest, emptyLock("t"))).rejects.toThrow(/Ref "nope" not found/);
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });

  test("changing the ref in assets.json re-resolves on install", async () => {
    const pub = createPublisher();
    const first = pub.publish({ "exports/icon.png": RED });
    pub.git(["tag", "v1"]);
    const second = pub.publish({ "exports/icon.png": BLUE });
    const c = project(pub, ["exports/icon.png"], { ref: "v1" });
    try {
      const lock = emptyLock("t");
      await installDeps(c.dir, c.manifest, lock);
      expect(lock.dependencies.pub.resolved).toBe(first);
      c.manifest.dependencies.pub.ref = "main";
      await installDeps(c.dir, c.manifest, lock);
      expect(lock.dependencies.pub.resolved).toBe(second);
      expect(readFileSync(join(c.dir, "imports/pub/icon.png")).equals(BLUE)).toBe(true);
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });
});

describe("install details", () => {
  test("a held import keeps its old commit and restores from it on a cold cache", async () => {
    const pub = createPublisher();
    const first = pub.publish({ "exports/icon.png": RED, "exports/other.png": GREEN });
    const c = project(pub);
    try {
      const lock = emptyLock("t");
      await installDeps(c.dir, c.manifest, lock);
      pub.publish({ "exports/icon.png": TALL, "exports/other.png": BLUE });
      applyUpgrade(lock, await planUpgrade(c.dir, c.manifest, lock));
      expect(lock.dependencies.pub.imports["exports/icon.png"].commit).toBe(first);

      rmSync(cacheDir, { recursive: true, force: true });
      rmSync(join(c.dir, "imports"), { recursive: true });
      await installDeps(c.dir, c.manifest, lock);
      expect(readFileSync(join(c.dir, "imports/pub/icon.png")).equals(RED)).toBe(true);
      expect(readFileSync(join(c.dir, "imports/pub/other.png")).equals(BLUE)).toBe(true);
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });

  test("a removed dependency is dropped from the lock and its files pruned", async () => {
    const pub = createPublisher();
    pub.publish({ "exports/icon.png": RED });
    const c = project(pub);
    try {
      const lock = emptyLock("t");
      await installDeps(c.dir, c.manifest, lock);
      delete c.manifest.dependencies.pub;
      await installDeps(c.dir, c.manifest, lock);
      expect(lock.dependencies).toEqual({});
      expect(existsSync(join(c.dir, "imports/pub"))).toBe(false);
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });

  test("hand-edited import files are restored, stray files removed", async () => {
    const pub = createPublisher();
    pub.publish({ "exports/icon.png": RED });
    const c = project(pub);
    try {
      const lock = emptyLock("t");
      await installDeps(c.dir, c.manifest, lock);
      writeFileSync(join(c.dir, "imports/pub/icon.png"), BLUE);
      writeFileSync(join(c.dir, "imports/pub/stray.png"), BLUE);
      const s = await installDeps(c.dir, c.manifest, lock);
      expect(s.materialized).toBe(1);
      expect(readFileSync(join(c.dir, "imports/pub/icon.png")).equals(RED)).toBe(true);
      expect(existsSync(join(c.dir, "imports/pub/stray.png"))).toBe(false);
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });

  test("a custom importsDir is used", async () => {
    const pub = createPublisher();
    pub.publish({ "exports/icon.png": RED });
    const c = project(pub, ["exports/**"], {}, { importsDir: "vendor/assets" });
    try {
      await installDeps(c.dir, c.manifest, emptyLock("t"));
      expect(existsSync(join(c.dir, "vendor/assets/pub/icon.png"))).toBe(true);
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });

  test("adds the imports folder to .gitignore once, inside a git repo", async () => {
    const pub = createPublisher();
    pub.publish({ "exports/icon.png": RED });
    const c = project(pub);
    try {
      execFileSync("git", ["init", "-q", c.dir]);
      writeFileSync(join(c.dir, ".gitignore"), "node_modules/");
      const logs = [];
      const lock = emptyLock("t");
      await installDeps(c.dir, c.manifest, lock, { log: (m) => logs.push(m) });
      await installDeps(c.dir, c.manifest, lock);
      const gi = readFileSync(join(c.dir, ".gitignore"), "utf-8");
      expect(gi).toMatch(/^node_modules\/\n# open-assets imports/);
      expect(gi.match(/^imports\/$/gm)).toHaveLength(1);
      expect(logs).toContain("  Added imports/ to .gitignore");
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });

  test("does not touch .gitignore outside a git repo", async () => {
    const pub = createPublisher();
    pub.publish({ "exports/icon.png": RED });
    const c = project(pub);
    try {
      await installDeps(c.dir, c.manifest, emptyLock("t"));
      expect(existsSync(join(c.dir, ".gitignore"))).toBe(false);
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });

  test("a publisher without assets.lock, a wrong path, and a missing locked object are clear errors", async () => {
    const pub = createPublisher({ sub: "marketing" });
    pub.publish({ "exports/icon.png": RED });
    const wrong = project(pub);
    try {
      await expect(installDeps(wrong.dir, wrong.manifest, emptyLock("t"))).rejects.toThrow(/no assets.lock at assets.lock.*Is "path" right/);
    } finally {
      wrong.cleanup();
    }
    const c = project(pub, ["exports/**"], { path: "marketing" });
    try {
      const lock = emptyLock("t");
      await installDeps(c.dir, c.manifest, lock);
      lock.dependencies.pub.imports["exports/icon.png"].sha256 = sha(BLUE);
      rmSync(join(c.dir, "imports"), { recursive: true });
      await expect(installDeps(c.dir, c.manifest, lock)).rejects.toThrow(/hashes to .* but assets.lock records/);
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });

  const lfs = (() => {
    try {
      execFileSync("git", ["lfs", "version"], { env: { ...process.env, PATH: `${process.env.PATH}:/opt/homebrew/bin:/usr/local/bin` }, stdio: "ignore" });
      return test;
    } catch {
      return test.skip;
    }
  })();

  lfs("an export stored in Git LFS is fetched through LFS and cached by its oid", async () => {
    const pub = createPublisher();
    pub.git(["lfs", "install", "--local"]);
    pub.git(["lfs", "track", "*.png"]);
    pub.publish({ "exports/icon.png": RED });
    expect(pub.git(["show", "HEAD:exports/icon.png"])).toMatch(/^version https:\/\/git-lfs/);
    const c = project(pub);
    try {
      const lock = emptyLock("t");
      const s = await installDeps(c.dir, c.manifest, lock);
      expect(s.fetched).toBe(1);
      expect(readFileSync(join(c.dir, "imports/pub/icon.png")).equals(RED)).toBe(true);
      expect(lock.dependencies.pub.imports["exports/icon.png"].sha256).toBe(sha(RED));
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });

  test("a malformed LFS pointer is a clear error", async () => {
    const pub = createPublisher();
    pub.publish({ "exports/icon.png": RED });
    pub.write("exports/icon.png", "version https://git-lfs.github.com/spec/v1\nsize 12\n");
    pub.commitAll("bad pointer");
    const c = project(pub);
    try {
      await expect(installDeps(c.dir, c.manifest, emptyLock("t"))).rejects.toThrow(/Git LFS pointer without a sha256 oid and size/);
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });

  test("a committed export that does not match its lock, with no source to render, is an error", async () => {
    const pub = createPublisher();
    pub.publish({ "exports/icon.png": RED });
    pub.write("exports/icon.png", BLUE);
    pub.commitAll("stale export");
    const c = project(pub);
    const logs = [];
    try {
      await expect(installDeps(c.dir, c.manifest, emptyLock("t"), { log: (m) => logs.push(m) })).rejects.toThrow(/would not reproduce the publisher's render key \(No collections matched collection "c".*Ask the publisher to commit/);
      expect(logs.join("\n")).toMatch(/differs from its assets.lock \(stale export\)/);
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });

  test("an output with no png and no key cannot be imported", async () => {
    const pub = createPublisher();
    pub.write("assets.lock", JSON.stringify({ lockfileVersion: 2, outputs: { "exports/x.png": { collection: "c", template: "t", key: null, png: null } } }));
    pub.commitAll("bare lock");
    const c = project(pub);
    try {
      await expect(installDeps(c.dir, c.manifest, emptyLock("t"))).rejects.toThrow(/no render key/);
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });

  test("imports from two repos sit side by side, and the object cache is shared", async () => {
    const a = createPublisher();
    const b = createPublisher();
    a.publish({ "exports/icon.png": RED });
    b.publish({ "exports/icon.png": RED, "exports/logo.png": BLUE });
    const manifest = { name: "Ads", collections: [], dependencies: { a: { git: a.url, imports: ["exports/**"] }, b: { git: b.url, imports: ["exports/**"] } } };
    const c = createTmpProject(manifest);
    try {
      const s = await installDeps(c.dir, manifest, emptyLock("t"));
      expect(s.fetched).toBe(2); // b's icon is the same bytes as a's, a cache hit
      expect(readFileSync(join(c.dir, "imports/a/icon.png")).equals(RED)).toBe(true);
      expect(readFileSync(join(c.dir, "imports/b/logo.png")).equals(BLUE)).toBe(true);
    } finally {
      c.cleanup();
      a.cleanup();
      b.cleanup();
    }
  });
});

describe("upgrade details", () => {
  test("dry run writes nothing", async () => {
    const pub = createPublisher();
    pub.publish({ "exports/icon.png": RED });
    const c = project(pub);
    try {
      await runInstall(c.dir, c.manifest, "t");
      const before = readFileSync(join(c.dir, "assets.lock"), "utf-8");
      pub.publish({ "exports/icon.png": BLUE });
      const r = await runUpgrade(c.dir, c.manifest, "t", { dryRun: true });
      expect(r.report[0].rows[0].status).toBe("content");
      expect(readFileSync(join(c.dir, "assets.lock"), "utf-8")).toBe(before);
      expect(readFileSync(join(c.dir, "imports/pub/icon.png")).equals(RED)).toBe(true);
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });

  test("only named dependencies move, and an unknown name is an error", async () => {
    const a = createPublisher();
    const b = createPublisher();
    a.publish({ "exports/icon.png": RED });
    b.publish({ "exports/icon.png": RED });
    const manifest = { name: "Ads", collections: [], dependencies: { a: { git: a.url, imports: ["exports/**"] }, b: { git: b.url, imports: ["exports/**"] } } };
    const c = createTmpProject(manifest);
    try {
      await runInstall(c.dir, manifest, "t");
      a.publish({ "exports/icon.png": BLUE });
      const bSha = b.publish({ "exports/icon.png": BLUE });
      await runUpgrade(c.dir, manifest, "t", { only: ["a"] });
      const lock = loadLock(c.dir, "t").lock;
      expect(lock.dependencies.a.imports["exports/icon.png"].sha256).toBe(sha(BLUE));
      expect(lock.dependencies.b.resolved).not.toBe(bSha);
      await expect(runUpgrade(c.dir, manifest, "t", { only: ["zzz"] })).rejects.toThrow(/No dependency named "zzz"/);
    } finally {
      c.cleanup();
      a.cleanup();
      b.cleanup();
    }
  });

  test("format, alpha and size thresholds follow the review rules", async () => {
    const pub = createPublisher();
    pub.publish({ "exports/a.png": RED, "exports/b.png": RED });
    const c = project(pub);
    try {
      const lock = emptyLock("t");
      await installDeps(c.dir, c.manifest, lock);
      const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x08, 0x00, 0x08, 0x03, 0, 0, 0, 0, 0, 0, 0xff, 0xd9]);
      pub.publish({ "exports/a.png": makePng(8, 8, [1, 2, 3, 4], { alpha: true }), "exports/b.png": jpeg });
      let rows = (await planUpgrade(c.dir, c.manifest, lock))[0].rows;
      expect(rows.find((r) => r.rel === "exports/a.png").reasons).toContain("transparency added");
      expect(rows.find((r) => r.rel === "exports/b.png").reasons.join()).toMatch(/format png → jpeg/);

      const relaxed = { ...c.manifest, review: { alpha: false, format: false, bytesChange: false } };
      rows = (await planUpgrade(c.dir, relaxed, lock))[0].rows;
      expect(rows.map((r) => r.status)).toEqual(["content", "content"]);
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });

  test("a reviewed stamp survives unchanged upgrades and is dropped by a content change", async () => {
    const pub = createPublisher();
    pub.publish({ "exports/icon.png": RED });
    const c = project(pub);
    try {
      const lock = emptyLock("t");
      await installDeps(c.dir, c.manifest, lock);
      pub.publish({ "exports/icon.png": TALL });
      applyUpgrade(lock, await planUpgrade(c.dir, c.manifest, lock));
      acceptPending(lock, true, "2026-12-17");
      pub.write("README.md", "x");
      pub.commitAll();
      applyUpgrade(lock, await planUpgrade(c.dir, c.manifest, lock));
      expect(lock.dependencies.pub.imports["exports/icon.png"].reviewed).toBe("2026-12-17");
      pub.publish({ "exports/icon.png": makePng(8, 16, [0, 0, 255]) });
      applyUpgrade(lock, await planUpgrade(c.dir, c.manifest, lock));
      expect(lock.dependencies.pub.imports["exports/icon.png"].reviewed).toBeUndefined();
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });

  test("a held import whose upstream reverts goes back to unchanged", async () => {
    const pub = createPublisher();
    pub.publish({ "exports/icon.png": RED });
    const c = project(pub);
    try {
      const lock = emptyLock("t");
      await installDeps(c.dir, c.manifest, lock);
      pub.publish({ "exports/icon.png": TALL });
      applyUpgrade(lock, await planUpgrade(c.dir, c.manifest, lock));
      expect(lock.dependencies.pub.imports["exports/icon.png"].pending).toBeDefined();
      pub.publish({ "exports/icon.png": RED });
      applyUpgrade(lock, await planUpgrade(c.dir, c.manifest, lock));
      expect(lock.dependencies.pub.imports["exports/icon.png"].pending).toBeUndefined();
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });

  test("a removed locale is breaking and named", async () => {
    const pub = createPublisher();
    pub.publish({ "exports/shot/en/01.png": { png: RED, locale: "en" }, "exports/shot/de/01.png": { png: RED, locale: "de" } });
    const c = project(pub);
    try {
      const lock = emptyLock("t");
      await installDeps(c.dir, c.manifest, lock);
      expect(lock.dependencies.pub.imports["exports/shot/de/01.png"].locale).toBe("de");
      pub.git(["rm", "-q", "exports/shot/de/01.png"]);
      pub.publish({ "exports/shot/en/01.png": { png: RED, locale: "en" } });
      const rows = (await planUpgrade(c.dir, c.manifest, lock))[0].rows;
      expect(rows.find((r) => r.rel === "exports/shot/de/01.png")).toMatchObject({ status: "breaking", reasons: ["export or locale de removed upstream"] });
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });

  test("accepting a selector that matches nothing lists what is held", async () => {
    const pub = createPublisher();
    pub.publish({ "exports/icon.png": RED });
    const c = project(pub);
    try {
      await runInstall(c.dir, c.manifest, "t");
      pub.publish({ "exports/icon.png": TALL });
      await runUpgrade(c.dir, c.manifest, "t", {});
      await expect(runUpgrade(c.dir, c.manifest, "t", { acceptOnly: true, accept: ["pub:nope.png"] })).rejects.toThrow(/Held imports: pub:exports\/icon.png/);
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });

  test("upgrade before install installs first", async () => {
    const pub = createPublisher();
    pub.publish({ "exports/icon.png": RED });
    const c = project(pub);
    try {
      const r = await runUpgrade(c.dir, c.manifest, "t", {});
      expect(r.report[0].rows[0].status).toBe("unchanged");
      expect(existsSync(join(c.dir, "imports/pub/icon.png"))).toBe(true);
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });
});

describe("check integration", () => {
  test("checkAssets reports missing, extra and drifting dependencies", async () => {
    const pub = createPublisher();
    pub.publish({ "exports/icon.png": RED });
    const c = project(pub);
    try {
      await runInstall(c.dir, c.manifest, "t");
      expect(checkAssets(c.dir, c.manifest, {}, "t").ok).toBe(true);

      const added = { ...c.manifest, dependencies: { ...c.manifest.dependencies, other: { git: pub.url, imports: ["**"] } } };
      expect(checkAssets(c.dir, added, {}, "t").problems.map((p) => p.path)).toContain("dependencies.other");

      const removed = { ...c.manifest, dependencies: {} };
      expect(checkAssets(c.dir, removed, {}, "t").problems[0].reasons[0]).toMatch(/in assets.lock but not assets.json/);

      const globs = { ...c.manifest, dependencies: { pub: { git: pub.url, imports: ["exports/icon.png"] } } };
      expect(checkAssets(c.dir, globs, {}, "t").problems[0].reasons[0]).toMatch(/assets.json changed/);

      // A CI checkout has no imports folder: that is fine.
      rmSync(join(c.dir, "imports"), { recursive: true });
      expect(checkAssets(c.dir, c.manifest, {}, "t").ok).toBe(true);
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });

  test("a dependency in assets.json with no lock entry fails check", () => {
    const c = createTmpProject({ name: "x", collections: [], dependencies: { pub: { git: "file:///nowhere", imports: ["**"] } } });
    try {
      saveLock(c.dir, emptyLock("t"));
      const r = checkAssets(c.dir, JSON.parse(readFileSync(join(c.dir, "assets.json"), "utf-8")), {}, "t");
      expect(r.problems[0]).toMatchObject({ path: "dependencies.pub", reasons: [expect.stringMatching(/run `open-assets install`/)] });
    } finally {
      c.cleanup();
    }
  });
});

describe("review page without rendering", () => {
  test("lists held imports with files, reasons and accept commands, and is empty when nothing is held", async () => {
    const pub = createPublisher();
    pub.publish({ "exports/icon.png": RED, "exports/gone.png": RED });
    const c = project(pub);
    try {
      const lock = emptyLock("t");
      await installDeps(c.dir, c.manifest, lock);
      expect((await buildReview(c.dir, c.manifest, lock)).path).toBeNull();

      pub.git(["rm", "-q", "exports/gone.png"]);
      pub.publish({ "exports/icon.png": TALL });
      applyUpgrade(lock, await planUpgrade(c.dir, c.manifest, lock));
      const r = await buildReview(c.dir, c.manifest, lock);
      expect(r.items).toHaveLength(2);
      const html = readFileSync(r.path, "utf-8");
      expect(html).toMatch(/2 imports held for review/);
      expect(html).toMatch(/8×8 → 8×16/);
      expect(html).toMatch(/Removed upstream/);
      expect(html).toMatch(/open-assets upgrade --accept pub:exports\/icon.png/);
      expect(existsSync(join(c.dir, ".open-assets/review/i0-current.png")) || existsSync(join(c.dir, ".open-assets/review/i1-current.png"))).toBe(true);
      expect(html).not.toMatch(/<script/);
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });

  test("escapes names in the page", async () => {
    const pub = createPublisher();
    // < and > are not allowed in Windows file names; & and ' are, and need escaping too.
    const name = process.platform === "win32" ? "exports/a&b'.png" : "exports/<b>.png";
    pub.publish({ [name]: RED });
    const c = project(pub);
    try {
      const lock = emptyLock("t");
      await installDeps(c.dir, c.manifest, lock);
      pub.publish({ [name]: TALL });
      applyUpgrade(lock, await planUpgrade(c.dir, c.manifest, lock));
      const html = readFileSync((await buildReview(c.dir, c.manifest, lock)).path, "utf-8");
      if (process.platform === "win32") {
        expect(html).toMatch(/a&amp;b&#39;\.png/);
      } else {
        expect(html).toMatch(/&lt;b&gt;.png/);
        expect(html).not.toMatch(/<b>\.png/);
      }
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });
});

describe("CLI", () => {
  test("add-dep lists outputs without --import, then installs with it", async () => {
    const pub = createPublisher();
    pub.publish({ "exports/icon.png": RED, "exports/logo.png": BLUE });
    const c = createTmpProject({ name: "Ads", collections: [] });
    try {
      let r = await cli(c.dir, ["add-dep", "pub", pub.url]);
      expect(r.exitCode).toBe(1);
      expect(r.stderr).toMatch(/It has 2:\n\s+exports\/icon.png\n\s+exports\/logo.png/);
      r = await cli(c.dir, ["add-dep", "pub", pub.url, "--import", "exports/icon.png"]);
      expect(r.exitCode).toBe(0);
      expect(r.stdout).toMatch(/1 import from 1 repo/);
      const m = JSON.parse(readFileSync(join(c.dir, "assets.json"), "utf-8"));
      expect(m.dependencies.pub).toEqual({ git: pub.url, ref: "main", imports: ["exports/icon.png"] });
      r = await cli(c.dir, ["add-dep", "pub", pub.url, "--import", "x"]);
      expect(r.stderr).toMatch(/already a dependency/);
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });

  test("imports lists by dependency name and by URL", async () => {
    const pub = createPublisher({ sub: "m" });
    pub.publish({ "exports/icon.png": RED });
    const c = createTmpProject({ name: "Ads", collections: [], dependencies: { pub: { git: pub.url, path: "m", imports: ["**"] } } });
    try {
      let r = await cli(c.dir, ["imports", "pub"]);
      expect(r.stdout.trim()).toBe("exports/icon.png");
      r = await cli(c.dir, ["imports", pub.url, "--path", "m"]);
      expect(r.stdout.trim()).toBe("exports/icon.png");
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });

  test("install, outdated and upgrade print JSON and text", async () => {
    const pub = createPublisher();
    pub.publish({ "exports/icon.png": RED });
    const c = createTmpProject({ name: "Ads", collections: [], dependencies: { pub: { git: pub.url, imports: ["**"] } } });
    try {
      let r = await cli(c.dir, ["install", ".", "--json"]);
      expect(JSON.parse(r.stdout)).toMatchObject({ imports: 1, deps: 1, held: 0, lockWritten: true });
      r = await cli(c.dir, ["install", "."]);
      expect(r.stdout).toMatch(/everything already in place, no network used/);

      r = await cli(c.dir, ["outdated"]);
      expect(r.stdout).toMatch(/pub\s+\w{7}\s+\w{7}\s+up to date/);
      pub.publish({ "exports/icon.png": BLUE });
      r = await cli(c.dir, ["outdated", "--json"]);
      expect(JSON.parse(r.stdout)[0].rows[0].status).toBe("content");

      r = await cli(c.dir, ["upgrade", "--all", "--json"]);
      expect(JSON.parse(r.stdout)).toMatchObject({ lockWritten: true, held: [] });
      r = await cli(c.dir, ["upgrade"]);
      expect(r.stdout).toMatch(/1 unchanged, everything up to date/);
      r = await cli(c.dir, ["review", ".", "--no-open", "--no-render"]);
      expect(r.stdout).toMatch(/Nothing is held for review/);
    } finally {
      c.cleanup();
      pub.cleanup();
    }
  });

  test("render fails cleanly when a dependency cannot be reached", async () => {
    const c = createTmpProject({ name: "Ads", collections: [], dependencies: { pub: { git: "file:///definitely/not/here", imports: ["**"] } } });
    try {
      const r = await cli(c.dir, ["render", "."]);
      expect(r.exitCode).toBe(1);
      expect(r.stderr).toMatch(/Error: Cannot reach file:\/\/\/definitely\/not\/here/);
    } finally {
      c.cleanup();
    }
  });

  test("projects without dependencies are untouched: v2 lock, no imports folder", async () => {
    const c = createTmpProject({ name: "x", collections: [] });
    try {
      const r = await cli(c.dir, ["install", "."]);
      expect(r.exitCode).toBe(0);
      expect(existsSync(join(c.dir, "imports"))).toBe(false);
      const lock = readFileSync(join(c.dir, "assets.lock"), "utf-8");
      expect(JSON.parse(lock).lockfileVersion).toBe(2);
      expect(lock).not.toMatch(/dependencies/);
    } finally {
      c.cleanup();
    }
  });
});
