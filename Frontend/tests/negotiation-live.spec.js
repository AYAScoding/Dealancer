import { readFile } from "node:fs/promises";
import { Buffer } from "node:buffer";
import { join } from "node:path";
import process from "node:process";
import { test, expect } from "@playwright/test";

test.skip(process.env.DEALANCER_NEGOTIATION_TEST !== "1", "Use the isolated PostgreSQL browser runner.");

test("two participants negotiate, agree and hire the reviewed version", async ({ browser }, testInfo) => {
  test.setTimeout(process.env.DEALANCER_DISPUTE_TEST==="1" ? 240000 : 180000);
  const api = process.env.VITE_API_BASE_URL;
  const path = `/jobs/${process.env.DEALANCER_JOB_ID}`;
  if (!/^http:\/\/127\.0\.0\.1:\d+\/api$/.test(api)) throw Error("Expected an isolated local API");
  async function participant(email, start = path) {
    const context = await browser.newContext({ baseURL:"http://127.0.0.1:5187" });
    const res = await context.request.post(api + "/auth/login/", { data: { email, password: process.env.DEALANCER_BROWSER_PASSWORD } });
    if (!res.ok()) throw Error("Synthetic account login failed");
    const { tokens } = await res.json();
    const page = await context.newPage();
    await page.addInitScript(({access, refresh}) => {
      localStorage.setItem("accessToken", access);
      localStorage.setItem("refreshToken", refresh);
    }, tokens);
    await page.goto(start);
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
    await expect(freelancer.getByText("Waiting for client response",{exact:true})).toBeVisible();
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
  await expect(client.getByText("accepted",{exact:true}).first()).toBeVisible();
  const proposalPath = new URL(client.url()).pathname;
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
  const cancellationRun=process.env.DEALANCER_CANCELLATION_TEST==="1";
  const supportUrl=firstUrl.split("?")[0]+"?tab=support";
  async function requestCancellation(page,reason) {
    await page.goto(supportUrl);
    await button(page,"Request cancellation").click();
    await page.getByLabel("Reason for cancellation").fill(reason);
    await button(page,"Send cancellation request").click();
    await expect(button(page,"Withdraw request")).toBeVisible();
  }
  if(process.env.DEALANCER_DISPUTE_TEST==="1") {
    await requestCancellation(client,"Review schedule before continuing.");
    await freelancer.goto(supportUrl);
    await freelancer.getByRole("link",{name:"Disputes",exact:true}).click();
    await button(freelancer,"Open a dispute").click();
    await freelancer.getByLabel("Dispute reason").selectOption("SCOPE_VIOLATION");
    await freelancer.getByLabel("Description",{exact:true}).fill("Clarify the agreed handoff scope.");
    const milestoneId=new URL(firstUrl).searchParams.get("milestone");
    await freelancer.getByLabel("Related milestone").selectOption(milestoneId);
    await freelancer.getByLabel("Related cancellation request").selectOption({index:1});
    await button(freelancer,"Review dispute").click();
    await button(freelancer,"Confirm opening dispute").click();
    await expect(freelancer.getByText("Pinned submission · Version 1")).toBeVisible();
    await client.goto("/client/dashboard");
    await client.getByRole("link",{name:/Incoming dispute/}).click();
    const caseId=new URL(client.url()).searchParams.get("case");
    await expect(client.getByText("Pinned submission · Version 1")).toBeVisible();
    await button(client,"Add statement").click();
    await client.getByLabel("Statement",{exact:true}).fill("The attached note describes the agreed scope.");
    await client.getByLabel("Private attachments").setInputFiles({name:"scope.txt",mimeType:"text/plain",buffer:Buffer.from("Synthetic scope")});
    const [saved]=await Promise.all([client.waitForResponse(r=>r.request().method()==="POST" && r.url().endsWith("/statements/")),button(client,"Submit statement").click()]);
    expect(saved.status()).toBe(201);
    const statement=await saved.json();
    for(const [name,bytes] of [["scope.txt","Synthetic scope"],["handoff.txt","Synthetic handoff"]]) {
      const file=client.waitForEvent("download");
      await button(client,"Download "+name).click();
      expect(await readFile(await (await file).path(),"utf8")).toBe(bytes);
    }
    await portraits(client,"dispute");
    const clientHeaders={Authorization:"Bearer "+await client.evaluate(()=>localStorage.getItem("accessToken"))};
    const contractPath=new URL(firstUrl).pathname;
    const frozen=await client.request.post(api+contractPath+"/cancellations/",{headers:clientHeaders,data:{reason:"Check frozen state"}});
    expect(frozen.status()).toBe(409);
    const login=await client.request.post(api+"/auth/login/",{data:{email:"moderator@example.invalid",password:process.env.DEALANCER_BROWSER_PASSWORD}});
    const headers={Authorization:"Bearer "+(await login.json()).tokens.access};
    const casePath=api+"/disputes/"+caseId+"/";
    expect((await client.request.post(casePath+"start-review/",{headers})).status()).toBe(200);
    expect((await client.request.post(casePath+"resolve/",{headers,data:{resolution:"RESUME",explanation:"Continue the agreed delivery.",latest_statement_id:statement.id}})).status()).toBe(200);
    await button(client,"Refresh contract support").click();
    await expect(client.getByText("Continue the agreed delivery.",{exact:true}).first()).toBeVisible();
    await expect(button(client,"Add statement")).toHaveCount(0);
    await client.goto(firstUrl);
    await freelancer.goto(firstUrl);
  }
  if(cancellationRun) {
    await requestCancellation(freelancer,"Schedule changed");
    await button(freelancer,"Withdraw request").click();
    await expect(button(freelancer,"Request cancellation")).toBeVisible();
    await requestCancellation(freelancer,"Please reconsider");
    await client.goto("/client/dashboard");
    await client.getByRole("button",{name:/Cancellation response needed/}).click();
    await expect(client).toHaveURL(/tab=support&request=/);
    await client.getByLabel("Response comment").fill("Continue with the current milestone.");
    await button(client,"Decline request").click();
    await expect(client.getByText("Request declined.",{exact:true})).toBeVisible();
    await requestCancellation(client,"End after reviewing the first delivery.");
    await freelancer.goto(firstUrl);
    await client.goto(firstUrl);
  }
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
  if(cancellationRun) {
    await freelancer.goto("/freelancer/dashboard");
    await freelancer.getByRole("button",{name:/Respond to cancellation request/}).click();
    await expect(button(freelancer,"Approve cancellation")).toBeVisible();
    await portraits(freelancer,"cancellation");
    await button(freelancer,"Approve cancellation").click();
    await button(freelancer,"Confirm cancellation").click();
    await expect(freelancer.locator(".cw-heading").first()).toContainText("cancelled");
    await client.goto(firstUrl);
    await client.getByText("Version 1",{exact:true}).click();
    const archived=client.waitForEvent("download");
    await button(client,"Download handoff.txt").click();
    expect(await readFile(await (await archived).path(),"utf8")).toBe("Synthetic handoff");
    await expect(client.locator(".cw-progress")).toContainText("1 of 2");
    await client.context().close(); await freelancer.context().close();
    return;
  }
  await freelancer.locator(".cw-row").nth(1).click();
  await freelancer.getByLabel("Delivery description").fill("Final synthetic handoff.");
  const samples = ["pdf","png","jpg","jpeg"].map(ext=>"sample."+ext);
  await freelancer.getByLabel("Private attachments").setInputFiles(samples.map(name=>join(process.env.DEALANCER_SAMPLES,name)));
  await button(freelancer,"Submit delivery").click();
  await expect(freelancer.getByText("Awaiting client review",{exact:true})).toBeVisible();
  await client.goto(freelancer.url());
  let privatePath;
  for (const name of samples) {
    const [download, response] = await Promise.all([
      client.waitForEvent("download"),
      client.waitForResponse(r=>r.url().endsWith("/download/")),
      button(client,"Download "+name).click()
    ]);
    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toContain("no-store");
    privatePath = new URL(response.url()).pathname;
    expect(await readFile(await download.path())).toEqual(await readFile(join(process.env.DEALANCER_SAMPLES,name)));
  }
  await button(client,"Approve milestone").click();
  await expect(client.getByText(/Approving this final milestone completes/)).toBeVisible();
  await button(client,"Confirm approval").click();
  await expect(client.getByText(/The contract and job are complete/)).toBeVisible();
  await client.getByRole("link",{name:"Activity",exact:true}).click();
  await expect(client.locator(".cw-event").first()).toBeVisible();
  const contractPath = new URL(firstUrl).pathname;
  for (const role of ["client","freelancer"]) {
    const outsider = await participant("other-"+role+"@example.invalid", "/"+role+"/dashboard");
    await expect(outsider.locator(".cd-stats")).toBeVisible();
    for (const [route, endpoint] of [[proposalPath,proposalPath.replace("/proposals/","/bids/")],[contractPath,contractPath]]) {
      const [denial] = await Promise.all([outsider.waitForResponse(r=>r.url()===api+endpoint+"/"), outsider.goto(route)]);
      expect(denial.status()).toBe(404);
      expect(Object.keys(await denial.json())).toEqual(["detail"]);
      await expect(outsider.getByRole("alert")).toContainText("unavailable");
      await expect(outsider.locator("main")).not.toContainText("Design a studio portfolio");
      await expect(outsider.locator("main")).not.toContainText("handoff");
    }
    const token = await outsider.evaluate(()=>localStorage.getItem("accessToken"));
    const denied = await outsider.request.get(new URL(privatePath,api).href,{headers:{Authorization:"Bearer "+token}});
    expect(denied.status()).toBe(404);
    expect(Object.keys(await denied.json())).toEqual(["detail"]);
    expect(await denied.text()).not.toContain("sample.");
    await outsider.context().close();
  }
  await client.context().close();
  await freelancer.context().close();
});
