import type { MouseEvent } from "react";
import { PRIVACY_PATH, navigateToPath } from "./navigation";

function handlePrivacyClick(event: MouseEvent<HTMLAnchorElement>): void {
  if (
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return;
  }
  event.preventDefault();
  navigateToPath(PRIVACY_PATH);
  window.scrollTo({ top: 0 });
}

/**
 * App-wide footer shared by the public landing page, the signed-in app and
 * the privacy page. The link keeps its real `href` so new-tab clicks work.
 */
export function AppFooter() {
  return (
    <footer
      className="mx-auto mt-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-2 px-3 py-6 text-sm text-muted-foreground sm:px-4"
      data-testid="app-footer"
    >
      <p>Killing It</p>
      <a
        href={PRIVACY_PATH}
        className="underline hover:no-underline"
        onClick={handlePrivacyClick}
      >
        Privacy policy
      </a>
    </footer>
  );
}
