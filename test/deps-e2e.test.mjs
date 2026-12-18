import { mkdtempSync, rmSync, readFileSync, existsSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { createPublisher, makePng } from "./helpers/git-publisher.mjs";
import { createTmpProject } from "./helpers/tmp-project.mjs";
import { runCli } from "./helpers/run-cli.mjs";

/**
 * The ads-repo flow through the real CLI and Chromium: import from a
 * publisher, render an ad that uses it, upgrade through a pixel change (ad
 * re-renders) and a size change (held, reviewed, accepted).
 * Set OPEN_ASSETS_SKIP_BROWSER_TESTS=1 to skip.
 */
const run = process.env.OPEN_ASSETS_SKIP_BROWSER_TESTS === "1" ? describe.skip : describe;

run("ads repo end to end", () => {
  let cacheDir, pub, ads;
  const env = () => ({ OPEN_ASSETS_CACHE_DIR: cacheDir, OPEN_ASSETS_NO_OPEN: "true" });
  const cli = (args) => runCli(args, { cwd: ads.dir, env: env(), timeout: 90000 });

  beforeAll(() => {
    cacheDir = mkdtempSync(join(tmpdir(), "oa-cache-"));
    pub = createPublisher();
    pub.publish({ "exports/icon/64.png": makePng(64, 64, [255, 0, 0]), "exports/logo/wide.png": makePng(120, 40, [0, 0, 0]) });
    ads = createTmpProject(
      {
        name: "Ads",
        dependencies: { app: { git: pub.url, imports: ["exports/icon/64.png", "exports/logo/*.png"] } },
        collections: [
          { id: "square", sourceSize: { width: 200, height: 200 }, templates: [{ name: "square", src: "assets/square.html" }], export: [{ name: "200", size: { width: 200, height: 200 } }] },
          { id: "banner", sourceSize: { width: 300, height: 100 }, templates: [{ name: "banner", src: "assets/banner.html" }], export: [{ name: "300", size: { width: 300, height: 100 } }] },
        ],
      },
      {
        "assets/square.html": `<html><body style="margin:0;background:#fff"><img src="../imports/app/icon/64.png" style="width:100px;height:100px"></body></html>`,
        "assets/banner.html": `<html><body style="margin:0;background:#eee"><img src="../imports/app/logo/wide.png" style="height:60px"></body></html>`,
      }
    );
  });
  afterAll(() => {
    ads?.cleanup();
    pub?.cleanup();
    rmSync(cacheDir, { recursive: true, force: true });
  });

  test("install, render, upgrade, review, accept", async () => {
    let r = await cli(["install", "."]);
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toMatch(/2 imports from 1 repo/);
    expect(existsSync(join(ads.dir, "imports/app/icon/64.png"))).toBe(true);

    r = await cli(["render", "."]);
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toMatch(/2 asset\(s\) rendered/);
    const lock = JSON.parse(readFileSync(join(ads.dir, "assets.lock"), "utf-8"));
    expect(lock.lockfileVersion).toBe(3);
    expect(lock.files["imports/app/icon/64.png"]).toBe(lock.dependencies.app.imports["exports/icon/64.png"].sha256);

    r = await cli(["check", "."]);
    expect(r.exitCode).toBe(0);

    // Upstream: the icon changes colour, the logo changes size.
    pub.publish({ "exports/icon/64.png": makePng(64, 64, [0, 0, 255]), "exports/logo/wide.png": makePng(160, 40, [0, 0, 0]) });

    r = await cli(["outdated"]);
    expect(r.stdout).toMatch(/app\s+\w{7}\s+\w{7}\s+2 \(1 needs review\)/);

    r = await cli(["upgrade"]);
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toMatch(/exports\/logo\/wide.png\s+needs review\s+held\s+120×40 → 160×40/);
    expect(r.stdout).toMatch(/exports\/icon\/64.png\s+content\s+applied/);

    // Only the ad that uses the changed icon re-renders.
    r = await cli(["render", ".", "--dry-run"]);
    expect(r.stdout).toMatch(/would render exports\/square\/200.png: imports\/app\/icon\/64.png changed/);
    expect(r.stdout).not.toMatch(/banner/);
    r = await cli(["check", "."]);
    expect(r.exitCode).toBe(1);

    r = await cli(["review", ".", "--no-open"]);
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toMatch(/app:exports\/logo\/wide.png\s+120×40 → 160×40.*\(1 output\(s\)\)/);
    const page = readFileSync(join(ads.dir, ".open-assets/review/index.html"), "utf-8");
    expect(page).toMatch(/banner \/ banner/);
    expect(page).toMatch(/of pixels changed/);
    expect(existsSync(join(ads.dir, ".open-assets/review/i0-r0-after.png"))).toBe(true);

    r = await cli(["upgrade", "--accept", "app:logo/*"]);
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toMatch(/Accepted app:exports\/logo\/wide.png/);

    r = await cli(["render", "."]);
    expect(r.exitCode).toBe(0);
    r = await cli(["check", "."]);
    expect(r.exitCode).toBe(0);
    const after = JSON.parse(readFileSync(join(ads.dir, "assets.lock"), "utf-8"));
    expect(after.dependencies.app.imports["exports/logo/wide.png"]).toMatchObject({ width: 160, reviewed: expect.any(String) });
  }, 300000);
});

run("real renders across repos", () => {
  let cacheDir;
  beforeEach(() => {
    cacheDir = mkdtempSync(join(tmpdir(), "oa-cache-"));
  });
  afterEach(() => rmSync(cacheDir, { recursive: true, force: true }));
  const cli = (dir, args) => runCli(args, { cwd: dir, env: { OPEN_ASSETS_CACHE_DIR: cacheDir }, timeout: 120000 });

  test("a gitignored export is rendered from the publisher's source with Chromium", async () => {
    const pub = createPublisher();
    pub.write("assets.json", JSON.stringify({
      name: "Pub",
      collections: [{ id: "icon", sourceSize: { width: 64, height: 64 }, templates: [{ name: "icon", src: "assets/icon.html" }], export: [{ name: "64", size: { width: 64, height: 64 } }] }],
    }));
    pub.write("assets/icon.html", `<html><body style="margin:0;width:64px;height:64px;background:#0a0"></body></html>`);
    pub.write(".gitignore", "exports/\n.open-assets/\n");
    let r = await runCli(["render", "."], { cwd: pub.dir, timeout: 120000 });
    expect(r.exitCode).toBe(0);
    const commit = pub.commitAll("render");
    const ads = createTmpProject({ name: "Ads", collections: [], dependencies: { app: { git: pub.url, imports: ["exports/icon/64.png"] } } });
    try {
      r = await cli(ads.dir, ["install", "."]);
      expect(r.exitCode).toBe(0);
      expect(r.stdout).toMatch(/rendering exports\/icon\/64.png from its source/);
      expect(r.stdout).toMatch(/1 rendered from source/);
      const lock = JSON.parse(readFileSync(join(ads.dir, "assets.lock"), "utf-8"));
      expect(lock.dependencies.app.imports["exports/icon/64.png"]).toMatchObject({ commit, width: 64, height: 64, format: "png" });
      r = await cli(ads.dir, ["install", "."]);
      expect(r.stdout).toMatch(/no network used/);
    } finally {
      ads.cleanup();
      pub.cleanup();
    }
  }, 300000);

  test("a screenshot import follows the locale being rendered", async () => {
    const pub = createPublisher();
    pub.publish({
      "exports/shot/en/01.png": { png: makePng(40, 80, [255, 0, 0]), locale: "en" },
      "exports/shot/de/01.png": { png: makePng(40, 80, [0, 0, 255]), locale: "de" },
    });
    const ads = createTmpProject(
      {
        name: "Ads",
        dependencies: { app: { git: pub.url, imports: ["exports/shot/*/01.png"] } },
        collections: [{ id: "ad", sourceSize: { width: 40, height: 80 }, localizations: "strings.json", templates: [{ name: "ad", src: "assets/ad.html" }], export: [{ name: "s", size: { width: 40, height: 80 } }] }],
      },
      {
        "strings.json": JSON.stringify({ sourceLanguage: "en", strings: { t: { localizations: { en: { value: "Hi" }, de: { value: "Hallo" } } } } }),
        "assets/ad.html": `<html><body style="margin:0"><img data-locale-img="x" src="../imports/app/shot/en/01.png" style="display:block;width:40px;height:80px"><span style="display:none">{{t}}</span>
<script>new MutationObserver(function(){var l=document.documentElement.lang||'en';document.querySelectorAll('[data-locale-img]').forEach(function(i){i.src='../imports/app/shot/'+l+'/01.png'})}).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});</script></body></html>`,
      }
    );
    try {
      let r = await cli(ads.dir, ["render", "."]);
      expect(r.exitCode).toBe(0);
      const { decodePng } = await import("../lib/png.mjs");
      const px = (loc) => decodePng(readFileSync(join(ads.dir, `exports/ad/${loc}/s.png`))).rgba.subarray(0, 3);
      expect([...px("en")]).toEqual([255, 0, 0]);
      expect([...px("de")]).toEqual([0, 0, 255]);

      // Only the German ad re-renders when only the German screenshot changes.
      pub.publish({
        "exports/shot/en/01.png": { png: makePng(40, 80, [255, 0, 0]), locale: "en" },
        "exports/shot/de/01.png": { png: makePng(40, 80, [0, 255, 0]), locale: "de" },
      });
      r = await cli(ads.dir, ["upgrade"]);
      expect(r.stdout).toMatch(/exports\/shot\/de\/01.png\s+content\s+applied/);
      r = await cli(ads.dir, ["render", ".", "--dry-run"]);
      expect(r.stdout).toMatch(/would render exports\/ad\/de\/s.png/);
      expect(r.stdout).not.toMatch(/would render exports\/ad\/en/);
    } finally {
      ads.cleanup();
      pub.cleanup();
    }
  }, 300000);
});

