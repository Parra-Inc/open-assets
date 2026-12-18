#!/usr/bin/env node
import { Command } from "commander";
import { resolve, join } from "path";
import { readFileSync } from "fs";
import { execFileSync } from "child_process";
import { fileURLToPath } from "url";

/**
 * Resolve an option value with env var fallback.
 * CLI flags take precedence over env vars, which take precedence over defaults.
 */
function env(name, fallback) {
  return process.env[name] ?? fallback;
}

const program = new Command();

const pkg = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf-8")
);

program
  .name("open-assets")
  .description("Dev server and export tool for app marketing assets")
  .version(pkg.version);

// ── dev ──────────────────────────────────────────────────────────────────────

program
  .command("dev")
  .description("Start the dev server with live preview and export UI")
  .argument("[dir]", "Project directory containing assets.json", ".")
  .option("-p, --port <port>", "Port to listen on (env: OPEN_ASSETS_PORT)", env("OPEN_ASSETS_PORT", "3200"))
  .option("-H, --host <host>", "Host to bind to (env: OPEN_ASSETS_HOST)", env("OPEN_ASSETS_HOST", "localhost"))
  .option("--no-open", "Don't auto-open the browser (env: OPEN_ASSETS_NO_OPEN)")
  .option("-q, --quiet", "Suppress server logs (env: OPEN_ASSETS_QUIET)", env("OPEN_ASSETS_QUIET") === "true")
  .option("--ci", "CI mode: no browser, quiet logging (env: CI)", env("CI") === "true")
  .option("--config <path>", "Path to config file (env: OPEN_ASSETS_CONFIG)", env("OPEN_ASSETS_CONFIG", "assets.json"))
  .option("--static-dir <dirs...>", "Additional static directories to serve")
  .option("--render-timeout <ms>", "Puppeteer render timeout in ms (env: OPEN_ASSETS_RENDER_TIMEOUT)", env("OPEN_ASSETS_RENDER_TIMEOUT", "30000"))
  .action(async (dir, opts) => {
    const { loadConfig } = await import("../lib/manifest.mjs");
    const projectDir = resolve(dir);

    try {
      loadConfig(projectDir, opts.config);
    } catch {
      console.error(
        `Error: ${opts.config} not found in ${projectDir}\n` +
          `Run "open-assets init" to create one.`
      );
      process.exit(1);
    }

    try {
      const { prepareImports } = await import("../lib/deps-cli.mjs");
      await prepareImports(projectDir, loadConfig(projectDir, opts.config), pkg.version, opts.quiet ? undefined : console.log);
    } catch (err) {
      console.error(`Error: ${err.message}`);
      process.exit(1);
    }

    // CI mode implies quiet + no-open
    if (opts.ci) {
      opts.quiet = true;
      opts.open = false;
    }

    // Env var fallback for no-open
    if (env("OPEN_ASSETS_NO_OPEN") === "true") {
      opts.open = false;
    }

    const { startServer } = await import("../lib/server.mjs");
    const port = parseInt(opts.port, 10);
    const { port: actualPort } = await startServer(projectDir, {
      port,
      host: opts.host,
      quiet: opts.quiet,
      manifestPath: resolve(projectDir, opts.config),
      staticDirs: opts.staticDir,
      renderTimeout: parseInt(opts.renderTimeout, 10),
    });

    if (opts.open) {
      const open = (await import("open")).default;
      const displayHost = opts.host === "0.0.0.0" ? "localhost" : opts.host;
      setTimeout(() => open(`http://${displayHost}:${actualPort}`), 500);
    }
  });

// ── render ───────────────────────────────────────────────────────────────────

