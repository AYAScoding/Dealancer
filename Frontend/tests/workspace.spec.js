import { Buffer } from "node:buffer";
import { expect, test } from "@playwright/test";

const ids = {
  job: "00000000-0000-4000-8000-000000000014",
  bid: "00000000-0000-4000-8000-000000000004",
  version: "00000000-0000-4000-8000-000000000017",
  counter: "00000000-0000-4000-8000-000000000018",
  round: "00000000-0000-4000-8000-000000000005",
  contract: "00000000-0000-4000-8000-000000000002",
};
const category = { id: 1, name: "Development" };
const job = {
  id: ids.job,
  title: "Build a thoughtful portfolio website",
  description:
    "Create a responsive portfolio with accessible navigation and a clear editorial layout.",
  client: "Alex Morgan",
  client_id: "client-1",
  categories: [category],
  skills_required: [{ id: 1, name: "React", category }],
  budget_type: "FIXED",
  budget_min: "1200",
  budget_max: "2400",
  status: "OPEN",
  deadline: "2026-12-10",
  created_at: "2026-10-30T10:00:00Z",
  bid_count: 1,
};
const bid = {
  id: ids.bid,
  job: ids.job,
  job_title: job.title,
  freelancer: "Jordan Lee",
  freelancer_id: "freelancer-1",
  proposal_version_id: ids.version,
  milestones: [{ position: 1, scope: "Deliver portfolio", due_day: 12, amount: "1800" }],
  cover_letter:
    "I can deliver a responsive, accessible portfolio with clear milestones.",
  proposed_amount: "1800",
  estimated_days: 12,
  status: "PENDING",
};
const hiredContract = {
  id: ids.contract, job: ids.job, job_title: job.title, job_status: "IN_PROGRESS",
  accepted_bid: ids.bid, hired_version: ids.version, client: "Alex Morgan", freelancer: "Jordan Lee",
  amount: "1800", status: "ACTIVE", milestones: bid.milestones,
};

async function fixture(page, role = "FREELANCER", options = {}) {
  let currentJob = { ...job, budget_type: options.hourly ? "HOURLY" : job.budget_type, bids: role === "CLIENT" ? [{ ...bid }] : [] };
  let contracts = options.contracts
    ? [
        {
          id: ids.contract,
          job: ids.job,
          job_title: job.title,
          job_status: "IN_PROGRESS",
          client: "Alex Morgan",
          freelancer: "Jordan Lee",
          amount: "1800",
          status: "ACTIVE",
          estimated_days: options.contractDays ?? 12,
          bid_cover_letter: bid.cover_letter,
          milestones: bid.milestones,
        },
      ]
    : [];
  if (options.showcase) {
    contracts = ["Responsive storefront", "Analytics dashboard", "Cloud deployment plan"].map((title, i) => ({
      ...contracts[0], id: ids.contract.slice(0, -1) + (i + 2), job_title: title,
      freelancer: ["Elena Park", "Marcus Reed", "Noor Patel"][i],
    }));
  }
  await page.addInitScript(() =>
    localStorage.setItem("accessToken", "test-only-token"),
  );
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/api", "");
    let data;
    if (path === "/auth/me/")
      data = {
        id: role === "CLIENT" ? "client-1" : "freelancer-1",
        first_name: "Alex",
        last_name: "Morgan",
        role,
        is_profile_complete: true,
      };
    else if (path === "/auth/me/profile/")
      data = {
        company_name: "Studio North",
        industry: "Design",
        website: "https://example.com",
        bio: "Independent product developer.",
        hourly_rate: "60",
        skills: [{ id: 1, name: "React", category }],
        categories: [category],
        availability: true,
      };
    else if (path === "/auth/2fa/status/") data = { is_2fa_enabled: false };
    else if (path === "/jobs/" || path === "/jobs/my_jobs/")
      data = options.empty ? [] : options.showcase ? [currentJob,
        {...job, id: ids.job.slice(0,-1)+"7", title:"Analytics dashboard", status:"IN_PROGRESS", bid_count:4},
        {...job, id: ids.job.slice(0,-1)+"8", title:"Product UI refresh", status:"COMPLETED", bid_count:2}] : [currentJob];
    else if (path === `/jobs/${ids.job}/`) data = currentJob;
    else if (path === `/bids/${ids.bid}/`) data = currentJob.bids.find(item => item.id === ids.bid) || bid;
    else if (path === `/bids/${ids.bid}/negotiations/`) data = {count:0, next:null, results:[]};
    else if (path === `/bids/${ids.bid}/accept/`) {
      await options.beforeHireResponse?.();
      currentJob = {
        ...currentJob,
        status: "IN_PROGRESS",
        bids: [{ ...bid, status: "ACCEPTED" }],
      };
      contracts = [hiredContract];
      if (options.hireError)
        return route.fulfill({
          status: 500,
          json: { detail: "Notification failed after commit" },
        });
      data = currentJob.bids[0];
    } else if (path === "/bids/" && route.request().method() === "POST") {
      const terms = route.request().postDataJSON();
      data = { ...bid, ...terms, milestones: terms.milestones.map((step, index) => ({...step, position:index + 1})) };
      currentJob = { ...currentJob, bids: [data] };
    } else if (path === "/bids/") data = options.empty ? [] : [{...bid, job_status:"OPEN"}];
    else if (path === `/contracts/${ids.contract}/complete/`) {
      contracts = [
        { ...contracts[0], status: "COMPLETED", job_status: "COMPLETED" },
      ];
      data = contracts[0];
    } else if (path.match(/^\/contracts\/[^/]+\/milestones\/$/)) data = {count:3, results:[
      {id:ids.version,title:"Initial concept",status:"APPROVED"}, {id:ids.round,title:"Design review",status:"APPROVED"},
      {id:ids.counter,title:"Final handoff",status:path.includes(ids.contract) ? "SUBMITTED" : "OPEN"}]};
    else if (path.match(/^\/contracts\/[^/]+\/(cancellations|disputes)\/$/)) data = {count:0,results:[]};
    else if (contracts.some(c=>path === `/contracts/${c.id}/`)) data = contracts.find(c=>path === `/contracts/${c.id}/`);
    else if (path.endsWith("/submissions/")) data = {count:0,results:[],next:null};
    else if (path.endsWith("/activity/")) data = {count:0,results:[]};
    else if (path === "/contracts/") data = contracts;
    else if (path === "/messaging/unread/") data = { unread_messages: 0, unread_conversations: 0 };
    else if (path === "/notifications/unread/") data = { unread_count: 0 };
    else if (path === "/categories/") data = [category];
    else if (path === "/skills/") data = [{ id: 1, name: "React", category }];
    else
      return route.fulfill({
        status: 404,
        json: { detail: `Unmocked route ${path}` },
      });
    return route.fulfill({ json: data });
  });
}

async function noOverflow(page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
}

