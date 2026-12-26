# Spec: Public bitmap logo URL

- **Status:** Accepted (implemented)
- **Date:** 2026-12-26
- **Related:** `docs/specs/pwa.md`, `docs/specs/web-cache-busting.md`

## Goal

Expose a stable public URL to a bitmap version of the Killing It logo for
services that require a raster image no larger than 300x300 pixels.

## Scope

### In scope

1. `apps/web/public/logo.png` is a 300x300 8-bit RGBA PNG based on
   `apps/web/public/logo.svg`, with a cobalt (`#1B2C86`) outer outline and a
   thinner cobalt outline around the inner eye, nose and teeth cutouts so the
   mark stays visible on a white background.
2. Vite copies `public/` into the static build, so Cloudflare Pages serves the
   file without authentication at the site root:
   - production: `https://killingit.hovland.co/logo.png`
   - test: `https://killingit-test.hovland.co/logo.png`
3. The public logo follows the existing Cloudflare Pages shell rule
   (`Cache-Control: no-cache`), so a future logo update does not outlive a
   deploy in an external service's cache.
4. A unit test checks the file's PNG signature and that its dimensions do not
   exceed 300x300.

### Out of scope

- Changing the header logo, favicon, PWA icons or manifest.
- Adding a link to the bitmap logo in the app UI.

## Acceptance criteria

1. `apps/web/public/logo.png` is a valid PNG with width and height each at most
   300 pixels.
2. A production build contains `logo.png` at the site root.
3. The file is reachable without signing in at `/logo.png`.
4. `bun run typecheck`, `bun run lint`, `bun run format`, `bun run
check:unused` and `bun run test` pass.

## Data model and API impact

None. The logo is a static frontend file; no API route, database schema or
prompt changes.
