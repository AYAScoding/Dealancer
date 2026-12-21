import { expect, test } from "@playwright/test";

const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [client, freelancer, bid, contract, conversation, job] = Array.from({ length: 6 }, (_, i) => uuid(i + 1));
const inbox = "/api/conversations/";
const thread = `${inbox}${conversation}/`;
const history = thread + "messages/";
const start = `/api/bids/${bid}/conversation/`;
const stamp = "2026-12-19T16:31:00Z";
const makeMessage = (number, sender, body) => ({ id: uuid(number), conversation_id: conversation, sender_id: sender,
  body, created_at: stamp });

async function setup(page, options = {}) {
  const isClient = options.role !== "FREELANCER";
  const userId = isClient ? client : freelancer;
  const counterpart = { id: isClient ? freelancer : client, display_name: isClient ? "Jordan Lee" : "Alex Morgan" };
  const records = [
    makeMessage(10, counterpart.id, "Welcome to the studio project. I’ve attached the scope to the proposal."),
    makeMessage(11, userId, "Thanks for sharing. I’ll check the handoff and confirm the delivery schedule."),
    makeMessage(12, counterpart.id, "Sounds good. Could we review the timeline together on Thursday?"),
    makeMessage(13, userId, "Thursday works for me. I’ll bring a short list of questions."),
  ];
  const rows = Array.from({ length: 5 }, (_, index) => ({
    id: uuid(31 + index), counterpart: { display_name: ["Ava Richardson", "Lauren Mitchell", "Liam Morgan", "Daniel Brooks", "Nina Kapoor"][index] },
    job_title: ["Brand identity", "Product landing page", "Website copy", "Content planning", "Product research"][index],
    last_message_at: stamp, last_message: { body: "Thanks, I’ll review the proposal." }, unread_count: index === 0 ? 1 : 0,
  }));
  const data = {
    records, reads: [], writes: [], after: [], refreshes: 0, simultaneous401: [],
    hasThread: !options.newThread, unread: 2, failNext: false, terminal: false,
  };
  const summary = () => ({ id: conversation, bid_id: bid, job_id: job,
    contract_id: options.hired ? contract : null, job_title: "Website redesign and development",
    counterpart, last_message_at: stamp, last_message: records.at(-1), unread_count: data.unread, can_send: !data.terminal });
  await page.addInitScript(() => {
    localStorage.setItem("accessToken", "fixture-access");
    localStorage.setItem("refreshToken", "fixture-refresh");
  });
  await page.route("**/fixture-avatar.svg", route => route.fulfill({
    contentType: "image/svg+xml",
    body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#b9ccb9"/><circle cx="16" cy="12" r="6" fill="#205239"/><path d="M4 32c0-15 24-15 24 0" fill="#205239"/></svg>',
  }));
  await page.route("**/api/**", async route => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const send = (json, status = 200) => route.fulfill({ json, status });
    if (options.expired && ["/api/messaging/unread/", "/api/auth/me/profile/", inbox].includes(path)
        && req.headers().authorization === "Bearer fixture-access") {
      data.simultaneous401.push(path);
      return send({ detail: "expired" }, 401);
    }
    if (path === "/api/auth/token/refresh/") {
      data.refreshes++;
      await new Promise(resolve => setTimeout(resolve, 200));
      return send({ access: "new-access", refresh: "new-refresh" });
    }
    if (path === "/api/auth/me/") return send({ id: userId, role: isClient ? "CLIENT" : "FREELANCER",
      first_name: isClient ? "Alex" : "Jordan", last_name: isClient ? "Morgan" : "Lee", is_profile_complete: true });
    if (path === "/api/auth/me/profile/") return send({ photo: isClient ? "/fixture-avatar.svg" : null });
    if (path === "/api/messaging/unread/") return send({ unread_messages: data.unread, unread_conversations: data.unread ? 1 : 0 });
    if (path === "/api/notifications/unread/") return send({ unread_count: 0 });
    if (path === inbox) {
      if (url.searchParams.has("q")) return send({ results: url.searchParams.get("q").includes("Thursday") ? [summary()] : [] });
      if (url.searchParams.get("page") === "2") return send({ results: [{ ...rows[0], job_title: "Second page project" }], previous: "?page=1" });
      return send({ results: data.hasThread ? [summary(), ...rows] : [], ...(data.hasThread && { next: "?page=2" }) });
    }
    if (path === `/api/bids/${bid}/`) return send({ id: bid, job, job_title: summary().job_title,
      status: options.hired ? "ACCEPTED" : "PENDING", job_status: options.hired ? "IN_PROGRESS" : "OPEN", freelancer: "Jordan Lee" });
    if (path === `/api/contracts/${contract}/`) return send({ id: contract, status: "ACTIVE", job_status: "IN_PROGRESS", accepted_bid: bid, client: "Alex Morgan" });
    if (path === start && req.method() === "GET") return send(data.hasThread ? summary() : {}, data.hasThread ? 200 : 404);
    if ((path === start || path === history) && req.method() === "POST") {
      const body = req.postDataJSON();
      data.writes.push(body);
      if (options.conflict && path === start) {
        data.hasThread = true;
        return send({ detail: "Conversation already created.", conversation_id: conversation }, 409);
      }
      if (data.failNext) { data.failNext = false; return route.abort("failed"); }
      const message = { ...makeMessage(50 + records.length, userId, body.body), client_message_id: body.client_message_id };
      if (path === start) {
        data.hasThread = true;
        records.splice(0, records.length, message);
        return send({ conversation: summary(), message }, 201);
      }
      records.push(message);
      return send(message, 201);
    }
    if (path === thread) return send(summary());
    if (path === thread + "read/") {
      const target = req.postDataJSON().through_message_id;
      data.reads.push(target);
      data.unread = 0;
      return send({ unread_count: 0, through_message_id: target });
    }
    if (path === history) {
      const after = url.searchParams.get("after");
      if (after) {
        data.after.push(after);
        return send({ results: records.slice(records.findIndex(item => item.id === after) + 1), next: null });
      }
      if (url.searchParams.has("q")) return send({ results: [makeMessage(22, counterpart.id, "Archived handoff note")], next: null });
      if (url.searchParams.has("before")) return send({ results: [makeMessage(21, counterpart.id, "Earlier project briefing")], next: null });
      return send({ results: records, next: records.length > 1 ? `${history}?before=${records[0].id}` : null });
    }
    return send({}, 404);
  });
  return data;
}

