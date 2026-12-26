const LAST_UPDATED = "26 December 2026";

const linkClass = "underline hover:no-underline";

/**
 * The public privacy policy. Static and presentational so it can be read
 * without signing in and covered with markup tests.
 */
export function PrivacyPolicyPage() {
  return (
    <main
      className="mx-auto flex w-full max-w-3xl flex-col gap-6 py-4"
      data-testid="privacy-policy-page"
    >
      <header className="flex flex-col gap-2">
        <p className="text-sm font-medium uppercase tracking-wide text-primary">
          Killing It
        </p>
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
          Privacy policy
        </h1>
        <p className="text-base text-muted-foreground">
          Last updated: {LAST_UPDATED}
        </p>
      </header>

      <p className="text-base text-muted-foreground">
        Killing It is an AI training coach. This policy explains what data the
        app collects, how it is used, who processes it, and the choices you
        have. It applies to the app at killingit.hovland.co.
      </p>

      <PrivacyAiSection />
      <PrivacyDataSections />
      <PrivacyRightsSections />
    </main>
  );
}

function PrivacyAiSection() {
  return (
    <section
      aria-labelledby="ai-coaching"
      className="flex flex-col gap-3 rounded border border-primary/30 bg-card p-4"
    >
      <h2 id="ai-coaching" className="text-2xl font-semibold">
        AI coaching, consent and health safety
      </h2>
      <p className="text-base text-foreground">
        <strong>
          Your coach is AI, not a human, and it is not medical advice.
        </strong>{" "}
        It can be wrong or incomplete. If you have chest pain, faint, lose
        consciousness, have difficulty breathing, or think you are seriously
        injured or unwell, stop training and seek help from a doctor or
        emergency services.
      </p>
      <p className="text-base text-muted-foreground">
        AI coaching is optional and is off until you separately opt in. With
        your consent, Killing It sends the data a coaching request needs —
        survey answers, notes, comments, training and health data, meals and
        meal photos, and local weather and daylight — to OpenRouter, which
        forwards it to the AI model provider selected for that request. That
        provider is a third party whose own terms apply. The data is used only
        to generate and revise plans, analyse activities, write replies and
        reviews, read athlete-entered measurements and events, and estimate meal
        nutrition.
      </p>
      <p className="text-base text-muted-foreground">
        You can withdraw AI consent at any time in Settings. Withdrawal takes
        effect immediately, stops new AI requests and cancels a coach run in
        progress. Activities, the calendar and fitness charts continue to work
        without AI consent, and the app explains where coaching would appear. We
        record the consent wording version, when you gave it and when you
        withdrew it, and ask again if the wording changes in a way that matters.
      </p>
    </section>
  );
}

function PrivacyDataSections() {
  return (
    <>
      <section
        aria-labelledby="data-we-collect"
        className="flex flex-col gap-3"
      >
        <h2 id="data-we-collect" className="text-2xl font-semibold">
          Data we collect
        </h2>
        <ul className="list-disc space-y-2 pl-5 text-base text-muted-foreground">
          <li>
            <strong className="text-foreground">Account and profile:</strong>{" "}
            the account identifier from Auth0, your name, email address and
            profile photo when your sign-in provider shares them, your role,
            time zone, optional home location, diet-advice setting, coaching
            survey answers, goals and events, the version of the terms of
            service you accepted and when, and the version and times of your AI
            consent and any withdrawal.
          </li>
          <li>
            <strong className="text-foreground">Training and health:</strong>{" "}
            your Garmin Connect connection, synced activities and their metrics
            (such as dates, duration, distance, elevation, power, heart rate,
            cadence, speed, temperature, laps, strength sets, samples and GPS
            routes), FIT activity files you upload and the activity data parsed
            from them, daily recovery and health metrics from Garmin,
            thresholds, body measurements and manually entered activities.
          </li>
          <li>
            <strong className="text-foreground">Coaching and diet:</strong>{" "}
            generated plans and analyses, weekly notes, activity comments, coach
            questions, replies and reviews, meal descriptions, optional meal
            photos and thumbnails, estimated nutrition, and your OpenRouter API
            key and model settings.
          </li>
          <li>
            <strong className="text-foreground">Technical data:</strong> server
            request logs containing a request id, HTTP method, path, status and
            duration (not query strings, headers or request bodies), error
            reports sent to Sentry, and the browser storage described below.
          </li>
        </ul>
      </section>

      <section
        aria-labelledby="how-we-use-data"
        className="flex flex-col gap-3"
      >
        <h2 id="how-we-use-data" className="text-2xl font-semibold">
          How we use your data
        </h2>
        <p className="text-base text-muted-foreground">
          We use your data to sign you in and keep your account secure, sync and
          display your training, import uploaded activity files, generate and
          revise your coaching plans, answer your questions and analyse
          activities, log and assess meals when you enable diet advice, add
          weather and daylight for your saved location, and diagnose failures.
          Killing It does not sell your data, run advertising, or use
          third-party analytics tools.
        </p>
      </section>

      <section
        aria-labelledby="third-party-services"
        className="flex flex-col gap-3"
      >
        <h2 id="third-party-services" className="text-2xl font-semibold">
          Third-party services
        </h2>
        <p className="text-base text-muted-foreground">
          The app shares only the data each service needs to provide its part of
          the coaching:
        </p>
        <ul className="list-disc space-y-2 pl-5 text-base text-muted-foreground">
          <li>
            <strong className="text-foreground">Auth0</strong> handles sign-in
            through your chosen identity provider and stores your session
            identity.
          </li>
          <li>
            <strong className="text-foreground">Garmin</strong>: you connect
            your Garmin account through the{" "}
            <a
              href="https://developer.garmin.com/gc-developer-program/overview/"
              className={linkClass}
            >
              Garmin Connect Developer Program
            </a>
            , which authorizes the app to sync your activities and health data.
            We do not receive or store your Garmin password; the connection
            tokens are encrypted at rest before storage.
          </li>
          <li>
            <strong className="text-foreground">
              OpenRouter and the model provider you choose
            </strong>{" "}
            receive the prompt content needed for coaching, which can include
            your survey answers, notes, training and health data, diet log, meal
            photos and local weather and daylight. Your requests use your own
            OpenRouter API key and are subject to OpenRouter's and the selected
            model provider's terms and privacy policies.
          </li>
          <li>
            <strong className="text-foreground">
              Open-Meteo and Yr.no (MET Norway)
            </strong>{" "}
            receive your saved coordinates and time zone to return forecasts and
            daylight times.
          </li>
          <li>
            <strong className="text-foreground">
              OpenStreetMap and Nominatim
            </strong>{" "}
            receive your address search text, and map tiles load from
            OpenStreetMap when a map is shown.
          </li>
          <li>
            <strong className="text-foreground">Hosting providers</strong>:
            Google Cloud Run runs the API, Neon hosts the PostgreSQL database,
            Cloudflare Pages serves the web app, and Sentry stores error
            reports. These providers process data on our behalf. The API and
            database are hosted in the United States today, so using the app
            transfers your data outside the European Economic Area under these
            providers' contractual data-protection commitments.
          </li>
        </ul>
        <p className="text-base text-muted-foreground">
          We may also disclose data where required by law or to protect the
          service and its users.
        </p>
      </section>

      <section
        aria-labelledby="browser-storage"
        className="flex flex-col gap-3"
      >
        <h2 id="browser-storage" className="text-2xl font-semibold">
          Cookies and browser storage
        </h2>
        <p className="text-base text-muted-foreground">
          Killing It does not use advertising or analytics cookies. Auth0 stores
          your signed-in session and refresh token in your browser's
          localStorage. The app also keeps an account-scoped cache of your
          activity feed in localStorage and, when installed as a PWA, a service
          worker cache of the static app shell. The service worker never caches
          API responses or anyone's training data. Signing in through a social
          provider may also set that provider's own cookies.
        </p>
      </section>
    </>
  );
}

