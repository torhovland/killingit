# Spec: Plan rationales as spoken coach quotes

- **Status:** Accepted (implemented)
- **Date:** 2026-11-26
- **Related:** `docs/specs/coach-answer-voice.md`,
  `docs/specs/coach-plan-prompts.md`, `docs/specs/web-component-library.md`,
  `docs/specs/week-outline.md`.

## Goal

Show every plan rationale as something the coach says to the athlete. The
season, block, week and day views drop the "Coach's rationale" heading, render
the rationale in a quote section beside the coach's avatar, and ask the model
for rationale prose in the same spoken register the coach uses when answering
the athlete. The rationale therefore looks and reads like the coach talking,
not like a report attached to the plan.

## Scope

### In scope

1. A `CoachQuote` primitive in `apps/web/src/components/` that renders a
   `<figure>` with a decorative lime quote mark floated into the top-left
   corner and the coach portrait floated into the top-right corner. A
   `<blockquote>` containing the formatted rationale wraps beside both and uses
   the full width below them, so a narrow mobile quote is not squeezed between
   two fixed columns. The mark and portrait are `30px` and `56px` at normal
   widths and `22px` and `44px` below `520px`. It replaces the rationale
   heading in the season, block, week and day plan sections.
2. A `CoachAvatar` primitive that draws the coach as a detailed inline SVG
   portrait in the brand palette: a head and shoulders with a beard, sweater
   and a slightly rotated cap. The portrait is labelled "Your coach", so the
   illustration attributes the quote; the decorative quote mark is hidden from
   assistive technology.
3. A shared spoken register in `apps/api/src/llm/promptRules.ts`. Both
   `SPOKEN_ANSWER_RULES` and the new `SPOKEN_RATIONALE_RULES` compose the same
   register fragment, and `RATIONALE_RULES` adds the rationale-specific
   instructions, including first-person examples such as "I'm keeping today
   easy because you're still carrying Sunday's long ride". `PLAN_PROMPT_RULES`
   composes `RATIONALE_RULES` as its final section, so every plan prompt asks
   for spoken rationales at every level and closes on that instruction.
4. The day plan's optional-session box ("Why this session matters") keeps its
   current layout and badge. It is a decision aid, not a second rationale.

### Out of scope

- Changing the register of plan fields other than `rationale`: titles,
  descriptions, focus, objectives, target loads and JSON fields stay written
  plan text.
- Regenerating stored plans. Existing rationales keep their current wording
  until the coach next revises that level.
- A stored coach avatar, a configurable persona or an athlete-uploaded image.
- Changing plan temperature, which stays the lower `PLAN_TEMPERATURE`.

## Acceptance criteria

1. `CoachQuote` renders a real `<blockquote>` between the floated quote mark
   and coach portrait, keeps the caller's test id and optional layout class, wraps
   the text around both floats, and formats paragraphs and lists through
   `FormattedText` in its normal-flow layout.
2. Season, block, week and today/tomorrow day rationales render through
   `CoachQuote`; no plan section shows a "Coach's rationale" heading.
3. The day's optional-session box is unchanged.
4. `SPOKEN_RATIONALE_RULES` composes the same spoken-register fragment as
   `SPOKEN_ANSWER_RULES`, and `PLAN_PROMPT_RULES` contains it, so the season,
   block, week and day prompts all ask for spoken rationale prose.
5. The rationale rules still reject change-log phrasing and still ask for the
   reason the current plan is right from this point forward.
6. `bun run typecheck`, `bun run lint`, `bun run format`, `bun run check:unused`
   and `bun run test` pass.

## Data-model / API impact

None. The `rationale` fields already exist on the season, block, week and day
schemas in `@killingit/shared`; only their prose register and presentation
change.

## Technical approach

- `apps/web/src/components/CoachAvatar.tsx` draws the portrait inline with a
  `useId()`-scoped gradient and clip path, so several portraits can share a
  page. The background, sweater, cap and outer ring use palette variables; the
  skin, hair, beard and cap-shading tones are illustration colours kept with
  the artwork. The SVG is labelled "Your coach".
- `apps/web/src/components/CoachQuote.tsx` owns the quote layout: the quote
  mark floats left, the portrait floats right, and the `<blockquote>` wraps its
  text around them before using the full width below, with the inset surface,
  steel border, quote-mark glow and avatar ring from the reference design. It
  reuses `FormattedText` in its `flow` layout, so lists and paragraphs render
  as they do elsewhere while still wrapping around the floats.
- `SeasonSection`, `BlockSection`, `WeekSection` and `DayCard` replace their
  rationale block with `CoachQuote`, keeping the existing test ids
  (`season-rationale`, `block-rationale`, `week-rationale` and
  `${testId}-rationale`).
- `promptRules.ts` extracts the spoken register into one non-exported fragment.
  `SPOKEN_ANSWER_RULES` and `SPOKEN_RATIONALE_RULES` both compose it, and
  `RATIONALE_RULES` composes the rationale paragraph with
  `SPOKEN_RATIONALE_RULES`. `PLAN_PROMPT_RULES` puts `RATIONALE_RULES` last, so
  the shared plan rules end on the spoken rationale instruction rather than
  burying it among the analytical rules.

## Testing

- `apps/web/src/components/CoachQuote.test.tsx` asserts the figure, quote mark,
  labelled portrait, blockquote, formatted lists, floated corners, normal-flow
  text, test id and caller class, and that no rationale heading is emitted.
- `apps/web/src/FormattedText.test.tsx` asserts the optional `flow` layout keeps
  block spacing while laying the blocks out in normal flow.
- `CoachPlanView.levels.test.tsx` asserts the week, block and season rationales
  render inside a blockquote, and `CoachPlanView.test.tsx` keeps covering the
  day rationale.
- `apps/api/src/llm/promptRules.test.ts` asserts `PLAN_PROMPT_RULES` composes
  `SPOKEN_RATIONALE_RULES` and that both spoken fragments share the register.
- Run `bun run typecheck`, `bun run lint`, `bun run format`,
  `bun run check:unused` and `bun run test`.
