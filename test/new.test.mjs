import { existsSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { listNewTemplates, scaffoldTemplate } from "../lib/new.mjs";
import { validateConfig } from "../lib/validate.mjs";
import { createTmpProject } from "./helpers/tmp-project.mjs";

describe("new", () => {
  test("lists init presets and gallery collections", () => {
    const names = listNewTemplates().map((t) => t.name);
    for (const n of ["screenshots", "icon", "feature-graphic", "og", "twitter", "ipad", "mac", "favicon"]) {
      expect(names).toContain(n);
    }
  });

  test.each(listNewTemplates().map((t) => t.name))("%s scaffolds into an empty dir and validates", (name) => {
    const { dir, cleanup } = createTmpProject(null, {});
    try {
      const { collection, created } = scaffoldTemplate(dir, name);
      expect(created.length).toBeGreaterThan(0);
      for (const f of created) expect(existsSync(join(dir, f))).toBe(true);
      const manifest = JSON.parse(readFileSync(join(dir, "assets.json"), "utf-8"));
      expect(manifest.$schema).toMatch(/assets\.schema\.json$/);
      expect(manifest.collections.map((c) => c.id)).toEqual([collection.id]);
      expect(validateConfig(manifest, dir).errors).toBe(0);
    } finally {
      cleanup();
    }
  });

  test("appends to an existing manifest and keeps its other collections", () => {
    const existing = { name: "Mine", collections: [{ id: "keep", sourceSize: { width: 1, height: 1 }, templates: [] }] };
    const { dir, cleanup } = createTmpProject(existing, {});
    try {
      scaffoldTemplate(dir, "og");
      const m = JSON.parse(readFileSync(join(dir, "assets.json"), "utf-8"));
      expect(m.name).toBe("Mine");
      expect(m.collections.map((c) => c.id)).toEqual(["keep", "og-image"]);
    } finally {
      cleanup();
    }
  });

  test("refuses a duplicate collection id and an existing file", () => {
    const { dir, cleanup } = createTmpProject(null, {});
    try {
      scaffoldTemplate(dir, "og");
      expect(() => scaffoldTemplate(dir, "og")).toThrow(/already has a collection "og-image"/);
      expect(() => scaffoldTemplate(dir, "og", { id: "og-2" })).toThrow(/Would overwrite/);
    } finally {
      cleanup();
    }
  });

  test("does not overwrite an existing shared stylesheet", () => {
    const { dir, cleanup } = createTmpProject(null, { "assets/styles.css": "/* mine */" });
    try {
      scaffoldTemplate(dir, "twitter");
      expect(readFileSync(join(dir, "assets/styles.css"), "utf-8")).toBe("/* mine */");
    } finally {
      cleanup();
    }
  });

  test("--platform shapes preset sizes and unknown names list options", () => {
    const { dir, cleanup } = createTmpProject(null, {});
    try {
      const { collection } = scaffoldTemplate(dir, "icon", { platforms: ["android"] });
      expect(collection.export.map((e) => e.label)).toContain("xxxhdpi");
      expect(collection.export.map((e) => e.label)).not.toContain("1024px");
      expect(() => scaffoldTemplate(dir, "nope")).toThrow(/Available: .*og/);
    } finally {
      cleanup();
    }
  });
});
