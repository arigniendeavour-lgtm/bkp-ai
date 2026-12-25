import { expect, test, type Page } from "@playwright/test";

const password = "BKP-Playwright-password-2026";

async function registerAccount(page: Page, email: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "Need an account? Register" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Check your email");
  const verification = await page.request.get(`http://127.0.0.1:3000/__e2e/verification-link?email=${encodeURIComponent(email)}`);
  const { link } = await verification.json() as { link: string };
  await page.goto(link);
  await expect(page.getByRole("status")).toContainText("Email verified");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "BKP AI" }).first()).toBeVisible();
}

async function sendReviewedProjectMessage(page: Page, content: string) {
  await page.getByLabel("Message BKP AI").fill(content);
  await page.locator("form.composer").getByRole("button", { name: "Send", exact: true }).click();
  const preview = page.locator(".context-preview");
  await expect(preview.getByRole("heading", { name: "Review context before sending" })).toBeVisible();
  const previewText = await preview.innerText();
  await preview.getByLabel("I reviewed this context and authorize sending these included items to the displayed provider.").check();
  await preview.getByRole("button", { name: "Send with reviewed context" }).click();
  return previewText;
}

async function ensureDecisionFormOpen(page: Page) {
  const details = page.locator("details.decision-create");
  if (!(await details.evaluate((element) => (element as HTMLDetailsElement).open))) {
    await details.locator("summary").click();
  }
}

