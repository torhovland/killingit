import {
  and,
  eq,
  inArray,
  isNotNull,
  ne,
  notInArray,
  or,
  type AnyColumn,
  type SQL,
} from "drizzle-orm";

/** The source id a value gets when the coach did not copy one. */
const UNATTRIBUTED_READING_SOURCE = "unattributed";

/**
 * Which previously stored values a reading replaces. A delta names the entries
 * it re-read and every entry that still exists, so an orphaned value from a
 * removed comment can be swept without a model call. A full read ignores both
 * lists and replaces everything the reading produced.
 */
export interface AthleteReadingWriteScope {
  /** The source entries this read re-read. */
  origins: readonly string[];
  /** Every source entry that still exists. */
  knownSources: readonly string[];
  /** Replace every reading-produced value, not only the re-read sources. */
  full: boolean;
}

/** The scope of a read that contains the whole history. */
export const FULL_READ_SCOPE: AthleteReadingWriteScope = {
  origins: [],
  knownSources: [],
  full: true,
};

/**
 * The stored provenance a returned value gets. A blank id, or one the read did
 * not send, becomes unattributed so a hallucinated id cannot masquerade as a
 * real entry.
 */
export function readingSourceOf(
  source: string | null | undefined,
  allowed?: ReadonlySet<string>,
): string {
  const trimmed = source?.trim() ?? "";
  if (trimmed !== "" && (allowed === undefined || allowed.has(trimmed))) {
    return trimmed;
  }
  return UNATTRIBUTED_READING_SOURCE;
}

/**
 * A condition matching the reading-produced rows a delta read replaces: the
 * sources it re-read, plus any source entry that no longer exists. Returns null
 * when there is nothing to delete. Unattributed rows are left for a full read,
 * because a model that omits the id would otherwise lose every value it stored.
 */
export function deltaReadingDelete(
  userId: number,
  userColumn: AnyColumn,
  sourceColumn: AnyColumn,
  scope: AthleteReadingWriteScope,
): SQL | null {
  const branches: SQL[] = [];
  if (scope.origins.length > 0) {
    branches.push(inArray(sourceColumn, [...scope.origins]));
  }
  if (scope.knownSources.length > 0) {
    const orphaned = and(
      isNotNull(sourceColumn),
      ne(sourceColumn, UNATTRIBUTED_READING_SOURCE),
      notInArray(sourceColumn, [...scope.knownSources]),
    );
    if (orphaned !== undefined) {
      branches.push(orphaned);
    }
  }
  if (branches.length === 0) {
    return null;
  }
  return and(eq(userColumn, userId), or(...branches)) ?? null;
}