program
  .command("render")
  .description("Render assets headlessly via CLI")
  .argument("[dir]", "Project directory containing assets.json", ".")
  .option("--collection <id>", "Render only the collection with this ID")
  .option("--tag <tag>", "Render only collections with this tag")
  .option("--template <name>", "Render only the template with this name")
  .option("--size <name>", "Use a named export size from config")
  .option("--locale <code>", "Render only this locale (e.g. en, ar, ja)")
  .option("--width <px>", "Output width in pixels (custom size)")
  .option("--height <px>", "Output height in pixels (custom size)")
  .option("-f, --force", "Re-render all assets, ignoring the incremental cache")
  .option("-o, --output <dir>", "Output directory (env: OPEN_ASSETS_OUTPUT)", env("OPEN_ASSETS_OUTPUT", "./exports"))
  .option("--config <path>", "Path to config file (env: OPEN_ASSETS_CONFIG)", env("OPEN_ASSETS_CONFIG", "assets.json"))
  .option("--render-timeout <ms>", "Puppeteer render timeout in ms (env: OPEN_ASSETS_RENDER_TIMEOUT)", env("OPEN_ASSETS_RENDER_TIMEOUT", "30000"))
  .option("--fast", "Faster PNG compression: about 2.5x quicker captures, about 50% larger files, identical pixels")
  .option("--explain", "Print why each output is re-rendered (which file or string changed)")
  .option("--dry-run", "Show what would render, copy or be kept, without rendering or writing anything")
  .option("--accept-existing", "Record the output files on disk as current without rendering (adopt the lockfile without changing images)")
  .option("--json", "Output results as JSON (for CI/scripting)")
  .option("-q, --quiet", "Suppress progress logs (env: OPEN_ASSETS_QUIET)", env("OPEN_ASSETS_QUIET") === "true")
  .action(async (dir, opts) => {
    const { loadConfig } = await import("../lib/manifest.mjs");
    const { renderAssets } = await import("../lib/render.mjs");
    const renderer = await import("../lib/renderer.mjs");

    const projectDir = resolve(dir);
    let manifest;
    try {
      manifest = loadConfig(projectDir, opts.config);
    } catch (err) {
      console.error(`Error: ${err.message}`);
      process.exit(1);
    }

    // --json owns stdout, so progress logs would corrupt it
    const log = opts.quiet || opts.json ? undefined : (msg) => console.log(msg);
    try {
      const { prepareImports } = await import("../lib/deps-cli.mjs");
      await prepareImports(projectDir, manifest, pkg.version, log);
    } catch (err) {
      console.error(`Error: ${err.message}`);
      process.exit(1);
    }
    const deps = {
      renderVariants: renderer.renderVariants,
      runXcodeOutput: renderer.runXcodeOutput,
      closeBrowser: renderer.closeBrowser,
      toolVersion: pkg.version,
    };

    const result = await renderAssets(projectDir, manifest, opts, deps, log);

    if (result.error) {
      console.error(`Error: ${result.error}`);
      process.exit(1);
    }

    warnIfLockIgnored(projectDir, opts.quiet || opts.json);

    if (result.dryRun) {
      if (opts.json) {
        console.log(JSON.stringify({ ok: true, ...result }, null, 2));
      } else if (!opts.quiet) {
        console.log(`\nDry run: ${result.wouldRender} would render, ${result.wouldCopy} would copy, ${result.skipped} unchanged, ${result.adopted} kept from the v1 lock.`);
      }
      return;
    }

    if (opts.json) {
      console.log(JSON.stringify({
        ok: true,
        assets: result.results,
        skipped: result.skipped,
        copied: result.copied,
        adopted: result.adopted,
        unchanged: result.unchanged,
        migratedFrom: result.migratedFrom,
        elapsed: result.elapsed,
      }, null, 2));
    } else if (!opts.quiet) {
      const rendered = result.results.filter((r) => !r.copiedFrom && !r.unchanged && !String(r.type || "").startsWith("copy-")).length;
      const parts = [`${rendered} asset(s) rendered`];
      if (result.unchanged > 0) parts.push(`${result.unchanged} re-rendered with identical pixels (files kept)`);
      if (result.copied > 0) parts.push(`${result.copied} copied (identical render)`);
      if (result.skipped > 0) parts.push(`${result.skipped} skipped (unchanged)`);
      if (result.adopted > 0) parts.push(`${result.adopted} kept without re-rendering`);
      console.log(`\nDone. ${parts.join(", ")} in ${result.elapsed}.`);
      if (result.migratedFrom) {
        console.log(`Upgraded assets.lock from v${result.migratedFrom}, commit it.`);
      }
    }
  });

