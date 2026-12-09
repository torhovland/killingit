/**
 * A compact "used / window tokens (share)" label for a logged call, or null
 * when either side is unknown. Pending, cancelled and legacy rows have no
 * token count, and a model can report no context window.
 */
export function contextUsageLabel(
  contextLength: number | null,
  totalTokens: number | null,
): string | null {
  if (contextLength === null || totalTokens === null || contextLength <= 0) {
    return null;
  }
  const share = (totalTokens / contextLength) * 100;
  return `${compactTokens(totalTokens)} / ${compactTokens(contextLength)} tokens (${shareLabel(share)})`;
}

function compactTokens(tokens: number): string {
  if (tokens >= 1_000_000) {
    return `${trimmed(tokens / 1_000_000)}M`;
  }
  if (tokens >= 1_000) {
    return `${trimmed(tokens / 1_000)}k`;
  }
  return String(tokens);
}

function trimmed(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function shareLabel(share: number): string {
  return share > 0 && share < 1 ? "<1%" : `${Math.round(share)}%`;
}
