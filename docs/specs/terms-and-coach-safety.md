# Spec: Terms, coach safety and legal disclosures

- **Status:** Accepted (implemented)
- **Date:** 2026-12-26
- **Issue:** #708
- **Related:** `docs/specs/privacy-policy.md`,
  `docs/specs/coach-personality.md`, `docs/specs/coach-answer-voice.md`

## Goal

Make the AI coach's limits clear, keep warning signs safe in every prompt, give
athletes public terms they must accept before using the app, make abuse easy to
report, and keep the privacy policy aligned with the implementation including
retention, export and international transfers.

## Terms of service and acceptance

- A public `/terms` page renders static, readable terms covering acceptable use,
  AI limitations, that the coach is not medical advice, third-party services,
  data and privacy, availability, suspension, changes, liability, abuse and
  contact.
- The current wording version is `TERMS_VERSION` in
  `packages/shared/src/terms.ts`.
- Each account stores the terms version accepted and acceptance time on
  `users.terms_version` / `users.terms_accepted_at` (migration 0070), with a
  check that both are set together or both null. Existing accounts have null
  until they accept.
- `PATCH /api/me` accepts `{ "acceptTerms": true }` and records the current
  version and server time. `GET /api/me` exposes `terms: { version,
acceptedAt, accepted, requiredVersion }`.
- The signed-in route gate shows `TermsAcceptancePage` before any app page
  until the current version is accepted. The page shows the terms and an
  unticked checkbox; the accept button is disabled until ticked. Public pages
  (privacy, terms, report abuse, OAuth callback) stay reachable without
  acceptance.
- New accounts accept on first sign-in; existing accounts are asked on their
  next visit. Accepting a newer version asks again.

## Abuse reporting

- A public `/report-abuse` page explains what abuse to report, links to open an
  abuse report in the project repository and warns that reports are public so
  no passwords, keys, other people's private data or medical details should be
  included. The footer links to it from every shell view.

## Coach labelling and medical safety

- The coach dashboard and plan section clearly label the coach as AI and state
  that it is not medical advice; the dashboard names warning signs and tells the
  athlete to stop and seek medical help.
- `MEDICAL_SAFETY_RULES` in `apps/api/src/llm/promptRules.ts` is part of
  `GLOBAL_PROMPT_RULES`, so every prompt that can prescribe training carries
  the same rule: for chest pain, fainting, loss of consciousness, severe or
  worsening pain, suspected fracture or serious injury, difficulty breathing or
  another urgent warning sign, advise stopping training and seeking medical
  help now, do not diagnose, and do not prescribe a workout, test or training
  plan for the symptom.
- Unit tests cover the rule's wording and composition into every prompt that
  can prescribe training, with synthetic invented warning-sign cases.

## Privacy policy

- Add a prominent AI coaching section: what data is processed, why, by whom
  (OpenRouter and the selected model provider), how to withdraw consent and
  what happens on withdrawal, that the coach is AI and not medical advice, and
  the warning-sign guidance.
- Cover 30-day prompt-log retention with aggregate cost totals kept, the
  self-service JSON export, Garmin disconnect/deletion, terms acceptance
  metadata, and international transfers because the API and database are hosted
  in the United States today.
- Keep the policy's operator contact and link to the abuse-reporting page.

## Acceptance criteria

- The privacy policy matches the implementation and names every recipient,
  including US hosting.
- New athletes accept the terms before using the app, existing athletes on
  their next visit, and acceptance stores the version and time.
- The coach is visibly labelled as AI and not medical advice.
- Every prompt that can prescribe training carries the shared warning-sign
  rule, verified by tests with synthetic cases.
- A public terms page and abuse-reporting route exist and are linked from the
  footer.