// ── check ────────────────────────────────────────────────────────────────────

program
  .command("check")
  .description("Fail if any asset is out of date with assets.lock, without rendering (for CI)")
  .argument("[dir]", "Project directory containing assets.json", ".")
  .option("--collection <id>", "Check only the collection with this ID")
  .option("--tag <tag>", "Check only collections with this tag")
  .option("--require-outputs", "Also fail when an output file is missing (for committed exports)")
  .option("-o, --output <dir>", "Output directory used by render (env: OPEN_ASSETS_OUTPUT)", env("OPEN_ASSETS_OUTPUT", "./exports"))
  .option("--config <path>", "Path to config file (env: OPEN_ASSETS_CONFIG)", env("OPEN_ASSETS_CONFIG", "assets.json"))
  .option("--json", "Output results as JSON")
  .action(async (dir, opts) => {
    const { loadConfig } = await import("../lib/manifest.mjs");
    const { checkAssets, formatCheck } = await import("../lib/check.mjs");

    const projectDir = resolve(dir);
    let manifest;
    try {
      manifest = loadConfig(projectDir, opts.config);
    } catch (err) {
      console.error(`Error: ${err.message}`);
      process.exit(1);
    }

    const result = checkAssets(projectDir, manifest, opts, pkg.version);
    if (opts.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      (result.ok ? console.log : console.error)(formatCheck(result));
    }
    process.exit(result.ok ? 0 : 1);
  });

// ── doctor ───────────────────────────────────────────────────────────────────

program
  .command("doctor")
  .description("Diagnose Node, Chrome, fonts, assets.json and assets.lock, with a fix for each problem")
  .argument("[dir]", "Project directory containing assets.json", ".")
  .option("--config <path>", "Path to config file (env: OPEN_ASSETS_CONFIG)", env("OPEN_ASSETS_CONFIG", "assets.json"))
  .option("--json", "Output results as JSON")
  .action(async (dir, opts) => {
    const { runDoctor, formatDoctor } = await import("../lib/doctor.mjs");
    const result = await runDoctor(resolve(dir), { config: opts.config, toolVersion: pkg.version });
    if (opts.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(`\n  open-assets ${pkg.version} doctor\n`);
      console.log(formatDoctor(result) + "\n");
    }
    process.exit(result.ok ? 0 : 1);
  });

/**
 * assets.lock is meant to be committed: it is what lets every machine and CI
 * skip unchanged renders. Warn once per run when git ignores it.
 */
function warnIfLockIgnored(projectDir, quiet) {
  if (quiet) return;
  try {
    execFileSync("git", ["check-ignore", "-q", "assets.lock"], { cwd: projectDir, stdio: "ignore" });
    console.warn("Warning: assets.lock is gitignored. Commit it so other machines and CI can skip unchanged renders.");
  } catch {
    // Exit status 1 (not ignored) or not a git repo: nothing to say.
  }
}

// ── list ─────────────────────────────────────────────────────────────────────

