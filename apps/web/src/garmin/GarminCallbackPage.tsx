import { useEffect, useRef, useState } from "react";
import { garminConnectionStatusSchema } from "@killingit/shared";
import { useAuth } from "../auth";
import { requestParsed } from "../fetchAuthed";
import { navigateToPage } from "../navigation";
import { reportError } from "../reportError";
import { Button } from "../components/Button";

/**
 * The Garmin OAuth redirect lands on `/oauth2` with `code` and `state`.
 * The browser is already signed in to Killing It, so this page sends the code
 * to the API (which owns the PKCE verifier and client secret) and returns the
 * athlete to Settings.
 */
export function GarminCallbackPage() {
  const auth = useAuth();
  const [status, setStatus] = useState<"working" | "cancelled" | "error">(
    "working",
  );
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  const search = typeof window === "undefined" ? "" : window.location.search;
  const params = new URLSearchParams(search);
  const code = params.get("code");
  const state = params.get("state");
  const oauthError = params.get("error");

  useEffect(() => {
    if (started.current || !auth.isAuthenticated || auth.isLoading) {
      return;
    }
    if (oauthError !== null && oauthError !== "") {
      started.current = true;
      setStatus("cancelled");
      return;
    }
    if (code === null || state === null || code === "" || state === "") {
      started.current = true;
      setStatus("error");
      setError("The Garmin callback was missing its authorization code.");
      return;
    }
    started.current = true;
    async function finish(): Promise<void> {
      try {
        const parsed = await requestParsed(
          "/api/garmin/callback",
          auth,
          garminConnectionStatusSchema,
          "Connecting Garmin",
          { method: "POST", json: { code, state } },
        );
        if (!parsed.connected) {
          throw new Error("Garmin did not confirm the connection");
        }
        navigateToPage("settings", { replace: true });
      } catch (err: unknown) {
        setStatus("error");
        setError(reportError(err));
      }
    }
    void finish();
  }, [auth, code, oauthError, state]);

  if (auth.isLoading) {
    return <p className="text-base text-muted-foreground">Loading…</p>;
  }
  if (!auth.isAuthenticated) {
    return (
      <section
        className="flex flex-col items-start gap-3"
        data-testid="garmin-callback-signed-out"
      >
        <h1 className="text-2xl font-semibold">Connect Garmin</h1>
        <p className="text-base text-muted-foreground">
          Sign in, then open Settings and choose Connect Garmin to finish
          connecting your account.
        </p>
        <Button
          type="button"
          variant="primary"
          size="md"
          onClick={() => void auth.login()}
        >
          Sign in
        </Button>
      </section>
    );
  }
  if (status === "cancelled") {
    return (
      <section
        className="flex flex-col items-start gap-3"
        data-testid="garmin-callback-cancelled"
      >
        <h1 className="text-2xl font-semibold">Garmin connection cancelled</h1>
        <p className="text-base text-muted-foreground">
          Garmin did not share your data. You can try again from Settings.
        </p>
        <Button
          type="button"
          variant="secondary"
          size="md"
          onClick={() => navigateToPage("settings", { replace: true })}
        >
          Back to settings
        </Button>
      </section>
    );
  }
  if (status === "error") {
    return (
      <section
        className="flex flex-col items-start gap-3"
        data-testid="garmin-callback-error"
      >
        <h1 className="text-2xl font-semibold">Garmin connection failed</h1>
        {error && <p className="text-base text-destructive">Error: {error}</p>}
        <Button
          type="button"
          variant="secondary"
          size="md"
          onClick={() => navigateToPage("settings", { replace: true })}
        >
          Back to settings
        </Button>
      </section>
    );
  }
  return (
    <section
      className="flex flex-col gap-2"
      data-testid="garmin-callback-working"
    >
      <h1 className="text-2xl font-semibold">Connecting Garmin…</h1>
      <p className="text-base text-muted-foreground">
        Finishing the connection with Garmin.
      </p>
    </section>
  );
}
