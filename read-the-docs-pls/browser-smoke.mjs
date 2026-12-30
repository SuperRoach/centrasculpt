import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { serve } from "./preview.mjs";
const server = serve(0);
await new Promise((resolve) => server.once("listening", resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const evidence = new URL("../work/guide-review/browser/", import.meta.url);
const screenshotPath = file => fileURLToPath(new URL(file, evidence));
await mkdir(evidence, { recursive: true });
let browser;
try {
  browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
      : {}),
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const routes = JSON.parse(await readFile(new URL("./routes.json", import.meta.url)));
  const axe = await readFile(
    new URL("./node_modules/axe-core/axe.min.js", import.meta.url),
    "utf8",
  );
  const report = [];
  for (const route of routes) {
    assert.equal((await page.goto(`${base}/${route}`)).status(), 200);
    for (const image of await page.locator('article img').all()) {
      await image.scrollIntoViewIfNeeded();
      await image.evaluate(e=>e.decode());
      assert.ok(await image.evaluate(e =>
        e.naturalWidth === Number(e.getAttribute("width")) &&
        e.naturalHeight === Number(e.getAttribute("height")) &&
        e.clientWidth <= e.naturalWidth
      ), `${route} screenshot pixels`);
    }
    await page.evaluate(()=>scrollTo(0,0));
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`${route} desktop overflow`);
    await page.addScriptTag({ content: axe });
    const result = await page.evaluate(
      async () =>
        await axe.run(document, {
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
        }),
    );
    assert.deepEqual(
      result.violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) })),
      [],
      `${route} accessibility`,
    );
    report.push({ route, violations: result.violations.length });
  }
  await page.goto(base);
  await page.keyboard.press("Tab");
  assert.equal(await page.locator(":focus").textContent(), "Skip to content");
  await page.keyboard.press("Enter");
  assert.equal(await page.locator(":focus").getAttribute("id"), "main");
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: screenshotPath("desktop-light.png"), fullPage: true });
  await page.locator("#theme").click();
  assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
  await page.reload();
  assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
  await page.screenshot({ path: screenshotPath("desktop-dark.png"), fullPage: true });
  const shortcut = await page.locator(".pf-trigger-btn").getAttribute("aria-keyshortcuts");
  assert.match(shortcut, /^(Meta|Control)\+k$/i);
  const keys = shortcut.toLowerCase().startsWith("meta") ? "Meta+k" : "Control+k";
  await page.keyboard.press(keys);
  await page.locator("pagefind-modal dialog input").waitFor();
  await page.locator("pagefind-modal dialog input").fill("tyre");
  await page.locator(".pf-result-link").first().waitFor();
  assert.ok(
    (await page.locator(".pf-result-link").allTextContents()).some((t) =>
      t.includes("primitives"),
    ),
  );
  await page.addScriptTag({ content: axe });
  assert.deepEqual(
    (
      await page.evaluate(
        async () =>
          await axe.run(document, {
            runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
          }),
      )
    ).violations.map((v) => v.id),
    [],
  );
  await page.screenshot({ path: screenshotPath("search.png") });
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(":focus").evaluate((el) => el.matches(".pf-trigger-btn")), true);
  await page.keyboard.press(keys);
  assert.equal(await page.locator("pagefind-modal dialog").evaluate((d) => d.open), true);
  await page.keyboard.press("Escape");
  // Exercise the real search API, all routes, and a nested deployment path.
  const search = await page.evaluate(async () => {
    const pf = await import("./pagefind/pagefind.js");
    const out = {};
    for (const term of ["Brush paused", "Hide lid", "freckles", "Manufacturing profiles", "recovery checkpoints", "PWA", "3MF", "Moonraker", "calibration", "fallback", "proposal", "capsule", ".form", "Helvetiker", "Key shadows", "mounting bore"]) {
      const results = await pf.search(term);
      out[term] = results.results.length;
    }
    return out;
  });
  for (const [term, count] of Object.entries(search)) assert.ok(count > 0, term);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const route of routes) {
      await page.goto(`${base}/${route}`);
      const mobileOverflow = await page.evaluate(() => ({
        fits: document.documentElement.scrollWidth <= innerWidth,
        elements: [...document.querySelectorAll("body *")]
          .filter((el) => el.getBoundingClientRect().right > innerWidth + 1)
          .slice(0, 8)
          .map((el) => ({ tag: el.tagName, id: el.id, class: el.className, right: Math.round(el.getBoundingClientRect().right) })),
      }));
      assert.ok(mobileOverflow.fits, `${width}px overflow ${route}: ${JSON.stringify(mobileOverflow.elements)}`);
    }
    await page.goto(base);
    assert.equal(await page.locator("#sidebar").isVisible(), false);
    await page.locator("#menu").click();
    assert.equal(await page.locator("#menu").getAttribute("aria-expanded"), "true");
    assert.equal(await page.locator("#sidebar").isVisible(), true);
    await page.addScriptTag({ content: axe });
    assert.deepEqual(
      (
        await page.evaluate(
          async () =>
            await axe.run(document, {
              runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
            }),
        )
      ).violations.map((v) => v.id),
      [],
    );
    await page.screenshot({
      path: screenshotPath(`mobile-${width}-navigation.png`),
      fullPage: true,
    });
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#menu").getAttribute("aria-expanded"), "false");
    await page.screenshot({
      path: screenshotPath(`mobile-${width}.png`),
      fullPage: true,
    });
  }
  for (const width of [320, 390, 421, 680, 761, 1024, 1440]) {
    await page.setViewportSize({width, height: 900});
    const fits = await page.evaluate(() => {
      const brand = document.querySelector(".brand").getBoundingClientRect();
      const actions = document.querySelector(".top-actions").getBoundingClientRect();
      return actions.right <= innerWidth && (brand.right <= actions.left || brand.bottom <= actions.top);
    });
    assert.ok(fits, "Header overlap at " + width);
  }
  await page.goto(base + "/nested-guide/install.html");
  const logo = page.getByRole("link", { name: /^Pliant field guide$/i });
  const mark = logo.locator(".pliant-mark");
  const rest = await mark.innerHTML();
  await mark.hover();
  await page.waitForFunction(html => document.querySelector(".pliant-mark").innerHTML !== html, rest);
  await page.mouse.move(400, 400);
  await page.waitForFunction(html => document.querySelector(".pliant-mark").innerHTML === html, rest);
  await logo.click();
  assert.equal(page.url(), base + "/nested-guide/index.html");
  await page.locator(".pf-trigger-btn").click();
  await page.locator("pagefind-modal dialog input").fill("PWA");
  const result = page.locator(".pf-result-link").first();
  assert.ok((await result.evaluate(link => link.href)).startsWith(base + "/nested-guide/"));
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(base + "/export.html");
  await page.screenshot({ path: screenshotPath("export-guide.png"), fullPage: true });
  await page.locator("#theme").click();
  await page.addScriptTag({ content: axe });
  assert.deepEqual(
    (
      await page.evaluate(
        async () =>
          await axe.run(document, {
            runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
          }),
      )
    ).violations.map((v) => v.id),
    [],
  );
  await page.goto(base);
  await page.locator('.pagination a').last().click();
  assert.ok(page.url().endsWith('/quick-start.html'));
  await page.locator('.pagination a').first().click();
  assert.ok(page.url().endsWith('/index.html'));
  await page.goto(base + "/tool-wheel.html");
  await page.screenshot({path:screenshotPath('tool-wheel-final.png'),fullPage:true});
  const wheel = page.locator('[data-wheel]');
  assert.equal(await wheel.count(), 9);
  await wheel.first().focus();
  await page.keyboard.press('End');
  assert.equal(await page.locator('[data-wheel][aria-pressed="true"]').innerText(), 'Cut');
  assert.equal(await page.locator('[data-wheel-panel="8"]').isVisible(), true);
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('[data-wheel][aria-pressed="true"]').innerText(), 'Clay');
  await wheel.nth(5).click();
  assert.match(await page.locator('#wheel-detail').innerText(), /Elastic Move/);
  for (const button of await page.locator('[data-wheel], [data-shortcut]').all()) {
    await button.click();
    const target = await button.evaluate(b => b.dataset.wheel ?? b.dataset.shortcut);
    assert.equal(await page.locator('[data-wheel-panel]:visible').getAttribute('data-wheel-panel'), target);
  }
  await page.keyboard.press('Home');
  assert.equal(await page.locator('[data-shortcut][aria-pressed="true"]').getAttribute("data-shortcut"), "mask");
  await page.keyboard.press("ArrowLeft");
  assert.equal(await page.locator('[data-shortcut][aria-pressed="true"]').getAttribute("data-shortcut"), "pin");
  await page.goto(base + '/quick-start.html');
  const screenshot = page.locator('[data-zoom]').first();
  await screenshot.click();
  const full = page.locator(".image-dialog img");
  await full.evaluate(e => e.decode());
  assert.equal(await page.locator('.image-dialog').evaluate(e=>e.open), true);
  assert.equal(await full.getAttribute("src"), await screenshot.evaluate(a => a.href));
  const actual = page.getByRole("button", {name:"Actual pixels"});
  await actual.click();
  assert.ok(await full.evaluate(e => e.clientWidth === e.naturalWidth));
  await page.getByRole("button", {name:"Fit image"}).click();
  assert.ok(await full.evaluate(e => e.clientWidth <= e.parentElement.clientWidth && e.clientHeight <= e.parentElement.clientHeight));
  await page.addScriptTag({content:axe});
  assert.deepEqual((await page.evaluate(async()=>await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}}))).violations.map(v=>v.id),[]);
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>document.activeElement?.hasAttribute('data-zoom'));
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).scrollBehavior),'auto');
  const touch = await browser.newContext({hasTouch:true,viewport:{width:390,height:844}});
  const tp=await touch.newPage();await tp.goto(base+'/tool-wheel.html');
  await tp.locator('[data-wheel="8"]').tap();
  assert.equal(await tp.locator('[data-wheel-panel="8"]').isVisible(),true);
  for (const width of [390, 320]) {
    await tp.setViewportSize({width, height: 844});
    const strip = tp.locator(".wheel-shortcuts");
    const bounds = await strip.boundingBox();
    const options = tp.locator('[data-shortcut="options"]');
    const centre = await options.boundingBox();
    assert.ok(Math.abs(centre.x + centre.width / 2 - bounds.x - bounds.width / 2) < 1);
    assert.ok(centre.width >= 24 && centre.height >= 44);
    await options.tap();
    assert.equal(await tp.locator('[data-wheel-panel="options"]').isVisible(), true);
  }
  await tp.setViewportSize({width:390, height:844});
  await tp.goto(base+'/quick-start.html');await tp.locator('[data-zoom]').first().tap();
  assert.equal(await tp.locator('.image-dialog').evaluate(e=>e.open),true);
  await tp.getByRole('button',{name:'Close image · Esc',exact:true}).tap();
  await tp.getByRole("button", {name: /Search/i}).first().tap();
  await tp.locator("pagefind-modal dialog input").waitFor();
  await touch.close();
  const plain = await browser.newPage({javaScriptEnabled:false, viewport:{width:390,height:844}});
  for (const [route, anchor] of [["projects", "project-folders"], ["projects", "restore"], ["enclosures", "grip"]]) {
    await plain.goto(base + "/" + route + ".html#" + anchor);
    const target = plain.locator("article #" + anchor);
    await target.waitFor();
    const heading = await target.evaluate(el => el.previousElementSibling.getBoundingClientRect().top);
    const header = await plain.locator("header").boundingBox();
    assert.ok(heading >= header.y + header.height, "Obscured heading at " + anchor);
  }
  await plain.goto(base + "/tool-wheel.html");
  assert.equal(await plain.locator("[data-wheel-panel]:visible").count(), 20);
  assert.ok(await plain.locator("#keep-options-open").isVisible());
  await plain.goto(base + "/quick-start.html");
  assert.ok(await plain.locator("#sidebar").isVisible());
  assert.ok(await plain.locator(".brand .pliant-mark").isVisible());
  await plain.locator("[data-zoom]").first().click();
  assert.ok(plain.url().endsWith("/screenshots/clay-after.png"));
  await plain.close();
  assert.deepEqual(errors, []);
  await writeFile(
    new URL("browser-report.json", evidence),
    JSON.stringify(
      {
        pages: report,
        search,
        mobileWidths: [390, 320],
        keyboard: ["skip", keys, "Escape", "focus return"],
        newInteractions: ['wheel keyboard/mouse/touch', 'lightbox pixels/Escape/focus/touch', 'reduced motion', 'previous/next navigation', 'all article image decoding'],
        errors,
      },
      null,
      2,
    ),
  );
  console.log(
    `PASS: ${routes.length} routes, axe WCAG A/AA, real Pagefind search, themes, keyboard and 390/320px layouts. Evidence ${fileURLToPath(evidence)}`,
  );
} finally {
  await browser?.close();
  server.close();
}
