const test = require("node:test");
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const fs = require("node:fs");

test("guided Greenhouse review preserves uploads and blocks missing consent or replaced files", async (t) => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || undefined,
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const url =
    "https://job-boards.greenhouse.io/embed/job_app?for=fixture&token=1";
  await page.route("**/*", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: `
 <form id="application-form">
 <div class="select__control"><span class="select__single-value"></span><input id="auth" role="combobox" aria-required="true" aria-controls="menu"></div>
 <div id="menu" hidden><div role="option">Yesterday</div><div role="option">Yes</div></div>
 <div class="file-upload" aria-required="true"><div id="upload-label-resume"></div><input type=file id="resume"></div>
 <input type=checkbox id="consent" required>
 <button type=submit>Submit application</button></form>
 <script>
 const form=document.querySelector('form');
 form.onsubmit=e=>{e.preventDefault();window.sent=true};
 auth.onkeydown=e=>{if(e.key==="ArrowDown"){menu.hidden=false;auth.setAttribute('aria-expanded','true')}};
 menu.onclick=e=>{document.querySelector('span').textContent=e.target.textContent;menu.hidden=true};
 resume.onchange=e=>{const name=e.target.files[0].name;const node=document.createElement('div');node.className='file-upload__filename';node.textContent=name;e.target.replaceWith(node)};
 </script>`,
    }),
  );
  await page.goto(url);
  const src = fs.readFileSync(
    require.resolve("../apps/extension/src/jobs/bridge.js"),
    "utf8",
  );
  const { employer } = await import(
    "data:text/javascript;base64," + Buffer.from(src).toString("base64")
  );
  const packet = {
    fields: await page.evaluate(
      (employerFn) => eval("(" + employerFn + ")")(location.href, "inspect"),
      String(employer),
    ),
    values: ["Yes", "example.pdf", ""],
    files: { 1: { data: "YWJj", name: "example.pdf" } },
  };
  const run = (action) =>
    page.evaluate(
      ([fn, action, p]) => eval("(" + fn + ")")(location.href, action, p),
      [String(employer), action, packet],
    );
  const filling = assert.rejects(run("fill"), /Check consent/);
  await page.waitForSelector("aside");
  await page.keyboard.press("ArrowDown");
  await filling;
  assert.deepEqual(
    (await run("audit")).map((x) => x.ok),
    [true, true, false],
  );
  assert.equal(await run("submit"), "changed");
  await page.check("#consent");
  packet.values = await run("read");
  assert.deepEqual(packet.values, ["Yes", "example.pdf", "Yes"]);
  await page.evaluate(() => {
    const n = document.querySelector(".file-upload__filename");
    n.replaceWith(n.cloneNode(true));
  });
  assert.equal(await run("submit"), "changed");
  assert.equal(await page.evaluate(() => window.sent), undefined);
});