program
  .command("list")
  .description("List all collections and templates defined in the config")
  .argument("[dir]", "Project directory containing assets.json", ".")
  .option("--config <path>", "Path to config file (env: OPEN_ASSETS_CONFIG)", env("OPEN_ASSETS_CONFIG", "assets.json"))
  .option("--tag <tag>", "List only collections with this tag")
  .option("--json", "Output as JSON")
  .action(async (dir, opts) => {
    const { loadConfig } = await import("../lib/manifest.mjs");
    const { listCollections, formatCollectionList } = await import("../lib/list.mjs");

    const projectDir = resolve(dir);
    let manifest;
    try {
      manifest = loadConfig(projectDir, opts.config);
    } catch (err) {
      console.error(`Error: ${err.message}`);
      process.exit(1);
    }

    if (opts.json) {
      console.log(JSON.stringify(manifest, null, 2));
      return;
    }

    const result = listCollections(manifest, { tag: opts.tag });
    if (result.error) {
      console.error(`\n  ${result.error}\n`);
      process.exit(1);
    }

    console.log(`\n  ${formatCollectionList(manifest, result.collections).split("\n").join("\n  ")}\n`);
  });

// ── validate ─────────────────────────────────────────────────────────────────

program
  .command("validate")
  .description("Validate the assets.json and check that all referenced files exist")
  .argument("[dir]", "Project directory containing assets.json", ".")
  .option("--config <path>", "Path to config file (env: OPEN_ASSETS_CONFIG)", env("OPEN_ASSETS_CONFIG", "assets.json"))
  .option("--fix", "Interactively fix issues (e.g. remove missing templates)")
  .action(async (dir, opts) => {
    const { loadConfig, saveConfig } = await import("../lib/manifest.mjs");
    const { validateConfig } = await import("../lib/validate.mjs");

    const projectDir = resolve(dir);
    let manifest;
    try {
      manifest = loadConfig(projectDir, opts.config);
    } catch (err) {
      console.error(`Error: ${err.message}`);
      process.exit(1);
    }

    console.log(`\n  Validating ${opts.config}...\n`);

    const { checks, errors, missingTemplates, emptyCollections } = validateConfig(manifest, projectDir);

    for (const check of checks) {
      console.log(`  ${check.ok ? "\u2713" : "\u2717"} ${check.message}`);
    }

    console.log();
    if (errors === 0) {
      console.log("  All checks passed.\n");
    } else {
      console.log(`  ${errors} error(s) found.\n`);

      const fixable = missingTemplates.length > 0 || emptyCollections.length > 0;

      if (fixable && opts.fix) {
        const { createInterface } = await import("readline");
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        const ask = (question) =>
          new Promise((resolve) => rl.question(question, (answer) => resolve(answer.trim().toLowerCase())));

        let changes = 0;

        for (const missing of missingTemplates) {
          const answer = await ask(
            `  Remove template "${missing.templateSrc}" from collection "${missing.collectionId}"? (y/N) `
          );
          if (answer === "y" || answer === "yes") {
            const col = manifest.collections.find((c) => c.id === missing.collectionId);
            if (col) {
              col.templates = col.templates.filter((t) => t.src !== missing.templateSrc);
              changes++;
            }
          }
        }

        // Include collections that were already empty plus ones emptied by template removal
        const emptyIds = new Set(emptyCollections.map((e) => e.collectionId));
        for (const col of manifest.collections) {
          if (!col.templates || col.templates.length === 0) {
            emptyIds.add(col.id);
          }
        }

        for (const collectionId of emptyIds) {
          const answer = await ask(
            `  Remove empty collection "${collectionId}"? (y/N) `
          );
          if (answer === "y" || answer === "yes") {
            manifest.collections = manifest.collections.filter((c) => c.id !== collectionId);
            changes++;
          }
        }

        rl.close();

        if (changes > 0) {
          saveConfig(projectDir, opts.config, manifest);
          console.log(`\n  Updated ${opts.config} (${changes} fix(es) applied).\n`);
        }
      } else if (fixable) {
        console.log(`  Run with --fix to remove missing templates and empty collections.\n`);
      }

      process.exit(1);
    }
  });

// ── init ─────────────────────────────────────────────────────────────────────

program
  .command("init")
  .description("Scaffold a new assets.json and example assets")
  .argument("[dir]", "Target directory", ".")
  .action(async (dir) => {
    const { scaffoldProject } = await import("../lib/init.mjs");
    await scaffoldProject(resolve(dir));
  });

