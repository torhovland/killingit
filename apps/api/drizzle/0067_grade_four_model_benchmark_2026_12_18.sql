-- Record the 2026-12-18 four-model catalog benchmark.
--
-- Cost and speed grades come from the season-revision prompt of the four-model
-- run. Ability for google/gemini-helium comes from the Opus 5.5 re-judge (8.6,
-- D), and the same re-judge keeps openai/gpt-6.1-sol at 10.0 (A).
-- openai/gpt-6.2-sol keeps its existing ability grade (D, 8.6) while its
-- measured speed and cost are refreshed. deepseek/deepseek-v4.1-flash-1214 is
-- measured but left ungraded (?) because it was only scored by Haiku, which is
-- not used as a judge.

-- 1. Insert the newly measured models when a database does not have them yet.
INSERT INTO "llm_models" (
  "id",
  "name",
  "alias_target_slug",
  "context_length",
  "retired",
  "discouraged",
  "ability",
  "speed",
  "cost",
  "prompt_price_per_million",
  "completion_price_per_million",
  "needs_rescore",
  "benchmark_score",
  "benchmark_time_ms",
  "benchmark_cost_usd",
  "benchmark_categories",
  "benchmarked_at",
  "first_seen_at",
  "last_seen_at",
  "updated_at"
)
VALUES
('deepseek/deepseek-v4.1-flash-1214', 'DeepSeek: DeepSeek V4.1 Flash 1214', NULL, 1048576, FALSE, FALSE, '?', 'A', 'A+', 0.03, 0.55, FALSE, NULL, 71362, 0.00330736, NULL, '2026-12-18T18:49:34Z'::timestamptz, '2026-12-18T18:49:34Z'::timestamptz, '2026-12-18T18:49:34Z'::timestamptz, '2026-12-18T18:49:34Z'::timestamptz),
('google/gemini-helium', 'Google: Gemini Helium', NULL, 1048576, FALSE, TRUE, 'D', 'A+', 'B', 1.5, 7.5, FALSE, 8.6, 39551, 0.0797625, '{"contract":1.3,"fidelity":1.4,"design":1.5,"rationale":1,"grounding":1.4,"detail":1.1}'::jsonb, '2026-12-18T18:49:34Z'::timestamptz, '2026-12-18T18:49:34Z'::timestamptz, '2026-12-18T18:49:34Z'::timestamptz, '2026-12-18T18:49:34Z'::timestamptz)
ON CONFLICT ("id") DO NOTHING;

-- 2. Write the measured grades and the shared Opus judgment.
UPDATE "llm_models" AS m
SET
  "ability" = v."ability",
  "speed" = v."speed",
  "cost" = v."cost",
  "discouraged" = v."discouraged",
  "benchmark_score" = v."score",
  "benchmark_time_ms" = v."time_ms",
  "benchmark_cost_usd" = v."cost_usd",
  "benchmark_categories" = v."categories",
  "benchmarked_at" = v."benchmarked_at",
  "needs_rescore" = FALSE,
  "updated_at" = now()
FROM (VALUES
('deepseek/deepseek-v4.1-flash-1214', '?', 'A', 'A+', FALSE, NULL::double precision, 71362, 0.00330736, NULL::jsonb, '2026-12-18T18:49:34Z'::timestamptz),
('google/gemini-helium', 'D', 'A+', 'B', TRUE, 8.6, 39551, 0.0797625, '{"contract":1.3,"fidelity":1.4,"design":1.5,"rationale":1,"grounding":1.4,"detail":1.1}'::jsonb, '2026-12-18T18:49:34Z'::timestamptz),
('openai/gpt-6.1-sol', 'A', 'A', 'C', FALSE, 10, 96986, 0.1063585, '{"contract":1.3,"fidelity":1.5,"design":2.3,"rationale":1.4,"grounding":1.3,"detail":1.5}'::jsonb, '2026-12-18T18:49:34Z'::timestamptz),
('openai/gpt-6.2-sol', 'D', 'A', 'C', TRUE, 8.6, 90272, 0.1074885, '{"design":1,"detail":1.2,"contract":1.3,"fidelity":1.4,"grounding":1.3,"rationale":1.5}'::jsonb, '2026-12-18T18:49:34Z'::timestamptz)
) AS v("id", "ability", "speed", "cost", "discouraged", "score", "time_ms", "cost_usd", "categories", "benchmarked_at")
WHERE m."id" = v."id";

-- 3. Copy the updated targets onto their aliases.
UPDATE "llm_models" AS a
SET
  "ability" = t."ability",
  "speed" = t."speed",
  "cost" = t."cost",
  "discouraged" = t."discouraged",
  "benchmark_score" = t."benchmark_score",
  "benchmark_time_ms" = t."benchmark_time_ms",
  "benchmark_cost_usd" = t."benchmark_cost_usd",
  "benchmark_categories" = t."benchmark_categories",
  "benchmarked_at" = t."benchmarked_at",
  "needs_rescore" = FALSE,
  "updated_at" = now()
FROM "llm_models" AS t
WHERE a."alias_target_slug" = t."id"
  AND t."id" IN (
    'deepseek/deepseek-v4.1-flash-1214',
    'google/gemini-helium',
    'openai/gpt-6.1-sol',
    'openai/gpt-6.2-sol'
  );

-- 4. Recompute discouraged for the rows the benchmark touched.
UPDATE "llm_models"
SET
  "discouraged" = (
    "ability" IN ('C', 'D', 'E', 'F')
    OR "speed" = 'F'
    OR "cost" = 'F'
  ),
  "updated_at" = now()
WHERE "id" IN (
    'deepseek/deepseek-v4.1-flash-1214',
    'google/gemini-helium',
    'openai/gpt-6.1-sol',
    'openai/gpt-6.2-sol'
  )
  AND "discouraged" IS DISTINCT FROM (
    "ability" IN ('C', 'D', 'E', 'F')
    OR "speed" = 'F'
    OR "cost" = 'F'
  );