const sendButton = page => page.getByRole("button", { name: "Send", exact: true });
const writeMessage = async (page, body) => {
  await page.getByRole("textbox", { name: "Message", exact: true }).fill(body);
  await sendButton(page).click();
};

test("desktop workspace and themes use real avatar when supplied and initials otherwise", async ({ page }, testInfo) => {
  await setup(page);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/messages");
  await expect(page.getByRole("link", { name: "Messages (2 unread)" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Workspace" }).getByText("Notifications")).toHaveCount(0);
  await page.getByRole("link", { name: /Jordan Lee/ }).click();
  await expect(page.getByRole("heading", { name: "Jordan Lee" })).toBeVisible();
  await expect(page.locator(".msg-thread-header .msg-avatar")).toHaveText("JL");
  await expect(page.locator(".msg-own img").first()).toHaveJSProperty("complete", true);
  expect(await page.locator(".msg-own img").first().evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  await page.screenshot({ path: testInfo.outputPath("desktop-light.png"), animations: "disabled" });
  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.screenshot({ path: testInfo.outputPath("desktop-dark.png"), animations: "disabled" });
  expect(errors).toEqual([]);
});

test("mobile list, back action and terminal thread in both themes", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const data = await setup(page, { role: "FREELANCER", hired: true });
  await page.goto("/messages");
  await page.getByRole("link", { name: /Alex Morgan.*Website redesign/ }).click();
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toBeInViewport();
  await expect(page.getByRole("region", { name: "Conversation", exact: true })).toBeFocused();
  await expect(page.getByRole("link", { name: "View contract" })).toHaveAttribute("href", `/contracts/${contract}`);
  await expect(page.getByRole("complementary", { name: "Conversations" })).toBeHidden();
  await expect(page.locator(".msg-own .msg-avatar").first()).toHaveText("JL");
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  expect(await fits()).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("mobile-light.png"), animations: "disabled" });
  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await page.screenshot({ path: testInfo.outputPath("mobile-dark.png"), animations: "disabled" });
  data.terminal = true;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByText("This conversation is read-only.")).toBeVisible();
  await page.getByRole("link", { name: "Conversations", exact: true }).click();
  await expect(page.getByRole("complementary", { name: "Conversations" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Messages", exact: true })).toBeFocused();
});

test("inbox pagination, thread history, search, unread acknowledgement and incremental polling", async ({ page }) => {
  const data = await setup(page);
  await page.goto("/messages");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByText("Second page project")).toBeVisible();
  await page.getByRole("searchbox", { name: "Search conversations" }).fill("Thursday");
  await page.getByRole("link", { name: /Jordan Lee/ }).click();
  await expect.poll(() => data.reads).toContain(uuid(13));
  await expect(page.getByRole("link", { name: "Messages", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Load older messages" }).click();
  await expect(page.getByText("Earlier project briefing")).toBeVisible();
  await page.getByRole("button", { name: "Search messages in this conversation" }).click();
  await page.getByRole("searchbox", { name: "Search this conversation" }).fill("handoff");
  await expect(page.getByText("Archived handoff note")).toBeVisible();
  expect(data.reads).not.toContain(uuid(22));
  await page.getByRole("button", { name: "Close search" }).click();
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  data.records.push(makeMessage(25, freelancer, "New since the previous cursor"));
  const before = data.after.length;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  expect(data.after.length).toBe(before);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(page.getByLabel("Message history").getByText("New since the previous cursor")).toHaveCount(1);
  expect(data.after).toContain(uuid(13));
});

for (const role of ["CLIENT", "FREELANCER"]) {
  test(`${role} starts the eligible conversation with the first message`, async ({ page }) => {
    const hired = role === "FREELANCER";
    const data = await setup(page, { role, hired, newThread: true });
    await page.goto(`/messages?proposal=${bid}${hired ? `&contract=${contract}` : ""}`);
    await expect(page.getByText("Send the first message to start this conversation.")).toBeVisible();
    await page.getByRole("textbox", { name: "Message", exact: true }).fill("x".repeat(5001));
    await expect(page.getByText("5,001 / 5,000 characters")).toBeVisible();
    await expect(sendButton(page)).toBeDisabled();
    await writeMessage(page, "Our first project message");
    await expect(page).toHaveURL(`/messages/${conversation}`);
    await expect(page.getByLabel("Message history").getByText("Our first project message")).toBeVisible();
    expect(data.writes).toHaveLength(1);
  });
}

test("an initiation conflict keeps the draft and an ambiguous send retries with the same UUID", async ({ page }) => {
  const data = await setup(page, { conflict: true, newThread: true });
  await page.goto(`/messages?proposal=${bid}`);
  await writeMessage(page, "Keep this draft safe");
  await expect(page).toHaveURL(`/messages/${conversation}`);
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toHaveValue("Keep this draft safe");
  data.failNext = true;
  await sendButton(page).click();
  await expect(page.getByText(/Could not send/)).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toHaveValue("Keep this draft safe");
  await sendButton(page).click();
  await expect(page.getByLabel("Message history").getByText("Keep this draft safe")).toHaveCount(1);
  expect(data.writes.map(write => write.client_message_id)).toEqual(Array(3).fill(data.writes[0].client_message_id));
});

test("parallel expired requests share one rotating refresh", async ({ page }) => {
  const data = await setup(page, { expired: true });
  await page.goto("/messages");
  await expect(page.getByRole("link", { name: /Jordan Lee/ })).toBeVisible();
  expect(data.simultaneous401.length).toBeGreaterThan(1);
  expect(data.refreshes).toBe(1);
  expect(await page.evaluate(() => localStorage.getItem("refreshToken"))).toBe("new-refresh");
});
