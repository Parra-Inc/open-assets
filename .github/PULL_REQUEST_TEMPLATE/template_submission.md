## Template submission

**Example slug:** `examples/<slug>`
**What it makes:** <!-- for example: App Store screenshots with a device frame, Product Hunt gallery, OG image -->
**Export sizes:** <!-- names from lib/sizes.mjs, for example iphone-6.9, iphone-6.7 -->
**Locales:** <!-- en only, or the list -->

### Preview

<!-- Drag in one rendered image, or a contact sheet of the set. -->

### Checklist

- [ ] The project lives in `examples/<slug>/` and follows the layout in CONTRIBUTING.md
- [ ] `npm run render` and `npx open-assets check .` pass inside the example
- [ ] `assets.lock` is committed and `exports/` is not
- [ ] `npm run docs:sync` was run and `npm run check` passes at the repo root
- [ ] `apps/web/public/img/examples/<slug>.webp` and `<slug>-icon.png` are added
- [ ] I own, or have the rights to publish, every image, logo and string in the template