test("mobile navigation contains focus and restores background across close, route and resize", async ({ page }) => {
  await fixture(page);
  await page.setViewportSize({width:390,height:844});
  await page.goto('/jobs');
  const trigger = page.getByRole('button',{name:'Open navigation'});
  await trigger.click();
  const dialog = page.getByRole('dialog',{name:'Main navigation'});
  await expect(dialog.getByRole('button',{name:'Close navigation'})).toBeFocused();
  await expect(page.locator('.workspace-main')).toHaveAttribute('inert','');
  for (let i=0;i<30;i++) {
    await page.keyboard.press(i<15 ? 'Tab' : 'Shift+Tab');
    expect(await page.evaluate(()=>!!document.activeElement.closest('.workspace-nav'))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(page.locator('.workspace-main')).not.toHaveAttribute('inert','');
  await trigger.click();
  await page.locator('.nav-scrim').click({position:{x:380,y:400}});
  await expect(trigger).toBeFocused();
  await trigger.click();
  await dialog.getByRole('link',{name:'Overview'}).click();
  await expect(page).toHaveURL(/freelancer\/dashboard/);
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page.setViewportSize({width:1024,height:900});
  await expect(page.getByRole('dialog',{name:'Main navigation'})).toHaveCount(0);
  await expect(page.locator('.workspace-main')).not.toHaveAttribute('inert','');
  expect(await page.evaluate(()=>document.body.style.overflow)).not.toBe('hidden');
  await page.setViewportSize({width:390,height:844});
  await expect(trigger).toHaveAttribute('aria-expanded','false');
});

test("marketplace columns respond to content width without overflow", async ({page}) => {
  await fixture(page);
  await page.goto('/jobs');
  for (const width of [320,390,768,1024,1440]) {
    await page.setViewportSize({width,height:900});
    await expect.poll(() => page.locator('.job-grid').evaluate(e=>getComputedStyle(e).gridTemplateColumns.split(' ').length))
      .toBe(width < 1024 ? 1 : 2);
    await noOverflow(page);
  }
});

test("landing and login work at desktop and mobile sizes", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Independent talent. Extraordinary work." }),
  ).toBeVisible();
  expect(
    await page
      .locator(".hero-art img").first()
      .evaluate((img) => img.complete && img.naturalWidth > 0),
  ).toBe(true);
  await page.screenshot({
    path: "test-results/landing-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await noOverflow(page);
  await page.screenshot({
    path: "test-results/landing-mobile.png",
    fullPage: true,
  });
  await page.getByRole("link", { name: "Log in", exact: true }).click();
  await expect(page.getByLabel("Email address")).toBeVisible();
  await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute(
    "type",
    "text",
  );
  await noOverflow(page);
});

test("marketplace search, filters, and proposal creation navigation", async ({
  page,
}) => {
  await fixture(page);
  await page.goto("/jobs");
  await expect(page.getByRole("heading", { name: job.title })).toBeVisible();
  await page.getByLabel("Search jobs by title or category").fill("not found");
  await expect(page.getByText("No matching opportunities")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await page.getByLabel("Budget type").selectOption("HOURLY");
  await expect(page.getByText("No matching opportunities")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await page.screenshot({
    path: "test-results/marketplace-desktop.png",
    fullPage: true,
  });
  await page.getByRole("heading", { name: job.title }).click();
  await page.getByRole("button", { name: "Submit a proposal" }).click();
  await expect(page).toHaveURL(`/jobs/${ids.job}/proposal/new`);
  await expect(page.getByRole("heading", { name: "Project brief" })).toBeVisible();
  await expect(page.getByRole("link", { name: "My proposals" })).toHaveAttribute("aria-current", "page");
  const planner = page.locator(".creation-planner");
  await expect(planner.getByText("By default, your proposal includes one delivery.", { exact: false })).toBeVisible();
  await expect(planner.getByRole("button")).toHaveCount(1);
  await expect(planner.getByRole("button", { name: "Divide project into milestones" })).toBeVisible();
  await expect(planner.getByText("Enter a cover letter describing the work.")).toHaveCount(0);
  await expect(page.getByLabel("Cover letter")).toHaveAccessibleDescription("Enter a cover letter describing the work.");
  await planner.screenshot({path:"test-results/planner-default-light.png",animations:"disabled"});
  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await page.setViewportSize({width:390,height:844});
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await planner.screenshot({path:"test-results/planner-default-dark-mobile.png",animations:"disabled"});
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page).toHaveURL(`/jobs/${ids.job}`);
  await page.getByRole("button", { name: "Submit a proposal" }).click();
  await page.getByLabel("Proposed amount ($)").fill("1800");
  await page.getByLabel("Estimated delivery (days)").fill("12");
  await page.getByLabel("Cover letter").fill(bid.cover_letter);
  await expect(page.getByLabel("Cover letter")).not.toHaveAttribute("aria-invalid");
  const submitted = page.waitForRequest(request => request.method() === "POST" && request.url().endsWith("/bids/"));
  await page.getByRole("button", { name: "Send proposal" }).click();
  expect((await submitted).postDataJSON().milestones).toEqual([{scope:bid.cover_letter,due_day:12,amount:"1800"}]);
  await expect(page).toHaveURL(`/proposals/${ids.bid}`);
  await expect(
    page.getByText("Your proposal was submitted successfully."),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Current proposal", exact: true }),
  ).toBeVisible();
});

test("proposal links open only a returned bid and numeric project links are rejected", async ({ page }) => {
  await fixture(page, "CLIENT");
  const requests = [];
  page.on("request", req => requests.push(new URL(req.url()).pathname));
  await page.goto(`/jobs/${ids.job}?proposal=${ids.bid}`);
  await expect(page).toHaveURL(new RegExp("/proposals/"+ids.bid));
  await page.goto(`/jobs/${ids.job}?proposal=${ids.counter}`);
  await expect(page.getByRole("heading", { name: job.title })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(requests).not.toContain(`/api/bids/${ids.counter}/negotiations/`);
  await page.goto("/jobs/14");
  await expect(page.getByRole("alert")).toContainText("This project link is invalid.");
  expect(requests).not.toContain("/api/jobs/14/");
});

test("successful hiring stays pending and opens the exact contract", async ({ page }) => {
  let releaseHire;
  const pending = new Promise(resolve => { releaseHire = resolve; });
  try {
    await fixture(page, "CLIENT", { beforeHireResponse: () => pending });
    await page.goto(`/proposals/${ids.bid}`);
    const writes = [];
    const reads = [];
    page.on("request", request => {
      if (request.url().endsWith("/accept/")) writes.push(request.postDataJSON());
      if (request.url().endsWith(`/jobs/${ids.job}/`) || request.url().endsWith("/negotiations/")) reads.push(request.url());
    });
    const hire = page.getByRole("button", { name: "Confirm & hire freelancer" });
    await expect(hire).toBeVisible();
    reads.length = 0;
    await hire.dblclick();
    await expect(page.getByRole("button", { name: "Hiring freelancer…" })).toBeDisabled();
    await expect(page.getByRole("status").filter({ hasText: "Hiring freelancer…" })).toBeVisible();
    releaseHire();
    await expect(page).toHaveURL(`/contracts/${ids.contract}`);
    await expect(page.getByRole("status").filter({ hasText: "Freelancer hired." })).toBeVisible();
    await expect(page.getByRole("heading", { name: job.title })).toBeVisible();
    expect(writes).toEqual([{ proposal_version_id: ids.version }]);
    expect(reads).toEqual([]);
  } finally {
    releaseHire();
  }
});

test("client hiring reconciles a post-commit API failure", async ({ page }) => {
  await fixture(page, "CLIENT", { hireError: true });
  let lookupCount = 0;
  await page.route("**/api/contracts/", route => {
    if (++lookupCount === 1) return route.fulfill({ status: 503, json: { detail: "Contracts temporarily unavailable" } });
    return route.fallback();
  });
  let writes = 0;
  page.on("request", request => { if (request.url().endsWith("/accept/")) writes++; });
  await page.goto(`/jobs/${ids.job}`);
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await expect(page.getByRole("list", { name: "Proposed milestones" })).toContainText("Deliver portfolio");
  const hire = page.waitForRequest((req) => req.url().endsWith(`/bids/${ids.bid}/accept/`));
  await page.getByRole("button", { name: "Confirm & hire freelancer" }).click();
  expect((await hire).postDataJSON().proposal_version_id).toBe(ids.version);
  await expect(page.getByRole("alert")).toContainText("The contract could not be opened yet");
  await expect(page.getByRole("button", { name: "Confirm & hire freelancer" })).toHaveCount(0);
  await page.getByRole("button", { name: "Check hiring status" }).click();
  await expect(page).toHaveURL(`/contracts/${ids.contract}`);
  await expect(
    page.getByText(
      "Freelancer hired. Your contract is ready in your workspace.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  expect(writes).toBe(1);
});

test("client overview shows decisions and approved milestone progress", async ({page}) => {
  await page.setViewportSize({width:1600,height:900});
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  page.on("response", r => { if (r.status() >= 400) errors.push(r.url()); });
  await fixture(page,"CLIENT",{contracts:true,showcase:true});
  await page.goto("/client/dashboard");
  await expect(page.locator(".cd-stat strong")).toHaveText(["1","3","1"]);
  await expect(page.getByText("2 of 3 milestones")).toHaveCount(3);
  await page.screenshot({path:"test-results/client-light.png",animations:"disabled",fullPage:true});
  await page.getByRole("button",{name:"Switch to dark theme"}).click();
  await page.screenshot({path:"test-results/client-dark.png",animations:"disabled",fullPage:true});
  await page.getByRole("button",{name:"Open contract"}).first().click();
  await expect(page.locator(".cw-list")).toContainText("Final handoff");
  await expect(page.getByRole("button",{name:"Mark completed"})).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("client waits for freelancer responses and reviews counters", async ({page}) => {
  await fixture(page,"CLIENT");
  let state = "AWAITING_FREELANCER";
  await page.route("**/api/bids/*/negotiations/", route => route.fulfill({json:{results:[{state}]}}));
  await page.goto("/client/dashboard");
  await expect(page.locator(".cd-stat strong").last()).toHaveText("0");
  state = "AWAITING_CLIENT";
  await page.getByRole("button",{name:"Refresh workspace"}).click();
  await expect(page.locator(".cd-stat strong").last()).toHaveText("1");
  await expect(page.getByRole("link",{name:/Review counteroffer/})).toHaveAttribute("href",`/proposals/${ids.bid}`);
});

test("client overview retries failed loading and shows empty data",async ({page})=>{
  await fixture(page,"CLIENT",{empty:true});
  let release;
  const gate = new Promise(resolve=>{release=resolve;});
  await page.route("**/api/contracts/",async route=>{await gate;await route.fulfill({status:503,json:{detail:"Try later"}});},{times:1});
  await page.goto("/client/dashboard");
  await expect(page.locator(".cd-stat")).toHaveCount(0);
  release();
  await expect(page.getByRole("alert")).toContainText("Try later");
  await page.getByRole("button",{name:"Retry"}).click();
  await expect(page.locator(".cd-stat strong")).toHaveText(["0","0","0"]);
  await expect(page.getByText("No jobs posted yet.")).toBeVisible();
});

test("mobile navigation, dark theme, profile, and job form", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fixture(page, "CLIENT",{contracts:true,showcase:true});
  await page.goto("/client/dashboard");
  await expect(page.locator(".cd-stat strong").first()).toHaveText("1");
  await noOverflow(page);
  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.screenshot({
    path: "test-results/dashboard-mobile-dark.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("link", { name: "My profile" }).first().click();
  await expect(page.getByPlaceholder("Google Inc.")).toBeVisible();
  await noOverflow(page);
  await page.goto("/client/jobs/new");
  await expect(page.locator("input").first()).toBeVisible();
  await noOverflow(page);
  await page.screenshot({
    path: "test-results/job-form-mobile-dark.png",
    fullPage: true,
  });
});

test("empty dashboard does not invent activity", async ({ page }) => {
  await fixture(page, "FREELANCER", { empty: true });
  await page.goto("/freelancer/dashboard");
  await expect(page.locator(".cd-stat strong")).toHaveText(["0", "0", "0"]);
  await expect(page.getByText("No proposals yet")).toBeVisible();
});

test("small mobile and tablet layouts respect reduced motion", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const width of [320, 768, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Independent talent. Extraordinary work." }),
    ).toBeVisible();
    await noOverflow(page);
  }
  await fixture(page);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/jobs");
  await expect(page.getByRole("heading", { name: job.title })).toBeVisible();
  await noOverflow(page);
  await page.getByRole("heading", { name: job.title }).click();
  await noOverflow(page);
  await page.getByRole("button", { name: "Submit a proposal" }).click();
  await expect(page.getByRole("heading", { name: "Submit a proposal" })).toBeVisible();
  await page.getByRole("button", { name: "Divide project into milestones" }).click();
  await noOverflow(page);
  await page.screenshot({
    path: "test-results/proposal-mobile.png",
    fullPage: true,
  });
});

test("API failures show an error rather than an empty marketplace", async ({
  page,
}) => {
  await fixture(page);
  await page.route("**/api/jobs/?*", (route) =>
    route.fulfill({
      status: 503,
      json: { detail: "Service temporarily unavailable" },
    }),
  );
  await page.goto("/jobs");
  await expect(page.getByRole("alert")).toContainText(
    "Service temporarily unavailable",
  );
  await expect(page.getByText("No matching opportunities")).not.toBeVisible();
});

test("theme defaults to light and remembers the selected mode", async ({ page }) => {
  await page.goto("/");
  const root = page.locator("html");
  await expect(root).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await page.reload();
  await expect(root).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "Switch to light theme" }).click();
  await expect(root).toHaveAttribute("data-theme", "light");
});

test("client sidebar destinations, collapse and mobile drawer", async ({ page }) => {
  await fixture(page, "CLIENT", { contracts: true });
  await page.goto('/client/dashboard');
  const nav = page.getByRole('navigation', {name:'Workspace', exact:true});
  await nav.getByRole('link',{name:'Contracts',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Contracts',exact:true})).toBeVisible();
  await nav.getByRole('link',{name:'Proposals',exact:true}).click();
  await expect(page.locator('.cd-proposal')).toContainText('Jordan Lee');
  await nav.getByRole('link',{name:'Settings',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Security',exact:true})).toBeVisible();
  await page.getByRole('button', {name:'Collapse sidebar'}).click();
  await expect(page.locator('.workspace')).toHaveClass(/nav-collapsed/);
  await page.getByRole('button', {name:'Expand sidebar'}).click();
  await page.setViewportSize({width:390,height:844});
  await page.getByRole('button', {name:'Open navigation'}).click();
  await page.screenshot({path:'test-results/sidebar-mobile.png', animations:'disabled'});
  await nav.getByRole('link', {name:'Overview'}).click();
  await expect(page.getByRole('heading',{name:'Your projects.'})).toBeVisible();
  await expect(page.locator('.workspace-nav')).not.toHaveClass(/is-open/);
  await noOverflow(page);
});

test("milestone builder validates precise totals and cumulative deadlines", async ({ page }) => {
  await fixture(page);
  await page.goto(`/jobs/${ids.job}`);
  await page.getByRole("button", { name: "Submit a proposal" }).click();
  await page.getByLabel("Cover letter").fill("Design and delivery");
  await page.getByLabel("Proposed amount ($)").fill("0.30");
  await page.getByLabel("Estimated delivery (days)").fill("4");
  await expect(page.getByRole("region", { name: "Time (days)" })).toHaveCount(0);
  await page.getByRole("button", { name: "Divide project into milestones" }).click();
  await expect(page.getByRole("button", { name: "Divide project into milestones" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add milestone" })).toBeVisible();
  const first = page.getByRole("group", { name: "Milestone 1", exact: true });
  const last = page.getByRole("group", { name: "Milestone 2", exact: true });
  const time = page.getByRole("region", { name: "Time (days)" });
  const budget = page.getByRole("region", { name: "Budget", exact: true });
  const timeProgress = time.getByRole("progressbar");
  const budgetProgress = budget.getByRole("progressbar");
  await first.getByLabel("Finish within").fill("2");
  await expect(time.locator(".planner-marker").first()).toHaveAttribute("style", /left: 50%/);
  await first.getByLabel("Milestone amount ($)").fill("0.10");
  await expect(budget.locator(".planner-marker").first()).toHaveAttribute("style", /left: 33\.333/);
  await expect(timeProgress).toHaveAttribute("aria-valuenow", "100");
  await expect(budgetProgress).toHaveAttribute("aria-valuenow", "33");
  await expect(time.getByRole("status")).toHaveText("Timeline matched");
  await expect(budget.getByRole("status")).toHaveText("$0.20 remaining to allocate.");
  await last.getByLabel("Deliverable").fill("Handoff");
  await last.getByLabel("Milestone amount ($)").fill("0.19");
  await expect(budget.getByRole("status")).toHaveText("$0.01 remaining to allocate.");
  await last.getByLabel("Milestone amount ($)").fill("0.21");
  await expect(budget.getByRole("status")).toHaveText("$0.01 over budget.");
  await expect(budget).toHaveAttribute("data-state", "invalid");
  await last.getByLabel("Finish within").fill("1");
  await expect(time.getByRole("status")).toHaveText("Use positive whole deadlines in order.");
  await expect(page.getByRole("button", { name: "Send proposal" })).toBeDisabled();
  await last.getByLabel("Finish within").fill("5");
  await expect(time.getByRole("status")).toHaveText("Deadlines cannot exceed day 4.");
  await expect(timeProgress).toHaveAttribute("aria-valuenow", "50");
  await last.getByLabel("Finish within").fill("3");
  await expect(time.getByRole("status")).toHaveText("Final milestone must reach day 4.");
  await expect(timeProgress).toHaveAttribute("aria-valuenow", "75");
  await expect(time).toHaveAttribute("data-state", "incomplete");
  await page.locator(".creation-planner").screenshot({path:"test-results/planner-incomplete-and-over-budget.png",animations:"disabled"});
  await last.getByLabel("Finish within").fill("4");
  await last.getByLabel("Milestone amount ($)").fill("0.20");
  await first.getByLabel("Finish within").fill("4");
  await expect(time.getByText("M1 · 4d")).toBeVisible();
  await expect(time.getByText("M2 · 4d")).toBeVisible();
  await expect(time.locator(".planner-marker").first()).toHaveAttribute("style", /left: 100%/);
  await expect(time.locator(".planner-marker").last()).toHaveAttribute("style", /left: 100%/);
  await expect(time.locator(".planner-label").last()).toHaveAttribute("style", /--lane: 1/);
  await expect(budget.locator(".planner-marker").last()).toHaveAttribute("style", /left: 100%/);
  await expect(budget.getByRole("status")).toHaveText("Budget matched");
  await page.getByRole("button", { name: "Add milestone" }).click();
  await expect(time.getByText("M3 · 4d")).toBeVisible();
  await expect(page.getByText("Plan ready", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Remove milestone 3" }).click();
  await expect(time.getByText("M3 · 4d")).toHaveCount(0);
  await expect(page.locator(".planner-ready")).toContainText("$0.30 total");
  await expect(page.locator(".planner-ready + fieldset")).toHaveCount(1);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({path:"test-results/proposal-creation-desktop.png",fullPage:true,animations:"disabled"});
  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await page.setViewportSize({width:390,height:844});
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({path:"test-results/proposal-creation-mobile-dark.png",fullPage:true,animations:"disabled"});
  const submit = page.waitForRequest(req => req.method() === "POST" && req.url().endsWith("/bids/"));
  await page.getByRole("button", { name: "Send proposal" }).click();
  expect((await submit).postDataJSON().milestones.map(m => m.amount)).toEqual(["0.10", "0.20"]);
  await expect(page).toHaveURL(`/proposals/${ids.bid}`);
});

test("hourly milestone plan sends scope and days only", async ({ page }) => {
  await fixture(page, "FREELANCER", { hourly: true });
  await page.goto(`/jobs/${ids.job}`);
  await page.getByRole("button", { name: "Submit a proposal" }).click();
  await page.getByLabel("Cover letter").fill("Research");
  await page.getByLabel("Hourly rate ($)").fill("42.50");
  await page.getByLabel("Estimated delivery (days)").fill("2");
  await page.getByRole("button", { name: "Divide project into milestones" }).click();
  await page.getByRole("group", { name: "Milestone 2", exact: true }).getByLabel("Deliverable").fill("Report");
  await expect(page.getByRole("region", { name: "Time (days)" })).toBeVisible();
  await expect(page.getByText("Timeline matched", { exact: true })).toBeVisible();
  await expect(page.locator(".planner-ready")).not.toContainText("$");
  await expect(page.getByRole("region", { name: "Budget", exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Milestone amount ($)")).toHaveCount(0);
  const submit = page.waitForRequest(req => req.method() === "POST" && req.url().endsWith("/bids/"));
  await page.getByRole("button", { name: "Send proposal" }).click();
  expect((await submit).postDataJSON().milestones).toEqual([{scope:"Research",due_day:2},{scope:"Report",due_day:2}]);
  await expect(page).toHaveURL(`/proposals/${ids.bid}`);
});

test("counter comparison, stale review recovery and exact negotiated hiring", async ({ page }) => {
  await fixture(page, "CLIENT");
  const target = { ...bid, id:ids.version, number:1 };
  const counter = { ...target, id:ids.counter, number:2, cover_letter:"Include handoff" };
  const round = { id:ids.round, state:"AWAITING_CLIENT", target_version:target, response_version:counter,
    client_comment:"Add a handoff", response:"COUNTER", response_comment:"Included", created_at:"2026-12-01T10:00:00Z" };
  let saved = false;
  await page.route(`**/api/jobs/${ids.job}/`, route => route.fulfill({json:{...job, status:saved?"IN_PROGRESS":"OPEN",
    bids:[{...bid, proposal_version_id:ids.counter, status:saved?"ACCEPTED":"PENDING"}]}}));
  await page.route(`**/api/bids/${ids.bid}/negotiations/`, route => route.fulfill({json:{count:1,next:null,results:[round]}}));
  await page.route(`**/api/bids/${ids.bid}/negotiations/${ids.round}/review/`, route => {
    expect(route.request().postDataJSON()).toEqual({proposal_version_id:ids.counter,decision:"AGREE"});
    round.state = "AGREED";
    return route.fulfill({status:409,json:{detail:"Already resolved"}});
  });
  await page.route(`**/api/bids/${ids.bid}/accept/`, route => {
    expect(route.request().postDataJSON()).toEqual({proposal_version_id:ids.counter,negotiation_id:ids.round});
    saved = true; return route.fulfill({json:{...bid,status:"ACCEPTED",proposal_version_id:ids.counter}});
  });
  await page.route("**/api/contracts/", route => route.fulfill({json:{count:1,next:null,results:[
    {...hiredContract, hired_version:ids.counter},
  ]}}));
  await page.setViewportSize({width:390,height:844});
  await page.goto(`/jobs/${ids.job}`);
  await page.getByRole("button",{name:"Review",exact:true}).click();
  await expect(page.getByText("Requested · v1")).toBeVisible();
  await expect(page.getByText("Counteroffer · v2")).toBeVisible();
  await expect(page.getByRole("button",{name:"Confirm & hire freelancer"})).toHaveCount(0);
  await page.getByRole("button",{name:"Agree to counteroffer"}).click();
  await expect(page.getByRole("alert")).toContainText("proposal or negotiation has changed");
  await page.getByRole("button",{name:"Confirm & hire freelancer"}).click();
  await expect(page).toHaveURL(`/contracts/${ids.contract}`);
  await expect(page.getByText("Freelancer hired. Your contract is ready in your workspace.")).toBeVisible();
});

test("freelancer overview previews, deadlines, collections and responsive themes", async ({page})=>{
  const errors = [];
  page.on("pageerror", e=>errors.push(e.message));
  page.on("requestfailed", r=>{if(!r.failure()?.errorText.includes("ABORTED")) errors.push(r.url());});
  page.on("console", m=>{if(m.type()==="error") errors.push(m.text());});
  page.on("response", r=>{if(r.status()>=400) errors.push(r.url());});
  await fixture(page,"FREELANCER",{showcase:true,contracts:true});
  await page.route("**/api/bids/*/negotiations/", r=>r.fulfill({json:{results:[{state:"AWAITING_FREELANCER"}]}}));
  const when = days => new Date(Date.now()+days*86400000).toISOString();
  await page.route("**/api/contracts/*/milestones/", r=>r.fulfill({json:{count:3,results:[
    {id:ids.round,title:"Design exploration",status:"APPROVED",deadline:when(2)},
    {id:ids.version,title:"Draft delivery",status:"REVISION_REQUESTED",deadline:when(-1)},
    {id:ids.counter,title:"Design handoff",status:"OPEN",deadline:when(2)}]}}));
  await page.route("**/api/contracts/*4/disputes/",r=>r.fulfill({json:{results:[{status:"OPEN",description:"Scope disagreement"}]}}));
  await page.setViewportSize({width:1600,height:900});
  await page.goto("/freelancer/dashboard");
  await expect(page.locator(".cd-stat strong")).toHaveText(["3","3","1"]);
  await expect(page.getByText("1 of 3 milestones")).toHaveCount(3);
  await expect(page.locator(".fw-proposals")).toContainText("Respond to client conditions");
  await expect(page.getByText("Dispute open",{exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:"Mark completed"})).toHaveCount(0);
  await noOverflow(page);
  await page.screenshot({path:"test-results/freelancer-light.png",animations:"disabled",fullPage:true});
  await page.getByRole("button",{name:"Switch to dark theme"}).click();
  await page.screenshot({path:"test-results/freelancer-dark.png",animations:"disabled",fullPage:true});
  await page.getByRole("button",{name:"Collapse sidebar"}).click();
  await page.screenshot({path:"test-results/freelancer-collapsed.png",animations:"disabled",fullPage:true});
  await page.getByRole("link",{name:/Upcoming deadlines/}).click();
  await expect(page.locator(".fw-date")).toHaveCount(6);
  await expect(page.locator(".fw-date").first()).toContainText("Overdue");
  await page.locator(".fw-date").first().click();
  await expect(page.locator(".cw-detail")).toContainText("Draft delivery");
  await page.setViewportSize({width:390,height:844});
  await page.goto("/freelancer/dashboard");
  await expect(page.locator(".cd-stat strong").first()).toHaveText("3");
  await noOverflow(page);
  await page.screenshot({path:"test-results/freelancer-mobile.png",animations:"disabled",fullPage:true});
  await page.getByRole("button",{name:"Open navigation"}).click();
  await page.getByRole("link",{name:"My proposals",exact:true}).click();
  await expect(page.locator(".fw-proposals a")).toHaveAttribute("href",`/proposals/${ids.bid}`);
  expect(errors).toEqual([]);
});

test("freelancer paginated plans, frozen deadlines and retry",async ({page})=>{
  await fixture(page,"FREELANCER",{contracts:true});
  await page.route("**/api/contracts/",r=>r.fulfill({status:503,json:{detail:"Try again"}}),{times:1});
  await page.route("**/api/bids/",r=>r.fulfill({json:{results:[{...bid,job_status:"OPEN"}],next:"/bids/?page=2"}}));
  await page.route("**/api/bids/?page=2",r=>r.fulfill({json:{results:[{...bid,id:ids.round,status:"WITHDRAWN"}],next:null}}));
  const url=`/contracts/${ids.contract}/milestones/`;
  const near=new Date(Date.now()+86400000).toISOString();
  await page.route("**/api"+url,r=>r.fulfill({json:{count:4,next:url+"?page=2",results:[
    {id:ids.version,title:"No date",status:"OPEN",deadline:null},{id:ids.counter,title:"Waiting",status:"SUBMITTED",deadline:near}]}}));
  await page.route("**/api"+url+"?page=2",r=>r.fulfill({json:{count:4,next:null,results:[
    {id:ids.round,title:"Closed",status:"CANCELLED_WITH_CONTRACT",deadline:near},{id:ids.bid,title:"Revise",status:"REVISION_REQUESTED",deadline:near}]}}));
  await page.route("**/api/contracts/*/disputes/",r=>r.fulfill({json:{results:[{id:ids.round,status:"UNDER_REVIEW",opened_by_id:"client-1"}]}}));
  await page.goto("/freelancer/dashboard");
  await expect(page.getByRole("alert")).toContainText("Try again");
  await page.getByRole("button",{name:"Retry",exact:true}).click();
  await expect(page.locator(".cd-stat strong")).toHaveText(["1","1+","1"]);
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await page.getByRole("button",{name:"Load more details"}).click();
  await expect(page.locator(".cd-stat strong")).toHaveText(["1","2","1"]);
  await page.getByText("Awaiting response (1)").click();
  await expect(page.getByRole("link",{name:/Awaiting moderator decision/})).toHaveAttribute("href","/contracts/"+ids.contract+"?tab=support&case="+ids.round);
  await expect(page.locator(".fw-attention")).not.toContainText("Revision requested");
  await page.getByRole("link",{name:"View all proposals"}).click();
  await expect(page.locator(".fw-proposals a")).toHaveCount(2);
});

test("contract workspace restores deep links, paginates records and adapts to mobile", async ({page})=>{
  await fixture(page,"CLIENT",{contracts:true,contractDays:1});
  const root = "/contracts/"+ids.contract;
  const items = [
    {id:ids.round,position:1,title:"Initial concept",scope:"Prepare the initial layout.",amount:"250.50",status:"APPROVED",deadline:null},
    {id:ids.version,position:2,title:"Interface design",scope:"Design responsive views for the portfolio.",amount:"300.25",status:"OPEN",deadline:"2026-12-10T12:00:00Z",deadline_state:"OVERDUE"},
  ];
  await page.route(url=>url.pathname==="/api"+root+"/milestones/", route=>{
    const second = route.request().url().includes("page=2");
    return route.fulfill({json:{count:2,next:second?null:root+"/milestones/?page=2",results:[items[Number(second)]]}});
  });
  await page.route("**/api"+root+"/activity/**",route=>{
    const older=route.request().url().includes("page=2");
    return route.fulfill({json:{count:2,next:older?null:root+"/activity/?page=2",previous:older?root+"/activity/":null,
      results:[{id:older?ids.round:ids.version,kind:older?"SUBMITTED":"APPROVED",created_at:"2026-12-10T12:00:00Z",actor_id:null}]}});
  });
  await page.goto(root+"?milestone="+ids.version);
  await expect(page.locator(".cw-heading").first().locator("p")).toContainText(/· 1 day$/);
  await expect(page.locator(".cw-detail")).toContainText("300.25");
  await expect(page.locator(".cw-detail")).toContainText("Overdue");
  await expect(page.locator(".cw-progress")).toContainText("1 of 2");
  await page.reload();
  await expect(page.locator(".cw-detail")).toContainText("Design responsive views");
  await page.screenshot({path:"test-results/workspace-light.png",animations:"disabled",fullPage:true});
  await page.getByRole("button",{name:"Switch to dark theme"}).click();
  await page.screenshot({path:"test-results/workspace-dark.png",animations:"disabled",fullPage:true});
  await page.getByRole("link",{name:"Activity",exact:true}).click();
  await page.getByRole("button",{name:"Older events"}).click();
  await expect(page.locator(".cw-event")).toContainText("submitted");
  await page.getByRole("link",{name:"Agreement",exact:true}).click();
  await expect(page.locator(".cw-panel")).toContainText("Deliver portfolio");
  await page.setViewportSize({width:390,height:844});
  await page.getByRole("link",{name:"Milestones",exact:true}).click();
  await expect(page.locator(".cw-detail")).toBeHidden();
  await page.locator(".cw-row").first().click();
  await expect(page.locator(".cw-detail")).toContainText("Deadline unknown");
  await noOverflow(page);
  await page.screenshot({path:"test-results/workspace-mobile.png",animations:"disabled",fullPage:true});
  await page.goBack();
  await expect(page.locator(".cw-list")).toBeVisible();
  await page.goto("/contracts/"+ids.bid);
  await expect(page.getByRole("alert")).toContainText("do not have access");
});

test("hourly workspace keeps cancellation, disputes and historical outcomes distinct", async ({page})=>{
  await fixture(page,"FREELANCER",{contracts:true});
  const root="/contracts/"+ids.contract;
  let status="ACTIVE", disputed=false;
  await page.route("**/api"+root+"/",r=>r.fulfill({json:{
    id:ids.contract,job:ids.job,job_title:job.title,status,client:job.client,amount:"42.50",estimated_days:12,
    milestones:[{...bid.milestones[0],amount:null}]
  }}));
  await page.route("**/api"+root+"/cancellations/",r=>r.fulfill({json:{results:[
    {status:status==="ACTIVE"&&!disputed?"PENDING":"OBSOLETE",reason:"Schedule conflict"}]}}));
  await page.route("**/api"+root+"/disputes/",r=>r.fulfill({json:{results:disputed?[{status:"UNDER_REVIEW"}]:[]}}));
  await page.route("**/api"+root+"/",r=>r.fulfill({status:503,json:{detail:"Try later"}}),{times:1});
  await page.goto(root);
  await page.getByRole("button",{name:"Retry",exact:true}).click();
  await expect(page.locator(".cw-heading").first()).toContainText("$42.50 per hour");
  await expect(page.locator(".cw-facts")).not.toContainText("Agreed amount");
  await expect(page.locator(".cw-context")).toContainText("Work may continue");
  disputed=true;
  await page.reload();
  await expect(page.locator(".cw-context")).toContainText("Work is frozen");
  disputed=false; status="CANCELLED";
  await page.reload();
  await expect(page.locator(".cw-heading").first()).toContainText("cancelled");
  await expect(page.locator(".cw-context")).toHaveCount(0);
  await page.goto(root+"?milestone="+ids.job);
  await expect(page.locator(".cw-detail")).toContainText("unavailable in this contract");
});

test("delivery actions reconcile conflicts and uncertain writes without replay", async ({page})=>{
  await fixture(page,"CLIENT",{contracts:true});
  const base="/contracts/"+ids.contract;
  const root=base+"/milestones/"+ids.counter+"/submissions/";
  let latest=2, posts=0, frozen=false, closed=false;
  await page.route("**/api"+base+"/",r=>r.fulfill({json:{id:ids.contract,job:ids.job,job_title:job.title,
    client_id:"client-1",freelancer_id:"freelancer-1",freelancer:bid.freelancer,status:closed?"COMPLETED":"ACTIVE",milestones:bid.milestones}}));
  const dispute={id:ids.version,contract:ids.contract,status:"OPEN",reason:"CANCELLATION",description:"Review the schedule",opened_by_id:"client-1",created_at:job.created_at};
  await page.route("**/api"+base+"/disputes/",r=>r.fulfill({json:{results:frozen?[dispute]:[]}}));
  await page.route("**/api/disputes/"+ids.version+"/",r=>r.fulfill({json:dispute}));
  await page.route("**/api/disputes/"+ids.version+"/statements/",r=>r.fulfill({json:{count:0,results:[]}}));
  const version=n=>({id:n===1?ids.bid:n===2?ids.round:ids.version,version:n,description:"Handoff "+n,links:["javascript:alert(1)"],
    attachments:[],created_at:"2026-12-10T12:00:00Z",review:n===1?{decision:"REQUEST_REVISION",comment:"Add tests",created_at:"2026-12-11T12:00:00Z"}:null});
  await page.route("**/api"+root,r=>r.fulfill({json:{results:[version(latest)],next:root+"?page=2"}}));
  await page.route("**/api"+root+"?page=2",r=>r.fulfill({json:{results:[version(1)],next:null}}));
  await page.route("**/api"+root+"*/review/",r=>{
    posts++;
    if(posts===1){expect(r.request().postDataJSON().version).toBe(2);latest=3;return r.fulfill({status:409,json:{detail:"Stale review"}});}
    return r.abort("failed");
  });
  await page.goto(base+"?milestone="+ids.counter);
  const approve=page.getByRole("button",{name:"Approve milestone",exact:true});
  await page.getByRole("button",{name:"Older submissions"}).click();
  await page.getByText("Version 1",{exact:true}).click();
  await expect(page.getByText("Handoff 1")).toBeVisible();
  await expect(page.locator("a[href^='javascript:']")).toHaveCount(0);
  await expect(page.getByLabel("Delivery description")).toHaveCount(0);
  await approve.click();
  await page.getByRole("button",{name:"Confirm approval"}).click();
  await expect(page.getByText(/This milestone changed/)).toBeVisible();
  await expect(page.getByText("Version 3 · Latest submission")).toBeVisible();
  await approve.click();
  await page.getByRole("button",{name:"Confirm approval"}).click();
  await expect(page.getByText(/outcome was uncertain/)).toBeVisible();
  await expect(approve).toBeVisible();
  expect(posts).toBe(2);
  frozen=true;await page.reload();
  await expect(page.getByText("Handoff 3")).toBeVisible();
  await expect(approve).toHaveCount(0);
  frozen=false;closed=true;await page.reload();
  await expect(page.getByText("Handoff 3")).toBeVisible();
  await expect(approve).toHaveCount(0);
});

test("delivery picker validates oversized files and preserves the draft", async ({page})=>{
  await fixture(page,"FREELANCER",{contracts:true});
  const base="/contracts/"+ids.contract;
  await page.route("**/api"+base+"/",r=>r.fulfill({json:{id:ids.contract,job:ids.job,job_title:job.title,
    freelancer_id:"freelancer-1",client:"Client",status:"ACTIVE",milestones:bid.milestones}}));
  await page.route("**/api"+base+"/milestones/",r=>r.fulfill({json:{count:1,results:[{id:ids.round,position:1,title:"Delivery",status:"OPEN"}]}}));
  await page.goto(base+"?milestone="+ids.round);
  const chooser=page.waitForEvent("filechooser");
  await page.getByRole("button",{name:"Browse files"}).click();
  await (await chooser).setFiles({name:"notes.txt",mimeType:"text/plain",buffer:Buffer.from("notes")});
  await page.locator(".delivery-drop").evaluate(el=>{
    const transfer=new DataTransfer();
    transfer.items.add(new File([new Uint8Array(25*1024*1024+1)],"oversize.txt"));
    el.dispatchEvent(new DragEvent("drop",{dataTransfer:transfer,bubbles:true,cancelable:true}));
  });
  await expect(page.getByRole("alert")).toContainText("file");
  await expect(page.getByText("1 of 5 files selected")).toBeVisible();
  await page.getByRole("button",{name:"Remove notes.txt"}).click();
  await expect(page.getByText("0 of 5 files selected")).toBeVisible();
});

test("bookmarkable hourly proposal shows historical terms, tabs and scoped access",async({page})=>{
  await fixture(page,"CLIENT");
  await page.route("**/api/jobs/"+ids.job+"/",route=>route.fulfill({json:{...job,budget_type:"HOURLY",bids:[{...bid,status:"WITHDRAWN",milestones:[{position:1,scope:"Design review",due_day:12,amount:null}]}]}}));
  await page.goto("/proposals/"+ids.bid);
  await expect(page.getByText("Hourly rate",{exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:"Confirm & hire freelancer"})).toHaveCount(0);
  await expect(page.getByText("No conditions requested yet.")).toBeVisible();
  await page.screenshot({path:"test-results/proposal-workspace-light.png",fullPage:true});
  await page.getByRole("button",{name:"Switch to dark theme"}).click();
  await page.screenshot({path:"test-results/proposal-workspace-dark.png",fullPage:true});
  await page.setViewportSize({width:390,height:844});
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({path:"test-results/proposal-workspace-mobile.png",fullPage:true});
  await page.getByRole("link",{name:"Negotiation history",exact:true}).click();
  await page.reload();await expect(page.getByText("No conditions requested yet.")).toBeVisible();
  await page.getByRole("link",{name:"Job brief",exact:true}).click();
  await expect(page.getByText(job.description)).toBeVisible();
  await page.goBack();await expect(page.getByText("No conditions requested yet.")).toBeVisible();
  await page.goto("/proposals/"+ids.counter);
  await expect(page.getByRole("alert")).toContainText("unavailable");
});

test("freelancer opens earlier rounds and withdraws a pending proposal",async({page})=>{
  await fixture(page,"FREELANCER");
  let status="PENDING";
  await page.route("**/api/jobs/"+ids.job+"/",route=>route.fulfill({json:{...job,bids:[{...bid,status}]}}));
  const history="/bids/"+ids.bid+"/negotiations/";
  const round={id:ids.round,state:"DECLINED",created_at:job.created_at,target_version:{...bid,number:1},client_comment:"Latest request"};
  await page.route("**/api"+history,r=>r.fulfill({json:{count:2,next:history+"?page=2",results:[round]}}));
  await page.route("**/api"+history+"?page=2",r=>r.fulfill({json:{count:2,next:null,results:[{...round,id:ids.counter,client_comment:"Earlier request"}]}}));
  await page.route("**/api/bids/"+ids.bid+"/withdraw/",r=>{expect(r.request().method()).toBe("PATCH");status="WITHDRAWN";return r.fulfill({json:{...bid,status}});});
  await page.goto("/proposals/"+ids.bid+"?tab=history");
  await page.getByRole("button",{name:"Load earlier rounds"}).click();
  await expect(page.getByText("Earlier request")).toBeVisible();
  await page.getByRole("link",{name:"Proposal",exact:true}).click();
  page.once("dialog",dialog=>dialog.accept());
  await page.getByRole("button",{name:"Withdraw proposal"}).click();
  await expect(page.locator(".cw-heading")).toContainText("withdrawn");
});

test("support refreshes stale decisions and preserves obsolete history during disputes",async({page})=>{
  await fixture(page,"CLIENT",{contracts:true});
  const base="/contracts/"+ids.contract;
  const endpoint=base+"/cancellations/";
  const request={id:ids.round,contract:ids.contract,requester_id:"freelancer-1",reason:"Change of schedule",status:"PENDING",created_at:job.created_at};
  let frozen=false, attempts=0;
  await page.route("**/api"+base+"/",r=>r.fulfill({json:{id:ids.contract,job:ids.job,job_title:job.title,
    client_id:"client-1",freelancer_id:"freelancer-1",client:"Client",freelancer:"Freelancer",status:"ACTIVE",job_status:"IN_PROGRESS",milestones:bid.milestones}}));
  const dispute={id:ids.version,contract:ids.contract,status:"OPEN",reason:"CANCELLATION",description:"Review the schedule",opened_by_id:"client-1",created_at:job.created_at};
  await page.route("**/api"+base+"/disputes/",r=>r.fulfill({json:{results:frozen?[dispute]:[]}}));
  await page.route("**/api/disputes/"+ids.version+"/",r=>r.fulfill({json:dispute}));
  await page.route("**/api/disputes/"+ids.version+"/statements/",r=>r.fulfill({json:{count:0,results:[]}}));
  await page.route("**/api"+endpoint,r=>r.fulfill({json:{count:2,next:endpoint+"?page=2",results:[{...request,status:frozen?"OBSOLETE":"PENDING"}]}}));
  await page.route("**/api"+endpoint+"?page=2",r=>r.fulfill({json:{count:2,next:null,results:[{...request,id:ids.counter,status:"DECLINED",response_comment:"Keep working",responder_id:"client-1",resolved_at:job.created_at}]}}));
  await page.route("**/api"+endpoint+ids.round+"/respond/",r=>{
    attempts++; frozen=true;return r.fulfill({status:409,json:{detail:"Already obsolete"}});
  });
  await page.goto(base+"?tab=support&request="+ids.round);
  const approve=page.getByRole("button",{name:"Approve cancellation",exact:true});
  await expect(approve).toBeVisible();
  await page.screenshot({path:"test-results/cancellation-light.png",fullPage:true,animations:"disabled"});
  await page.getByRole("button",{name:"Switch to dark theme"}).click();
  await page.screenshot({path:"test-results/cancellation-dark.png",fullPage:true,animations:"disabled"});
  await page.setViewportSize({width:390,height:844});
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({path:"test-results/cancellation-mobile.png",fullPage:true,animations:"disabled"});
  await approve.click();
  expect(attempts).toBe(0);
  await page.getByRole("button",{name:"Confirm cancellation"}).click();
  await expect(page.getByRole("status").filter({hasText:"request changed"})).toBeVisible();
  await expect(page.locator(".cancellation-support details")).toContainText("obsolete");
  await page.getByRole("link",{name:"View current contract support"}).click();
  await expect(page.getByRole("button",{name:"Request cancellation",exact:true})).toHaveCount(0);
  await page.getByRole("button",{name:"Load older requests"}).click();
  await page.locator(".cancellation-support summary").last().click();
  await expect(page.getByText("Keep working")).toBeVisible();
  expect(attempts).toBe(1);
});

test("support reconciles an interrupted request and keeps completed contracts read-only",async({page})=>{
  await fixture(page,"FREELANCER",{contracts:true});
  const base="/contracts/"+ids.contract;
  let created=false, completed=false, writes=0;
  await page.route("**/api"+base+"/",r=>r.fulfill({json:{id:ids.contract,job:ids.job,job_title:job.title,
    client_id:"client-1",freelancer_id:"freelancer-1",client:"Client",freelancer:"Freelancer",
    status:completed?"COMPLETED":"ACTIVE",job_status:completed?"COMPLETED":"IN_PROGRESS",milestones:bid.milestones}}));
  await page.route("**/api"+base+"/cancellations/",r=>{
    if(r.request().method()==="POST"){created=true;writes++;return r.abort("failed");}
    return r.fulfill({json:{count:created?1:0,results:created?[{id:ids.round,requester_id:"freelancer-1",reason:"Schedule",
      created_at:job.created_at,status:completed?"OBSOLETE":"PENDING"}]:[]}});
  });
  await page.goto(base+"?tab=support");
  await page.getByRole("button",{name:"Request cancellation",exact:true}).click();
  const send=page.getByRole("button",{name:"Send cancellation request"});
  await page.getByLabel("Reason for cancellation").fill("   ");await expect(send).toBeDisabled();
  await page.getByLabel("Reason for cancellation").fill("Schedule");await send.click();
  await expect(page.getByRole("button",{name:"Withdraw request"})).toBeVisible();
  expect(writes).toBe(1);
  completed=true;await page.reload();
  await expect(page.locator(".cancellation-support summary")).toContainText("obsolete");
  await expect(page.locator(".cancellation-support button")).toHaveCount(0);
});


test("dispute history pages preserve pinned evidence and all moderator outcomes",async({page})=>{
  await fixture(page,"CLIENT",{contracts:true});
  const base="/contracts/"+ids.contract;
  const outcomes=["RESUME","REQUIRE_REVISION","APPROVE_SUBMISSION","CANCEL"];
  const labels=["Resume work","Require revision","Approve submission","Cancel contract"];
  const cases=outcomes.map((resolution,i)=>({id:ids.round.slice(0,-1)+i,contract:ids.contract,
    reason:"OTHER",description:"Historical case "+i,status:"RESOLVED",resolution,
    explanation:"Recorded ruling "+i,created_at:job.created_at,resolved_at:job.created_at,
    opened_by_id:"client-1",submission_id:ids.version,submission:{id:ids.version,version:1,
      description:"Pinned original",attachments:[],links:[],created_at:job.created_at}}));
  await page.route("**/api"+base+"/disputes/**",r=>{
    const second=r.request().url().includes("page=2");
    return r.fulfill({json:{count:4,next:second?null:base+"/disputes/?page=2",results:second?cases.slice(1):cases.slice(0,1)}});
  });
  await page.route("**/api/disputes/**",r=>{
    const url=new URL(r.request().url());
    const row=cases.find(d=>url.pathname.includes(d.id));
    if(!url.pathname.endsWith("/statements/")) return r.fulfill({json:row});
    const second=url.searchParams.has("page");
    return r.fulfill({json:{count:2,next:second?null:"/disputes/"+row.id+"/statements/?page=2",
      results:[{id:second?ids.round:ids.counter,text:second?"Earlier evidence":"Recent evidence",
        attachments:[],created_at:job.created_at,author_id:"client-1"}]}});
  });
  await page.goto(base+"?tab=support");
  await page.getByRole("link",{name:"Disputes",exact:true}).click();
  await page.getByRole("button",{name:"Older disputes"}).click();
  await expect(page.locator(".dispute-support details")).toHaveCount(4);
  for(const [i,row] of cases.entries()){
    await page.goto(base+"?tab=support&case="+row.id);
    await expect(page.getByRole("heading",{name:labels[i],exact:true})).toBeVisible();
    await expect(page.getByText("Pinned original")).toBeVisible();
    await expect(page.getByRole("button",{name:"Add statement"})).toHaveCount(0);
  }
  await page.getByRole("button",{name:"Older statements"}).click();
  await expect(page.getByText("Earlier evidence")).toBeVisible();
});

test("a stale statement is not replayed after a moderator decision",async({page})=>{
  await fixture(page,"FREELANCER",{contracts:true});
  const base="/contracts/"+ids.contract;
  let resolved=false,writes=0;
  const record=()=>({id:ids.round,contract:ids.contract,status:resolved?"RESOLVED":"UNDER_REVIEW",
    resolution:resolved?"RESUME":null,explanation:resolved?"Proceed with delivery.":"",
    reason:"DELIVERY_QUALITY",opened_by_id:"client-1",created_at:job.created_at,resolved_at:resolved?job.created_at:null});
  await page.route("**/api"+base+"/",r=>r.fulfill({json:{id:ids.contract,client:"Client",freelancer:"Freelancer",
    client_id:"client-1",freelancer_id:"freelancer-1",status:"ACTIVE",job_status:"IN_PROGRESS"}}));
  await page.route("**/api"+base+"/disputes/",r=>r.fulfill({json:{count:1,results:[record()]}}));
  await page.route("**/api/disputes/"+ids.round+"/",r=>r.fulfill({json:record()}));
  await page.route("**/api/disputes/"+ids.round+"/statements/",r=>{
    if(r.request().method()==="POST"){writes++;resolved=true;return r.fulfill({status:409,json:{detail:"Already resolved"}});}
    return r.fulfill({json:{count:0,results:[]}});
  });
  await page.goto(base+"?tab=support&case="+ids.round);
  await page.getByRole("button",{name:"Add statement"}).click();
  await page.getByLabel("Statement",{exact:true}).fill("Participant evidence");
  await page.getByRole("button",{name:"Submit statement"}).click();
  await expect(page.getByRole("status").filter({hasText:"case changed"})).toBeVisible();
  await expect(page.getByRole("heading",{name:"Resume work"})).toBeVisible();
  expect(writes).toBe(1);
});


test("client confirms the exact dispute references and reconciles an interrupted opening",async({page})=>{
  await fixture(page,"CLIENT",{contracts:true});
  const base="/contracts/"+ids.contract;
  const record={id:ids.round,contract:ids.contract,status:"OPEN",reason:"SCOPE_VIOLATION",
    opened_by_id:"client-1",description:"The brief specifies one handoff.",created_at:job.created_at};
  let writes=0;
  await page.route("**/api"+base+"/",r=>r.fulfill({json:{id:ids.contract,client:"Alex",freelancer:"Jordan",
    client_id:"client-1",freelancer_id:"freelancer-1",job_title:job.title,status:"ACTIVE",job_status:"IN_PROGRESS"}}));
  await page.route("**/api"+base+"/cancellations/",r=>r.fulfill({json:{count:1,results:[{id:ids.counter,reason:"Schedule",
    created_at:job.created_at,requester_id:"freelancer-1",status:writes?"OBSOLETE":"PENDING"}]}}));
  await page.route("**/api"+base+"/disputes/",r=>{
    if(r.request().method()==="POST"){
      expect(r.request().postDataJSON()).toEqual({reason:record.reason,description:record.description,
        milestone_id:ids.version,cancellation_request_id:ids.counter});
      writes++;
      return r.abort("failed");
    }
    return r.fulfill({json:{count:writes,results:writes?[record]:[]}});
  });
  await page.route("**/api/disputes/"+ids.round+"/",r=>r.fulfill({json:record}));
  await page.route("**/api/disputes/"+ids.round+"/statements/",r=>r.fulfill({json:{count:0,results:[]}}));
  await page.goto(base+"?tab=support");
  await page.getByRole("link",{name:"Disputes",exact:true}).click();
  await page.getByRole("button",{name:"Open a dispute"}).click();
  await page.getByLabel("Dispute reason").selectOption(record.reason);
  await page.getByLabel("Description",{exact:true}).fill(record.description);
  await page.getByLabel("Related milestone").selectOption(ids.version);
  await page.getByLabel("Related cancellation request").selectOption(ids.counter);
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.screenshot({path:"test-results/dispute-opening-light.png",fullPage:true,animations:"disabled"});
  await page.getByRole("button",{name:"Review dispute"}).click();
  expect(writes).toBe(0);
  await page.getByRole("button",{name:"Confirm opening dispute"}).click();
  await expect(page.getByRole("heading",{name:"Dispute details"})).toBeVisible();
  await expect(page.locator(".cancellation-support")).toHaveCount(0);
  await page.getByRole("link",{name:"Cancellation",exact:true}).click();
  await page.reload();
  await expect(page.getByRole("link",{name:"Cancellation",exact:true})).toHaveAttribute("aria-current","page");
  await expect(page.locator(".cancellation-support summary")).toContainText("obsolete");
  await expect(page.getByRole("button",{name:"Approve cancellation"})).toHaveCount(0);
  await page.getByRole("link",{name:"View active dispute"}).click();
  await expect(page).toHaveURL(new RegExp("case="+ids.round));
  await page.goto(base+"?tab=support");
  await expect(page.getByRole("link",{name:"Disputes",exact:true})).toHaveAttribute("aria-current","page");
  await expect(page.getByRole("heading",{name:"Statements & evidence"})).toBeVisible();
  for (const mode of ["light","dark","mobile"]) {
    if(mode==="dark") await page.getByRole("button",{name:"Switch to dark theme"}).click();
    if(mode==="mobile") await page.setViewportSize({width:390,height:844});
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.evaluate(()=>window.scrollTo(0,0));
    await page.screenshot({path:"test-results/support-tabs-"+mode+".png",fullPage:true,animations:"disabled"});
  }
  expect(writes).toBe(1);
});