function PrivacyRightsSections() {
  return (
    <>
      <section
        aria-labelledby="retention-and-deletion"
        className="flex flex-col gap-3"
      >
        <h2 id="retention-and-deletion" className="text-2xl font-semibold">
          Retention and account deletion
        </h2>
        <p className="text-base text-muted-foreground">
          Your account data is kept while your account is active. Prompt-log
          rows containing prompt and response text are kept for 30 days and are
          then deleted automatically; aggregate AI cost totals are kept without
          the prompt text. You can download a JSON export of your data from
          Settings, including plans, analyses, replies, reviews, activities and
          measurements, but never passwords, API keys or connection tokens.
          Disconnecting Garmin stops collection and revokes the connection;
          synced Garmin data and derived plans remain until you choose Delete
          Garmin data in Settings.
        </p>
        <p className="text-base text-muted-foreground">
          You can delete your account from Settings at any time. Deletion first
          asks Garmin to revoke the connection; if that fails, local deletion
          still completes. Deleting the account permanently removes the app's
          records for you, including plans, activities, measurements, meals and
          photos, connection tokens and API keys, analyses, replies, reviews and
          LLM call logs, and signs you out. An uploaded FIT file is processed to
          extract its activity data and is not kept as a separate stored file.
          The Auth0 identity remains with Auth0; signing in again creates a new,
          empty account. Contact the operator if you also want the Auth0
          identity removed. Infrastructure backups and provider logs may retain
          copies for a limited period under the providers' own retention rules.
        </p>
      </section>

      <section aria-labelledby="security" className="flex flex-col gap-3">
        <h2 id="security" className="text-2xl font-semibold">
          Security
        </h2>
        <p className="text-base text-muted-foreground">
          Garmin Connect connection tokens and OpenRouter API keys are encrypted
          at rest with AES-256-GCM using a key bound to your account, and
          traffic to the app uses HTTPS. Access is scoped to your account and
          the operator's admin-only diagnostics. No online service can guarantee
          absolute security, so please use a unique password with your sign-in
          provider and keep your API key private.
        </p>
      </section>

      <section aria-labelledby="your-rights" className="flex flex-col gap-3">
        <h2 id="your-rights" className="text-2xl font-semibold">
          Your rights
        </h2>
        <p className="text-base text-muted-foreground">
          Depending on where you live, you may have the right to access,
          correct, export or delete your personal data, or to object to or
          restrict its processing. You can update much of your data in Settings,
          export a copy of your data there, and delete your account there; for
          other requests, contact the operator. You also have the right to
          complain to your data protection authority.
        </p>
      </section>

      <section aria-labelledby="changes" className="flex flex-col gap-3">
        <h2 id="changes" className="text-2xl font-semibold">
          Changes to this policy
        </h2>
        <p className="text-base text-muted-foreground">
          We may update this policy as the app changes. The revised version is
          posted on this page with a new "Last updated" date.
        </p>
      </section>

      <section aria-labelledby="contact" className="flex flex-col gap-3">
        <h2 id="contact" className="text-2xl font-semibold">
          Contact
        </h2>
        <p className="text-base text-muted-foreground">
          Killing It is operated by Tor Hovland. For privacy questions or
          requests, contact the operator through the project repository at{" "}
          <a
            href="https://github.com/torhovland/killingit"
            className={linkClass}
          >
            github.com/torhovland/killingit
          </a>
          . To report abuse, follow the{" "}
          <a href="/report-abuse" className={linkClass}>
            report abuse
          </a>{" "}
          instructions.
        </p>
      </section>
    </>
  );
}
