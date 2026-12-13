import process from "node:process";
import { test, expect } from "@playwright/test";

test.skip(process.env.DEALANCER_NEGOTIATION_TEST !== "1", "Use the isolated PostgreSQL browser runner.");

test("two participants negotiate, agree and hire the reviewed version", async ({ browser }, testInfo) => {
  test.setTimeout(90000);
  const api = process.env.VITE_API_BASE_URL;
  const path = `/jobs/${process.env.DEALANCER_JOB_ID}`;
  if (!/^http:\/\/127\.0\.0\.1:\d+\/api$/.test(api)) throw Error("Expected an isolated local API");
  async function participant(email) {
    const context = await browser.newContext({ baseURL:"http://127.0.0.1:5187" });
    const res = await context.request.post(api + "/auth/login/", { data: { email, password: process.env.DEALANCER_BROWSER_PASSWORD } });
    if (!res.ok()) throw Error("Synthetic account login failed");
    const { tokens } = await res.json();
    const page = await context.newPage();
    await page.goto("/");
    await page.evaluate(({access, refresh}) => {
      localStorage.setItem("accessToken", access);
      localStorage.setItem("refreshToken", refresh);
    }, tokens);
    await page.goto(path);
    return page;
  }
  const freelancer = await participant("freelancer@example.invalid");
  const client = await participant("client@example.invalid");
  const button = (page, name) => page.getByRole("button", {name, exact:true});
  await button(freelancer, "Submit a proposal").click();
  await freelancer.getByLabel("Cover letter").fill("Design iterations and handoff.");
  await freelancer.getByLabel("Proposed amount ($)").fill("300");
  await freelancer.getByLabel("Estimated delivery (days)").fill("8");
  await button(freelancer, "Add milestone").click();
  const milestone = (n) => freelancer.getByRole("group",{name:`Milestone ${n}`,exact:true});
  await milestone(1).getByLabel("Deliverable").fill("Design exploration");
  await milestone(1).getByLabel("Due day").fill("3");
  await milestone(1).getByLabel("Milestone amount ($)").fill("125");
  await milestone(2).getByLabel("Deliverable").fill("Final design files");
  await milestone(2).getByLabel("Milestone amount ($)").fill("175");
  await freelancer.getByRole("dialog").screenshot({path:testInfo.outputPath("milestone-builder.png")});
  await button(freelancer,"Send proposal").click();
  await expect(freelancer.getByText("Your proposal was submitted successfully.")).toBeVisible();
  await freelancer.goto("/freelancer/dashboard");
  await freelancer.getByRole("link",{name:/Design a studio portfolio/}).first().click();
  await button(freelancer,"Revise proposal").click();
  await freelancer.getByLabel("Cover letter").fill("Design iterations with documented handoff.");
  await button(freelancer,"Save revision").click();
  await expect(freelancer.getByText("Revised proposal saved.")).toBeVisible();
  await client.reload();
  await button(client,"Review").click();
  await client.getByLabel("Requested changes").fill("Include the source files in the handoff.");
  await button(client,"Request conditions").click();
  await expect(client.getByText("Conditional request sent.")).toBeVisible();
  for (const [index,scope] of ["Source files and design handoff","Source files, handoff and a walkthrough"].entries()) {
    await freelancer.goto(path);
    await button(freelancer,"Manage proposal").click();
    await button(freelancer,"Prepare counteroffer").click();
    await milestone(2).getByLabel("Deliverable").fill(scope);
    await button(freelancer,"Send counteroffer").click();
    await expect(freelancer.getByText("Counteroffer sent for client review.")).toBeVisible();
    await client.reload();
    await button(client,"Review").click();
    await expect(client.getByText("Compare proposal versions").last()).toBeVisible();
    if (index === 0) {
      await client.getByText("Compare proposal versions").scrollIntoViewIfNeeded();
      await client.getByRole("dialog").screenshot({path:testInfo.outputPath("version-comparison.png")});
      await client.setViewportSize({width:390,height:844});
      await client.evaluate(() => document.documentElement.setAttribute("data-theme","dark"));
      await client.getByText("Compare proposal versions").scrollIntoViewIfNeeded();
      expect(await client.getByRole("dialog").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await client.getByRole("dialog").screenshot({path:testInfo.outputPath("comparison-mobile-dark.png")});
      await client.getByLabel("Requested changes").fill("Please add a walkthrough.");
      await button(client,"Request further changes").click();
      await expect(client.getByText("Further changes requested.")).toBeVisible();
    }
  }
  await button(client,"Agree to counteroffer").click();
  await expect(client.getByText("Terms agreed. Final hiring is a separate step.")).toBeVisible();
  const [hire] = await Promise.all([client.waitForRequest(req=>req.url().endsWith("/accept/")),
    button(client,"Confirm & hire freelancer").click()]);
  const uuid4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  expect(hire.postDataJSON().negotiation_id).toMatch(uuid4);
  expect(hire.postDataJSON().proposal_version_id).toMatch(uuid4);
  await expect(client.getByText("Freelancer hired. Your contract is ready in your workspace.")).toBeVisible();
  await client.goto("/client/dashboard");
  await expect(client.locator(".cd-stat strong")).toHaveText(["0","1","0"]);
  await expect(client.getByText("0 of 2 milestones")).toBeVisible();
  await button(client,"Open contract").click();
  await client.getByRole("link",{name:"Agreement",exact:true}).click();
  await expect(client.locator(".cw-panel")).toContainText("Source files, handoff and a walkthrough");
  await freelancer.goto("/freelancer/dashboard");
  await expect(freelancer.locator(".cd-stat strong")).toHaveText(["1","1","0"]);
  await expect(freelancer.locator(".fw-proposals")).toContainText("accepted");
  await expect(freelancer.getByText("0 of 2 milestones")).toBeVisible();
  await button(freelancer,"Open contract").click();
  await freelancer.getByRole("link",{name:"Agreement",exact:true}).click();
  await expect(freelancer.locator(".cw-panel")).toContainText("Source files, handoff and a walkthrough");
  await expect(freelancer.locator(".cw-heading").first()).toContainText("300");
  await client.context().close();
  await freelancer.context().close();
});
