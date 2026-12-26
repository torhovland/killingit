import { useState } from "react";
import { reportError } from "../reportError";
import { useCurrentUser } from "../CurrentUserProvider";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { TermsContent } from "./TermsPage";

/**
 * Blocks the signed-in app until the athlete accepts the current terms version.
 * The acceptance is recorded by the API with the version and time.
 */
export function TermsAcceptancePage() {
  const { user, update } = useCurrentUser();
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function accept(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await update({ acceptTerms: true });
    } catch (err: unknown) {
      setError(reportError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main
      className="mx-auto flex w-full max-w-3xl flex-col gap-4 py-4"
      data-testid="terms-acceptance-page"
    >
      <Card as="section" className="flex flex-col gap-3 text-left">
        <header className="flex flex-col gap-1">
          <p className="text-sm font-medium uppercase tracking-wide text-primary">
            Killing It
          </p>
          <h1 className="text-3xl font-bold tracking-tight">
            Review and accept the terms
          </h1>
          <p className="text-base text-muted-foreground">
            Before you continue, read and accept the terms of service so we can
            record which version you agreed to.
          </p>
        </header>
        <label className="flex items-start gap-2 text-base">
          <input
            type="checkbox"
            checked={checked}
            onChange={(event) => setChecked(event.target.checked)}
            disabled={busy}
            data-testid="terms-acceptance-checkbox"
          />
          <span>
            I have read and agree to the terms of service
            {user?.terms.requiredVersion
              ? ` (version ${user.terms.requiredVersion})`
              : ""}
            .
          </span>
        </label>
        {error && (
          <p className="text-destructive" data-testid="terms-acceptance-error">
            Error: {error}
          </p>
        )}
        <Button
          type="button"
          variant="primary"
          size="lg"
          className="self-start"
          disabled={!checked || busy}
          onClick={() => void accept()}
          data-testid="terms-acceptance-submit"
        >
          {busy ? "Saving…" : "Accept and continue"}
        </Button>
      </Card>
      <div className="flex flex-col gap-4 rounded border border-border bg-card p-4 text-left">
        <TermsContent />
      </div>
    </main>
  );
}
