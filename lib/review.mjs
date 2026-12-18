import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "fs";
import { join, relative, sep } from "path";
import { pendingImports, importPath, readObject, hasObject, affectedOutputs } from "./deps.mjs";
import { FileHasher } from "./cache.mjs";
import { planAssets } from "./plan.mjs";
import { decodePng } from "./png.mjs";

const PREVIEW_MAX = 480;

/**
 * Build the review page for held imports: each one's current and proposed
 * file with the reasons it was held, and every output of this project that
 * uses it. With `render`, each affected template is rendered once with the
 * current import and once with the proposed one, with the share of pixels
 * that changed, because a new aspect ratio usually shows up as a bad crop in
 * the ad rather than in the import itself.
 *
 * @returns {Promise<{ path: string|null, items: object[] }>}
 */
export async function buildReview(projectDir, manifest, lock, opts = {}) {
  const held = pendingImports(lock);
  const dir = join(projectDir, ".open-assets", "review");
  rmSync(dir, { recursive: true, force: true });
  if (held.length === 0) return { path: null, items: [] };
  mkdirSync(dir, { recursive: true });

  const items = [];
  let plan = null;
  if (opts.render) {
    plan = planAssets(projectDir, manifest, { output: opts.output }, { lock, hasher: new FileHasher(projectDir, { persist: false }) });
  }

  for (const [n, h] of held.entries()) {
    const abs = importPath(projectDir, manifest, h.dep, h.rel);
    const id = `i${n}`;
    const ext = h.current.format === "jpeg" ? "jpg" : h.current.format === "unknown" ? "bin" : h.current.format;
    const item = { id, dep: h.dep, rel: h.rel, current: h.current, pending: h.pending, outputs: affectedOutputs(projectDir, manifest, lock, abs), renders: [] };
    if (hasObject(h.current.sha256)) {
      writeFileSync(join(dir, `${id}-current.${ext}`), readObject(h.current.sha256));
      item.currentFile = `${id}-current.${ext}`;
    }
    if (!h.pending.removed && hasObject(h.pending.sha256)) {
      const pext = h.pending.format === "jpeg" ? "jpg" : h.pending.format === "unknown" ? "bin" : h.pending.format;
      writeFileSync(join(dir, `${id}-proposed.${pext}`), readObject(h.pending.sha256));
      item.proposedFile = `${id}-proposed.${pext}`;
    }
    if (plan && item.proposedFile && existsSync(abs)) {
      item.renders = await renderBeforeAfter(projectDir, plan, item, abs, h.pending.sha256, dir, opts.renderer);
    }
    items.push(item);
  }

  const path = join(dir, "index.html");
  writeFileSync(path, page(manifest, items));
  return { path, items };
}

async function renderBeforeAfter(projectDir, plan, item, abs, proposedHash, dir, renderer) {
  const wanted = new Set(item.outputs);
  const seen = new Set();
  const units = [];
  for (const p of plan.planned) {
    if (p.kind !== "image" || !wanted.has(p.relOut)) continue;
    const k = `${p.srcPath}\0${p.locale ?? ""}`;
    if (seen.has(k)) continue;
    seen.add(k);
    units.push(p);
  }
  if (units.length === 0) return [];
  const original = readFileSync(abs);
  const proposed = readObject(proposedHash);
  const out = [];
  const shot = async (p) => {
    const scale = Math.min(1, PREVIEW_MAX / p.w);
    const variant = { width: Math.round(p.w * scale), height: Math.round(p.h * scale), format: "png" };
    const [buf] = await renderer.renderVariants(projectDir, p.template.src, p.sourceW, p.sourceH, [variant], {
      background: p.collection.background,
      localization: p.localization,
      reusable: false,
    });
    return buf;
  };
  const befores = [];
  for (const p of units) befores.push(await shot(p));
  try {
    writeFileSync(abs, proposed);
    for (const [i, p] of units.entries()) {
      const after = await shot(p);
      const name = `${item.id}-r${i}`;
      writeFileSync(join(dir, `${name}-before.png`), befores[i]);
      writeFileSync(join(dir, `${name}-after.png`), after);
      out.push({
        output: p.relOut,
        label: `${p.collection.id} / ${p.template.name}${p.locale ? ` [${p.locale}]` : ""}`,
        before: `${name}-before.png`,
        after: `${name}-after.png`,
        changed: pixelChange(befores[i], after),
      });
    }
  } finally {
    writeFileSync(abs, original);
  }
  return out;
}

