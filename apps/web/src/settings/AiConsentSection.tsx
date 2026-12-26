import { useState } from "react";
import {
  AI_CONSENT_TEXT,
  type AiConsent,
  type CurrentUser,
} from "@killingit/shared";
import { useAuth } from "../auth";
import { reportError } from "../reportError";
import { Button } from "../components/Button";

interface AiConsentSectionProps {
  consent: AiConsent;
  onSave: (granted: boolean) => Promise<CurrentUser>;
}

/**
 * Separate, explicit consent for sending athlete data to an AI provider. The
 * checkbox starts unticked, granting records the current wording version, and
 * withdrawal takes effect immediately on the server.
 */
export function AiConsentSection({ consent, onSave }: AiConsentSectionProps) {
  const auth = useAuth();
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!auth.isAuthenticated) {
    return null;
  }

  async function change(granted: boolean): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await onSave(granted);
      setChecked(false);
    } catch (err: unknown) {
      setError(reportError(err));
    } finally {
      setBusy(false);
    }
  }

  if (consent.current) {
    return (
      <section className="flex flex-col gap-2" data-testid="ai-consent-section">
        <p className="text-base text-success">
          AI coaching is allowed under consent version {consent.version}.
        </p>
        <p className="text-base text-muted-foreground">
          Your data is only sent to OpenRouter and the selected model provider
          for AI coaching. Withdrawing consent stops new AI requests immediately
          and cancels any coach run in progress. Your activities, calendar and
          fitness charts keep working without it.
        </p>
        {error && (
          <p className="text-destructive" data-testid="ai-consent-error">
            {error}
          </p>
        )}
        <Button
          type="button"
          variant="secondary"
          size="md"
          className="self-start"
          disabled={busy}
          onClick={() => void change(false)}
          data-testid="ai-consent-withdraw"
        >
          {busy ? "Withdrawing…" : "Withdraw AI consent"}
        </Button>
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-2" data-testid="ai-consent-section">
      <p className="text-base text-muted-foreground">
        {consent.version !== null
          ? "The AI consent wording has changed. Review it and allow AI coaching again to resume the coach."
          : "AI coaching sends your data to an AI provider. It is off until you separately allow it."}
      </p>
      <p className="text-base text-muted-foreground">{AI_CONSENT_TEXT}</p>
      <label className="flex items-start gap-2 text-base">
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => setChecked(event.target.checked)}
          disabled={busy}
          data-testid="ai-consent-checkbox"
        />
        <span>
          I consent to sending my data to OpenRouter and its model providers for
          AI coaching.
        </span>
      </label>
      {error && (
        <p className="text-destructive" data-testid="ai-consent-error">
          {error}
        </p>
      )}
      <Button
        type="button"
        variant="primary"
        size="md"
        className="self-start"
        disabled={!checked || busy}
        onClick={() => void change(true)}
        data-testid="ai-consent-grant"
      >
        {busy ? "Saving…" : "Allow AI coaching"}
      </Button>
    </section>
  );
}
