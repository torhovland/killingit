/** The in-process owner of a user's live coach run. */
interface ActiveRun {
  runId: string;
  controller: AbortController;
}

/**
 * Only the newest run for a user may keep working. An entry exists only while
 * that run is live: starting a new run replaces it and a settled run releases
 * it, so the map is bounded by the runs in flight on this instance. It is
 * process-local; the run id stored on `plan_generations` is the cross-instance
 * fence, so an old run on another instance still stops before it writes.
 */
const activeRuns = new Map<number, ActiveRun>();

/** Aborts the user's current run, if any, and starts a fresh one. */
export function claimRun(userId: number): {
  runId: string;
  signal: AbortSignal;
} {
  abortRun(userId);
  const controller = new AbortController();
  const runId = crypto.randomUUID();
  activeRuns.set(userId, { runId, controller });
  return { runId, signal: controller.signal };
}

/** Stops the current run for a user before a newer run takes over. */
function abortRun(userId: number, reason?: unknown): void {
  activeRuns.get(userId)?.controller.abort(reason);
  activeRuns.delete(userId);
}

/**
 * Cancels the user's in-flight coach run, if any. Used when consent is
 * withdrawn so the run stops before its next provider call or write.
 */
export function cancelRun(userId: number, reason?: unknown): void {
  abortRun(userId, reason);
}

/**
 * Stops the user's run when it is still the one with this id. A run that has
 * already settled or been replaced is left alone, so a late heartbeat failure
 * cannot abort the run that replaced it.
 */
export function stopRun(userId: number, runId: string, reason?: unknown): void {
  const active = activeRuns.get(userId);
  if (active?.runId !== runId) {
    return;
  }
  active.controller.abort(reason);
  activeRuns.delete(userId);
}

/** Releases the map entry only when this run is still the active one. */
export function releaseRun(userId: number, runId: string): void {
  if (activeRuns.get(userId)?.runId === runId) {
    activeRuns.delete(userId);
  }
}
