import { test, expect } from "@playwright/test";
import { Buffer } from "node:buffer";

test("recovery and verification use the shared auth layout and API contracts", async ({ page }) => {
  const email = "reset-fixture@example.invalid";
  const password = "Synthetic-reset-password-123!";
  let verifyRequests = 0;
  await page.route("**/api/auth/password-reset/", async (route) => {
    expect(route.request().postDataJSON()).toEqual({ email });
    await route.fulfill({ json: { detail: "If the address exists, a reset link has been sent." } });
  });
  await page.route("**/api/auth/password-reset/confirm/", async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      uid: "fixture-uid",
      token: "fixture-token",
      new_password: password,
      confirm_password: password,
    });
    await route.fulfill({ json: { detail: "Password reset successfully." } });
  });
  await page.route("**/api/auth/verify-email/fixture-uid/fixture-token/", async (route) => {
    verifyRequests += 1;
    await route.fulfill({ json: { message: "Your email has been verified." } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/reset-password");
  await page.getByRole("link", { name: "Request a New Link" }).click();
  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await page.getByLabel("Email Address").fill(email);
  await page.getByRole("button", { name: "Send Reset Link" }).click();
  await expect(page.getByRole("status")).toContainText("If the address exists");

  await page.goto("/reset-password?uid=fixture-uid&token=fixture-token");
  const passwordField = page.getByLabel("New Password", { exact: true });
  await passwordField.fill(password);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Show new password" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(passwordField).toHaveAttribute("type", "text");
  await page.getByLabel("Confirm New Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Reset Password" }).click();
  await expect(page.getByRole("status")).toContainText("Password reset successfully");

  await page.goto("/verify-email/fixture-uid/fixture-token");
  await expect(page.getByRole("heading", { name: "Email verified" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(verifyRequests).toBe(1);
});

const pixel =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aF9sAAAAASUVORK5CYII=";
const user = {
  id: "client-1",
  first_name: "Alex",
  last_name: "Morgan",
  role: "CLIENT",
  is_profile_complete: true,
};
const qrCode =
  "iVBORw0KGgoAAAANSUhEUgAAAcIAAAHCAQAAAABUY/ToAAAEI0lEQVR4nO1cbWrjQAzVKIH+dGAP0KM4N9gjld4sPkoPULB/Bhy0SKPxR8DImXhJO9b74U1cPfBOHvoajQNBHhrMJAI40wKaFktwpgU0LZbgTAtoWizBmRbQtFiCMy2gabEEZ5a4QkFxhHDuQgDojnzvCNCEEKBJf4g4v/hpc4BZLIYzV65QTYwWgC5VDyG893zvGgAqIoCqZ6ODGKUk3NfWAu6M2Q3+pXsjuvCHJryR/AHq9hbkXvRNr3/ax4EZnAhnPrpCgYUUPr6OIG4J2EFpkDOY64HOLHyFKo5gcAvQcEBTP3SgH/q0a4GrLe/hTBMkKY7mQyKVdKmp5/SI0tc25UNifPG1tYD7YjZScJ04eLXpwplR4KimX+EWy7LXP20GMIckcKaFo1wnkao5AVdjPRDHMpILgFzm8czX1gLuL5ZBdDcsH0mnh4oe5J7UalLqeywrUQn4rIYEnACJkCQLkvSItGdE0xxJ4PlQYUrAp/1QC4PP0a+qnCq5JSnOYu7tGipQCZjNBFUEN6EH76NhbFKSqYaiW3INlagEzGaCKmLYzeBPIqm7HQ6KUY3veD5UohLwybos1O2NHc83F+68w1F9B+LaHriip+bMRVnVH0NNv/T/ic78335IEL3P8AcNbaDJ9hDa1Nh/FQu4K2YQfNCVt1ZTAsQDIBA3PBj1pNv42qfNAWaxGM5c22Ps/vTQBIAA1SCTquV24xuF5tTyBXQjrZasyNfWAu4slrU6OhS7jZO41YrVbA/NY1mJSsCne4xVEtJcNCRlGsXmo3aPXENFKgGfz6l79UNyb2gXwdBjjI2jsdHoOXVhSsCN+0OUQhvFFDtuh3iPsWQl4BZ9atDZ6ZmkaIxvKVvyWFakEnCbvQ7Q0aFJ8IK46zHIJw2ieSwrTQm4TSyrxgpN7tE82fZ8qGQl4NPMjk9z8KmysyRAXzKueIsnzWKZ1px4xvr0I572cWAGJ8KZK2v7eohREq0ktI179IxxMiTC6zITuL/aHiaF+zDCWI/pkbQXPR8qVQm4RZ8a5i3qyRgsQxPrZOd+qDQlYDYTJgLRYj5dxm38ejwhndpFrqHSlICbzH4wxuA1GVy8wOilfL+sUCXgZu/9AFaJnIuOSVEjsx8S37hCq79kLu21T5sDzGIxnPnwez8+5U0NcIin7EE+yUFFDXd6JN/X1gbu8FxHnXbmJ3HrkiYa7xieD5WmBNyMSdRKK1Hai28UPuIZfP6a4pv7oV/0e76E2Zy4JOv03TH0+X6N7/3Qc67D24l+xtOuBq43vYMzLRz134q9TSdj0+mlDM3fKx/uYAuelAU48OUWNKz52lrAHZ6VhtQQSjNo/ax3PWsXeT5UmhIwmxn8HedF/Z7oTANoGSzCmRbQtFiCMy2gabEEZ1pA02IJzrTwu1boHxl9aaeKrk2GAAAAAElFTkSuQmCC";
async function routes(page, { signedIn = false, expired = false } = {}) {
  if (signedIn)
    await page.addInitScript(() =>
      localStorage.setItem("accessToken", "test-access"),
    );
  let enabled = false;
  let photo = "";
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const body =
      route.request().method() === "POST" ? route.request().postDataJSON() : {};
    let data;
    if (path === "/api/auth/me/") data = user;
    else if (path === "/api/auth/login/")
      data = { requires_2fa: true, ephemeral_token: "memory-only-challenge" };
    else if (path === "/api/auth/2fa/confirm/") {
      if (expired)
        return route.fulfill({
          status: 400,
          json: { detail: "Session expired.", code: "session_expired" },
        });
      if (body.otp_code !== "123456")
        return route.fulfill({
          status: 400,
          json: { detail: "Invalid authentication code." },
        });
      data = {
        user,
        tokens: { access: "real-access", refresh: "real-refresh" },
      };
    } else if (path === "/api/auth/2fa/status/")
      data = { is_2fa_enabled: enabled };
    else if (path === "/api/auth/2fa/setup/")
      data = {
        secret: "PRIVATESETUPKEY234567",
        qr_code: qrCode,
        setup_id: "test-setup",
        account_name: "alex@example.com (test)",
      };
    else if (
      path === "/api/auth/2fa/verify-setup/" ||
      path === "/api/auth/2fa/disable/"
    ) {
      if (path.includes("verify-setup"))
        expect(body.setup_id).toBe("test-setup");
      if (body.otp_code !== "123456")
        return route.fulfill({
          status: 400,
          json: { detail: "Invalid authentication code." },
        });
      enabled = path.includes("verify-setup");
      data = { is_2fa_enabled: enabled };
    } else if (path === "/api/auth/me/profile/") {
      if (route.request().method() === "PATCH") {
        expect(route.request().headers()["content-type"]).toContain(
          "multipart/form-data; boundary=",
        );
        photo = `data:image/png;base64,${pixel}`;
      }
      data = { company_name: "Studio", industry: "Design", website: "", photo };
    } else if (path === "/api/messaging/unread/") {
      data = { unread_messages: 0, unread_conversations: 0 };
    } else if (path === "/api/notifications/unread/") {
      data = { unread_count: 0 };
    } else if (
      ["/api/jobs/my_jobs/", "/api/bids/", "/api/contracts/"].includes(path)
    )
      data = [];
    else
      return route.fulfill({
        status: 404,
        json: { detail: "Unexpected test route" },
      });
    return route.fulfill({ json: data });
  });
}

test("login keeps challenge in memory, reports bad codes, and completes authentication", async ({
  page,
}) => {
  await routes(page);
  await page.goto("/login");
  await page.getByLabel("Email address").fill("alex@example.com");
  await page.getByLabel("Password", { exact: true }).fill("password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Verify your sign-in" }),
  ).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(
    "memory-only",
  );
  expect(
    await page.evaluate(() => localStorage.getItem("accessToken")),
  ).toBeNull();
  await page.getByLabel("Authentication code").fill("000000");
  await page.getByRole("button", { name: "Verify & sign in" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "incorrect or has expired",
  );
  await page.getByLabel("Authentication code").fill("123456");
  await page.getByRole("button", { name: "Verify & sign in" }).click();
  await expect(page).toHaveURL(/client\/dashboard/);
  expect(await page.evaluate(() => localStorage.getItem("accessToken"))).toBe(
    "real-access",
  );
});

test("expired challenge returns to credentials", async ({ page }) => {
  await routes(page, { expired: true });
  await page.goto("/login");
  await page.getByLabel("Email address").fill("alex@example.com");
  await page.getByLabel("Password", { exact: true }).fill("password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByLabel("Authentication code").fill("123456");
  await page.getByRole("button", { name: "Verify & sign in" }).click();
  await expect(page.getByRole("alert")).toContainText("Session expired");
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("");
});

test("inline enrollment and disable with accessible mobile feedback", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await routes(page, { signedIn: true });
  await page.goto("/profile");
  await page.getByRole("button", { name: "Enable 2FA" }).click();
  await expect(
    page.getByAltText(
      "Scan to add your Dealancer account to your authenticator",
    ),
  ).toBeVisible();
  await page.getByText("Cannot scan? Enter the setup key manually").click();
  await expect(page.getByText("PRIVATESETUPKEY234567")).toBeVisible();
  await page.screenshot({
    path: "test-results/security-setup-mobile.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByLabel("Authentication code").fill("000000");
  await page.getByRole("button", { name: "Activate 2FA" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "incorrect or has expired",
  );
  await expect(
    page.getByRole("button", { name: "Start fresh with a new QR code" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Start fresh with a new QR code" })
    .click();
  await expect(page.getByText("Authenticator entry:")).toBeVisible();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByLabel("Authentication code").fill("123456");
  await page.getByRole("button", { name: "Activate 2FA" }).click();
  await expect(page.getByRole("button", { name: "Disable 2FA" })).toBeVisible();
  await expect(page.getByText("PRIVATESETUPKEY234567")).toHaveCount(0);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(
    "PRIVATESETUP",
  );
  await page.getByRole("button", { name: "Disable 2FA" }).click();
  await page.getByLabel("Authentication code").fill("123456");
  await page.getByRole("button", { name: "Confirm disable" }).click();
  await expect(page.getByRole("button", { name: "Enable 2FA" })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("photo validates files, handles backend rejection, saves and survives reload", async ({
  page,
}) => {
  await routes(page, { signedIn: true });
  await page.goto("/profile");
  const input = page.getByLabel("Upload profile photo");
  await input.setInputFiles({
    name: "bad.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from("<svg/>"),
  });
  await expect(page.getByRole("alert")).toContainText("Choose a JPG or PNG");
  await input.setInputFiles({
    name: "large.png",
    mimeType: "image/png",
    buffer: Buffer.alloc(2 * 1024 * 1024 + 1),
  });
  await expect(page.getByRole("alert")).toContainText("too large");
  await input.setInputFiles({
    name: "photo.png",
    mimeType: "image/png",
    buffer: Buffer.from(pixel, "base64"),
  });
  await page.route(
    "**/api/auth/me/profile/",
    (route) =>
      route.request().method() === "PATCH"
        ? route.fulfill({
            status: 400,
            json: { photo: ["Photo dimensions are too large."] },
          })
        : route.fallback(),
    { times: 1 },
  );
  await page.getByRole("button", { name: "Save photo" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Photo dimensions are too large",
  );
  await page.getByRole("button", { name: "Save photo" }).click();
  await expect(page.getByText("Profile photo updated.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save photo" })).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByAltText("Profile photo", { exact: true }),
  ).toBeVisible();
});
