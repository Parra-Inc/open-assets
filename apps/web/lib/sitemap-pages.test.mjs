// Run with: node --test apps/*/lib/*.test.mjs (Node 24 strips the .ts types).
// Every URL in the sitemap must be a page with a title, a meta description,
// a canonical URL and a lastmod. The page registry (data/pages.ts) is the
// source of truth for the sitemap, the route files set the canonical.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..')

// The app imports with the tsconfig '@/' alias and without extensions, as
// Next.js resolves them. Map both here so the real modules load under node.
registerHooks({
  resolve(specifier, context, next) {
    let spec = specifier
    if (spec.startsWith('@/')) spec = pathToFileURL(join(WEB, spec.slice(2))).href
    const local = spec.startsWith('.') || spec.startsWith('file:')
    if (local && !/\.[cm]?[jt]sx?$/.test(spec)) {
      try {
        return next(`${spec}.ts`, context)
      } catch {}
    }
    return next(spec, context)
  },
})

// lastmod sources are relative to apps/web, where next build runs git.
process.chdir(WEB)

const { default: sitemap } = await import('../app/sitemap.ts')
const { registeredPages } = await import('../data/pages.ts')
const { site } = await import('../data/site.ts')
const { pageMetadata } = await import('./pageMeta.ts')
const pages = registeredPages()
const byUrl = new Map(pages.map((p) => [p.path === '/' ? site.url : `${site.url}${p.path}`, p]))

/** The route file that renders a registered page. */
function routeFile(p) {
  if (p.kind === 'home') return 'app/page.tsx'
  if (p.kind === 'hub') return `app/${p.family}/page.tsx`
  return `app/${p.family}/[slug]/page.tsx`
}

test('the sitemap lists every registered page once', () => {
  const urls = sitemap().map((e) => e.url)
  assert.equal(new Set(urls).size, urls.length, 'duplicate sitemap URL')
  assert.deepEqual([...urls].sort(), [...byUrl.keys()].sort())
})

for (const entry of sitemap()) {
  const p = byUrl.get(entry.url)
  test(`${entry.url} has a title, description, canonical and lastmod`, () => {
    assert.ok(p, 'not in the page registry')

    assert.ok(p.title, 'missing title')
    assert.ok(p.title.length <= 60, `title is ${p.title.length} characters (max 60)`)
    assert.match(p.title, /\| Open Assets$/, 'title must end with "| Open Assets"')
    assert.ok(p.description, 'missing description')
    assert.ok(
      p.description.length >= 150 && p.description.length <= 160,
      `description is ${p.description.length} characters (150 to 160)`,
    )
    assert.doesNotMatch(p.title + p.description, /—/, 'em dash in title or description')

    const file = join(WEB, routeFile(p))
    assert.ok(existsSync(file), `no route file ${routeFile(p)}`)
    const src = readFileSync(file, 'utf8')
    if (p.kind === 'home') {
      assert.match(src, /alternates:\s*\{\s*canonical:\s*'\/'\s*\}/, 'home page sets no canonical')
    } else {
      assert.match(src, /pageMetadata\(\{\s*path:/, `${routeFile(p)} does not build metadata with pageMetadata`)
      const meta = pageMetadata({ path: p.path, title: p.title, description: p.description })
      assert.equal(meta.alternates.canonical, p.path)
      assert.equal(meta.openGraph.url, p.path)
    }

    assert.match(String(entry.lastModified), /^\d{4}-\d{2}-\d{2}$/, 'lastmod is not a YYYY-MM-DD date')
    assert.ok(p.sources.length > 0, 'no lastmod sources')
    for (const s of p.sources) assert.ok(existsSync(join(WEB, s)), `lastmod source ${s} does not exist`)
  })
}