// ── new ─────────────────────────────────────────────────────────────────────

program
  .command("new")
  .description("Scaffold a ready-to-render template (screenshots, icon, og, favicon...) into the project")
  .argument("[template]", "Template to scaffold; omit to list them")
  .argument("[dir]", "Project directory", ".")
  .option("--id <id>", "Collection id to use instead of the template's")
  .option("--platform <platforms...>", "Platforms for the screenshots and icon presets: ios, android, web")
  .option("--config <path>", "Path to config file (env: OPEN_ASSETS_CONFIG)", env("OPEN_ASSETS_CONFIG", "assets.json"))
  .action(async (template, dir, opts) => {
    const { listNewTemplates, scaffoldTemplate } = await import("../lib/new.mjs");
    if (!template) {
      console.log("\n  Templates:\n");
      for (const t of listNewTemplates()) console.log(`    ${t.name.padEnd(22)} ${t.label}`);
      console.log("\n  Usage: open-assets new <template> [dir]\n");
      return;
    }
    try {
      const { collection, created } = scaffoldTemplate(resolve(dir), template, {
        config: opts.config,
        id: opts.id,
        platforms: opts.platform,
      });
      for (const f of created) console.log(`  Created ${f}`);
      console.log(`  Added collection "${collection.id}" to ${opts.config}`);
      console.log(`\n  Next: open-assets dev   (preview)   or   open-assets render --collection ${collection.id}\n`);
    } catch (err) {
      console.error(`Error: ${err.message}`);
      process.exit(1);
    }
  });

// ── add ─────────────────────────────────────────────────────────────────────

const add = program
  .command("add")
  .description("Add collections, templates, or export sizes to the config");

add
  .command("collection")
  .description("Add a new asset collection (choose from presets or custom)")
  .argument("[dir]", "Project directory containing assets.json", ".")
  .option("--config <path>", "Path to config file (env: OPEN_ASSETS_CONFIG)", env("OPEN_ASSETS_CONFIG", "assets.json"))
  .action(async (dir, opts) => {
    const { addCollection } = await import("../lib/add.mjs");
    await addCollection(resolve(dir), opts.config);
  });

add
  .command("template")
  .description("Add a new template to an existing collection (HTML or SVG)")
  .argument("[dir]", "Project directory containing assets.json", ".")
  .option("--config <path>", "Path to config file (env: OPEN_ASSETS_CONFIG)", env("OPEN_ASSETS_CONFIG", "assets.json"))
  .action(async (dir, opts) => {
    const { addTemplate } = await import("../lib/add.mjs");
    await addTemplate(resolve(dir), opts.config);
  });

add
  .command("size")
  .description("Add an export size to a collection (choose from presets or custom)")
  .argument("[dir]", "Project directory containing assets.json", ".")
  .option("--config <path>", "Path to config file (env: OPEN_ASSETS_CONFIG)", env("OPEN_ASSETS_CONFIG", "assets.json"))
  .action(async (dir, opts) => {
    const { addSize } = await import("../lib/add.mjs");
    await addSize(resolve(dir), opts.config);
  });

// ── dependencies ────────────────────────────────────────────────────────────

