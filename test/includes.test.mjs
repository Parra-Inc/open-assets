import { join, relative, sep } from "path";
import { expandIncludes, includeFragments, hasIncludes } from "../lib/includes.mjs";
import { collectDeps, extractKeys } from "../lib/cache.mjs";
import { createTmpProject } from "./helpers/tmp-project.mjs";
import { readFileSync } from "fs";

describe("oa-include", () => {
  const files = {
    "screens/a.html": `<body><oa-include src="../components/badge.html"></oa-include><p>x</p><oa-include src="../components/frame.html"/></body>`,
    "components/badge.html": `<div class="badge"><img src="img/star.svg"> {{badge_text}}</div>`,
    "components/frame.html": `<div style="background:url('img/frame.png')"><oa-include src="nested/notch.html"></oa-include></div>`,
    "components/nested/notch.html": `<span class="notch"><img src="../img/notch.svg"></span>`,
    "components/img/star.svg": "<svg/>",
    "components/img/frame.png": "png",
    "components/img/notch.svg": "<svg/>",
  };

  test("expands recursively and rebases relative URLs to the template", () => {
    const { dir, cleanup } = createTmpProject(null, files);
    try {
      const abs = join(dir, "screens/a.html");
      const out = expandIncludes(readFileSync(abs, "utf-8"), abs);
      expect(hasIncludes(out)).toBe(false);
      expect(out).toContain(`<img src="../components/img/star.svg"> {{badge_text}}`);
      expect(out).toContain(`url('../components/img/frame.png')`);
      expect(out).toContain(`<img src="../components/img/notch.svg">`);
      expect(out).toContain("<p>x</p>");
    } finally {
      cleanup();
    }
  });

  test("includeFragments returns one expanded fragment per top-level include", () => {
    const { dir, cleanup } = createTmpProject(null, files);
    try {
      const frags = includeFragments(join(dir, "screens/a.html"));
      expect(frags).toHaveLength(2);
      expect(frags[0]).toMatch(/^<div class="badge">/);
      expect(frags[1]).toContain('class="notch"');
    } finally {
      cleanup();
    }
  });

  test("components are cache dependencies and their placeholders are keys", () => {
    const { dir, cleanup } = createTmpProject(null, files);
    try {
      const abs = join(dir, "screens/a.html");
      const { deps, missing } = collectDeps(abs);
      const rel = deps.map((d) => relative(dir, d).split(sep).join("/")).sort();
      expect(rel).toEqual(expect.arrayContaining(["components/badge.html", "components/frame.html", "components/nested/notch.html", "components/img/notch.svg"]));
      expect(missing).toEqual([]);
      const keys = extractKeys([abs, ...deps].filter((f) => f.endsWith(".html")).map((f) => readFileSync(f, "utf-8")));
      expect(keys).toEqual(["badge_text"]);
    } finally {
      cleanup();
    }
  });

  test("missing files and cycles throw clear errors", () => {
    const { dir, cleanup } = createTmpProject(null, {
      "a.html": `<oa-include src="gone.html"></oa-include>`,
      "b.html": `<oa-include src="c.html"></oa-include>`,
      "c.html": `<oa-include src="b.html"></oa-include>`,
    });
    try {
      const a = join(dir, "a.html");
      expect(() => expandIncludes(readFileSync(a, "utf-8"), a)).toThrow(/oa-include not found: gone\.html/);
      const b = join(dir, "b.html");
      expect(() => expandIncludes(readFileSync(b, "utf-8"), b)).toThrow(/oa-include cycle/);
    } finally {
      cleanup();
    }
  });
});
