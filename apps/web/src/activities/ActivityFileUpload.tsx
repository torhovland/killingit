import { useRef, type ChangeEvent } from "react";
import type { ActivityFileUploadResponse } from "@killingit/shared";
import { SubmitButton } from "../SubmitButton";
import { Card } from "../components/Card";
import { HiddenFileInput } from "../components/HiddenFileInput";

/**
 * The FIT activity-file picker at the top of the Activities page. Selecting
 * files starts the upload immediately, and the result lists each success and
 * failure by filename.
 */
export function ActivityFileUpload({
  uploading,
  error,
  result,
  onFiles,
}: {
  uploading: boolean;
  error: string | null;
  result: ActivityFileUploadResponse | null;
  onFiles: (files: File[]) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  function handleFiles(event: ChangeEvent<HTMLInputElement>): void {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (files.length > 0) {
      onFiles(files);
    }
  }

  return (
    <Card
      as="section"
      aria-labelledby="fit-upload-heading"
      className="flex flex-col gap-2"
    >
      <h3 id="fit-upload-heading" className="text-base font-medium">
        Import FIT activity files
      </h3>
      <p className="text-base text-muted-foreground">
        Upload one or more .fit files for activities recorded before Garmin was
        connected. FIT files keep their samples, laps and strength sets.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <HiddenFileInput
          ref={inputRef}
          multiple
          accept=".fit,application/octet-stream"
          aria-label="FIT activity files"
          data-testid="fit-upload-input"
          disabled={uploading}
          onChange={handleFiles}
        />
        <SubmitButton
          type="button"
          busy={uploading}
          variant="secondary"
          size="md"
          className="self-start"
          onClick={() => inputRef.current?.click()}
        >
          {uploading ? "Importing FIT files…" : "Upload FIT files"}
        </SubmitButton>
      </div>
      {error && (
        <p className="text-destructive" role="alert">
          Error: {error}
        </p>
      )}
      {result !== null && result.imported.length > 0 && (
        <p className="text-base" role="status">
          Imported {result.imported.length}{" "}
          {result.imported.length === 1 ? "activity" : "activities"}.
        </p>
      )}
      {result !== null && result.failed.length > 0 && (
        <ul className="list-disc space-y-1 pl-5 text-base text-destructive">
          {result.failed.map((failure, index) => (
            <li key={`${failure.filename}-${index}`}>
              {failure.filename}: {failure.message}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
