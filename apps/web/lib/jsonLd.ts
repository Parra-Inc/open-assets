import { site } from '@/data/site'

/**
 * Shared schema.org builders, rendered with components/JsonLd. The home page,
 * template pages and size pages all describe the same SoftwareApplication, so
 * it is defined once here.
 */

export function softwareApplication(extra: { url?: string } = {}) {
  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    '@id': `${site.url}/#software`,
    name: site.name,
    url: extra.url ?? site.url,
    description: site.description,
    applicationCategory: 'DeveloperApplication',
    operatingSystem: 'macOS, Linux, Windows',
    license: 'https://opensource.org/licenses/MIT',
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    downloadUrl: site.npm,
    codeRepository: site.github,
    sameAs: [site.github, site.npm, site.docs],
    publisher: { '@id': `${site.url}/#organization` },
  }
}

export interface HowToStep {
  name: string
  text: string
  /** Anchor on the page this step points at, such as "#config". */
  anchor?: string
}

/** HowTo for a page that walks through rendering something with Open Assets, step by step. */
export function howTo({ name, description, path, steps }: { name: string; description: string; path: string; steps: HowToStep[] }) {
  const url = `${site.url}${path}`
  return {
    '@context': 'https://schema.org',
    '@type': 'HowTo',
    name,
    description,
    url,
    tool: [{ '@type': 'HowToTool', name: site.name }],
    estimatedCost: { '@type': 'MonetaryAmount', currency: 'USD', value: '0' },
    step: steps.map((s, i) => ({
      '@type': 'HowToStep',
      position: i + 1,
      name: s.name,
      text: s.text,
      ...(s.anchor ? { url: `${url}${s.anchor}` } : {}),
    })),
  }
}

/** The install step every HowTo starts with. */
export const installStep: HowToStep = {
  name: 'Install Open Assets',
  text: 'Run npx open-assets init in your project to install the CLI and create assets.json with starter templates.',
}
