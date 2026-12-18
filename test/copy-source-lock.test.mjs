import { readFileSync, writeFileSync, appendFileSync, mkdirSync, mkdtempSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { createTmpProject } from "./helpers/tmp-project.mjs";
import { createPublisher, makePng, sha } from "./helpers/git-publisher.mjs";
import { runCli } from "./helpers/run-cli.mjs";
import { checkAssets } from "../lib/check.mjs";
import { installDeps } from "../lib/deps.mjs";
import { emptyLock } from "../lib/cache.mjs";

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="32"><rect width="64" height="32" fill="red"/></svg>\n';
const PNG = makePng(30, 60, [0, 0, 255]);
const manifest = {
  name: "Pub",
  collections: [
    { id: "brand", sourceSize: { width: 64, height: 32 }, templates: [{ name: "logo", src: "src/logo.svg" }], export: [{ type: "copy-source", format: "svg" }] },
    { id: "shots", sourceSize: { width: 30, height: 60 }, templates: [{ name: "home", src: "src/home.png" }], export: [{ type: "copy-source", format: "png" }] },
  ],
};
const lockOf = (dir) => JSON.parse(readFileSync(join(dir, "assets.lock"), "utf-8"));
const render = async (dir) => {
  const r = await runCli(["render", "."], { cwd: dir, timeout: 60000 });
  if (r.exitCode !== 0) throw new Error(r.stderr || r.stdout);
};
const check = (dir) => checkAssets(dir, manifest, {}, "test");

describe("copy-source outputs in assets.lock", () => {
  let p;
  beforeEach(() => {
    p = createTmpProject(manifest, { "src/logo.svg": SVG });
    mkdirSync(join(p.dir, "src"), { recursive: true });
    writeFileSync(join(p.dir, "src/home.png"), PNG);
  });
  afterEach(() => p.cleanup());

  test("render records each copy with the source's hash", async () => {
    await render(p.dir);
    const out = lockOf(p.dir).outputs;
    expect(out["exports/brand/logo.svg"]).toMatchObject({ collection: "brand", template: "logo", copy: "src/logo.svg", png: sha(Buffer.from(SVG)) });
    expect(out["exports/shots/home.png"]).toMatchObject({ copy: "src/home.png", png: sha(PNG) });
    expect(out["exports/brand/logo.svg"].key).toMatch(/^sha256:/);
  });

  test("a second full render keeps the entries and the same keys", async () => {
    await render(p.dir);
    const first = lockOf(p.dir).outputs;
    await render(p.dir);
    expect(lockOf(p.dir).outputs).toEqual(first);
  });

  test("check passes, then fails when the source or the copy changes", async () => {
    await render(p.dir);
    let r = check(p.dir);
    expect(r.ok).toBe(true);
    expect(r.checked).toBe(2);
    appendFileSync(join(p.dir, "src/logo.svg"), "<!-- edit -->\n");
    r = check(p.dir);
    expect(r.problems.map((x) => x.reasons.join())).toEqual([expect.stringMatching(/src\/logo.svg changed since it was copied/)]);
    await render(p.dir);
    writeFileSync(join(p.dir, "exports/shots/home.png"), makePng(30, 60, [1, 2, 3]));
    r = check(p.dir);
    expect(r.problems[0]).toMatchObject({ path: "exports/shots/home.png", reasons: [expect.stringMatching(/edited by hand/)] });
  });
});

test("another repo imports copy-source outputs (svg and png)", async () => {
  const pub = createPublisher();
  const cache = mkdtempSync(join(tmpdir(), "oa-cache-"));
  const prev = process.env.OPEN_ASSETS_CACHE_DIR;
  process.env.OPEN_ASSETS_CACHE_DIR = cache;
  pub.write("assets.json", JSON.stringify(manifest));
  pub.write("src/logo.svg", SVG);
  pub.write("src/home.png", PNG);
  await render(pub.dir);
  pub.commitAll("publish copies");
  const c = createTmpProject({ name: "Ads", collections: [], dependencies: { pub: { git: pub.url, imports: ["exports/**"] } } });
  try {
    const lock = emptyLock("t");
    const m = JSON.parse(readFileSync(join(c.dir, "assets.json"), "utf-8"));
    await installDeps(c.dir, m, lock);
    expect(readFileSync(join(c.dir, "imports/pub/brand/logo.svg"), "utf-8")).toBe(SVG);
    expect(readFileSync(join(c.dir, "imports/pub/shots/home.png")).equals(PNG)).toBe(true);
    expect(lock.dependencies.pub.imports["exports/brand/logo.svg"]).toMatchObject({ format: "svg", sha256: sha(Buffer.from(SVG)) });
    expect(lock.dependencies.pub.imports["exports/shots/home.png"]).toMatchObject({ format: "png", width: 30, height: 60 });
  } finally {
    c.cleanup();
    pub.cleanup();
    rmSync(cache, { recursive: true, force: true });
    if (prev === undefined) delete process.env.OPEN_ASSETS_CACHE_DIR;
    else process.env.OPEN_ASSETS_CACHE_DIR = prev;
  }
});
