import { TERMS_VERSION } from "@killingit/shared";

const LAST_UPDATED = "26 December 2026";

const linkClass = "underline hover:no-underline";

/**
 * The public terms of service, readable without signing in and shared with the
 * signed-in acceptance gate. Presentational so its wording can be tested.
 */
export function TermsPage() {
  return (
    <main
      className="mx-auto flex w-full max-w-3xl flex-col gap-6 py-4"
      data-testid="terms-page"
    >
      <header className="flex flex-col gap-2">
        <p className="text-sm font-medium uppercase tracking-wide text-primary">
          Killing It
        </p>
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
          Terms of service
        </h1>
        <p className="text-base text-muted-foreground">
          Version {TERMS_VERSION} · Last updated: {LAST_UPDATED}
        </p>
      </header>

      <TermsContent />
    </main>
  );
}

/** The terms body reused by the public page and the acceptance gate. */
export function TermsContent() {
  return (
    <>
      <section aria-labelledby="about-service" className="flex flex-col gap-3">
        <h2 id="about-service" className="text-2xl font-semibold">
          About the service
        </h2>
        <p className="text-base text-muted-foreground">
          Killing It is an AI-assisted endurance training coach. It helps you
          plan training, review workouts and meals, and track your progress. A
          person does not write or approve each plan or message.
        </p>
        <p className="text-base text-muted-foreground">
          <strong className="text-foreground">
            The coach is not medical advice.
          </strong>{" "}
          AI coaching can be wrong or incomplete. Do not rely on it to diagnose
          or treat a health problem. If you have chest pain, faint, lose
          consciousness, have difficulty breathing, or think you are seriously
          injured or unwell, stop training and seek help from a doctor or
          emergency services immediately. You remain responsible for your own
          training decisions and for following the advice of qualified medical
          professionals.
        </p>
      </section>

      <section aria-labelledby="acceptable-use" className="flex flex-col gap-3">
        <h2 id="acceptable-use" className="text-2xl font-semibold">
          Acceptable use
        </h2>
        <p className="text-base text-muted-foreground">
          Use Killing It only for lawful personal training and coaching. You
          must not use it to harass, threaten or impersonate anyone, to break
          the law, to try to access another person's account or data, to
          interfere with or overload the service, to reverse engineer or abuse
          the service in a way that harms it or other athletes, or to upload
          malicious code. You must be old enough to consent to data processing
          where you live.
        </p>
        <p className="text-base text-muted-foreground">
          You are responsible for what you enter into the app, including
          comments, notes, meal descriptions and photos. You keep your sign-in
          credentials and any API key private.
        </p>
      </section>

      <section
        aria-labelledby="third-party-services"
        className="flex flex-col gap-3"
      >
        <h2 id="third-party-services" className="text-2xl font-semibold">
          Third-party services and AI
        </h2>
        <p className="text-base text-muted-foreground">
          Killing It uses third-party services to run the app: Auth0 for
          sign-in, Garmin for exercise and health data you connect, OpenRouter
          and the selected AI model provider for coaching, weather and map
          providers, and hosting providers for the app and database. When you
          use those features, your data is also processed under those providers'
          own terms and privacy practices. AI processing needs your separate
          consent and applies only to the data described in our{" "}
          <a href="/privacy" className={linkClass}>
            privacy policy
          </a>
          .
        </p>
      </section>

      <section
        aria-labelledby="data-and-privacy"
        className="flex flex-col gap-3"
      >
        <h2 id="data-and-privacy" className="text-2xl font-semibold">
          Data and privacy
        </h2>
        <p className="text-base text-muted-foreground">
          Our privacy policy explains what data we collect, why, where it is
          processed, how long it is kept, how to withdraw AI consent, export
          your data, disconnect Garmin and delete your account. By using the
          service you agree to that policy.
        </p>
      </section>

      <section
        aria-labelledby="availability-changes"
        className="flex flex-col gap-3"
      >
        <h2 id="availability-changes" className="text-2xl font-semibold">
          Availability, suspension and changes
        </h2>
        <p className="text-base text-muted-foreground">
          Killing It is provided as-is and may change, have outages or stop
          being offered. We may suspend or close accounts that break these
          terms, put the service or other people at risk, or where required by
          law. You may stop using the service and delete your account at any
          time. We may update these terms; if a change matters we will show the
          new version and ask you to accept it before continuing to use the app.
        </p>
      </section>

      <section aria-labelledby="liability" className="flex flex-col gap-3">
        <h2 id="liability" className="text-2xl font-semibold">
          Disclaimers and liability
        </h2>
        <p className="text-base text-muted-foreground">
          The service is provided without warranties to the extent permitted by
          law. It does not replace medical, nutrition, legal or financial advice
          from a qualified professional. To the extent permitted by law, the
          operator is not liable for indirect or consequential loss, or for loss
          arising from relying on AI-generated coaching, training ideas, meal
          estimates or other content. Nothing in these terms excludes liability
          that cannot be excluded by law, or your statutory rights as a
          consumer.
        </p>
      </section>

      <section aria-labelledby="report-abuse" className="flex flex-col gap-3">
        <h2 id="report-abuse" className="text-2xl font-semibold">
          Reporting abuse
        </h2>
        <p className="text-base text-muted-foreground">
          If you see abuse, harassment, impersonation or misuse connected with
          the service, tell us using the instructions on the{" "}
          <a href="/report-abuse" className={linkClass}>
            report abuse
          </a>{" "}
          page.
        </p>
      </section>

      <section aria-labelledby="contact" className="flex flex-col gap-3">
        <h2 id="contact" className="text-2xl font-semibold">
          Contact
        </h2>
        <p className="text-base text-muted-foreground">
          Killing It is operated by Tor Hovland. Questions about these terms can
          be raised through the project repository at{" "}
          <a
            href="https://github.com/torhovland/killingit"
            className={linkClass}
          >
            github.com/torhovland/killingit
          </a>
          .
        </p>
      </section>
    </>
  );
}
