# Spec: Public privacy policy

- **Status:** Accepted (implemented)
- **Date:** 2026-12-25
- **Related:** `docs/specs/signed-out-landing.md`,
  `docs/specs/web-routing.md`, `docs/specs/web-component-library.md`

## Goal

Publish a clear privacy policy at a convenient URL that anyone can read
without signing in, and link to it from a footer on both the public landing
page and the signed-in app.

## Scope

### In scope

1. A public `/privacy` route rendered by `PrivacyPolicyPage` in
   `apps/web/src/privacy/`, alongside the static page's own unit test. A
   prominent AI coaching section explains what is processed, why, by whom,
   consent and withdrawal, that the coach is AI and not medical advice, and the
   warning-sign safety rule.
2. The route renders for signed-out visitors and signed-in athletes without
   waiting for an Auth0 session or the athlete's profile and survey questions.
   The unknown-path redirect and the survey gate leave `/privacy` alone.
3. An app-wide `AppFooter` (in `apps/web/src/AppFooter.tsx`) shown by the shell
   on the landing page, the signed-in app and the privacy page. It links to
   `/privacy` through the History API, with the real `href` so opening it in a
   new tab still works.
4. Policy content covering the data Killing It stores, why it is used, the
   third-party services and processors involved, browser storage, retention
   and account deletion, security, athlete rights, changes and contact. The
   training data includes uploaded FIT activity files, whose parsed activity
   data is stored while the raw file itself is not kept.
5. `/privacy` uses the existing Cloudflare Pages SPA fallback and needs no API
   route, database schema or migration.

### Out of scope

- A cookie consent banner, analytics or advertising tools. The public terms
  page, terms acceptance gate and abuse-reporting page live in
  `docs/specs/terms-and-coach-safety.md`.
- A separate legal entity or a dedicated privacy mailbox.
- Deleting the Auth0 identity when the athlete deletes their account (see
  `docs/specs/account-deletion.md`).

## Behaviour

- `publicPageForPath("/privacy")` resolves the public page, tolerates a trailing
  slash, and leaves app-page routing unchanged.
- `useRouteGuards` returns the public page separately from the app `page`; while
  a public page is on screen the survey gate stays `page` and no redirect runs.
- The header keeps its brand link and, when signed in, its account menu; no
  account-menu item is marked current on the privacy page.
- `AppFooter` renders the Privacy policy link on every shell view, including
  the landing page and the signed-in app. Clicking the link scrolls to the top
  of the policy, and the footer stays at the bottom of the page on short pages
  such as loading states.
- The policy names the operator in the Contact section only.
- The AI coaching section is placed before the data collection details and
  clearly states the coach is AI, not medical advice, and how to withdraw
  consent.
- The policy names the United States hosting of the API and database and the
  corresponding transfer outside the EEA.
- `PrivacyPolicyPage` is presentational and renders static semantic markup with
  the app's existing design tokens only.

## Acceptance criteria

1. Opening `/privacy` while signed out shows the privacy policy, not the
   loading note or the landing page, and does not redirect to `/coach`.
2. Opening `/privacy` while signed in, including with an unanswered survey
   question, shows the privacy policy instead of the survey.
3. The landing page and the signed-in app both show a footer with a
   `Privacy policy` link pointing to `/privacy`; following it opens the policy
   at the top of the page, and the footer remains at the bottom on short pages.
4. Unit tests cover the public endpoint path lookup, the route guards, the
   privacy policy content and the footer link; the e2e suite covers public
   access and the footer links.
5. `bun run typecheck`, `bun run lint`, `bun run format`, `bun run
check:unused` and `bun run test` pass.

## Data model and API impact

None. This is a static frontend page; no API route, database schema or prompt
changes.
