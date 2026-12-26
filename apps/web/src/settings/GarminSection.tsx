import { useState } from "react";
import {
  garminConnectResponseSchema,
  garminConnectionStatusSchema,
  garminDataDeletionSchema,
  type GarminConnectionStatus,
} from "@killingit/shared";
import { useAuth } from "../auth";
import { requestParsed } from "../fetchAuthed";
import { reportError } from "../reportError";
import { Button } from "../components/Button";
import { ConfirmDialog } from "../components/ConfirmDialog";

interface GarminSectionProps {
  status: GarminConnectionStatus;
  onStatusChanged: (status: GarminConnectionStatus) => void;
}

/**
 * Official Garmin Connect connection. The browser starts PKCE OAuth through
 * the API and never handles the Garmin client secret or tokens.
 */
export function GarminSection({ status, onStatusChanged }: GarminSectionProps) {
  const auth = useAuth();
  const [busy, setBusy] = useState<
    "connecting" | "disconnecting" | "deleting-data" | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [disconnected, setDisconnected] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [dataDeleted, setDataDeleted] = useState(false);

  async function connect(): Promise<void> {
    setBusy("connecting");
    setError(null);
    try {
      const response = await requestParsed(
        "/api/garmin/connect",
        auth,
        garminConnectResponseSchema,
        "Starting the Garmin connection",
        { method: "POST" },
      );
      window.location.assign(response.authorizationUrl);
    } catch (err: unknown) {
      setError(reportError(err));
      setBusy(null);
    }
  }

  async function disconnect(): Promise<void> {
    setBusy("disconnecting");
    setError(null);
    try {
      const response = await requestParsed(
        "/api/garmin/connection",
        auth,
        garminConnectionStatusSchema,
        "Disconnecting Garmin",
        { method: "DELETE" },
      );
      onStatusChanged(response);
      setDisconnected(true);
      setDataDeleted(false);
    } catch (err: unknown) {
      setError(reportError(err));
    } finally {
      setBusy(null);
    }
  }

  async function deleteData(): Promise<void> {
    setBusy("deleting-data");
    setDeleteError(null);
    try {
      await requestParsed(
        "/api/garmin/data",
        auth,
        garminDataDeletionSchema,
        "Deleting Garmin data",
        { method: "DELETE" },
      );
      setConfirmingDelete(false);
      setDataDeleted(true);
    } catch (err: unknown) {
      setDeleteError(reportError(err));
    } finally {
      setBusy(null);
    }
  }

  if (!auth.isAuthenticated) {
    return null;
  }

  if (status.connected) {
    return (
      <section className="flex flex-col gap-2" data-testid="garmin-status">
        <p className="text-base text-success">Garmin connected</p>
        <p className="text-base text-muted-foreground">
          Garmin sends your completed activities, workout details and health
          data you choose to share to Killing It. Disconnecting revokes the
          connection and stops collection.
        </p>
        {error && (
          <p className="text-destructive" data-testid="garmin-error">
            {error}
          </p>
        )}
        <Button
          type="button"
          variant="secondary"
          size="md"
          className="self-start"
          disabled={busy !== null}
          onClick={() => void disconnect()}
          data-testid="garmin-disconnect"
        >
          {busy === "disconnecting" ? "Disconnecting…" : "Disconnect Garmin"}
        </Button>
      </section>
    );
  }

  if (!status.available) {
    return (
      <section className="flex flex-col gap-2" data-testid="garmin-unavailable">
        <p className="text-base text-muted-foreground">
          Garmin connection is not available in this environment. Non-production
          environments use synthetic activity data.
        </p>
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-2" data-testid="garmin-connect">
      {disconnected && (
        <div
          className="flex flex-col gap-2 rounded border border-border p-3"
          data-testid="garmin-disconnected-note"
        >
          <p className="text-base text-muted-foreground">
            {dataDeleted
              ? "Garmin data deleted. Manual activities, uploaded FIT files and athlete-entered values remain."
              : "Garmin is disconnected. Your synced Garmin activities, health data and plans derived from them remain until you delete them."}
          </p>
          {!dataDeleted && (
            <Button
              type="button"
              variant="secondary"
              size="md"
              className="self-start"
              disabled={busy !== null}
              onClick={() => {
                setDeleteError(null);
                setConfirmingDelete(true);
              }}
              data-testid="garmin-delete-data"
            >
              Delete Garmin data
            </Button>
          )}
          {confirmingDelete && (
            <ConfirmDialog
              title="Delete Garmin data?"
              description="This permanently removes your Garmin-sourced activities, health and body measurements, Garmin thresholds, and plans, analyses, replies and reviews derived from them. Manual entries and uploaded FIT files stay."
              confirmLabel="Delete Garmin data"
              busyLabel="Deleting…"
              busy={busy === "deleting-data"}
              error={deleteError}
              onConfirm={() => void deleteData()}
              onCancel={() => {
                if (busy === null) setConfirmingDelete(false);
              }}
              testId="garmin-delete-data-dialog"
            />
          )}
        </div>
      )}
      <p className="text-base text-muted-foreground">
        Connect your Garmin account to import your completed activities, workout
        details and health data through the Garmin Connect Developer Program. We
        do not receive or store your Garmin password.{" "}
        <a href="/privacy" className="underline hover:no-underline">
          Read the privacy policy
        </a>
        .
      </p>
      {error && (
        <p className="text-destructive" data-testid="garmin-error">
          {error}
        </p>
      )}
      <Button
        type="button"
        variant="primary"
        size="lg"
        className="self-start"
        disabled={busy !== null}
        onClick={() => void connect()}
        data-testid="garmin-connect-button"
      >
        {busy === "connecting" ? "Connecting…" : "Connect Garmin"}
      </Button>
    </section>
  );
}