test("complete project continuity, memory, graph, Council and recovery journey", async ({ page }) => {
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const email = `e2e-owner-${suffix}@example.test`;
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await registerAccount(page, email);

  await page.getByPlaceholder("Project name").fill("E2E Pilot");
  await page.getByLabel("Project objective").fill("Deliver a secure pilot in region north.");
  const projectCreated = page.waitForResponse((response) => response.request().method() === "POST" && response.url().endsWith("/api/v1/projects"));
  await page.getByRole("button", { name: "Create project" }).click();
  const projectCreatedBody = await (await projectCreated).json() as { project: { id: string } };
  const ownerProjectId = projectCreatedBody.project.id;
  await expect(page.getByText("E2E Pilot · Project context")).toBeVisible();
  await expect(page.getByLabel("Persistent project continuity")).toBeVisible();

  const memoryText = "E2E memory fact: never store personal identifiers.";
  await page.getByLabel("New project memory").fill(memoryText);
  await page.getByRole("button", { name: "Save proposal" }).click();
  const memoryCard = page.locator(".memory-card").filter({ hasText: memoryText });
  await expect(memoryCard).toBeVisible();
  await memoryCard.locator("select").selectOption("confirmed");
  await expect(memoryCard.locator(".memory-card-heading strong")).toHaveText("confirmed");

  await ensureDecisionFormOpen(page);
  const originalDecision = "Use region north for the pilot";
  await page.getByLabel("Decision statement").fill(originalDecision);
  await page.getByLabel("Options considered, one per line").fill("north\nsouth");
  await page.getByLabel("Selected option").selectOption("north");
  await page.getByLabel("Reasoning").fill("The project objective requires region north.");
  await page.getByRole("button", { name: "Save as proposed" }).click();
  await page.getByLabel(`Status for ${originalDecision}`).selectOption("approved");
  await expect(page.locator(".decision-card").filter({ hasText: originalDecision })).toContainText("approved");

  await page.getByLabel("Persistent project continuity").fill("Progress: pilot API is ready. Next: verify provider handover.");
  await page.getByRole("button", { name: "Save continuity" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Continuity saved." })).toBeVisible();

  await page.getByLabel("AI model").selectOption("openai-simulator|openai-test-model");
  const firstPreview = await sendReviewedProjectMessage(page, "Start the pilot plan.");
  expect(firstPreview).toContain("Deliver a secure pilot in region north.");
  expect(firstPreview).toContain(memoryText);
  expect(firstPreview).toContain(originalDecision);
  await expect(page.getByText("OpenAI test adapter response: project context received.")).toBeVisible();

  await page.getByRole("button", { name: "+ New Chat" }).click();
  await page.getByLabel("AI model").selectOption("anthropic-simulator|anthropic-test-model");
  const secondPreview = await sendReviewedProjectMessage(page, "Continue with the current project state.");
  expect(secondPreview).toContain(originalDecision);
  expect(secondPreview).toContain("Progress: pilot API is ready.");
  await expect(page.getByText("Anthropic test adapter response: project context received.")).toBeVisible();

  await ensureDecisionFormOpen(page);
  const replacementDecision = "Use region central for the pilot";
  await page.getByLabel("Decision statement").fill(replacementDecision);
  await page.getByLabel("Options considered, one per line").fill("central\nnorth");
  await page.locator("details.decision-create").getByLabel("Selected option").selectOption("central");
  await page.getByLabel("Supersedes approved decision").selectOption({ label: originalDecision });
  await page.locator("details.decision-create").getByLabel("Reasoning").fill("Updated infrastructure approval selected region central.");
  await page.getByRole("button", { name: "Save as proposed" }).click();
  await expect(page.locator(".decision-card").filter({ hasText: originalDecision })).toContainText("superseded");
  await page.getByLabel(`Status for ${replacementDecision}`).selectOption("approved");
  await expect(page.locator(".decision-card").filter({ hasText: replacementDecision })).toContainText("approved");

  await memoryCard.getByRole("button", { name: "Delete" }).click();
  await expect(page.locator(".memory-card").filter({ hasText: memoryText })).toHaveCount(0);

  await page.getByLabel("Source text for graph extraction").fill("Service Apex uses Database Zed to persist the project state.");
  await page.getByLabel("Graph extraction source label").fill("E2E architecture note");
  await page.getByLabel("Extraction provider and model").selectOption("graph-simulator|graph-test-model");
  await page.getByLabel(/I authorize sending this source text/).check();
  await page.getByRole("button", { name: "Extract proposals for review" }).click();
  const graphReview = page.getByRole("region", { name: "Review graph extraction proposals" });
  await expect(graphReview).toContainText("Not saved · proposed");
  await expect(graphReview).toContainText("Service Apex");
  await expect(graphReview).toContainText("Database Zed");
  const graphProposalLists = graphReview.locator(".graph-review-list");
  await graphProposalLists.nth(0).getByRole("checkbox").nth(0).check();
  await graphProposalLists.nth(0).getByRole("checkbox").nth(1).check();
  await graphProposalLists.nth(1).getByRole("checkbox").first().check();
  await graphReview.getByRole("button", { name: /Accept selected/ }).click();
  await expect(page.locator(".graph-ledger .graph-record-list").first()).toContainText("Service Apex");

  await page.getByLabel("Question", { exact: true }).fill("Compare the pilot's remaining reliability risks.");
  await page.getByRole("checkbox", { name: /OpenAI test adapter model/ }).check();
  await page.getByRole("checkbox", { name: /Anthropic test adapter model/ }).check();
  await page.locator(".council-panel select").selectOption("synthesis-simulator|synthesis-test-model");
  await page.getByLabel(/I agree to send this question/).check();
  await page.getByRole("button", { name: "Run AI Council" }).click();
  const council = page.locator(".council-panel");
  await expect(council).toContainText("Council synthesis: shared conclusions and remaining disagreement.");
  await expect(council).toContainText("Provider-reported tokens: 17 input · 9 output · 26 total");

  await page.getByRole("button", { name: "+ New Chat" }).click();
  await page.getByLabel("AI model").selectOption("failure-simulator|failure-test-model");
  await sendReviewedProjectMessage(page, "Exercise provider failure recovery.");
  await expect(page.getByRole("alert").filter({ hasText: "The AI response could not be completed." })).toBeVisible();
  await expect(page.getByText("synthetic secret provider failure")).toHaveCount(0);
  await page.getByRole("button", { name: "+ New Chat" }).click();
  await page.getByLabel("AI model").selectOption("openai-simulator|openai-test-model");
  const recoveryPreview = await sendReviewedProjectMessage(page, "Continue after the provider error.");
  expect(recoveryPreview).toContain(replacementDecision);
  expect(recoveryPreview).not.toContain(originalDecision);
  expect(recoveryPreview).not.toContain(memoryText);
  await expect(page.getByText("OpenAI test adapter response: project context received.").last()).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).first().click();
  await page.getByRole("button", { name: "Already have an account? Sign in" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator('select[aria-label="Project"]')).toHaveValue(ownerProjectId);
  await page.getByRole("button", { name: "Sign out" }).first().click();
  const otherEmail = `e2e-other-${suffix}@example.test`;
  await registerAccount(page, otherEmail);
  await expect(page.getByRole("option", { name: "E2E Pilot" })).toHaveCount(0);
  const ownerProjectResponse = await page.evaluate(async (projectId) => fetch(`/api/v1/projects/${projectId}/memories`).then((response) => response.status), ownerProjectId);
  expect(ownerProjectResponse).toBe(404);
  expect(errors).toEqual([]);
});

test("mobile layout and installable PWA shell remain usable", async ({ page }) => {
  const email = `e2e-mobile-${Date.now()}@example.test`;
  await page.setViewportSize({ width: 390, height: 844 });
  await registerAccount(page, email);
  await page.getByPlaceholder("Project name").fill("Mobile Pilot");
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByText("Mobile Pilot · Project context")).toBeVisible();

  const dimensions = await page.evaluate(() => ({
    viewportWidth: window.innerWidth,
    documentWidth: document.documentElement.scrollWidth,
    bodyWidth: document.body.scrollWidth,
  }));
  expect(dimensions.documentWidth).toBeLessThanOrEqual(dimensions.viewportWidth);
  expect(dimensions.bodyWidth).toBeLessThanOrEqual(dimensions.viewportWidth);
  const mobileProjectId = await page.evaluate(async () => {
    const response = await fetch("/api/v1/projects").then((result) => result.json()) as { projects: Array<{ id: string; name: string }> };
    return response.projects.find((project) => project.name === "Mobile Pilot")?.id ?? "";
  });
  expect(mobileProjectId).not.toBe("");

  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest");
  const manifest = await page.request.get("/manifest.webmanifest");
  expect(manifest.ok()).toBe(true);
  expect(await manifest.json()).toMatchObject({ display: "standalone", start_url: "/" });
  await expect.poll(() => page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration("/");
    return Boolean(registration?.active);
  })).toBe(true);
  await page.reload();
  await expect(page.locator('select[aria-label="Project"]')).toHaveValue(mobileProjectId);
  await expect(page.getByText("Mobile Pilot · Project context")).toBeVisible();
});

