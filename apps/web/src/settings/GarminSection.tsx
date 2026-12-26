import { useState } from "react";
import {
  garminConnectResponseSchema,
  garminConnectionStatusSchema,
  type GarminConnectionStatus,
} from "@killingit/shared";
import { useAuth } from "../auth";
import { requestParsed } from "../fetchAuthed";
import { reportError } from "../reportError";
import { Button } from "../components/Button";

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
  const [busy, setBusy] = useState<"connecting" | "disconnecting" | null>(null);
  const [error, setError] = useState<string | null>(null);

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
    } catch (err: unknown) {
      setError(reportError(err));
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
