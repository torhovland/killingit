# Typed request helper for web API calls

## Goal

Replace the hand-written `fetchJsonAuthed<unknown>` → `schema.safeParse` →
`throw new Error("… returned an unexpected response")` sequence repeated across
the web app with one helper. Every validated API call then has the same error
type, the same message shape, and carries the schema's issues as the cause.

## Scope

- Add `requestParsed(path, auth, schema, label, init?)` next to
  `fetchJsonAuthed` in `apps/web/src/fetchAuthed.ts`.
- Add `ResponseValidationError`, thrown when a successful response does not
  match its schema.
- Migrate every web call site that fetched JSON only to validate it, including
  the `parseCoachingSaveResponse` and `parseQuestion` wrappers, and remove those
  one-off parsers.
- Leave calls that do not validate a response body (the catalog refresh and the
  account deletion) on `fetchJsonAuthed`.
- Take an API path rather than a full URL, and let the helper resolve the
  build's origin (ADR 0044, `docs/specs/web-api-base-url.md`).
- Take a `json` value in the request init instead of a hand-written
  `content-type: application/json` header plus a `JSON.stringify` body.

## Design

`requestParsed` fetches through `fetchJsonAuthed`, so bearer-token attachment,
the one-shot 401 refresh, Sentry breadcrumbs, JSON parsing and `ApiError` for
non-2xx responses stay in one place. It then validates the body against a
schema-shaped contract:

```ts
interface ResponseSchema<T> {
  safeParse(
    value: unknown,
  ): { success: true; data: T } | { success: false; error: unknown };
}
```

The structural type keeps the web app free of a direct `zod` dependency while
still inferring the parsed type from the shared zod schemas. A failure throws:

```ts
export class ResponseValidationError extends Error {
  name = "ResponseValidationError";
  message = `${label} returned an unexpected response`;
  cause = parsed.error;
}
```

The label is a short verb phrase for the action, for example
`"Loading your plan"`, `"Saving your note"` or `"Deleting the manual activity"`.
The full message keeps the wording the pages already show, and `reportError`
still reports the error to Sentry because it is neither an `ApiError` nor an
expected session failure.

`RequestInit.signal` is forwarded to the native fetch. An aborted request
rejects with the platform's `AbortError` before schema validation, and an
already-aborted signal stops the bearer-token read and the one-shot 401 refresh
from starting. Resource loads use it through
`docs/specs/web-api-resource-hook.md`.

Both helpers take a JSON or multipart request init: a `json` field becomes the
request body, serialised with `JSON.stringify` and sent with a
`content-type: application/json` header unless the caller supplied a content
type of their own. A `formData` field is sent as the raw multipart body and
leaves the boundary header to the browser; passing both is refused. `body` is
not part of that init type, so a call site cannot repeat the
header-and-stringify pair or hand over an unserialised body. The remaining init
fields, including caller headers and `init.signal`, are forwarded unchanged, the
one-shot 401 retry re-sends the same body, and the `json` or `formData` key
itself never reaches `fetch`.

## Acceptance criteria

- One implementation of response parsing in the web app.
- Every migrated call site is a single `requestParsed` call with no inline
  `safeParse` or ad-hoc error construction.
- The thrown error is a `ResponseValidationError` whose message names the
  action and whose `cause` is the schema's validation error.
- Existing behaviour is preserved: successful responses return the parsed,
  typed body, and non-2xx responses still surface as `ApiError`.
- A request with a `json` value sends exactly that value serialised as its body
  with the JSON content type, and no call site writes the header and
  `JSON.stringify` pair itself.
- Unit tests cover a successful parse, a validation failure, a passed
  `RequestInit`, and the `json` option with its headers and body.

## Data model and API impact

None. The helper is web-only; the API contract and database schema are
unchanged.
