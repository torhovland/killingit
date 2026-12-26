const linkClass = "underline hover:no-underline";

const REPORT_URL =
  "https://github.com/torhovland/killingit/issues/new?labels=abuse&title=Report%20abuse";

/**
 * Public instructions for reporting abuse. The contact is the public project
 * repository until a private channel is chosen, so the page warns against
 * posting private or health information.
 */
export function ReportAbusePage() {
  return (
    <main
      className="mx-auto flex w-full max-w-3xl flex-col gap-6 py-4"
      data-testid="report-abuse-page"
    >
      <header className="flex flex-col gap-2">
        <p className="text-sm font-medium uppercase tracking-wide text-primary">
          Killing It
        </p>
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
          Report abuse
        </h1>
      </header>

      <section className="flex flex-col gap-3">
        <p className="text-base text-muted-foreground">
          If someone is using Killing It to harass, threaten or impersonate
          another person, to share harmful or illegal content, to misuse another
          athlete's account or data, or to abuse the service itself, please tell
          the operator.
        </p>
        <p className="text-base text-muted-foreground">
          Open an{" "}
          <a href={REPORT_URL} className={linkClass}>
            abuse report in the project repository
          </a>{" "}
          with what happened, when it happened, the account or content involved,
          and any steps you took. Reports are public there, so do not include
          passwords, API keys, another person's private data, medical details or
          any other sensitive information. If the situation is an emergency or
          immediate danger, contact your local emergency services instead.
        </p>
        <p className="text-base text-muted-foreground">
          The operator reviews reports and may remove content, suspend or close
          accounts, or restrict access to keep the service and its users safe.
        </p>
      </section>
    </main>
  );
}
