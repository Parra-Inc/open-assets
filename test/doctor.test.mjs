import { runDoctor, formatDoctor } from "../lib/doctor.mjs";
import { createTmpProject } from "./helpers/tmp-project.mjs";
import { existsSync } from "fs";

const fakeChrome = async () => process.execPath; // a file that exists
const manifest = {
  name: "T",
  collections: [{
    id: "c",
    sourceSize: { width: 10, height: 10 },
    templates: [{ src: "a.html", name: "a" }],
    export: [{ name: "s", size: { width: 10, height: 10 } }],
  }],
};

const statusOf = (r, label) => r.checks.filter((c) => c.label === label).map((c) => c.status);

describe("runDoctor", () => {
  test("healthy project passes with a lockfile warning only", async () => {
    const { dir, cleanup } = createTmpProject(manifest, { "a.html": "<p>hi</p>" });
    try {
      const r = await runDoctor(dir, { chromePath: fakeChrome, nodeVersion: "24.1.0" });
      expect(r.ok).toBe(true);
      expect(statusOf(r, "assets.lock")).toEqual(["warn"]);
      expect(formatDoctor(r)).toMatch(/No problems found/);
    } finally {
      cleanup();
    }
  });

  test("old Node and missing Chrome fail with fixes", async () => {
    const { dir, cleanup } = createTmpProject(manifest, { "a.html": "<p>hi</p>" });
    try {
      const r = await runDoctor(dir, { chromePath: async () => "/nope/chrome", nodeVersion: "20.0.0" });
      expect(r.ok).toBe(false);
      expect(statusOf(r, "Node")).toEqual(["fail"]);
      const chrome = r.checks.find((c) => c.label === "Chrome");
      expect(chrome.status).toBe("fail");
      expect(chrome.fix).toMatch(/puppeteer browsers install chrome/);
    } finally {
      cleanup();
    }
  });

  test("missing assets.json fails and suggests init", async () => {
    const { dir, cleanup } = createTmpProject(null, {});
    try {
      const r = await runDoctor(dir, { chromePath: fakeChrome });
      const c = r.checks.find((c) => c.label === "assets.json");
      expect(c.status).toBe("fail");
      expect(c.fix).toMatch(/open-assets init/);
    } finally {
      cleanup();
    }
  });

  test("validation errors, missing fonts and remote fonts are reported", async () => {
    const m = structuredClone(manifest);
    m.collections[0].templates.push({ src: "gone.html", name: "gone" });
    const { dir, cleanup } = createTmpProject(m, {
      "a.html": `<link href="https://fonts.googleapis.com/css2?family=Inter" rel="stylesheet"><style>@font-face{font-family:X;src:url(fonts/x.woff2)}</style>`,
    });
    try {
      const r = await runDoctor(dir, { chromePath: fakeChrome });
      expect(r.ok).toBe(false);
      const msgs = r.checks.map((c) => `${c.status} ${c.label}: ${c.message}`).join("\n");
      expect(msgs).toMatch(/fail assets\.json: gone\.html not found/);
      expect(msgs).toMatch(/warn Fonts: fonts\/x\.woff2 .*does not exist/);
      expect(msgs).toMatch(/warn Fonts: Templates load fonts from fonts\.googleapis\.com/);
    } finally {
      cleanup();
    }
  });
});
