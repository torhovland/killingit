import {
  activityFileUploadResponseSchema,
  type ActivityFileUploadResponse,
  type ImportedActivityFile,
  type RejectedActivityFile,
} from "@killingit/shared";
import type { Context } from "hono";
import { getUser } from "../../auth/middleware.js";
import { athleteFacingMessage, badRequest } from "../../http/errors.js";
import type { TodayWithTimezoneQuery } from "../../http/query.js";
import { FitParseError, parseFit } from "../../fit/parseFit.js";
import {
  mapFitActivity,
  uploadedActivityId,
} from "../../fit/mapFitActivity.js";
import type { ResolvedCoachingDependencies } from "./dependencies.js";

const MAX_FILES = 50;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_TOTAL_BYTES = 25 * 1024 * 1024;

type ReadFilesResult =
  { ok: true; files: File[] } | { ok: false; message: string };

/** The FIT-file upload handler: decode each file, store it, and report per file. */
export function createActivityUploadHandler(
  deps: ResolvedCoachingDependencies,
) {
  async function upload(c: Context, query: TodayWithTimezoneQuery) {
    const result = await readUploadedFiles(c);
    if (!result.ok) {
      return badRequest(c, result.message);
    }
    const user = getUser(c);
    const imported: ImportedActivityFile[] = [];
    const failed: RejectedActivityFile[] = [];
    for (const file of result.files) {
      const outcome = await importOneFile(user.id, file, deps);
      if (outcome.kind === "imported") {
        imported.push(outcome.activity);
      } else {
        failed.push(outcome.failure);
      }
    }
    if (imported.length > 0) {
      try {
        await deps.trigger(deps.triggerDeps, {
          userId: user.id,
          today: query.today,
          timezone: query.timezone ?? user.timezone ?? undefined,
        });
      } catch (err) {
        console.error(
          "[activity-upload] could not trigger plan revision:",
          err,
        );
      }
    }
    return c.json(
      activityFileUploadResponseSchema.parse({
        imported,
        failed,
      }) satisfies ActivityFileUploadResponse,
    );
  }

  return { upload };
}

type ImportOutcome =
  | { kind: "imported"; activity: ImportedActivityFile }
  | { kind: "failed"; failure: RejectedActivityFile };

async function importOneFile(
  userId: number,
  file: File,
  deps: ResolvedCoachingDependencies,
): Promise<ImportOutcome> {
  try {
    rejectUnsupportedFormat(file.name);
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length === 0) {
      throw new FitParseError("The FIT file is empty.");
    }
    const activity = mapFitActivity(parseFit(bytes), uploadedActivityId(bytes));
    const saved = await deps.saveUploaded(userId, activity);
    if (!saved) {
      return {
        kind: "failed",
        failure: {
          filename: file.name,
          message:
            "This activity was deleted earlier, so the file was not imported again.",
        },
      };
    }
    return {
      kind: "imported",
      activity: {
        filename: file.name,
        id: activity.id,
        name: activity.name,
        type: activity.type,
        startDate: activity.startDate,
      },
    };
  } catch (err) {
    if (err instanceof FitParseError) {
      return {
        kind: "failed",
        failure: {
          filename: file.name,
          message: athleteFacingMessage(
            err,
            "This FIT file could not be imported.",
          ),
        },
      };
    }
    throw err;
  }
}

function rejectUnsupportedFormat(filename: string): void {
  if (/\.(?:gpx|tcx)$/i.test(filename)) {
    throw new FitParseError(
      "Only FIT files are supported. GPX and TCX exports do not contain the full activity data.",
    );
  }
}

async function readUploadedFiles(c: Context): Promise<ReadFilesResult> {
  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    return { ok: false, message: "Upload one or more FIT files." };
  }
  const files: File[] = [];
  for (const entry of form.values()) {
    if (typeof entry !== "string") {
      files.push(entry);
    }
  }
  if (files.length === 0) {
    return { ok: false, message: "Choose at least one FIT file to upload." };
  }
  if (files.length > MAX_FILES) {
    return {
      ok: false,
      message: `Upload at most ${MAX_FILES} FIT files at once.`,
    };
  }
  let total = 0;
  for (const file of files) {
    if (file.size > MAX_FILE_BYTES) {
      return {
        ok: false,
        message: `${file.name} is larger than 20 MB.`,
      };
    }
    total += file.size;
  }
  if (total > MAX_TOTAL_BYTES) {
    return { ok: false, message: "The selected files total more than 25 MB." };
  }
  return { ok: true, files };
}
