# Spec: Separate consent for AI processing

- **Status:** Accepted (implemented)
- **Date:** 2026-12-26
- **Issue:** #702
- **Related:** `docs/specs/privacy-policy.md`, `docs/specs/openrouter-llm-integration.md`,
  `docs/specs/coach-run-cancellation.md`, `docs/specs/llm-call-log.md`

## Goal

No athlete's training, health, notes, meals or location-based weather data is
sent to an AI provider unless the athlete has given separate, current consent
for that purpose. Consent can be withdrawn at any time, takes effect
immediately, and stops both new calls and a coach run already in progress. The
rest of the app keeps working without AI consent.

## Consent record

- Consent lives on the account with the wording version agreed to
  (`users.ai_consent_version`), when it was given (`users.ai_consent_at`) and
  when it was withdrawn (`users.ai_consent_withdrawn_at`).
- The current wording version is `AI_CONSENT_VERSION` in
  `packages/shared/src/consent.ts`, beside the exact `AI_CONSENT_TEXT`. The text
  names OpenRouter and the model provider selected for each request, what data
  is sent, what it is used for, and how to withdraw.
- A consent is current only while its stored version equals the current wording
  version, it was given, and it has not been withdrawn. Increasing the version
  asks existing athletes again before their next AI call.
- `PATCH /api/me` with `{ "aiConsent": true }` records the current version and
  time and clears withdrawal. `{ "aiConsent": false }` records the withdrawal
  time immediately, keeps the previous grant record, and cancels the account's
  active coach run.
- `GET /api/me` exposes the consent state (`version`, `consentedAt`,
  `withdrawnAt`, `current`, `requiredVersion`) so Settings and the dashboard
  can explain what is missing.

## Enforcement

- `loadLlmClient` in `apps/api/src/llm/client.ts` checks current consent before
  loading credentials or returning a client. Every production prompt path goes
  through this client, including plan generation, activity and program analyses,
  replies, coach questions, period reviews, athlete reading, manual TSS and food
  analysis.
- The returned provider is wrapped by `withAiConsent` in
  `apps/api/src/llm/aiConsent.ts`. It re-reads the account's consent before
  every completion attempt, so fallback retries, JSON repair turns and every
  step of a multi-step plan run stop before sending a request once consent is
  withdrawn.
- Without consent, activity analysis is skipped while activities, the calendar
  and fitness charts still load. Plan generation, replies and manual TSS fail
  closed without sending a request; food log saving still stores the meal, and
  its analysis carries the athlete-facing consent message.
- Withdrawal aborts the in-flight run in `plans/runs.ts` and marks its
  generation row failed with the consent message, so the UI settles instead of
  polling forever.

## Web UI

- Settings has a separate AI coaching consent card. The checkbox starts
  unticked; the grant button is disabled until it is ticked, and the consent
  text is shown beside it. With a current consent the card shows the version
  and offers **Withdraw AI consent**.
- When consent is missing, the coach dashboard shows a clear notice that AI
  coaching is off and that activities, the calendar and fitness charts continue
  to work, with a link to Settings. The plan section explains that AI consent is
  what blocks generation instead of blaming a missing OpenRouter key.

## Privacy policy

The policy's AI processing section names OpenRouter and the model providers,
explains what data is sent and why, and states that consent is separate,
optional, and withdrawable in Settings without losing access to the non-AI
features.
