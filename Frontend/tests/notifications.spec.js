import { expect, test } from "@playwright/test";

const uuid = number => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
const bid = uuid(501);
const contract = uuid(502);
const caseId = uuid(503);
const cancellation = uuid(504);
const milestone = uuid(505);
const round = uuid(506);
const examples = [
  ["New proposal", "PROPOSAL_SUBMITTED", { bid_id: bid }],
  ["Milestone submitted", "MILESTONE_SUBMITTED", { bid_id: bid, contract_id: contract, milestone_id: milestone }],
  ["Cancellation requested", "CANCELLATION_REQUESTED", { contract_id: contract, cancellation_request_id: cancellation }],
  ["Dispute resolved", "DISPUTE_RESOLVED", { contract_id: contract, dispute_id: caseId }],
  ["Counteroffer received", "NEGOTIATION_COUNTERED", { bid_id: bid, negotiation_id: round }],
  ["Contract completed", "CONTRACT_COMPLETED", { contract_id: contract }],
  ["Archived update", "PROPOSAL_SUBMITTED", { bid_id: "https://example.invalid/unsafe", url: "https://example.invalid/" }],
];

async function fixture(page, options = {}) {
  const stamp = new Date().toISOString();
  const state = {
    rows: options.empty ? [] : Array.from({ length: 23 }, (_, i) => {
      const [title, event, target] = examples[i] ?? [`Older update ${i + 1}`, "HIRED", { contract_id: contract }];
      return {
        id: uuid(i + 1), title, event_type: event, target,
        created_at: new Date(Date.now() - (i + 1) * 12 * 60000).toISOString(),
        summary: i === 0 ? "A new proposal was submitted for a studio portfolio." : "View this update for the studio portfolio.",
        read_at: i < 3 ? null : stamp,
      };
    }),
    notificationRequests: 0, writes: [], failRead: false, failList: options.failList,
  };
  await page.addInitScript(() => localStorage.setItem("accessToken", "mock-notification-session"));
  await page.route("**/api/**", route => {
    const url = new URL(route.request().url());
    const send = (json, status = 200) => route.fulfill({ json, status });
    if (url.pathname === "/api/auth/me/") return send({
      id: uuid(100), first_name: "Sam", last_name: "Example", role: options.role ?? "CLIENT",
      is_profile_complete: options.complete !== false,
    });
    if (url.pathname === "/api/auth/me/profile/") return send({ company_name: "Studio", industry: "Design", photo: null });
    if (url.pathname === "/api/messaging/unread/") return send({ unread_messages: 7, unread_conversations: 1 });
    if (url.pathname.startsWith("/api/notifications/")) state.notificationRequests++;
    if (url.pathname === "/api/notifications/unread/") {
      return send({ unread_count: state.rows.filter(item => !item.read_at).length });
    }
    if (url.pathname === "/api/notifications/") {
      if (state.failList) { state.failList = false; return send({}, 503); }
      const rows = url.searchParams.has("unread") ? state.rows.filter(item => !item.read_at) : state.rows;
      const number = Number(url.searchParams.get("page")) || 1;
      const start = (number - 1) * 20;
      return send({ count: rows.length, results: rows.slice(start, start + 20),
        previous: number > 1 ? "?page=1" : null, next: rows.length > start + 20 ? "?page=2" : null });
    }
    const read = url.pathname.match(/^\/api\/notifications\/([^/]+)\/read\/$/);
    if (read && route.request().method() === "POST") {
      state.writes.push(read[1]);
      if (state.failRead) { state.failRead = false; return send({}, 503); }
      const item = state.rows.find(row => row.id === read[1]);
      item.read_at ||= stamp;
      return send(item);
    }
    if (url.pathname.startsWith("/api/contracts/") && url.pathname !== "/api/contracts/") return send({}, 404);
    return send([]);
  });
  return state;
}

