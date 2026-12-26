import { useCallback, useState } from "react";
import {
  activityFileUploadResponseSchema,
  type ActivityFileUploadResponse,
} from "@killingit/shared";
import type { AuthState } from "../auth";
import { requestParsed } from "../fetchAuthed";
import { reportError } from "../reportError";
import { coachingDateQuery } from "./useActivityFeed";

export interface ActivityUploadState {
  uploading: boolean;
  error: string | null;
  result: ActivityFileUploadResponse | null;
  upload: (files: readonly File[]) => Promise<void>;
}

/**
 * Uploads one or more FIT activity files and reports each file's outcome. A
 * successful import asks the caller to reload the activity feed so the new
 * activities appear and are analysed.
 */
export function useActivityUpload(
  auth: AuthState,
  timeZone: string,
  onUploaded?: () => Promise<void> | void,
): ActivityUploadState {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ActivityFileUploadResponse | null>(null);

  const upload = useCallback(
    async (files: readonly File[]): Promise<void> => {
      if (files.length === 0 || uploading) {
        return;
      }
      setUploading(true);
      setError(null);
      setResult(null);
      try {
        const form = new FormData();
        for (const file of files) {
          form.append("files", file);
        }
        const response = await requestParsed(
          `/api/coaching/activities/upload?${coachingDateQuery(timeZone)}`,
          auth,
          activityFileUploadResponseSchema,
          "Uploading FIT files",
          { method: "POST", formData: form },
        );
        setResult(response);
        await onUploaded?.();
      } catch (err: unknown) {
        setError(reportError(err));
      } finally {
        setUploading(false);
      }
    },
    [auth, timeZone, uploading, onUploaded],
  );

  return { uploading, error, result, upload };
}
