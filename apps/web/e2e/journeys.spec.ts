import { expect, test, type Page } from "@playwright/test";

/** Port the e2e API process listens on (see `apps/api/e2e/config.ts`). */
const API_URL = "http://127.0.0.1:3101";
/** The reply and macros the stub coach returns. */
const COACH_REPLY =
  "Good work. Keep the rest of the week steady and save something for the weekend.";
const FOOD_ANALYSIS_CALORIES = "385 kcal";
/** A valid 1x1 PNG; the API derives the thumbnail with Jimp. */
const MEAL_PHOTO_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3J4wAAAABJRU5ErkJggg==";

interface SeedOptions {
  questions?: "none" | "unanswered" | "answered";
  newQuestion?: boolean;
  plan?: boolean;
  dietAdvice?: boolean;
}

async function seed(page: Page, options: SeedOptions): Promise<string> {
  const response = await page.request.post(`${API_URL}/e2e/seed`, {
    data: options,
  });
  expect(response.ok()).toBe(true);
  const state = (await response.json()) as { today: string };
  return state.today;
}

/** Seeds the requested state, opens the app and signs in through the landing page. */
async function signIn(
  page: Page,
  options: SeedOptions,
  path = "/",
): Promise<void> {
  const today = await seed(page, options);
  await page.addInitScript((date) => {
    localStorage.setItem("killingit.dev.today-override", date);
  }, today);
  await page.goto(path);
  await expect(page.getByTestId("sign-in-page")).toBeVisible();
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByTestId("user-menu")).toBeVisible();
}

async function openPage(page: Page, label: string): Promise<void> {
  await page
    .getByTestId("user-menu")
    .getByRole("button", { name: "Account menu" })
    .click();
  await page.getByRole("button", { name: label, exact: true }).click();
}

test("a visitor signs in from the landing page and lands on the dashboard", async ({
  page,
}) => {
  await signIn(page, { questions: "answered" });

  await expect(page).toHaveURL(/\/coach$/);
  await expect(page.getByTestId("coaching-inputs")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your plan" })).toBeVisible();
});

test("the privacy policy is public and linked from the landing page and the app", async ({
  page,
}) => {
  await page.goto("/privacy");
  await expect(
    page.getByRole("heading", { name: "Privacy policy" }),
  ).toBeVisible();
  await expect(page.getByTestId("sign-in-page")).toHaveCount(0);

  const today = await seed(page, { questions: "answered" });
  await page.addInitScript((date) => {
    localStorage.setItem("killingit.dev.today-override", date);
  }, today);
  await page.goto("/");
  await expect(page.getByTestId("sign-in-page")).toBeVisible();
  const landingFooter = page.getByTestId("app-footer");
  await expect(
    landingFooter.getByRole("link", { name: "Privacy policy" }),
  ).toHaveAttribute("href", "/privacy");
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await landingFooter.getByRole("link", { name: "Privacy policy" }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(
    page.getByRole("heading", { name: "Privacy policy" }),
  ).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);

  await page.goto("/");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByTestId("user-menu")).toBeVisible();
  const appFooter = page.getByTestId("app-footer");
  await appFooter.getByRole("link", { name: "Privacy policy" }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(
    page.getByRole("heading", { name: "Privacy policy" }),
  ).toBeVisible();
});

test("a page keeps its URL across reload and the history buttons", async ({
  page,
}) => {
  await signIn(page, { questions: "answered", plan: true });

  await openPage(page, "Calendar");
  await expect(page).toHaveURL(/\/calendar$/);
  await expect(page.getByTestId("calendar-grid")).toBeVisible();

  await page.reload();
  await expect(page).toHaveURL(/\/calendar$/);
  await expect(page.getByTestId("calendar-grid")).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/\/coach$/);
  await expect(page.getByTestId("coaching-inputs")).toBeVisible();

  await page.goForward();
  await expect(page).toHaveURL(/\/calendar$/);
  await expect(page.getByTestId("calendar-grid")).toBeVisible();
});