async function depsCommand(dir, opts, fn) {
  const { loadConfig } = await import("../lib/manifest.mjs");
  const projectDir = resolve(dir);
  let manifest;
  try {
    manifest = loadConfig(projectDir, opts.config);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
  const log = opts.quiet || opts.json ? undefined : (msg) => console.log(msg);
  try {
    await fn(projectDir, manifest, log);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}

program
  .command("install")
  .description("Restore imports from other repos into the imports directory, using assets.lock (no network when everything is cached)")
  .argument("[dir]", "Project directory containing assets.json", ".")
  .option("--config <path>", "Path to config file (env: OPEN_ASSETS_CONFIG)", env("OPEN_ASSETS_CONFIG", "assets.json"))
  .option("--json", "Output results as JSON")
  .option("-q, --quiet", "Suppress progress logs")
  .action((dir, opts) =>
    depsCommand(dir, opts, async (projectDir, manifest, log) => {
      const { runInstall, formatInstall } = await import("../lib/deps-cli.mjs");
      const r = await runInstall(projectDir, manifest, pkg.version, log);
      if (opts.json) console.log(JSON.stringify(r, null, 2));
      else if (!opts.quiet) console.log(formatInstall(r));
    })
  );

program
  .command("add-dep")
  .description("Add another repo as a dependency and install its imports")
  .argument("<name>", "Short name used in import paths (imports/<name>/...)")
  .argument("<git>", "Git URL or github:Org/repo")
  .option("--import <globs...>", "Publisher output paths to import, as globs (e.g. exports/icon/1024.png 'exports/screenshots/**')")
  .option("--ref <ref>", "Branch, tag or commit to follow", "main")
  .option("--path <dir>", "Folder of the publisher's assets.json inside its repo")
  .option("-C, --dir <dir>", "Project directory containing assets.json", ".")
  .option("--force", "Replace an existing dependency with the same name")
  .option("--config <path>", "Path to config file (env: OPEN_ASSETS_CONFIG)", env("OPEN_ASSETS_CONFIG", "assets.json"))
  .action((name, git, opts) =>
    depsCommand(opts.dir, opts, async (projectDir, _m, log) => {
      const { runAddDep, formatInstall } = await import("../lib/deps-cli.mjs");
      const r = await runAddDep(projectDir, opts.config, name, git, opts, pkg.version, log);
      console.log(formatInstall(r));
    })
  );

program
  .command("outdated")
  .description("List dependencies whose ref has moved, and how many imports changed or need review")
  .argument("[deps...]", "Only these dependencies")
  .option("-C, --dir <dir>", "Project directory containing assets.json", ".")
  .option("--config <path>", "Path to config file (env: OPEN_ASSETS_CONFIG)", env("OPEN_ASSETS_CONFIG", "assets.json"))
  .option("--json", "Output results as JSON")
  .action((only, opts) =>
    depsCommand(opts.dir, opts, async (projectDir, manifest, log) => {
      const { runOutdated, formatOutdated } = await import("../lib/deps-cli.mjs");
      const report = await runOutdated(projectDir, manifest, pkg.version, { only, log });
      if (opts.json) console.log(JSON.stringify(report, null, 2));
      else console.log(formatOutdated(report));
    })
  );

program
  .command("upgrade")
  .description("Move dependencies to the latest commit of their ref. Pixel-only changes apply; size, format or transparency changes are held for review")
  .argument("[deps...]", "Only these dependencies (default: all)")
  .option("--all", "Upgrade every dependency (the default when none are named)")
  .option("--accept <imports...>", "Accept held imports, as dep:path (globs allowed, dep alone accepts all of it)")
  .option("--accept-all", "Accept every held import")
  .option("--dry-run", "Show what would change without writing anything")
  .option("-C, --dir <dir>", "Project directory containing assets.json", ".")
  .option("--config <path>", "Path to config file (env: OPEN_ASSETS_CONFIG)", env("OPEN_ASSETS_CONFIG", "assets.json"))
  .option("--json", "Output results as JSON")
  .action((only, opts) =>
    depsCommand(opts.dir, opts, async (projectDir, manifest, log) => {
      const { runUpgrade, formatUpgrade } = await import("../lib/deps-cli.mjs");
      // --accept on its own reviews what an earlier upgrade held, offline.
      const acceptOnly = (opts.acceptAll || (opts.accept && opts.accept.length > 0)) && only.length === 0 && !opts.all;
      const r = await runUpgrade(projectDir, manifest, pkg.version, { only, accept: opts.accept, acceptAll: opts.acceptAll, dryRun: opts.dryRun, acceptOnly, log });
      if (opts.json) console.log(JSON.stringify(r, null, 2));
      else console.log(formatUpgrade(r));
    })
  );

program
  .command("review")
  .description("Open a page comparing each held import with its proposed change, and every output that uses it, rendered both ways")
  .argument("[dir]", "Project directory containing assets.json", ".")
  .option("--no-render", "Skip rendering affected outputs before and after")
  .option("--no-open", "Write the page without opening it")
  .option("-o, --output <dir>", "Output directory used by render (env: OPEN_ASSETS_OUTPUT)", env("OPEN_ASSETS_OUTPUT", "./exports"))
  .option("--config <path>", "Path to config file (env: OPEN_ASSETS_CONFIG)", env("OPEN_ASSETS_CONFIG", "assets.json"))
  .action((dir, opts) =>
    depsCommand(dir, opts, async (projectDir, manifest) => {
      const { loadLock } = await import("../lib/cache.mjs");
      const { buildReview } = await import("../lib/review.mjs");
      const renderer = opts.render ? await import("../lib/renderer.mjs") : null;
      const { lock } = loadLock(projectDir, pkg.version);
      let r;
      try {
        r = await buildReview(projectDir, manifest, lock, { render: opts.render, renderer, output: opts.output });
      } finally {
        if (renderer) await renderer.closeBrowser();
      }
      if (!r.path) {
        console.log("\n  Nothing is held for review.\n");
        return;
      }
      console.log(`\n  ${r.items.length} held import(s). Review page: ${r.path}\n`);
      for (const it of r.items) console.log(`  ${it.dep}:${it.rel}  ${it.pending.reasons.join("; ")}  (${it.outputs.length} output(s))`);
      console.log(`\n  Accept with: open-assets upgrade --accept <dep:path>   or   --accept-all\n`);
      if (opts.open) {
        const open = (await import("open")).default;
        await open(r.path);
      }
    })
  );

program
  .command("imports")
  .description("List the outputs a dependency publishes at the tip of its ref, to write import globs")
  .argument("<git>", "A dependency name from assets.json, a git URL, or github:Org/repo")
  .option("--ref <ref>", "Branch, tag or commit", "main")
  .option("--path <dir>", "Folder of the publisher's assets.json inside its repo")
  .option("-C, --dir <dir>", "Project directory containing assets.json", ".")
  .option("--config <path>", "Path to config file (env: OPEN_ASSETS_CONFIG)", env("OPEN_ASSETS_CONFIG", "assets.json"))
  .action(async (target, opts) => {
    const { listAvailable } = await import("../lib/deps-cli.mjs");
    const { loadConfig } = await import("../lib/manifest.mjs");
    let dep = { name: "dep", git: target, ref: opts.ref, path: opts.path };
    try {
      const m = loadConfig(resolve(opts.dir), opts.config);
      const d = (m.dependencies || {})[target];
      if (d) dep = { name: target, git: d.git, ref: d.ref || "main", path: d.path };
    } catch {
      // No project here: treat the argument as a git URL.
    }
    try {
      for (const p of listAvailable(dep)) console.log(p);
    } catch (err) {
      console.error(`Error: ${err.message}`);
      process.exit(1);
    }
  });

// ── skills ──────────────────────────────────────────────────────────────────

program
  .command("skills")
  .description("Install Claude Code skills for open-assets into the current project")
  .argument("[dir]", "Target project directory", ".")
  .action(async (dir) => {
    const { cpSync, mkdirSync } = await import("fs");
    const targetDir = resolve(dir);
    const skillsSrc = fileURLToPath(new URL("../skills", import.meta.url));
    const skillsDest = join(targetDir, ".claude", "skills");

    mkdirSync(skillsDest, { recursive: true });
    cpSync(skillsSrc, skillsDest, { recursive: true });

    console.log(`\n  Installed open-assets skills to ${join(targetDir, ".claude", "skills", "open-assets")}\n`);
    console.log(`  Claude Code will now use the open-assets skill when you use /open-assets or`);
    console.log(`  ask it to create marketing assets.\n`);
  });

program.parse();
