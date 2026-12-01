import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { Buffer } from "node:buffer";
import process from "node:process";

// Opt-in integration test: creates and removes only its own temporary account.
test("real backend enrollment, login challenge and disable", async ({
  page,
}) => {
  test.skip(
    process.env.RUN_LIVE_2FA !== "1",
    "Requires local Django and database",
  );
  const email = `totp-browser-${randomUUID()}@example.invalid`;
  const password = randomUUID();
  const backend = resolve("../Backend/core");
  const python = resolve("../Backend/env/Scripts/python.exe");
  const django = (code) =>
    execFileSync(
      python,
      [
        "-c",
        `import os, django; os.environ.setdefault('DJANGO_SETTINGS_MODULE','core.settings'); django.setup(); from users.models import CustomUser; ${code}`,
      ],
      { cwd: backend, encoding: "utf8" },
    );
  // Independent RFC 6238 computation, not the backend's PyOTP implementation.
  const otp = (secret) => {
    const bits = [...secret]
      .map((c) =>
        "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
          .indexOf(c)
          .toString(2)
          .padStart(5, "0"),
      )
      .join("");
    const key = Buffer.from(
      bits.match(/.{8}/g).map((byte) => parseInt(byte, 2)),
    );
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
    const digest = createHmac("sha1", key).update(counter).digest();
    return String(
      (digest.readUInt32BE(digest[19] & 15) & 0x7fffffff) % 1000000,
    ).padStart(6, "0");
  };
  try {
    django(
      `CustomUser.objects.create_user(email='${email}',password='${password}',role='CLIENT',is_verified=True)`,
    );
    await page.goto("/login");
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).not.toHaveURL(/\/login$/);
    await page.goto("/profile");
    await page.getByRole("button", { name: "Enable 2FA" }).click();
    await page.getByText("Cannot scan? Enter the setup key manually").click();
    const secret = await page.locator(".secret-row code").textContent();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByLabel("Authentication code").fill(otp(secret));
    await page.getByRole("button", { name: "Activate 2FA" }).click();
    await expect(
      page.getByRole("button", { name: "Disable 2FA" }),
    ).toBeVisible();
    await page.evaluate(() => localStorage.clear());
    await page.goto("/login");
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByLabel("Authentication code").fill(otp(secret));
    await page.getByRole("button", { name: "Verify & sign in" }).click();
    await expect(page).not.toHaveURL(/\/login$/);
    await page.goto("/profile");
    await page.getByRole("button", { name: "Disable 2FA" }).click();
    await page.getByLabel("Authentication code").fill(otp(secret));
    await page.getByRole("button", { name: "Confirm disable" }).click();
    await expect(
      page.getByRole("button", { name: "Enable 2FA" }),
    ).toBeVisible();
  } finally {
    django(`CustomUser.objects.filter(email='${email}').delete()`);
  }
});
