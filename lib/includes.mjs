import { readFileSync, existsSync } from "fs";
import { dirname, resolve, relative, sep } from "path";

/**
 * Shared components: `<oa-include src="components/logo.html"></oa-include>`
 * in a template is replaced by that file's contents, recursively, so logos,
 * device frames and badges live in one place and every template that uses
 * them re-renders when they change (the render cache follows `src`).
 *
 * Relative URLs inside an included file (src, href, url()) are rewritten so
 * they still point at the same files from the including template. Scripts in
 * included files do not run; put shared scripts in a .js file and load it
 * from the template.
 */
export const INCLUDE_TAG = /<oa-include\s+[^>]*?src\s*=\s*["']([^"']+)["'][^>]*?(?:\/>|>\s*<\/oa-include>)/gi;
const MAX_DEPTH = 10;

const URL_ATTR = /((?:src|href|xlink:href|poster)\s*=\s*["'])([^"']+)(["'])/gi;
const CSS_URL = /(url\(\s*["']?)([^"')]+?)(["']?\s*\))/gi;

export function hasIncludes(html) {
  INCLUDE_TAG.lastIndex = 0;
  return INCLUDE_TAG.test(html);
}

function isRelative(ref) {
  return ref && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|\/|#)/i.test(ref.trim());
}

function rebase(html, fromDir, toDir) {
  if (fromDir === toDir) return html;
  const fix = (ref) => {
    if (!isRelative(ref)) return ref;
    const rel = relative(toDir, resolve(fromDir, ref)).split(sep).join("/");
    return rel || ".";
  };
  return html
    .replace(URL_ATTR, (_, a, ref, b) => a + fix(ref) + b)
    .replace(CSS_URL, (_, a, ref, b) => a + fix(ref) + b);
}

/**
 * Expand every <oa-include> in `html` (the contents of `fileAbs`) with URLs
 * relative to `baseDir` (defaults to the file's own directory).
 * Throws on a missing file or an include cycle.
 */
export function expandIncludes(html, fileAbs, baseDir = dirname(fileAbs), stack = [fileAbs]) {
  if (stack.length > MAX_DEPTH) throw new Error(`oa-include nested deeper than ${MAX_DEPTH}: ${stack.join(" > ")}`);
  return html.replace(INCLUDE_TAG, (_, src) => {
    const abs = resolve(dirname(fileAbs), src);
    if (stack.includes(abs)) throw new Error(`oa-include cycle: ${[...stack, abs].join(" > ")}`);
    if (!existsSync(abs)) throw new Error(`oa-include not found: ${src} (in ${fileAbs})`);
    const inner = expandIncludes(readFileSync(abs, "utf-8"), abs, dirname(abs), [...stack, abs]);
    return rebase(inner, dirname(abs), baseDir);
  });
}

/**
 * The expanded markup for each top-level <oa-include> in a template, in
 * document order, for swapping into a page that was loaded from disk.
 */
export function includeFragments(fileAbs) {
  const html = readFileSync(fileAbs, "utf-8");
  const out = [];
  const tag = new RegExp(INCLUDE_TAG.source, INCLUDE_TAG.flags);
  let m;
  while ((m = tag.exec(html)) !== null) {
    out.push(expandIncludes(m[0], fileAbs));
  }
  return out;
}
