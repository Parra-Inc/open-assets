---
title: Open Assets error audit
date: 2026-11-25
window: 2026-11-23T16:17:04Z to 2026-11-25T16:17:04Z (2d)
workers: open-assets-web-production, open-assets-docs-production
layers: invocations, logs, zone, grafana
layers_failed: none
layer2_warnings: none
logs_truncated: false
data: ./2026-11-25/
---

# Open Assets error audit

**Verdict in three sentences.** Production is clean: both deployed Workers returned 0 errors in 1,821 invocations, Workers Logs shows no error-level events (exact, unsampled), and open-assets.dev had 0 edge 5xx. The only non-zero numbers are client `fetch` error spans (40.37%, all 404/405 for scanner probes and guessed paths, with the server spans at 0 errors), which is the static-assets Worker correctly refusing paths that do not exist. Nothing needs fixing; the one firing Grafana rule in the window is a fleet-wide GitHub Actions billing alert, not an Open Assets failure.

## Numbers

| | This run | Last run (2026-11-16) |
| --- | --- | --- |
| Worker errors (layer 1, deployed versions) | 0 of 1,821 (web 943, docs 878) | 0 of 3,626 (3 days) |
| Error rate (deployed versions) | 0.00% | 0% |
| Versionless failures (local dev, excluded) | 0 | 0 |
| Distinct error groups (layer 2) | 0 | 0 |
| Log events (layer 2; `~` = estimate) | 0 error-level; web 948 lines, docs 882 lines, all `info` (exact, unsampled) | 0 error-level |
| Edge 5xx (layer 3, whole UTC days) | 0 of 3,977 on open-assets.dev (404 766, 403 692 edge scanner blocks, 405 9) | 0 of 9,376 |
| Grafana alerts firing / pending (G1) | 0 for this app (no Open Assets folder or rule); fleet folder shows 1 firing, GitHub Actions billing, not this app | 0 firing / 1 pending (fleet domain expiry) |
| Grafana 5xx by path, top path (G2) | 0 of 948 web and 0 of 882 docs log lines (`logs.fivexx` empty) | 0 of 1,709 web |
| Error spans (G3 spanmetrics; job-canceled apart) | web client `fetch` 401 of 948 (42.30%); docs client `fetch` 338 of 883 (38.28%); server spans 0 errors | 1,231 of 1,711 client `fetch` (71.95%) |
| GA `exception` events | not collected (web only, no GA tag that captures exceptions) | not collected |
| Crashlytics fatals / ASC TF crashes | not applicable (web only) | not applicable |

