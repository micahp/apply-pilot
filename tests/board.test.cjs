// Build first, then run node --test tests/board.test.cjs and Playwright. All pages are intercepted.
// The chrome.* adapter is a test double. No employer receives test data.
const test = require("node:test"),
  assert = require("node:assert/strict"),
  { chromium } = require("playwright"),
  path = require("node:path");
test("browse → review → fill → explicit approval → receipt and duplicate guard", async (t) => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || undefined,
  });
  t.after(() => browser.close());
  const ctx = await browser.newContext(),
    page = await ctx.newPage();
  page.setDefaultTimeout(4500);
  const dist = path.resolve(__dirname, "../dist/apps/extension");
  const fixture = `<meta charset="utf-8"><form id="application-form"><label>Full name<input required name="name"></label><label>Email<input type="email" name="email" required></label><label>Resume<input type=file name=resume></label>
<div class="application-question"><div class="application-label">Languages<span class="required">✱</span></div><div data-qa="checkboxes"><input type=checkbox name=languages value=English><input type=checkbox name=languages value=French></div></div><label>Why this role?<textarea name="comments"></textarea></label>
<button id="btn-submit" type="button" onclick="window.sent=Object.fromEntries(new FormData(this.form));document.body.innerHTML='<h1>Application submitted</h1>'">Submit application</button></form>`;
  await ctx.route("**/*", (r) => {
    const u = new URL(r.request().url());
    const json = (data) =>
      r.fulfill({
        json: data,
        headers: { "Access-Control-Allow-Origin": "*" },
      });
    if (u.host === "pilot.test")
      return r.fulfill({ path: path.join(dist, u.pathname) });
    if (u.host === "api.lever.co" && u.pathname.endsWith("/palantir"))
      return json([
        {
          id: "abc",
          text: "Engineer",
          hostedUrl: "https://jobs.lever.co/palantir/abc",
          categories: { location: "Remote" },
          descriptionPlain: "Build things.",
        },
      ]);
    if (u.host === "raw.githubusercontent.com")
      return json([
        {
          active: true,
          is_visible: true,
          company_name: "Additional Employer",
          url: "https://jobs.ashbyhq.com/additional/123",
        },
      ]);
    if (u.host === "api.ashbyhq.com" && u.pathname.endsWith("/additional"))
      return json({
        jobs: [
          {
            title: "Accountant",
            jobUrl: "https://jobs.ashbyhq.com/additional/123",
            location: "Denver",
          },
        ],
      });
    if (u.host === "jobicy.com")
      return json({
        jobs: [
          {
            jobTitle: "Writer",
            companyName: "News <b>team</b>",
            url: "https://jobicy.com/jobs/writer",
            jobGeo: "Canada",
          },
          {
            jobTitle: "Writer",
            companyName: "duplicate",
            url: "https://jobicy.com/jobs/writer?utm_source=other",
          },
          {
            jobTitle: "bad",
            companyName: "unsafe",
            url: "javascript:alert(1)",
          },
        ],
      });
    if (u.host === "api.ashbyhq.com") return json({ jobs: [] });
    if (u.host === "jobs.lever.co")
      return r.fulfill({ contentType: "text/html", body: fixture });
    return r.abort();
  });
  let employerPage;
  await page.exposeFunction("newTab", async (url) => {
    employerPage = await ctx.newPage();
    await employerPage.goto(url);
    return { id: 1 };
  });
  await page.exposeFunction("removeTab", async () => {
    await employerPage.close();
  });
  await page.exposeFunction("inject", async (name, args) => {
    return [
      {
        result: await employerPage.evaluate(
          "(" + name + ")(..." + JSON.stringify(args) + ")",
        ),
      },
    ];
  });
  await page.addInitScript(() => {
    const data = {
      profile: {
        personal: {
          firstName: "Taylor",
          lastName: "Jones",
          email: "t@example.org",
        },
        customAnswers: [
          {
            question: "Why this role",
            answer: "I picked {{company}} for {{title}}",
          },
        ],
        resumeFile: {
          name: "cv.pdf",
          type: "application/pdf",
          dataUrl: "data:application/pdf;base64,JVBERi0xLjU=",
        },
      },
    };
    window.chrome = {
      storage: {
        onChanged: { addListener() {} },
        local: {
          get: async () => structuredClone(data),
          set: async (d) => Object.assign(data, structuredClone(d)),
          remove: async (k) => delete data[k],
        },
      },
      tabs: {
        create: ({ url }) => newTab(url),
        get: async () => ({ status: "complete" }),
        remove: removeTab,
      },
      scripting: {
        executeScript: ({ func, args }) => inject(func.toString(), args),
      },
    };
  });
  page.on("pageerror", (e) => assert.fail(e.message));
  await page.goto("https://pilot.test/src/jobs/index.html");
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  await page.getByText("2 roles · 2 companies").waitFor();
  await click("Sources");
  await click("Discover employer boards via SimplifyJobs");
  await click("+ Additional Employer · ashby");
  await click("Update sources");
  await page.getByText("3 roles · 3 companies").waitFor();
  await page.selectOption("#source", "Ashby");
  assert.equal(await page.locator("#detail h2").innerText(), "Accountant");
  await page.selectOption("#source", "Jobicy");
  await page.getByText("Open listing ↗").waitFor();
  assert.equal(await page.locator("#detail b b").count(), 0);
  await page.selectOption("#source", "");
  await page.selectOption("#mode", "review");
  await page.locator("#where").fill("Remote");
  await page.waitForFunction(
    () => document.querySelectorAll("#list .card").length === 1,
  );
  assert.equal(await page.locator(".card").count(), 1);
  await click("Apply →");
  await page.getByLabel("Why this role?").waitFor();
  assert.equal(
    await page.getByLabel("Why this role?").inputValue(),
    "I picked Palantir for Engineer",
  );
  assert.equal(await page.getByLabel("Full name").inputValue(), "Taylor Jones");

  await click("Review application");
  await page.getByText(/Choose at least one option/).waitFor();
  await page.getByLabel("Languages · English").check();
  await click("Review application");
  assert.equal(await employerPage.locator("[name=email]").inputValue(), "");
  await click("Edit answers");
  await page.getByLabel("Why this role?").fill("Edited answer");
  await click("Review application");
  await click("Fill employer form");
  await page.getByText("Confirm and submit").waitFor();
  assert.equal(await employerPage.evaluate(() => window.sent), undefined);
  assert.equal(
    await employerPage.locator("textarea").inputValue(),
    "Edited answer",
  );
  assert.equal(
    await employerPage.locator("[type=file]").evaluate((x) => x.files[0].name),
    "cv.pdf",
  );
  assert.equal(
    await employerPage.locator("[name=email]").inputValue(),
    "t@example.org",
  );
  assert.equal(await employerPage.locator("[value=English]").isChecked(), true);
  assert.equal(await employerPage.locator("[value=French]").isChecked(), false);
  await click("Confirm and submit");
  await page.getByText("Application confirmed").waitFor();
  assert.equal(
    await employerPage.evaluate(() => sent.comments),
    "Edited answer",
  );
  await click("Close");
  await click("Apply →");
  await page.getByText(/already an attempt/).waitFor();
  await click("Close");
  await click("Applications");
  await page.locator("summary").click();
  await page.getByText("Edited answer").waitFor();
});
