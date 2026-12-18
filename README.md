<p align="center">
  <img src="public/img/banner/1280.png" alt="Open Assets" width="100%" />
</p>

# Open Assets

[![npm version](https://img.shields.io/npm/v/@open-assets/open-assets)](https://www.npmjs.com/package/@open-assets/open-assets)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Claude Code Skill](https://img.shields.io/badge/Claude%20Code-skill%20included-d97757)](#2-design-with-claude-code)

**Screenshots, icons, and marketing assets, made a breeze in your git repo.**

Design App Store screenshots, app icons, logos, OG images, and favicons as HTML/CSS/SVG templates. Preview them live in the browser. Render every size your stores need from a single template with one command, then export the results anywhere: your exports folder, your web app's public directory, or straight into an Xcode asset catalog.

Like Storybook, but for marketing assets. Free, local, MIT licensed, and built for AI coding agents.

**Documentation:** [docs.open-assets.dev](https://docs.open-assets.dev) has guides for every store, localization, CI, the full `assets.json` reference and troubleshooting. This README covers everything you need to get going.

## Why Open Assets

- **One template, every size.** Author a screenshot once at its source size and render it for iPhone 6.9", 6.7", iPad, Play Store, Product Hunt, and any custom dimension. No per-device rework.
- **Export to multiple locations.** Each export size can write to its own destination with `outFile`: drop `favicon.png` into `public/`, send the OG image to your web app, and write the app icon directly into your Xcode `.appiconset`.
- **Localization built in.** One template renders in every language. Mustache-style `{{placeholders}}`, locale-aware number formatting, and automatic RTL layout for Arabic, Hebrew, and friends. See [Localization](#localization).
- **Live preview dev server.** A Storybook-style UI with hot reload, zoom/pan, and one-click exports while you iterate on templates.
- **Incremental renders.** `assets.lock` checksums every source file, so you, your teammates, and CI only re-render what changed.
- **Versioned in git, rendered in CI.** No SaaS, no per-seat design tool. Review screenshot changes in a PR with `git diff`, re-render on every push with GitHub Actions.
- **Agent native.** Ships a Claude Code skill (`npx open-assets skills`), so your agent can design, localize, and render the entire asset set for you.

## Examples

<p><img src="public/img/examples/skimmer-icon.png" width="14" height="14" /> <a href="https://apps.apple.com/app/id6775022955"><strong>Skimmer</strong></a> (<a href="examples/skimmer">examples</a>)</p>
<img src="public/img/examples/skimmer.png" alt="Skimmer screenshots" width="100%" />

<p><img src="public/img/examples/tax-days-icon.png" width="14" height="14" /> <a href="https://apps.apple.com/us/app/tax-days-residency-tracker/id6761441335"><strong>Tax Days</strong></a> (<a href="examples/tax-days">examples</a>)</p>
<img src="public/img/examples/tax-days.png" alt="Tax Days screenshots" width="100%" />

<p><img src="public/img/examples/only-recipes-icon.png" width="14" height="14" /> <a href="https://apps.apple.com/us/app/only-recipes-recipe-keeper/id1553858589"><strong>Only Recipes</strong></a> (<a href="examples/only-recipes">examples</a>)</p>
<img src="public/img/examples/only-recipes.png" alt="Only Recipes screenshots" width="100%" />

<p><img src="public/img/examples/thoughtful-icon.png" width="14" height="14" /> <a href="https://apps.apple.com/us/app/thoughtful-grow-relationships/id6762098726"><strong>Thoughtful</strong></a> (<a href="examples/thoughtful">examples</a>)</p>
<img src="public/img/examples/thoughtful.png" alt="Thoughtful screenshots" width="100%" />

<p><img src="public/img/examples/cat-iq-test-icon.png" width="14" height="14" /> <a href="https://apps.apple.com/us/app/cat-iq-test/id6759520249"><strong>Cat IQ Test</strong></a> (<a href="examples/cat-iq-test">examples</a>)</p>
<img src="public/img/examples/cat-iq-test.png" alt="Cat IQ Test screenshots" width="100%" />

<p><img src="public/img/examples/no-context-icon.png" width="14" height="14" /> <a href="https://nocontextbot.com"><strong>No Context Bot</strong></a> (<a href="examples/no-context">examples</a>)</p>
<img src="public/img/examples/no-context.png" alt="No Context Bot screenshots" width="100%" />

## Installation

```bash
# npm
npm install --save-dev @open-assets/open-assets

# yarn
yarn add --dev @open-assets/open-assets

# pnpm
pnpm add --save-dev @open-assets/open-assets

# bun
bun add --dev @open-assets/open-assets
```

## Quick Start

```bash
# Scaffold a new project
npx open-assets init

# Start the dev server
npx open-assets dev
```

## Shell Alias

Add an alias to your shell profile for a shorter command:

```bash
echo 'alias oa="npx open-assets"' >> ~/.zshrc && source ~/.zshrc
```

Then use `oa` anywhere:

```bash
oa dev
oa render
oa init
```

## Concepts

open-assets uses a simple, unified data model. Every asset type follows the same structure: **N templates × M export sizes**.

| Term | Definition |
|------|-----------|
| **Collection** | A named group of related assets sharing the same source size and export sizes. One tab in the dev UI. |
| **Template** | A single source file (HTML or SVG) that produces one image per export size. |
| **Export Size** | A named output dimension that templates are rendered at (e.g., "iPhone 6.9" → 1320×2868). |
| **Source Size** | The dimensions the HTML template is authored at. Puppeteer scales from source → export size. |
| **Output** | An optional post-render action (e.g., write to Xcode `.appiconset`, copy SVG source). |

### One template, many sizes, many destinations

Every entry in a collection's `export` array is either a size or an output action. A single template renders to all of them in one pass:

```json
"export": [
  { "name": "iphone-6.9", "label": "iPhone 6.9\"", "size": { "width": 1320, "height": 2868 } },
  { "name": "iphone-6.7", "label": "iPhone 6.7\"", "size": { "width": 1290, "height": 2796 } },
  { "name": "favicon", "size": { "width": 32, "height": 32 }, "outFile": "public/favicon.png" },
  { "type": "xcode", "path": "../MyApp/Assets.xcassets/AppIcon.appiconset" }
]
```

- Sized entries land in `exports/{collection}/{size}/{template}.png`, or `exports/{collection}/{size}.png` when the collection has a single template
- `outFile` sends a rendered size anywhere in your repo, like your web app's `public/` directory. Use `.png` or `.jpg`: any other extension still receives PNG bytes
- `xcode` fills an Xcode `.appiconset` directly
- `copy-source` copies SVG sources alongside the rendered PNGs

Change the template once, run `npx open-assets render`, and every destination updates. Unchanged templates are skipped automatically.

## End-to-End Screenshot Pipeline

### 1. Initialize

```bash
npx open-assets init
```

Creates an `assets.json`, sample HTML templates in `src/`, a `public/` directory for shared assets, a `dist/` directory, and a `.gitignore` that ignores `exports/` (it replaces any existing `.gitignore`).

### 2. Design with Claude Code

The easiest way to get the skill is the Claude Code plugin marketplace. Inside Claude Code, run:

```
/plugin marketplace add Parra-Inc/open-assets
/plugin install open-assets@open-assets
```

The skill is installed once, works in every project, and updates with `/plugin marketplace update open-assets`.

Alternatively, copy the skill into a single project:

```bash
# Using the built-in command
npx open-assets skills

# Or using the Skills CLI
npx skills add https://github.com/Parra-Inc/open-assets --skill open-assets
```

This copies the skill into `.claude/skills/open-assets/` so Claude Code can use it. Then prompt:

```
Now we want to make beautiful screenshots for this app. Look at the marketing
doc and demographics. Design 8 high-converting App Store screenshots that catch
your eye as you scroll. Use bold headlines with highlighted keywords, phone
mockups with real app screenshots, and close with reviews + a CTA.
```

Claude reads your `assets.json` and `publicDir` to understand the project structure, then creates screenshot HTML files using the design patterns in the skill.

### 3. Preview

```bash
# With Tailwind
concurrently "npx @tailwindcss/cli -i assets/styles.css -o dist/styles.css --watch" "npx open-assets dev"

# Without Tailwind
npx open-assets dev
```

Opens a live preview UI at `http://localhost:3200` with zoom/pan controls and export buttons.

### 4. Export

```bash
npx open-assets render
```

Exports every template at every configured export size into `./exports/`, skipping anything that hasn't changed, organized as `exports/{collection}/{size}/{template}.png` (single-template collections write `exports/{collection}/{size}.png`). `-o` is resolved from your current directory, not the project directory.

### 5. Upload to App Store Connect / Google Play

Upload the exported PNGs to App Store Connect or Google Play Console. Each size subdirectory maps to a device size required by the store.

## Generating Screenshots from UI Tests

Capture real app screenshots via Playwright or XCTest, then use them inside your marketing screenshot templates:

```bash
# 1. Run UI tests to capture app screenshots into public/screenshots/
npx playwright test --project=screenshots

# 2. Export marketing screenshots with those captures embedded
# Captures referenced with a relative <img src> are checksummed, so only templates
# whose captures changed re-render. Add --force if templates load captures by
# script or through root-relative (/...) paths, which the cache can't see.
npx open-assets render
```

Reference captured screenshots in your HTML templates:
```html
<img src="../../public/screenshots/01-home.png" style="width: 100%; height: 100%; object-fit: cover;" />
```

The `assets.json` `command` field stores the export command so automation tools know what to run:
```json
{
  "command": "npx open-assets render"
}
```

## Localization

Ship screenshots in every language you support, from the same templates. Add a localizations file (an iOS `.xcstrings`-inspired format), reference keys in templates with `{{key}}`, and every template renders once per locale:

```json
{
  "sourceLanguage": "en",
  "strings": {
    "hero_title": {
      "localizations": {
        "en": { "value": "Track your tax days" },
        "de": { "value": "Verfolge deine Steuertage" },
        "ja": { "value": "税金の日を追跡する" },
        "ar": { "value": "تتبع أيام الضرائب الخاصة بك" }
      }
    }
  }
}
```

Wire it to a collection in `assets.json`:

```json
{
  "id": "screenshots",
  "localizations": "localizations.json",
  "locales": ["en", "de", "ja", "ar"]
}
```

Then use the keys in any template:

```html
<h1>{{hero_title}}</h1>
```

What you get:

- **Per-locale exports**: output paths become `exports/{collection}/{locale}/{size}/{template}.png`, ready for App Store Connect's per-language screenshot slots
- **RTL support**: right-to-left locales (Arabic, Hebrew, Persian, Urdu, Yiddish, Pashto, Sindhi, Kurdish, Divehi, Uyghur, including region variants like `ar-SA`) set `lang` on `<html>` and `dir="rtl"` on the parent element of each localized text node. `dir` is not set on the root, so layout outside localized text stays as written: use CSS logical properties or `:dir(rtl)` for mirrored layouts
- **Locale-aware numbers**: `{{n:1234}}` renders as `1,234` in English and `1.234` in German via `Intl.NumberFormat`
- **Fallback chain**: exact locale (`es-419`), then base language (`es`), then the source language

Render all locales, or just one:

```bash
npx open-assets render --collection screenshots               # every locale
npx open-assets render --collection screenshots --locale ja   # just Japanese
```

## CLI Commands

### `open-assets dev [dir]`

Start the dev server with a live preview UI and export controls.

```bash
open-assets dev                        # Use current directory
open-assets dev ./screenshots          # Use a specific directory
open-assets dev --port 4000            # Custom port (default: 3200)
open-assets dev --host 0.0.0.0         # Bind to all interfaces (network access)
open-assets dev --no-open              # Don't auto-open browser
open-assets dev --quiet                # Suppress server logs
open-assets dev --ci                   # CI mode (quiet + no browser)
open-assets dev --static-dir ./shared  # Serve additional static directories
open-assets dev --config config.json # Use a custom config filename
```

Options:

<!-- docs-sync:cli:dev -->
| Flag | Env Var | Default | Description |
|------|---------|---------|-------------|
| `-p, --port <port>` | `OPEN_ASSETS_PORT` | `3200` | Port to listen on |
| `-H, --host <host>` | `OPEN_ASSETS_HOST` | `localhost` | Host to bind to |
| `--no-open` | `OPEN_ASSETS_NO_OPEN` | - | Don't auto-open the browser |
| `-q, --quiet` | `OPEN_ASSETS_QUIET` | `false` | Suppress server logs |
| `--ci` | `CI` | `false` | CI mode: no browser, quiet logging |
| `--config <path>` | `OPEN_ASSETS_CONFIG` | `assets.json` | Path to config file |
| `--static-dir <dirs...>` | - | - | Additional static directories to serve |
| `--render-timeout <ms>` | `OPEN_ASSETS_RENDER_TIMEOUT` | `30000` | Puppeteer render timeout in ms |
<!-- /docs-sync -->

### `open-assets render [dir]`

Render assets headlessly via the command line, without opening a browser.

```bash
open-assets render                              # Render everything at every export size
open-assets render --force                      # Re-render everything, ignoring the cache
open-assets render --collection screenshots     # Render a specific collection
open-assets render --template 01-hero           # Render a single template
open-assets render --size iphone-6.9            # Use a named export size
open-assets render --width 1320 --height 2868   # Custom size
open-assets render -o ./build                   # Custom output directory
open-assets render --fast                       # Quicker captures, larger PNGs
open-assets render --explain                    # Say why each output re-renders
open-assets render --dry-run                    # Show what would render, without rendering
open-assets render --accept-existing            # Adopt the lock: record current files, render nothing
open-assets render --json                       # Output results as JSON (for CI)
open-assets render --quiet                      # Suppress progress logs
```

Options:

<!-- docs-sync:cli:render -->
| Flag | Env Var | Default | Description |
|------|---------|---------|-------------|
| `--collection <id>` | - | - | Render only the collection with this ID |
| `--tag <tag>` | - | - | Render only collections with this tag |
| `--template <name>` | - | - | Render only the template with this name |
| `--size <name>` | - | - | Use a named export size from config |
| `--locale <code>` | - | - | Render only this locale (e.g. en, ar, ja) |
| `--width <px>` | - | - | Output width in pixels (custom size) |
| `--height <px>` | - | - | Output height in pixels (custom size) |
| `-f, --force` | - | - | Re-render all assets, ignoring the incremental cache |
| `-o, --output <dir>` | `OPEN_ASSETS_OUTPUT` | `./exports` | Output directory |
| `--config <path>` | `OPEN_ASSETS_CONFIG` | `assets.json` | Path to config file |
| `--render-timeout <ms>` | `OPEN_ASSETS_RENDER_TIMEOUT` | `30000` | Puppeteer render timeout in ms |
| `--fast` | - | - | Faster PNG compression: about 2.5x quicker captures, about 50% larger files, identical pixels |
| `--explain` | - | - | Print why each output is re-rendered (which file or string changed) |
| `--dry-run` | - | - | Show what would render, copy or be kept, without rendering or writing anything |
| `--accept-existing` | - | - | Record the output files on disk as current without rendering (adopt the lockfile without changing images) |
| `--json` | - | - | Output results as JSON (for CI/scripting) |
| `-q, --quiet` | `OPEN_ASSETS_QUIET` | `false` | Suppress progress logs |
| - | `OPEN_ASSETS_CONCURRENCY` | `auto` | Templates rendered at once (see Concurrency) |
| - | `OPEN_ASSETS_REUSE_PAGES` | `auto` | 0 always reloads the page per locale, 1 always reuses it; default reuses it for templates detected as safe |
| - | `OPEN_ASSETS_NO_DEDUPE` | `-` | Set to 1 to render every locale even when two would be identical |
<!-- /docs-sync -->

**Concurrency**: each template is loaded once per locale and screenshotted at
every export size from that single page load. A couple of templates render at a
time, which is where the throughput ceiling sits: Chromium serializes the
capture path, so extra workers queue behind each other instead of adding speed.
The default is `min(cores - 1, 2)`. Raise `OPEN_ASSETS_CONCURRENCY` only if your
templates are unusually slow to lay out relative to how long they take to
capture, and measure before keeping the change.

Localized templates reuse their loaded page for the next locale when that is
safe: templates with no scripts, or only a `lang` MutationObserver. Others reload
per locale. Set `OPEN_ASSETS_REUSE_PAGES=0` to always reload or `=1` to always
reuse. On a 36-locale × 10-template benchmark (`node scripts/bench-render.mjs`,
median of 3) this took a cold render from 55 s to 43 s.

**Fast mode**: `--fast` uses Chrome's faster PNG compression. Captures take about 2.5x less time and files are about 50% larger; pixels are identical. On that benchmark a cold render took 42 s with `--fast` and 104 s without. Use it while iterating, and render without it for files you commit or serve on the web. Re-rendering without `--fast` replaces a PNG with identical pixels only when the new file is at least 10% smaller, so `--fast` files shrink but small encoder differences do not rewrite committed images.

**Selective export**: flags compose naturally:
```bash
# Single template at a single device size
open-assets render --collection screenshots --template 01-hero --size iphone-6.9

# One template at all device sizes
open-assets render --collection screenshots --template 01-hero

# All templates at one device size
open-assets render --collection screenshots --size iphone-6.9

# All templates in one language
open-assets render --collection screenshots --locale ja
```

**Output structure**: `exports/{collection}/{size}/{template}.png` for collections with several templates, `exports/{collection}/{size}.png` for single-template collections, and `exports/{collection}/{locale}/{size}/...` when the collection is localized. `copy-source` files land directly in `exports/{collection}/`.
```
exports/
  screenshots/               # several templates: a folder per size
    iphone-6.9/
      01-hero.png
      02-features.png
    iphone-6.7/
      01-hero.png
      02-features.png
  icon/                      # one template: one file per size
    1024.png
    180.png
  logo/                      # copy-source output sits next to the renders
    logo.svg
    logo-dark.svg
    1024/
      logo.png
      logo-dark.png
```

### `open-assets list [dir]`

List all collections and templates defined in the config.

```bash
open-assets list              # Pretty-print asset tree
open-assets list --json       # Output as JSON
```

Options:

<!-- docs-sync:cli:list -->
| Flag | Env Var | Default | Description |
|------|---------|---------|-------------|
| `--config <path>` | `OPEN_ASSETS_CONFIG` | `assets.json` | Path to config file |
| `--tag <tag>` | - | - | List only collections with this tag |
| `--json` | - | - | Output as JSON |
<!-- /docs-sync -->

### `open-assets validate [dir]`

Validate the config and check that all referenced source files exist.

```bash
open-assets validate          # Check current directory
open-assets validate ./assets # Check specific directory
```

Options:

<!-- docs-sync:cli:validate -->
| Flag | Env Var | Default | Description |
|------|---------|---------|-------------|
| `--config <path>` | `OPEN_ASSETS_CONFIG` | `assets.json` | Path to config file |
| `--fix` | - | - | Interactively fix issues (e.g. remove missing templates) |
<!-- /docs-sync -->

Besides required fields and missing files, `validate` checks that every export size has a name and positive integer dimensions, that each typed output is a known type (`xcode`, `android`, `copy-source`) with its required field, and that every `{{placeholder}}` a template uses (including inside components it includes) resolves to a value in every locale it renders. A placeholder with no value would otherwise render as the literal `{{key}}`.

Returns exit code 1 if any errors are found, useful in CI pipelines.

### `open-assets check [dir]`

Fail if any asset is out of date with `assets.lock`, without rendering. Recomputes every render key from the inputs and compares it with the lock, so it needs no browser and takes seconds. This is what the shared drift workflow runs in CI (see [CI/CD with GitHub Actions](#cicd-with-github-actions)).

```bash
open-assets check                    # exit 0 when every output matches the lock
open-assets check --require-outputs  # also fail on missing output files (committed exports)
open-assets check --json             # machine-readable problems list
```

Options:

<!-- docs-sync:cli:check -->
| Flag | Env Var | Default | Description |
|------|---------|---------|-------------|
| `--collection <id>` | - | - | Check only the collection with this ID |
| `--tag <tag>` | - | - | Check only collections with this tag |
| `--require-outputs` | - | - | Also fail when an output file is missing (for committed exports) |
| `-o, --output <dir>` | `OPEN_ASSETS_OUTPUT` | `./exports` | Output directory used by render |
| `--config <path>` | `OPEN_ASSETS_CONFIG` | `assets.json` | Path to config file |
| `--json` | - | - | Output results as JSON |
<!-- /docs-sync -->

Exits 1 when an input changed without a re-render, an output is not in the lock, an output file differs from the hash in the lock, or the lock was written by an older or newer Open Assets. Missing output files are fine unless `--require-outputs` is set, since `exports/` is usually gitignored.

### `open-assets doctor [dir]`

Diagnose the environment and the project in one pass, with a fix for every problem: Node version, the Chrome build Puppeteer will launch, `assets.json` (every `validate` check), files templates reference (fonts, images, stylesheets), fonts loaded from a remote host, and whether `assets.lock` is current. Nothing is rendered or written.

```bash
open-assets doctor          # human-readable report
open-assets doctor --json   # { ok, failures, warnings, checks: [{ status, label, message, fix }] }
```

Options:

<!-- docs-sync:cli:doctor -->
| Flag | Env Var | Default | Description |
|------|---------|---------|-------------|
| `--config <path>` | `OPEN_ASSETS_CONFIG` | `assets.json` | Path to config file |
| `--json` | - | - | Output results as JSON |
<!-- /docs-sync -->

Exits 1 only on failures (old Node, no Chrome, an invalid config, a corrupt or too-new lock). Missing referenced files, remote fonts and a stale lock are warnings, since gitignored captures are normal.

### `open-assets new [template] [dir]`

Scaffold a ready-to-render template into the project: its files plus a collection in `assets.json` (created if missing). Run it with no template to list them: the `init` presets (`screenshots`, `icon`, `logo`, `wordmark`, `feature-graphic`) and the [template gallery](https://open-assets.dev/templates) (`og`, `twitter`, `ipad`, `mac`, `favicon`, `play-feature-graphic`).

```bash
open-assets new                           # list templates
open-assets new og                        # OG image collection, 3 templates
open-assets new icon --platform ios android
open-assets new og --id og-blog           # a second copy under another id
```

Options:

<!-- docs-sync:cli:new -->
| Flag | Env Var | Default | Description |
|------|---------|---------|-------------|
| `--id <id>` | - | - | Collection id to use instead of the template's |
| `--platform <platforms...>` | - | - | Platforms for the screenshots and icon presets: ios, android, web |
| `--config <path>` | `OPEN_ASSETS_CONFIG` | `assets.json` | Path to config file |
<!-- /docs-sync -->

`new` never overwrites a file or reuses a collection id; it exits 1 and says which.

### `open-assets add <collection|template|size> [dir]`

Add to an existing config interactively, choosing from presets or entering custom values.

```bash
open-assets add collection    # New collection: App Store screenshots, icon, logo, OG image, Play feature graphic, banner, or custom
open-assets add template      # New HTML or SVG template in an existing collection
open-assets add size          # New export size (device presets or custom)
```

`add collection` options:

<!-- docs-sync:cli:add-collection -->
| Flag | Env Var | Default | Description |
|------|---------|---------|-------------|
| `--config <path>` | `OPEN_ASSETS_CONFIG` | `assets.json` | Path to config file |
<!-- /docs-sync -->

`add template` options:

<!-- docs-sync:cli:add-template -->
| Flag | Env Var | Default | Description |
|------|---------|---------|-------------|
| `--config <path>` | `OPEN_ASSETS_CONFIG` | `assets.json` | Path to config file |
<!-- /docs-sync -->

`add size` options:

<!-- docs-sync:cli:add-size -->
| Flag | Env Var | Default | Description |
|------|---------|---------|-------------|
| `--config <path>` | `OPEN_ASSETS_CONFIG` | `assets.json` | Path to config file |
<!-- /docs-sync -->

### `open-assets skills [dir]`

Install Claude Code skills into your project. Copies skill files to `.claude/skills/` so Claude Code can generate and manage marketing assets.

```bash
open-assets skills            # Install to current project
open-assets skills ./my-app   # Install to a specific project

# Or using the Skills CLI
npx skills add https://github.com/Parra-Inc/open-assets --skill open-assets
```

Options:

<!-- docs-sync:cli:skills -->
This command has no options.
<!-- /docs-sync -->

Prefer a global, per-user install? Use the Claude Code plugin marketplace instead: the skill then works in every project without copying files:

```
/plugin marketplace add Parra-Inc/open-assets
/plugin install open-assets@open-assets
```

### `open-assets install [dir]`

Restore every import listed in `dependencies` into the imports directory. When `assets.lock` already covers the config and every file is in the shared cache, it makes no network calls. `render` and `dev` run it for you.

```bash
open-assets install
```

Options:

<!-- docs-sync:cli:install -->
| Flag | Env Var | Default | Description |
|------|---------|---------|-------------|
| `--config <path>` | `OPEN_ASSETS_CONFIG` | `assets.json` | Path to config file |
| `--json` | - | - | Output results as JSON |
| `-q, --quiet` | - | - | Suppress progress logs |
<!-- /docs-sync -->

### `open-assets add-dep <name> <git>`

Add another repo as a dependency and install it. Without `--import`, it lists what the repo publishes.

```bash
open-assets add-dep tax-days github:Parra-Inc/tax-days --path marketing \
  --import exports/icon/1024.png 'exports/screenshots/*/iphone-6.9/01-hero.png'
```

Options:

<!-- docs-sync:cli:add-dep -->
| Flag | Env Var | Default | Description |
|------|---------|---------|-------------|
| `--import <globs...>` | - | - | Publisher output paths to import, as globs (e.g. exports/icon/1024.png 'exports/screenshots/**') |
| `--ref <ref>` | - | `main` | Branch, tag or commit to follow |
| `--path <dir>` | - | - | Folder of the publisher's assets.json inside its repo |
| `-C, --dir <dir>` | - | `.` | Project directory containing assets.json |
| `--force` | - | - | Replace an existing dependency with the same name |
| `--config <path>` | `OPEN_ASSETS_CONFIG` | `assets.json` | Path to config file |
<!-- /docs-sync -->

### `open-assets imports <git>`

List the output paths a repo publishes at the tip of its ref, to write `imports` globs. Takes a dependency name from `assets.json` or a git URL.

Options:

<!-- docs-sync:cli:imports -->
| Flag | Env Var | Default | Description |
|------|---------|---------|-------------|
| `--ref <ref>` | - | `main` | Branch, tag or commit |
| `--path <dir>` | - | - | Folder of the publisher's assets.json inside its repo |
| `-C, --dir <dir>` | - | `.` | Project directory containing assets.json |
| `--config <path>` | `OPEN_ASSETS_CONFIG` | `assets.json` | Path to config file |
<!-- /docs-sync -->

### `open-assets outdated [deps...]`

Show which dependencies have new commits and how many imports changed or need review. Changes nothing.

Options:

<!-- docs-sync:cli:outdated -->
| Flag | Env Var | Default | Description |
|------|---------|---------|-------------|
| `-C, --dir <dir>` | - | `.` | Project directory containing assets.json |
| `--config <path>` | `OPEN_ASSETS_CONFIG` | `assets.json` | Path to config file |
| `--json` | - | - | Output results as JSON |
<!-- /docs-sync -->

### `open-assets upgrade [deps...]`

Move dependencies to the latest commit of their ref. Imports whose pixels changed but whose shape did not are applied. Imports whose size, format or transparency changed, or that were removed upstream, stay on their current commit until accepted.

```bash
open-assets upgrade                       # every dependency
open-assets upgrade --dry-run             # show what would change
open-assets upgrade --accept tax-days:screenshots/**   # accept held imports, offline
open-assets upgrade --accept-all
```

Options:

<!-- docs-sync:cli:upgrade -->
| Flag | Env Var | Default | Description |
|------|---------|---------|-------------|
| `--all` | - | - | Upgrade every dependency (the default when none are named) |
| `--accept <imports...>` | - | - | Accept held imports, as dep:path (globs allowed, dep alone accepts all of it) |
| `--accept-all` | - | - | Accept every held import |
| `--dry-run` | - | - | Show what would change without writing anything |
| `-C, --dir <dir>` | - | `.` | Project directory containing assets.json |
| `--config <path>` | `OPEN_ASSETS_CONFIG` | `assets.json` | Path to config file |
| `--json` | - | - | Output results as JSON |
<!-- /docs-sync -->

### `open-assets review [dir]`

Write and open a page showing each held import before and after, the reasons it was held, and every output that uses it, rendered with the current and proposed import and the share of pixels that changed.

Options:

<!-- docs-sync:cli:review -->
| Flag | Env Var | Default | Description |
|------|---------|---------|-------------|
| `--no-render` | - | - | Skip rendering affected outputs before and after |
| `--no-open` | - | - | Write the page without opening it |
| `-o, --output <dir>` | `OPEN_ASSETS_OUTPUT` | `./exports` | Output directory used by render |
| `--config <path>` | `OPEN_ASSETS_CONFIG` | `assets.json` | Path to config file |
<!-- /docs-sync -->

### `open-assets init [dir]`

Scaffold a new project with a `assets.json`, sample HTML templates, and a `public/` directory.

```bash
open-assets init              # Current directory
open-assets init ./my-assets  # Specific directory
```

Options:

<!-- docs-sync:cli:init -->
This command has no options.
<!-- /docs-sync -->

## Manifest Format

Your project needs a `assets.json` at its root. This file defines the collections shown in the viewer and all export options.

```json
{
  "version": 1,
  "name": "My App",
  "publicDir": "public",
  "command": "npx open-assets render",
  "collections": [ ... ]
}
```

### Root Fields

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `$schema` | string | no | `https://unpkg.com/@open-assets/open-assets/schema/assets.schema.json` gives editors completion and validation (`init` and `new` add it) |
| `version` | number | no | Manifest schema version (`1`). Recommended; not read by the CLI today |
| `name` | string | yes | App display name |
| `publicDir` | string | no | Directory for shared assets (auto-served by dev server) |
| `command` | string | no | Export command for automation tools and CI |
| `tags` | array | no | Tag definitions (`{ id, label }`) for grouping collections |
| `collections` | array | yes | Asset collection definitions |
| `defaultLocalization` | string | no | Locale the dev server previews first |
| `dependencies` | object | no | Other repos whose exports this project imports (see [Importing Assets from Other Repos](#importing-assets-from-other-repos)) |
| `importsDir` | string | no | Gitignored folder imports are restored into (default `imports`) |
| `review` | object | no | Which upstream changes `upgrade` holds for review: `dimensions`, `format`, `alpha` (booleans, default true) and `bytesChange` (fraction, default `0.5`, `false` to turn off) |

### Collection Schema (Unified)

All collections follow the same structure. No `type` field needed.

```json
{
  "id": "screenshots",
  "label": "App Store Screenshots",
  "sourceSize": { "width": 440, "height": 956 },
  "borderRadius": 4,
  "templates": [
    { "src": "assets/screenshots/01-hero.html", "name": "01-hero", "label": "Hero" },
    { "src": "assets/screenshots/02-features.html", "name": "02-features", "label": "Features" }
  ],
  "export": [
    { "name": "iphone-6.9", "label": "iPhone 6.9\"", "size": { "width": 1320, "height": 2868 } },
    { "name": "iphone-6.7", "label": "iPhone 6.7\"", "size": { "width": 1290, "height": 2796 } },
    { "type": "xcode", "path": "../MyApp/Assets.xcassets/AppIcon.appiconset" }
  ]
}
```

| Field | Type | Description |
|-------|------|-------------|
| `id` | string | Unique collection identifier (used in CLI `--collection`) |
| `label` | string | Display name in the collection selector |
| `tags` | array | Tag ids applied to this collection (filter renders with `--tag`) |
| `sourceSize` | object | `{ width, height }`: the dimensions templates are authored at |
| `borderRadius` | number | Border radius for preview frames (px) |
| `background` | string | Optional CSS background behind the template when rendering with `render` (the dev server's export buttons do not apply it) |
| `localizations` | string | Path to a localizations JSON file (see [Localization](#localization)) |
| `locales` | array | Optional locale filter. Omit to render every locale in the localizations file |
| `templates` | array | Source files to render |
| `templates[].src` | string | Path to HTML/SVG file (relative to project root) |
| `templates[].name` | string | Filename for exports (used by `--template` flag) |
| `templates[].label` | string | Display label |
| `export` | array | Array of export sizes and output actions |
| `export[].name` | string | Size identifier (used by `--size` flag) |
| `export[].label` | string | Display label |
| `export[].size` | object | `{ width, height }`: output dimensions in pixels |
| `export[].outFile` | string | Optional output path for this size, relative to the project directory (use .png or .jpg; other extensions get PNG bytes) |
| `export[].type` | string | Output action type (`xcode`, `android`, `copy-source`). Entries with `type` are post-render actions, not sizes |
| `customExport` | object | Optional `{ defaultWidth, defaultHeight }` for custom size UI |
| `inputs` | array | Extra files that change a render (paths with `{locale}` and `{template}` placeholders), for files a script loads that the cache cannot see |
| `dedupeLocales` | boolean | Default `true`: locales that resolve to the same strings and files render once and are copied. Set `false` if template scripts read the exact locale |

### Output Types

Export entries with a `type` field are outputs. `xcode` and `android` are cached in `assets.lock` like any image and run even when the collection has no size entries; they are skipped when `--size`/`--locale` filters out the collection. `render` ignores an unknown `type`; `validate` reports it:

| Type | Config | Description |
|------|--------|-------------|
| `xcode` | `{ "type": "xcode", "path": "..." }` | Render the collection's first template at its source size into the `.appiconset`, replacing `Contents.json` with a single universal iOS entry and deleting other PNG/JPG files in that folder |
| `android` | `{ "type": "android", "path": "app/src/main/res" }` | Render the collection's first template into `mipmap-{mdpi,hdpi,xhdpi,xxhdpi,xxxhdpi}/ic_launcher.png` (48 to 192px). Options: `name` (default `ic_launcher`), `round: true` adds `ic_launcher_round.png` at every density, `playStore: true` adds a 512px `ic_launcher-playstore.png` |
| `copy-source` | `{ "type": "copy-source", "format": "svg" }` | Copy source files into `exports/{collection}/`, recorded in `assets.lock` so other repos can import them (any format, e.g. `"png"` for a raw screenshot) |

### Shared Components

Put a logo, device frame or badge in its own HTML file and include it from any template:

```html
<oa-include src="../components/device-frame.html"></oa-include>
```

The file's markup replaces the element when rendering and in the dev server. Includes nest, relative URLs inside a component (`src`, `href`, `url()`) are rewritten to work from the including template, and `{{placeholders}}` inside components are localized. Editing a component re-renders every template that includes it. Scripts inside an included file do not run; load shared scripts from the template.

### Example Collections

**Screenshots** (8 templates × 4 iPhone sizes):
```json
{
  "id": "screenshots",
  "label": "App Store Screenshots",
  "sourceSize": { "width": 440, "height": 956 },
  "borderRadius": 4,
  "templates": [
    { "src": "assets/screenshots/01-hero.html", "name": "01-hero", "label": "Hero" },
    { "src": "assets/screenshots/02-import.html", "name": "02-import", "label": "Import" }
  ],
  "export": [
    { "name": "iphone-6.9", "label": "iPhone 6.9\"", "size": { "width": 1320, "height": 2868 } },
    { "name": "iphone-6.7", "label": "iPhone 6.7\"", "size": { "width": 1290, "height": 2796 } },
    { "name": "iphone-6.5", "label": "iPhone 6.5\"", "size": { "width": 1284, "height": 2778 } },
    { "name": "iphone-6.1", "label": "iPhone 6.1\"", "size": { "width": 1179, "height": 2556 } }
  ]
}
```

**App Icon** (1 template × many Apple sizes + Xcode output):
```json
{
  "id": "icon",
  "label": "App Icon",
  "sourceSize": { "width": 1024, "height": 1024 },
  "borderRadius": 224,
  "templates": [
    { "src": "assets/icon.html", "name": "icon", "label": "App Icon" }
  ],
  "export": [
    { "name": "1024", "label": "1024px", "size": { "width": 1024, "height": 1024 } },
    { "name": "180", "label": "180px", "size": { "width": 180, "height": 180 } },
    { "name": "120", "label": "120px", "size": { "width": 120, "height": 120 } },
    { "type": "xcode", "path": "../MyApp/Assets.xcassets/AppIcon.appiconset" }
  ]
}
```

**Icon Explorations** (3 concept variants × preview sizes):
```json
{
  "id": "icon-explorations",
  "label": "Icon Explorations",
  "sourceSize": { "width": 1024, "height": 1024 },
  "borderRadius": 224,
  "templates": [
    { "src": "assets/icons/concept-a.html", "name": "concept-a", "label": "Concept A" },
    { "src": "assets/icons/concept-b.html", "name": "concept-b", "label": "Concept B" },
    { "src": "assets/icons/seasonal-winter.html", "name": "seasonal-winter", "label": "Winter" }
  ],
  "export": [
    { "name": "1024", "label": "1024px", "size": { "width": 1024, "height": 1024 } },
    { "name": "512", "label": "512px", "size": { "width": 512, "height": 512 } }
  ]
}
```

**Logo** (3 variants + SVG source copy):
```json
{
  "id": "logo",
  "label": "Logo",
  "sourceSize": { "width": 940, "height": 940 },
  "templates": [
    { "src": "assets/logo.svg", "name": "logo", "label": "Logo" },
    { "src": "assets/logo-dark.svg", "name": "logo-dark", "label": "Dark" },
    { "src": "assets/wordmark.svg", "name": "wordmark", "label": "Wordmark" }
  ],
  "export": [
    { "name": "2048", "label": "2048px", "size": { "width": 2048, "height": 2048 } },
    { "name": "1024", "label": "1024px", "size": { "width": 1024, "height": 1024 } },
    { "name": "512", "label": "512px", "size": { "width": 512, "height": 512 } },
    { "type": "copy-source", "format": "svg" }
  ]
}
```

**OG Images** (social cards):
```json
{
  "id": "og-images",
  "label": "Social Cards",
  "sourceSize": { "width": 1200, "height": 630 },
  "templates": [
    { "src": "assets/og/default.html", "name": "default", "label": "Default OG" }
  ],
  "export": [
    { "name": "og", "label": "OG Image", "size": { "width": 1200, "height": 630 } }
  ]
}
```

**Favicons** (1 template × many sizes):
```json
{
  "id": "favicon",
  "label": "Favicons",
  "sourceSize": { "width": 512, "height": 512 },
  "templates": [
    { "src": "assets/favicon.html", "name": "favicon", "label": "Favicon" }
  ],
  "export": [
    { "name": "512", "label": "512px", "size": { "width": 512, "height": 512 } },
    { "name": "192", "label": "192px", "size": { "width": 192, "height": 192 } },
    { "name": "32", "label": "32px", "size": { "width": 32, "height": 32 }, "outFile": "public/favicon.png" },
    { "name": "16", "label": "16px", "size": { "width": 16, "height": 16 } },
    { "name": "apple-touch", "label": "Apple Touch Icon", "size": { "width": 180, "height": 180 }, "outFile": "public/apple-touch-icon.png" }
  ]
}
```

## Incremental Builds with assets.lock

`render` writes `assets.lock`, which records a render key for every output: a hash of everything that can change its pixels. On the next run, outputs whose key matches and whose file on disk is the one recorded are skipped. Nothing changed means no browser is launched at all.

```
$ open-assets render
  Rendering 01-hero [de] (2 sizes)...

Done. 2 asset(s) rendered, 718 skipped (unchanged) in 1.5s.
```

**What the key covers**:

- the template and every local file it pulls in, followed to any depth (stylesheets, `@import`, fonts and images in CSS `url()`, nested SVG);
- the localized strings the template actually uses, after fallback, in that locale only. Editing one German headline re-renders only the German images of templates that use that key;
- per-locale files: a reference to the source-language capture (for example `public/screenshots/en/01.png`) also tracks `public/screenshots/<locale>/01.png`, matching the `data-locale-img` swap. Declare anything else in the collection's `inputs`;
- the export size, format, `background` and `sourceSize`;
- the renderer version, which only changes when an Open Assets release changes pixels.

**Identical locales render once**: locales that resolve to the same strings and files (en-GB and en-AU falling back to en, say) share a key, so one render is copied to the others. Set `"dedupeLocales": false` on a collection to turn this off.

**See why something re-renders**: `open-assets render --explain` prints the reason for each output, such as `strings[de].hero_title changed` or `assets/fonts/Inter.woff2 changed`.

**Committed images stay put**: when a re-render produces the same pixels as the PNG already on disk, the existing file is kept untouched, so committed images change only when the picture does, not when Chrome or the PNG encoder does.

**Adopting the lock in an existing project**: upgrading from a v1 lock keeps every output whose v1 checksums still match, without rendering. If your images come from inputs that are not in the repo (UI-test captures, say) and must not change, run `open-assets render --accept-existing` once: it records the files on disk as current, renders nothing and changes only `assets.lock`. Preview either with `--dry-run`.

**Versioned**: the lock records `lockfileVersion` (`2`, or `3` when it has `dependencies`), `renderer` and the `tool` version that wrote it. An older lock is upgraded on the next `render` (commit the result). A lock written by a newer Open Assets is refused with a message to upgrade, and never overwritten.

**Commit it**. The lock is deterministic (sorted, no timestamps), so its diff shows exactly what changed. `.open-assets/` holds a local file-stat cache and should be gitignored (`init` does this).

## Importing Assets from Other Repos

One repo can build from the exports of others. An ads repo, say, imports each app's icon and screenshots and lays them out into ads. Any repo that runs `open-assets render` can be imported from; it needs no changes.

```json
{
  "name": "Ads",
  "dependencies": {
    "tax-days": {
      "git": "github:Parra-Inc/tax-days",
      "ref": "main",
      "path": "marketing",
      "imports": ["exports/icon/1024.png", "exports/screenshots/*/iphone-6.9/*.png"]
    }
  },
  "collections": [ ... ]
}
```

- `git` is any git URL, or `github:Org/repo`. Private repos use your own git credentials.
- `ref` is a branch, tag or commit (default `main`). `assets.lock` pins the exact commit, so builds are reproducible and nothing moves until you upgrade.
- `path` is the folder of the publisher's `assets.json`, when it is not the repo root.
- `imports` are globs over the output paths in the publisher's `assets.lock`. List them with `open-assets imports <dep>`.

Imports are restored into `imports/<dep>/`, with the leading `exports/` dropped (an output outside the publisher's folder, like an Xcode icon at `../apps/ios/...`, lands under `imports/<dep>/_up/apps/ios/...`), and `imports/` is added to `.gitignore`. Templates use them like any local file:

```html
<img src="../imports/tax-days/icon/1024.png">
<img src="../imports/tax-days/screenshots/en/iphone-6.9/01-hero.png" data-locale-img>
```

Because they are plain files, the render cache tracks them: when an import changes, only the outputs that use it re-render, and a reference to the `en` screenshot follows the locale being rendered.

**How files are fetched**: `install` reads only the publisher's `assets.lock` at the locked commit (a shallow, blob-less fetch). Each export is stored in a shared cache (`~/.cache/open-assets/objects`, or `OPEN_ASSETS_CACHE_DIR`) under its sha256, so a file that is the same across commits is never fetched twice. On a miss, a committed export is fetched as a single file. A gitignored export is rendered once from the publisher's own source at that commit, and accepted only if its render key matches the publisher's lock. Exports stored in Git LFS are fetched through `git lfs` (install it with `brew install git-lfs`); the LFS oid is the file's sha256, so a cached one needs no fetch.

**What the lock records**: each import's commit, the publisher's render key, its sha256, and its width, height, format, transparency and size. Each import has its own commit, so one held import can stay behind while the rest move on.

**Upgrading**: `open-assets outdated` shows what moved. `open-assets upgrade` applies changes where only the pixels changed and holds anything whose size, format or transparency changed, or that was removed upstream. `open-assets review` opens a page with every held import and the outputs that use it rendered both ways; accept with `open-assets upgrade --accept <dep:path>`. What counts as a shape change is set by `review` in `assets.json`.

**In CI**: `open-assets check` also fails when `assets.json` and the lock disagree, when an import file differs from the lock, or when outputs were rendered from a different version of an import. A scheduled job that runs `open-assets upgrade` and opens a PR keeps everything current.

## CI/CD with GitHub Actions

**Fail PRs that forget to re-render**: the shared drift workflow runs `open-assets check`, which recomputes every key and fails when an input changed without a re-render, an output was edited by hand, or the lock is from an older or newer Open Assets. It only hashes files, so it needs no Chromium and takes seconds. Gitignored inputs (captures, a built stylesheet) that are absent from the CI checkout are taken from the hashes recorded in the lock.

```yaml
# .github/workflows/assets-drift.yml
name: Assets drift
on:
  pull_request:
    paths: ["assets/**", "**/assets.json", "**/assets.lock", "**/localizations.json"]
jobs:
  drift:
    uses: Parra-Inc/open-assets/.github/workflows/drift.yml@v1
    with:
      working-directory: assets   # where assets.json lives
```

A failure names each stale output and why:

```
✗ 2 output(s) are out of date with assets.lock
  exports/screenshots/de/iphone-6.9/01-hero.png   strings[de].hero_title changed
  exports/screenshots/de/iphone-6.7/01-hero.png   strings[de].hero_title changed
Run `npx open-assets render` and commit assets.lock.
```

Inputs: `version` (default `latest`), and `require-outputs: true` if you commit your exports and want missing files to fail too.

**Export screenshots on push**:

```yaml
name: Export Marketing Assets
on:
  push:
    paths:
      - 'marketing/screenshots/**'
      - 'marketing/screenshots/assets.json'
jobs:
  export:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci
      - run: npx open-assets validate
      - run: npx open-assets render --json --quiet
      - uses: actions/upload-artifact@v4
        with:
          name: screenshots
          path: exports/
```

## Common Export Sizes

<!-- docs-sync:sizes -->
| Platform | Label | Name | Width | Height |
|----------|-------|------|-------|--------|
| App Store | iPhone 6.9" | `iphone-6.9` | 1320 | 2868 |
| App Store | iPhone 6.7" | `iphone-6.7` | 1290 | 2796 |
| App Store | iPhone 6.5" | `iphone-6.5` | 1284 | 2778 |
| App Store | iPhone 6.1" | `iphone-6.1` | 1179 | 2556 |
| App Store | iPad 13" | `ipad-13` | 2064 | 2752 |
| App Store | iPad 12.9" | `ipad-12.9` | 2048 | 2732 |
| App Store | App icon | `app-icon` | 1024 | 1024 |
| Mac App Store | Retina | `mac-retina` | 2880 | 1800 |
| Play Store | Phone | `phone` | 1080 | 1920 |
| Play Store | Phone (tall) | `phone-tall` | 1080 | 2400 |
| Play Store | 7" Tablet | `tablet-7` | 1200 | 1920 |
| Play Store | 10" Tablet | `tablet-10` | 1600 | 2560 |
| Play Store | Feature graphic | `feature-graphic` | 1024 | 500 |
| Play Store | App icon | `play-icon` | 512 | 512 |
| Product Hunt | Gallery | `product-hunt` | 1270 | 760 |
| Slack | App icon | `slack-app-icon` | 512 | 512 |
| Web | OG image | `og` | 1200 | 630 |
| Web | X / Twitter card | `twitter-card` | 1200 | 675 |
| Web | PWA icon (large) | `pwa-512` | 512 | 512 |
| Web | PWA icon | `pwa-192` | 192 | 192 |
| Web | Apple touch icon | `apple-touch-icon` | 180 | 180 |
| Web | Favicon | `favicon-32` | 32 | 32 |
| Web | Favicon (small) | `favicon-16` | 16 | 16 |
<!-- /docs-sync -->

## File Structure Convention

```
project/
  assets.json
  assets.lock              # Auto-generated cache (commit this)
  localizations.json         # Localized strings (optional)
  public/                    # Shared assets (configured via publicDir)
    logo-round.png
    social/
      youtube.svg
    screenshots/             # Real app screenshots from UI tests
      01-home.png
  assets/
    styles.css               # Tailwind input
    icon.html                # App icon template
    logo.svg                 # Vector logo template
    icons/                   # Icon concept explorations
      concept-a.html
      concept-b.html
    screenshots/
      01-hero.html
      02-features.html
    og/                      # OG image templates
      default.html
  dist/
    styles.css               # Compiled Tailwind
  exports/                   # Rendered output (gitignored by init; commit it if you want renders reviewed in PRs)
    screenshots/
      iphone-6.9/
        01-hero.png
      iphone-6.7/
    icon/
      1024.png
    logo/
      logo.svg
```

## License

MIT