Deployed versions this run: open-assets-web-production `ff60fa52-0534-4a42-9edd-8c73e33456b5`, open-assets-docs-production `5340cff1-c2f9-4f57-85cb-cfcc3d399ca6`. Last run they were `d3454148-d62f-4c95-9168-e9e88fbcc649` (web) and `0e853839-38ff-47ff-a782-49eee1836571` (docs). The version changed after the 2026-11-16 audit, which lines up with the 2026-11-17 commits `8e118aa` (SEO foundation, #27), `01cc183` (export-type docs, templates gallery, sizes and alternatives pages, #32) and `f433e6d` (pad related and template cards, #33). Both Workers ran a single version through the whole window, and no error appears at any version boundary because there are no errors.

Comparison note: the 71.95% to 40.37% drop in client fetch spans is the scanner mix, not a fix or a regression. The raw count of error spans (739 of 1,831) is small in absolute terms.

Grafana discrepancy: the collector summary reported 0 firing. The raw `grafana.json` folder counts show 1 firing in the Fleet folder, and a live rule read at 2026-11-25T16:18Z showed two firing Fleet rules: "Fleet: GitHub Actions jobs not started" (billing or spending limit, `project: fleet`, `severity: page`) and "Fleet: Ad campaign stopped spending" (`severity: info`). Neither has an Open Assets label, and this app has no alert rule, so neither is a finding for this app. The GitHub billing rule does matter fleet-wide because it blocks CI and deploy jobs, and belongs in the fleet billing check rather than here.

## Fix now

Nothing. No layer shows a user-facing or server-side failure for Open Assets.

## Batch

Nothing required. Optional: if GA or Search Console ever shows an external referrer for the guessed `/sizes/...` or `/templates/...` paths listed under Deliberately skipped, add a redirect to the nearest real slug. Nothing in the repo links to them, so there is no code to change today.

## Deliberately skipped

- **Client `fetch` error spans, 401 on web (42.30%) and 338 on docs (38.28%), status 404/405.** These are the `env.ASSETS.fetch` subrequest from `apps/web/custom-worker.ts`, and the Worker never throws. Spanmetrics classes any 4xx client span as "error". Paths are scanner sweeps for secrets and config (`/app/.env`, `/backend/.env`, `/admin/.env` and about 60 other `*.env` and config variants, `/_profiler/phpinfo`, `/phpinfo`, `/config.js`, `/.DS_Store`, `/.htaccess`, `/.netrc`, `/.pgpass`, `/elmah.axd`, `/v2/_catalog`, `/wp/`, `/wordpress/`). The 405s are POST to `/` on web. The server GET, POST and HEAD spans all show 0 errors, which confirms the Worker is healthy. Magnitude is from spanmetrics; the TraceQL sample (652 rows, 882 events) is approximate. No file is defective, so `located:false`. The edge already blocked 692 requests with 403 this window on open-assets.dev, so scanner noise is handled at the edge.
- **Guessed-slug 404s with 2 to 3 events each (web and docs).** `/sizes/ipad-13`, `/sizes/google-play-screenshots`, `/sizes/product-hunt-gallery`, `/sizes/google-play-feature-graphic`, `/templates/app-logo`, `/templates/social-header`, and `/compare` on web. The `/sizes/` route is `dynamicParams = false` and its real slugs live in `apps/web/data/size-pages.ts` (`app-store-screenshots`, `iphone`, `og-image`, `favicon`, `app-icon-ios`), so these are not valid pages. `/compare` has no web route; the comparison content is `apps/docs/content/docs/compare.mdx` on the docs host. A search of `apps/web` found no in-repo link to any of these paths, so they are crawler or probe guesses. Expected 404s, not a defect.
- **Edge 403 on open-assets.dev (692 requests).** Scanner blocks at the Cloudflare edge (fleet scanner-block rule), working as designed.
- **clientDisconnected**: 2 requests on open-assets-docs-production (`5340cff1`). Client closed the connection; not an error.
- **Versionless (local `wrangler dev`) layer 1 failures**: 0. Both Workers show `versionless.requests: 0` and `onlyTraffic: false`.
- **Fleet Grafana alerts firing in the window**: "Fleet: GitHub Actions jobs not started" and "Fleet: Ad campaign stopped spending". Fleet-wide, not attributable to Open Assets; see the Grafana discrepancy note above.

## Blind spots

What this audit could not see:
- Workers with observability disabled: none. Both Workers export logs and traces to Grafana (`grafana.json` → `coverage.exporting`, `notExported: []`).
- Layer 2 warnings: none. `logs.json` → `warnings: []`, `exact: true`, `querySampled: 0`, `storedSampled: 0`, so layer 2 is clean, not unknown. No manual query (`logs-manual.json`) was needed.
- Layer 2 counts marked `~`: none.
- Layer 2 truncation: none. The 2-day window is inside 7-day retention.
- Layer 3 whole UTC days: `zone.json` (account-wide, at `~/Developer/Repos/docs/errors/reports/2026-11-25/zone.json`) has open-assets.dev daily rollups from 2026-11-23T00:00Z. That is 16.2 hours before the window opened and 0 hours after the window closed (`zone.coverage`). No 5xx on any day, so the overhang does not change the result.
- Grafana history: web and docs both have data from 2026-11-23T15:00Z, about 1 hour 17 minutes before the window opened, so the window is fully covered.
- Grafana rules: the collector's `alerts.rules` array is empty and the Fleet folder count of 1 firing could not be attributed from the export alone. The live rule read resolved the two firing Fleet rules; neither carries an Open Assets label.
- Any layer that returned `ok: false`: none. All layers returned `ok: true`.
- Build and deploy failures: not covered (the cloudflare-builds MCP needs OAuth).
- Per-path 5xx detail: no 5xx to drill into.
- GA tag does not capture JS exceptions (edge gtag config only).
- Crashlytics: not applicable (Open Assets is web only).
- Collector note: `grafana-errors.mjs` returned permission denied (exit 126) when run directly, so it was run with `node <script>`; output content is unchanged.

## Outcome

Nothing to fix; no Phase 5.