/** Share of pixels that differ, 0 to 1, or null when it cannot be measured. */
export function pixelChange(a, b) {
  const x = decodePng(a);
  const y = decodePng(b);
  if (!x || !y || x.width !== y.width || x.height !== y.height) return null;
  let diff = 0;
  const n = x.width * x.height;
  for (let i = 0; i < n * 4; i += 4) {
    if (x.rgba[i] !== y.rgba[i] || x.rgba[i + 1] !== y.rgba[i + 1] || x.rgba[i + 2] !== y.rgba[i + 2] || x.rgba[i + 3] !== y.rgba[i + 3]) diff++;
  }
  return diff / n;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function shape(e) {
  return `${e.width ?? "?"}×${e.height ?? "?"} ${e.format}${e.alpha ? ", alpha" : ""}, ${Math.round((e.bytes || 0) / 1024)} KB`;
}

function page(manifest, items) {
  const cards = items
    .map((it) => {
      const sel = `${it.dep}:${it.rel}`;
      const renders = it.renders
        .map(
          (r) => `<div class="pair"><h4>${esc(r.label)} <span>${r.changed === null ? "" : `${(r.changed * 100).toFixed(1)}% of pixels changed`}</span></h4>
<figure><img src="${esc(r.before)}" alt="Before"><figcaption>Current</figcaption></figure>
<figure><img src="${esc(r.after)}" alt="After"><figcaption>With proposed import</figcaption></figure></div>`
        )
        .join("");
      return `<section>
<h2>${esc(it.dep)} <code>${esc(it.rel)}</code></h2>
<p class="why">${esc(it.pending.reasons.join("; "))}</p>
<div class="pair">
<figure>${it.currentFile ? `<img src="${esc(it.currentFile)}" alt="Current">` : ""}<figcaption>Current, ${esc(it.current.commit.slice(0, 12))}: ${esc(shape(it.current))}</figcaption></figure>
<figure>${it.proposedFile ? `<img src="${esc(it.proposedFile)}" alt="Proposed">` : `<div class="gone">Removed upstream</div>`}<figcaption>${it.pending.removed ? "Accepting drops this import" : `Proposed, ${esc(it.pending.commit.slice(0, 12))}: ${esc(shape(it.pending))}`}</figcaption></figure>
</div>
<p><strong>Used by ${it.outputs.length} output${it.outputs.length === 1 ? "" : "s"}</strong>${it.outputs.length ? `: ${it.outputs.map((o) => `<code>${esc(o)}</code>`).join(", ")}` : ""}</p>
${renders}
<pre>open-assets upgrade --accept ${esc(sel)}</pre>
</section>`;
    })
    .join("\n");
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Import review: ${esc(manifest.name || "open-assets")}</title>
<style>
:root{color-scheme:light dark;--bg:light-dark(#fff,#111);--ink:light-dark(#111,#eee);--line:light-dark(#ddd,#333);--warn:light-dark(#a35400,#ffb45c)}
body{margin:0;padding:24px max(4vw,16px);background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,sans-serif}
h1{font-size:32px;margin:0 0 4px}section{border-top:1px solid var(--line);padding:24px 0}
h2{font-size:20px;margin:0 0 6px}h4{margin:12px 0 6px;font-size:15px}h4 span{color:var(--warn);font-weight:600;margin-left:8px}
.why{color:var(--warn);font-weight:600;margin:0 0 12px}
.pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:16px;align-items:end}.pair h4{grid-column:1/-1}
figure{margin:0}img{max-width:100%;max-height:420px;display:block;background:repeating-conic-gradient(#8882 0 25%,transparent 0 50%) 0 0/16px 16px;border:1px solid var(--line)}
figcaption{font-size:14px;opacity:.75;margin-top:4px}.gone{padding:40px;border:1px dashed var(--line);text-align:center}
pre{background:light-dark(#f4f4f4,#1c1c1c);padding:10px 12px;border-radius:8px;overflow-x:auto}code{font-size:13px}
</style></head><body>
<h1>${items.length} import${items.length === 1 ? "" : "s"} held for review</h1>
<p>Each one changed shape upstream and stays on its current commit until accepted. Accept all with <code>open-assets upgrade --accept-all</code>.</p>
${cards}
</body></html>
`;
}

export function relPath(projectDir, abs) {
  return relative(projectDir, abs).split(sep).join("/");
}