test("the account menu closes from Escape and an outside click and marks the current page", async ({
  page,
}) => {
  await signIn(page, { questions: "answered" });
  const trigger = page
    .getByTestId("user-menu")
    .getByRole("button", { name: "Account menu" });
  const panel = page.getByRole("navigation", { name: "Account" });

  await trigger.click();
  await expect(panel).toBeVisible();
  await expect(
    panel.getByRole("button", { name: "Coach", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await expect(trigger).toHaveAttribute("aria-expanded", "true");

  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(trigger).toBeFocused();

  await trigger.click();
  await expect(panel).toBeVisible();
  await page.getByRole("heading", { name: "Your plan" }).click();
  await expect(panel).toHaveCount(0);
});

test("a deep link opens its page after signing in", async ({ page }) => {
  await signIn(page, { questions: "answered" }, "/calendar");

  await expect(page).toHaveURL(/\/calendar$/);
  await expect(page.getByTestId("calendar-grid")).toBeVisible();
});

test("an unknown path lands on the coach page", async ({ page }) => {
  await signIn(page, { questions: "answered" }, "/no-such-page");

  await expect(page).toHaveURL(/\/coach$/);
  await expect(page.getByTestId("coaching-inputs")).toBeVisible();
});

test("an athlete answers the survey and sees today's session", async ({
  page,
}) => {
  await signIn(page, { questions: "unanswered", plan: true });

  await expect(page).toHaveURL(/\/survey$/);
  await expect(page.getByTestId("coaching-survey-page")).toBeVisible();
  await page
    .getByTestId("athlete-profile")
    .locator("textarea")
    .first()
    .fill("A fast autumn sportive, with time to recover.");
  await page.getByRole("button", { name: "Save answer" }).click();
  await expect(page.getByTestId("athlete-profile")).toContainText(
    "Answered questions",
  );

  // The survey is its own URL, so a reload keeps it. Opening the coach page
  // then shows today's session now that every question is answered.
  await page.reload();
  await expect(page).toHaveURL(/\/survey$/);
  await expect(page.getByTestId("coaching-survey-page")).toBeVisible();

  await openPage(page, "Coach");
  await expect(page).toHaveURL(/\/coach$/);
  await expect(page.getByTestId("plan-today")).toContainText("Today's session");

  // The plan levels are one WAI-ARIA tablist, so a pointer click moves both
  // the selected tab and the mounted panel.
  await page.getByRole("tab", { name: "Week" }).click();
  await expect(page.getByRole("tab", { name: "Week" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByTestId("plan-week")).toBeVisible();
  await expect(page.getByTestId("plan-today")).toHaveCount(0);
});

test("an admin opens the admin settings with an unanswered survey question", async ({
  page,
}) => {
  await signIn(page, { questions: "unanswered" });

  await expect(page).toHaveURL(/\/survey$/);
  await openPage(page, "Admin settings");
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByTestId("admin-settings")).toBeVisible();
  // The e2e server is a Vite dev server, so the admin page keeps the
  // development date override that a Production bundle leaves out.
  await expect(page.getByTestId("dev-date-picker")).toBeVisible();

  // The survey gate must not bounce the admin off a reload either, so the
  // admin can fix the questions that hold every athlete back.
  await page.reload();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByTestId("admin-settings")).toBeVisible();
});

test("a forced survey keeps the survey's narrow panel", async ({ page }) => {
  await signIn(page, { questions: "unanswered" }, "/calendar");

  await expect(page).toHaveURL(/\/survey$/);
  await expect(page.getByTestId("coaching-survey-page")).toBeVisible();
  // The calendar's wide panel follows the page on screen, not the URL the gate
  // rejected.
  await expect(page.getByTestId("app-panel")).toHaveClass(/max-w-5xl/);
});

test("deleting the question that forced the survey releases the athlete", async ({
  page,
}) => {
  await signIn(page, { questions: "answered", newQuestion: true });

  await expect(page).toHaveURL(/\/survey$/);
  await expect(page.getByTestId("athlete-profile")).toContainText(
    "How did your last race go?",
  );

  await openPage(page, "Admin settings");
  await expect(page).toHaveURL(/\/admin$/);

  const archived = page.waitForResponse(
    (response) =>
      response.url().includes("/api/admin/questions/") &&
      response.request().method() === "DELETE",
  );
  const trigger = page
    .getByTestId("question-row")
    .filter({ hasText: "How did your last race go?" })
    .getByRole("button", { name: "Delete" });
  await trigger.click();
  const dialog = page.getByTestId("confirm-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();

  // Escape cancels the confirmation and returns focus to the row's button.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();

  await trigger.click();
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("confirm-dialog-confirm").click();
  await archived;
  await expect(page.getByTestId("question-row")).toHaveCount(1);
  await page.waitForLoadState("networkidle");

  // The gate reads the refreshed question set, so the survey releases the
  // athlete without a reload.
  await openPage(page, "Coach");
  await expect(page).toHaveURL(/\/coach$/);
  await expect(page.getByTestId("coaching-inputs")).toBeVisible();
});

test("an athlete saves a weekly note and sees the coach reply", async ({
  page,
}) => {
  const noteLoaded = page.waitForResponse(
    (response) =>
      response.url().includes("/api/coaching/weekly/notes") &&
      response.request().method() === "GET",
  );
  const noteInput = page.locator("#weekly-note");
  await signIn(page, { questions: "answered", plan: true });
  await noteLoaded;
  // The note load fills the textarea when it settles, so type only once the
  // dashboard's requests are quiet.
  await page.waitForLoadState("networkidle");

  await noteInput.fill("I can only train three times next week.");
  await expect(noteInput).toHaveValue(
    "I can only train three times next week.",
  );
  await page.getByRole("button", { name: "Send to coach" }).click();

  await expect(page.getByTestId("weekly-note-reply")).toContainText(
    COACH_REPLY,
  );
});

test("an athlete logs a meal with a photo and sees the analysis", async ({
  page,
}) => {
  await signIn(page, { questions: "answered", dietAdvice: true });

  await expect(page.getByTestId("food-log")).toBeVisible();
  await page
    .getByPlaceholder("e.g. Two slices of wholegrain toast")
    .fill("Porridge with a banana");
  await page.getByTestId("meal-photo-upload").setInputFiles({
    name: "meal.png",
    mimeType: "image/png",
    buffer: Buffer.from(MEAL_PHOTO_BASE64, "base64"),
  });
  await expect(page.getByAltText("The meal you attached")).toBeVisible();
  await page.getByRole("button", { name: "Log meal" }).click();

  await expect(page.getByTestId("food-entry")).toBeVisible();
  await expect(page.getByTestId("food-entry")).toContainText(
    FOOD_ANALYSIS_CALORIES,
  );
  await expect(page.getByTestId("food-diet-fit")).toContainText(
    "fits the training load",
  );
});

test("a keyboard user closes the calendar workout dialog and gets focus back", async ({
  page,
}) => {
  await signIn(page, { questions: "answered", plan: true });

  await openPage(page, "Calendar");
  const chip = page.getByTestId("calendar-session").first();
  await chip.click();
  const dialog = page.getByTestId("calendar-entry-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Close" })).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(chip).toBeFocused();
});

test("a keyboard user stays in the open delete dialog and gets focus back", async ({
  page,
}) => {
  await signIn(page, { questions: "answered" });

  await openPage(page, "Settings");
  const trigger = page.getByTestId("delete-account-button");
  await trigger.click();
  const dialog = page.getByTestId("delete-account-dialog");
  await expect(dialog).toBeVisible();

  const cancel = dialog.getByRole("button", { name: "Cancel" });
  const confirm = page.getByTestId("delete-account-confirm");
  await expect(cancel).toBeFocused();

  // Shift+Tab from the first control and Tab from the last both wrap inside.
  await page.keyboard.press("Shift+Tab");
  await expect(confirm).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(cancel).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("an athlete deletes the account and lands back on the sign-in page", async ({
  page,
}) => {
  await signIn(page, { questions: "answered" });

  await openPage(page, "Settings");
  await expect(page.getByTestId("delete-account-section")).toBeVisible();
  await page.getByTestId("delete-account-button").click();
  await expect(page.getByTestId("delete-account-dialog")).toBeVisible();
  await page.getByTestId("delete-account-confirm").click();

  await expect(page.getByTestId("sign-in-page")).toBeVisible();
});
