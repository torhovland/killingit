/**
 * Where an AI output's input came from. Every generated plan, analysis, reply,
 * review and clarification question records the source kinds it used, so all
 * Garmin-sourced and Garmin-derived data can be found with one query.
 */
export type AiInputSource =
  "garmin" | "upload" | "manual" | "athlete_text" | "weather" | "diet";