test("protected access, session expiry and password recovery work in the browser", async ({ page }) => {
  const email = `e2e-recovery-${Date.now()}@example.test`;
  await registerAccount(page, email);

  const unauthenticated = await page.request.get("http://127.0.0.1:3000/api/v1/projects", { headers: { cookie: "" } });
  expect(unauthenticated.status()).toBe(401);

  const expired = await page.request.post("http://127.0.0.1:3000/__e2e/expire-session", { data: { email } });
  expect(expired.status()).toBe(204);
  await page.getByPlaceholder("Project name").fill("Must not be created after expiry");
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("alert")).toContainText("Your session expired. Sign in again to continue.");

  await page.getByRole("button", { name: "Forgot password?" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByRole("status")).toContainText("If an account exists");
  const resetResponse = await page.request.get(`http://127.0.0.1:3000/__e2e/auth-link?email=${encodeURIComponent(email)}`);
  const { link } = await resetResponse.json() as { link: string };
  await page.goto(link);
  await expect(page.getByRole("heading", { name: "Choose a new password" })).toBeVisible();
  const newPassword = "BKP-Playwright-new-password-2026";
  await page.getByLabel("Password").fill(newPassword);
  await page.getByRole("button", { name: "Save new password" }).click();
  await expect(page.getByRole("status")).toContainText("Password reset successfully");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(newPassword);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "BKP AI" }).first()).toBeVisible();
});
