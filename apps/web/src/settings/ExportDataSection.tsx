import { useState } from "react";
import { useAuth } from "../auth";
import { saveBlob } from "../download";
import { fetchFileAuthed } from "../fetchAuthed";
import { reportError } from "../reportError";
import { Button } from "../components/Button";
import { Card } from "../components/Card";

/**
 * Self-service account export. The API returns one JSON document covering the
 * athlete's profile, activities, plans, analyses, replies, reviews and other
 * stored records; credentials and tokens are never included.
 */
export function ExportDataSection() {
  const auth = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!auth.isAuthenticated) {
    return null;
  }

  async function download(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const file = await fetchFileAuthed("/api/me/export", auth);
      saveBlob(file.blob, file.filename ?? "killing-it-export.json");
    } catch (err: unknown) {
      setError(reportError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      as="section"
      className="flex flex-col gap-3"
      data-testid="export-data-section"
    >
      <h3 className="text-2xl font-semibold">Export your data</h3>
      <p className="text-base text-muted-foreground">
        Download a JSON file with your account, activities, plans, analyses,
        replies, reviews, measurements and other data. Passwords, API keys and
        connection tokens are not included.
      </p>
      {error && (
        <p className="text-destructive" data-testid="export-data-error">
          Error: {error}
        </p>
      )}
      <Button
        type="button"
        variant="secondary"
        size="lg"
        className="self-start"
        disabled={busy}
        onClick={() => void download()}
        data-testid="export-data-button"
      >
        {busy ? "Preparing export…" : "Export your data"}
      </Button>
    </Card>
  );
}
