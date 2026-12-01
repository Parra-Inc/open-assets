import { existsSync, readFileSync } from "fs";
import { resolve } from "path";
import { flatSizes, flatOutputs } from "./manifest.mjs";
import { loadLocalizations, getLocales, resolveStrings } from "./localization.mjs";
import { collectDeps, extractKeys } from "./cache.mjs";

/** Output types the renderer knows, and the field each one requires. */
const OUTPUT_TYPES = { xcode: "path", android: "path", "copy-source": "format" };

/** {{placeholder}} keys used by a template and the HTML/SVG files it pulls in. */
export function templateKeys(srcAbs) {
  const { deps } = collectDeps(srcAbs);
  const contents = [];
  for (const f of [srcAbs, ...deps]) {
    if (!/\.(html?|svg)$/i.test(f)) continue;
    try {
      contents.push(readFileSync(f, "utf-8"));
    } catch {
      // Missing files are reported by the template existence check.
    }
  }
  return extractKeys(contents);
}

/**
 * Validate a config object and check that referenced files exist.
 * Returns structured results instead of printing/exiting.
 *
 * @param {object} manifest - Parsed config object
 * @param {string} projectDir - Absolute path to the project directory
 * @returns {{ checks: Array<{ ok: boolean, message: string }>, errors: number }}
 */
export function validateConfig(manifest, projectDir) {
  const checks = [];
  const missingTemplates = [];
  const emptyCollections = [];
  let errors = 0;

  const ok = (msg) => checks.push({ ok: true, message: msg });
  const fail = (msg) => {
    checks.push({ ok: false, message: msg });
    errors++;
  };

  // Check top-level fields
  if (manifest.name) {
    ok(`name: "${manifest.name}"`);
  } else {
    fail("Missing top-level 'name' field");
  }

  if (Array.isArray(manifest.collections) && manifest.collections.length > 0) {
    ok(`${manifest.collections.length} collection(s) defined`);
  } else {
    fail("Missing or empty 'collections' array");
    return { checks, errors, missingTemplates, emptyCollections };
  }

  // Check each collection
  const ids = new Set();
  for (const col of manifest.collections) {
    if (!col.id) {
      fail("Collection missing 'id' field");
      continue;
    }
    if (ids.has(col.id)) {
      fail(`Duplicate collection id: "${col.id}"`);
    }
    ids.add(col.id);

    if (!col.sourceSize || !col.sourceSize.width || !col.sourceSize.height) {
      fail(`Collection "${col.id}" missing or invalid 'sourceSize'`);
    } else {
      ok(`Collection "${col.id}" sourceSize: ${col.sourceSize.width}\u00d7${col.sourceSize.height}`);
    }

    if (!col.templates || col.templates.length === 0) {
      fail(`Collection "${col.id}" has no templates`);
      emptyCollections.push({ collectionId: col.id });
    } else {
      for (const template of col.templates) {
        if (!template.src) {
          fail(`Collection "${col.id}" has a template without 'src'`);
          continue;
        }
        const filePath = resolve(projectDir, template.src);
        if (existsSync(filePath)) {
          ok(`${template.src} exists`);
        } else {
          fail(`${template.src} not found`);
          missingTemplates.push({
            collectionId: col.id,
            templateSrc: template.src,
            templateName: template.name || template.label,
          });
        }
      }
    }

    const sizes = flatSizes(col);
    if (sizes.length > 0) {
      ok(`Collection "${col.id}" has ${sizes.length} export size(s)`);
    }

    // Validate localizations if configured
    if (col.localizations) {
      const l10nPath = resolve(projectDir, col.localizations);
      if (!existsSync(l10nPath)) {
        fail(`Collection "${col.id}" localizations file not found: ${col.localizations}`);
      } else {
        try {
          const l10nData = loadLocalizations(projectDir, col.localizations);
          if (!l10nData.sourceLanguage) {
            fail(`Collection "${col.id}" localizations missing "sourceLanguage"`);
          }
          if (!l10nData.strings || Object.keys(l10nData.strings).length === 0) {
            fail(`Collection "${col.id}" localizations has no strings defined`);
          } else {
            const locales = getLocales(l10nData, col.locales);
            ok(`Collection "${col.id}" localizations: ${Object.keys(l10nData.strings).length} key(s), ${locales.length} locale(s)`);
            // Every {{placeholder}} a template uses must resolve in every
            // locale (after falling back to the base and source language),
            // or the literal {{key}} ends up in the rendered image.
            for (const template of col.templates || []) {
              if (!template.src) continue;
              const srcAbs = resolve(projectDir, template.src);
              if (!existsSync(srcAbs)) continue;
              const keys = templateKeys(srcAbs);
              const gaps = [];
              for (const locale of locales) {
                const resolved = resolveStrings(l10nData, locale);
                for (const key of keys) {
                  if (resolved[key] === undefined) gaps.push(`${key} [${locale}]`);
                }
              }
              if (gaps.length > 0) {
                fail(`${template.src} uses placeholder(s) with no value: ${gaps.join(", ")}`);
              } else if (keys.length > 0) {
                ok(`${template.src}: ${keys.length} placeholder(s) resolve in every locale`);
              }
            }
            if (col.locales) {
              const missing = col.locales.filter((l) => !locales.includes(l));
              for (const m of missing) {
                fail(`Collection "${col.id}" requests locale "${m}" but it is not defined in ${col.localizations}`);
              }
            }
          }
        } catch (err) {
          fail(`Collection "${col.id}" localizations error: ${err.message}`);
        }
      }
    }

    // Validate outputs (export entries with a type field)
    const outputs = flatOutputs(col);
    for (const output of outputs) {
      const required = OUTPUT_TYPES[output.type];
      if (!required) {
        fail(`Collection "${col.id}" has unknown output type "${output.type}" (expected one of: ${Object.keys(OUTPUT_TYPES).join(", ")})`);
      } else if (!output[required]) {
        fail(`Collection "${col.id}" ${output.type} output is missing '${required}'`);
      } else {
        ok(`Output: ${output.type}`);
      }
    }

    // Export sizes need a name and positive integer dimensions.
    for (const entry of sizes) {
      const { width, height } = entry.size || {};
      if (!entry.name) fail(`Collection "${col.id}" has an export size without 'name'`);
      if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
        fail(`Collection "${col.id}" size "${entry.name || "?"}" needs positive integer width and height`);
      }
    }
  }

  return { checks, errors, missingTemplates, emptyCollections };
}
