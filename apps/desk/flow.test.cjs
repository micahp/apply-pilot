// Run with node --test flow.test.cjs and Playwright. All pages are intercepted.
// The chrome.* adapter is a test double. No employer receives test data.
const test = require("node:test"),
  assert = require("node:assert/strict"),
  { chromium } = require("playwright"),
  fs = require("node:fs"),
  path = require("node:path");
test("browse → review → fill → explicit approval → receipt and duplicate guard", async (t) => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || undefined,
  });
  t.after(() => browser.close());
  const ctx = await browser.newContext(),
    page = await ctx.newPage();
  page.setDefaultTimeout(4500);
  const fixture = `<form id="application-form"><label>Full name<input required name="name"></label><label>Email<input type="email" name="email" required></label><label>Resume<input type=file name=resume></label>
<label>Why this role?<textarea name="comments"></textarea></label>
<button id="btn-submit" type="button" onclick="window.sent=Object.fromEntries(new FormData(this.form));document.body.innerHTML='<h1>Application submitted</h1>'">Submit application</button></form>`;
  await ctx.route("**/*", (r) => {
    const u = new URL(r.request().url());
    if (
      u.host === "pilot.test" &&
      ["/index.html", "/bridge.js", "/app.js", "/style.css"].includes(
        u.pathname,
      )
    )
      return r.fulfill({ path: path.join(__dirname, u.pathname) });
    if (u.host === "api.lever.co")
      return r.fulfill({
        json: [
          {
            id: "abc",
            text: "Engineer",
            categories: { location: "Remote" },
            descriptionPlain: "Build things.",
          },
          { id: "def", text: "Writer", categories: { location: "NY" } },
        ],
      });
    if (u.host === "boards-api.greenhouse.io")
      return r.fulfill({ json: { jobs: [] } });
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
    const code = fs.readFileSync(path.join(__dirname, "bridge.js"), "utf8");
    return [
      {
        result: await employerPage.evaluate(
          code + "\n" + name + "(..." + JSON.stringify(args) + ")",
        ),
      },
    ];
  });
  await page.addInitScript(() => {
    const data = {};
    window.chrome = {
      storage: {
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
      scripting: { executeScript: ({ func, args }) => inject(func.name, args) },
    };
  });
  page.on("pageerror", (e) => assert.fail(e.message));
  await page.goto("https://pilot.test/index.html");
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("My profile");
  await page.locator("#p_first_name").fill("Taylor");
  await page.locator("#p_email").fill("t@example.org");
  await page
    .locator("#resume")
    .setInputFiles({
      name: "cv.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.5 test"),
    });
  await click("Save profile");
  await page.locator("dialog").waitFor({ state: "hidden" });
  await page.locator("#where").fill("Remote");
  await page.waitForFunction(
    () => document.querySelectorAll("#list .card").length === 1,
  );
  assert.equal(await page.locator(".card").count(), 1);
  await click("Apply →");
  await page.getByLabel("Why this role?").fill("Original answer");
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
test("required custom fields block submission and a later edit invalidates approval", async (t) => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || undefined,
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route("**/*", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: `<form id="application-form">
<label>First<input id=first_name required></label>
<div class="select__control"><div class="select__single-value"></div><input id=country role=combobox aria-required=true></div>
<button type=submit onclick="event.preventDefault();window.attempts++">Submit application</button></form>`,
    }),
  );
  const url =
    "https://job-boards.greenhouse.io/embed/job_app?for=example&token=123";
  await page.goto(url);
  await page.addScriptTag({ path: path.join(__dirname, "bridge.js") });
  await page.evaluate(() => (window.attempts = 0));
  const fields = await page.evaluate(() => employer(location.href, "inspect"));
  const packet = { fields, values: ["Taylor", ""], files: [] };
  await assert.rejects(
    page.evaluate((p) => employer(location.href, "fill", p), packet),
    /Check/,
  );
  assert.equal(
    await page.evaluate((p) => employer(location.href, "read", p), packet),
    null,
  );
  await page.evaluate(
    () =>
      (document.querySelector(".select__single-value").textContent =
        "United States"),
  );
  packet.values = await page.evaluate(
    (p) => employer(location.href, "read", p),
    packet,
  );
  assert.deepEqual(packet.values, ["Taylor", "United States"]);
  await page.fill("#first_name", "Changed");
  assert.equal(
    await page.evaluate((p) => employer(location.href, "submit", p), packet),
    "changed",
  );
  assert.equal(await page.evaluate(() => window.attempts), 0);
  assert.equal(await page.evaluate(() => receipt(location.href)), "");
});
