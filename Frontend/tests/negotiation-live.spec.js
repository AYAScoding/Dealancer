import { readFile } from "node:fs/promises";
import { Buffer } from "node:buffer";
import process from "node:process";
import { test, expect } from "@playwright/test";

test.skip(process.env.DEALANCER_NEGOTIATION_TEST !== "1", "Use the isolated PostgreSQL browser runner.");

test("two participants negotiate, agree and hire the reviewed version", async ({ browser }, testInfo) => {
  test.setTimeout(180000);
  const api = process.env.VITE_API_BASE_URL;
  const path = `/jobs/${process.env.DEALANCER_JOB_ID}`;
  if (!/^http:\/\/127\.0\.0\.1:\d+\/api$/.test(api)) throw Error("Expected an isolated local API");
  async function participant(email) {
    const context = await browser.newContext({ baseURL:"http://127.0.0.1:5187" });
    const res = await context.request.post(api + "/auth/login/", { data: { email, password: process.env.DEALANCER_BROWSER_PASSWORD } });
    if (!res.ok()) throw Error("Synthetic account login failed");
    const { tokens } = await res.json();
    const page = await context.newPage();
    await page.addInitScript(({access, refresh}) => {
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
    await expect(client.locator(".proposal-workspace")).toBeVisible();
    await expect(client.getByText("Compare proposal versions").last()).toBeVisible();
    if (index === 0) {
      await client.getByText("Compare proposal versions").scrollIntoViewIfNeeded();
      await client.locator(".proposal-workspace").screenshot({path:testInfo.outputPath("version-comparison.png")});
      await client.setViewportSize({width:390,height:844});
      await client.evaluate(() => document.documentElement.setAttribute("data-theme","dark"));
      await client.getByText("Compare proposal versions").scrollIntoViewIfNeeded();
      expect(await client.locator(".proposal-workspace").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await client.locator(".proposal-workspace").screenshot({path:testInfo.outputPath("comparison-mobile-dark.png")});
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
  await expect(client.locator(".cw-agreement")).toContainText("Source files, handoff and a walkthrough");
  await freelancer.goto("/freelancer/dashboard");
  await expect(freelancer.locator(".cd-stat strong")).toHaveText(["1","1","0"]);
  await expect(freelancer.locator(".fw-proposals")).toContainText("accepted");
  await expect(freelancer.getByText("0 of 2 milestones")).toBeVisible();
  await button(freelancer,"Open contract").click();
  await freelancer.getByRole("link",{name:"Agreement",exact:true}).click();
  await expect(freelancer.locator(".cw-agreement")).toContainText("Source files, handoff and a walkthrough");
  await expect(freelancer.locator(".cw-heading").first()).toContainText("300");
  await freelancer.getByRole("link",{name:"Milestones",exact:true}).click();
  await freelancer.locator(".cw-row").first().click();
  const firstUrl = freelancer.url();
  async function portraits(page, role) {
    await page.setViewportSize({width:1600,height:940});
    const toggle = page.getByRole("button",{name:"Switch to light theme"});
    if(await toggle.count()) await toggle.click();
    await page.screenshot({path:testInfo.outputPath(role+"-light.png"),fullPage:true,animations:"disabled"});
    await page.getByRole("button",{name:"Switch to dark theme"}).click();
    await page.screenshot({path:testInfo.outputPath(role+"-dark.png"),fullPage:true,animations:"disabled"});
    await page.setViewportSize({width:390,height:844});
    await page.screenshot({path:testInfo.outputPath(role+"-mobile.png"),fullPage:true,animations:"disabled"});
    await page.setViewportSize({width:1600,height:940});
  }
  await freelancer.getByLabel("Delivery description").fill("Initial synthetic delivery.");
  await freelancer.getByLabel("Delivery links").fill("https://example.org/handoff");
  await freelancer.getByLabel("Private attachments").setInputFiles({name:"handoff.txt",mimeType:"text/plain",buffer:Buffer.from("Synthetic handoff")});
  await button(freelancer,"Add link").click();
  await freelancer.getByLabel("Delivery links 2").fill("https://example.org/extra");
  await button(freelancer,"Remove link 2").click();
  const longName="delivery-notes-".repeat(12)+"handoff.txt";
  async function dropFiles(names) {
    await freelancer.locator(".delivery-drop").evaluate((el,names)=>{
      const transfer=new DataTransfer();
      names.forEach(name=>transfer.items.add(new File(["Synthetic notes"],name,{type:"text/plain"})));
      el.dispatchEvent(new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer:transfer}));
    },names);
  }
  await dropFiles(Array(5).fill("extra.txt"));
  await expect(freelancer.getByRole("alert")).toContainText("up to five");
  await dropFiles([longName,"handoff.txt"]);
  await expect(freelancer.getByText("3 of 5 files selected")).toBeVisible();
  await button(freelancer,"Remove handoff.txt").last().click();
  await expect(freelancer.getByText("2 of 5 files selected")).toBeVisible();
  await portraits(freelancer,"delivery");
  await button(freelancer,"Remove "+longName).click();
  await button(freelancer,"Submit delivery").click();
  await expect(freelancer.getByText("Awaiting client review",{exact:true})).toBeVisible();
  await client.goto(firstUrl);
  const downloaded = client.waitForEvent("download");
  await button(client,"Download handoff.txt").click();
  expect(await readFile(await (await downloaded).path(),"utf8")).toBe("Synthetic handoff");
  await button(client,"Request revision").click();
  await client.getByLabel("Revision feedback").fill("Add the handoff checklist.");
  await button(client,"Send revision request").click();
  await expect(client.getByText("Review recorded.",{exact:true})).toBeVisible();
  await freelancer.reload();
  await freelancer.getByLabel("Delivery description").fill("Added the requested checklist.");
  await button(freelancer,"Resubmit delivery").click();
  await expect(freelancer.getByText("Version 2 · Latest submission")).toBeVisible();
  await client.reload();
  await expect(client.getByText("Version 2 · Latest submission")).toBeVisible();
  await client.getByText("Version 1",{exact:true}).click();
  await portraits(client,"review");
  await button(client,"Approve milestone").click();
  await button(client,"Confirm approval").click();
  await expect(client.locator(".cw-progress")).toContainText("1 of 2");
  await freelancer.locator(".cw-row").nth(1).click();
  await freelancer.getByLabel("Delivery description").fill("Final synthetic handoff.");
  await button(freelancer,"Submit delivery").click();
  await expect(freelancer.getByText("Awaiting client review",{exact:true})).toBeVisible();
  await client.goto(freelancer.url());
  await button(client,"Approve milestone").click();
  await expect(client.getByText(/Approving this final milestone completes/)).toBeVisible();
  await button(client,"Confirm approval").click();
  await expect(client.getByText(/The contract and job are complete/)).toBeVisible();
  await client.getByRole("link",{name:"Activity",exact:true}).click();
  await expect(client.locator(".cw-event").first()).toBeVisible();
  await client.context().close();
  await freelancer.context().close();
});