const bell = page => page.getByRole("button", { name: /^Notifications(?: \(|$)/ });
const panel = page => page.getByRole("region", { name: "Notifications", exact: true });

test("top bell separates unread counts, opens a recent list and supports keyboard dismissal", async ({ page }, testInfo) => {
  const state = await fixture(page);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("response", response => { if (response.status() >= 400) errors.push(response.url()); });
  await page.goto("/client/dashboard");
  await expect(bell(page)).toHaveAccessibleName("Notifications (3 unread)");
  const sidebar = page.getByRole("navigation", { name: "Workspace" });
  await expect(sidebar.getByRole("link", { name: "Messages (7 unread)" })).toBeVisible();
  await expect(sidebar.getByRole("link", { name: /Notifications/ })).toHaveCount(0);
  await bell(page).focus();
  await page.keyboard.press("Enter");
  await expect(panel(page).getByRole("heading", { name: "Notifications" })).toBeVisible();
  await expect(panel(page).getByRole("listitem")).toHaveCount(5);
  await expect(panel(page).getByRole("heading", { name: "Notifications" })).toBeFocused();
  expect(state.writes).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath("popover-light.png"), animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(bell(page)).toBeFocused();
  await bell(page).click();
  await panel(page).getByRole("link", { name: "View all notifications" }).click();
  await expect(page).toHaveURL("/notifications");
  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await expect(page.getByRole("link", { name: /New proposal/ })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("history-dark.png"), animations: "disabled" });
  expect(errors).toEqual([]);
});

test("history paginates, filters unread and updates the bell only after a successful mark", async ({ page }) => {
  const state = await fixture(page);
  await page.goto("/notifications");
  await page.getByRole("link", { name: "Next", exact: true }).click();
  await expect(page).toHaveURL("/notifications?page=2");
  await expect(page.getByRole("link", { name: /Older update 21/ })).toBeVisible();
  await page.getByRole("button", { name: "Unread", exact: true }).click();
  await expect(page).toHaveURL("/notifications?unread=true");
  await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(3);
  const mark = page.getByRole("button", { name: "Mark New proposal as read", exact: true });
  state.failRead = true;
  await mark.click();
  await expect(page.getByRole("alert")).toContainText("Could not mark as read");
  await expect(bell(page)).toHaveAccessibleName("Notifications (3 unread)");
  await mark.click();
  await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(2);
  await expect(bell(page)).toHaveAccessibleName("Notifications (2 unread)");
  expect(state.writes).toEqual([uuid(1), uuid(1)]);
});

test("typed targets link to their workspaces and unavailable targets fail safely", async ({ page }) => {
  const state = await fixture(page, { role: "FREELANCER" });
  await page.goto("/notifications");
  const expected = [
    ["New proposal", `/proposals/${bid}`],
    ["Milestone submitted", `/contracts/${contract}?milestone=${milestone}`],
    ["Cancellation requested", `/contracts/${contract}?tab=support&section=cancellation&request=${cancellation}`],
    ["Dispute resolved", `/contracts/${contract}?tab=support&section=disputes&case=${caseId}`],
    ["Counteroffer received", `/proposals/${bid}?tab=history`],
    ["Contract completed", `/contracts/${contract}`],
  ];
  for (const [title, path] of expected) {
    await expect(page.getByRole("link", { name: new RegExp(title) })).toHaveAttribute("href", path);
  }
  await expect(page.getByRole("link", { name: /Archived update/ })).toHaveCount(0);
  await expect(page.getByText("Workspace link unavailable")).toBeVisible();
  await page.getByRole("link", { name: /Cancellation requested/ }).click();
  await expect(page).toHaveURL(expected[2][1]);
  await expect(page.getByRole("alert")).toContainText("This contract is unavailable");
  await expect.poll(() => state.writes).toEqual([uuid(3)]);
});

test("mobile popover fits, recovers from a load error and closes on outside click", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixture(page, { role: "FREELANCER", empty: true, failList: true });
  await page.goto("/freelancer/dashboard");
  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await bell(page).click();
  await expect(panel(page).getByRole("alert")).toContainText("Could not load notifications");
  await panel(page).getByRole("button", { name: "Retry" }).click();
  await expect(panel(page).getByText("No notifications yet")).toBeVisible();
  const rect = await panel(page).boundingBox();
  expect(rect.x).toBeGreaterThanOrEqual(0);
  expect(rect.x + rect.width).toBeLessThanOrEqual(390);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: testInfo.outputPath("popover-mobile-dark.png"), animations: "disabled" });
  await page.locator(".topbar-leading strong").click();
  await expect(panel(page)).toHaveCount(0);
  await bell(page).click();
  await panel(page).getByRole("link", { name: "View all notifications" }).click();
  await expect(page.getByText("No notifications yet")).toBeVisible();
});

test("incomplete profiles cannot open the notification workspace or poll the bell", async ({ page }) => {
  const state = await fixture(page, { complete: false });
  await page.goto("/notifications");
  await expect(page).toHaveURL("/profile");
  await expect(bell(page)).toHaveCount(0);
  expect(state.notificationRequests).toBe(0);
});
