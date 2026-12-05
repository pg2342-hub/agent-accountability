// Checks for agent-accountability (see its PRODUCT.md, "Done means"):
// every page at 1440x900 and 390x844 without sideways scroll or console errors, and the guided tour
// completed start to finish like a visitor would. Screenshots go to the folder given as the second arg.
// Usage: node aa-check.mjs http://localhost:5173 /path/to/shots (run from a folder with playwright installed, e.g. ~/tools/pw)
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const base = process.argv[2] ?? "http://localhost:5173";
const shots = process.argv[3] ?? "/tmp/aa-shots";
mkdirSync(shots, { recursive: true });
const sizes = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone", width: 390, height: 844 },
];
const pages = ["#/", "#/build", "#/import"];
const failures = [];
const browser = await chromium.launch();

async function open(size, theme = "light") {
  const ctx = await browser.newContext({ viewport: { width: size.width, height: size.height }, colorScheme: theme });
  const page = await ctx.newPage();
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  return { ctx, page, errors };
}
async function noSideScroll(page, label) {
  const [sw, w] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  if (sw > w) failures.push(`${label}: page is ${sw}px wide in a ${w}px window`);
}

for (const size of sizes) {
  for (const p of pages) {
    const { ctx, page, errors } = await open(size);
    await page.goto(`${base}/${p}`);
    await page.waitForTimeout(600);
    await noSideScroll(page, `${size.name} ${p}`);
    if (errors.length) failures.push(`${size.name} ${p}: console errors: ${errors.join(" / ")}`);
    await page.screenshot({ path: `${shots}/${size.name}-${p.replace(/[#/]/g, "") || "home"}.png` });
    await ctx.close();
  }
}

// The tour, as a visitor: read, pause, message the agent, resume, hand over, approve everything.
for (const size of sizes) {
  for (const theme of size.name === "desktop" ? ["light", "dark"] : ["light"]) {
    const { ctx, page, errors } = await open(size, theme);
    const label = `${size.name} ${theme} tour`;
    const card = page.locator(".tour__card h2");
    const step = async (title, act, timeout = 20000) => {
      await card.filter({ hasText: title }).waitFor({ timeout });
      if (act) await act();
    };
    const next = () => page.locator(".tour__card").getByRole("button", { name: "Next" }).click({ timeout: 20000 });
    try {
      await page.goto(`${base}/#/tour`);
      await step("Run a week of bill payments", () => page.getByRole("button", { name: "Start the run" }).click());
      await step("Looks like any agent", next);
      await step("Someone knows what the agent", async () => {
        await page.locator('[data-tour="note"]').waitFor({ timeout: 15000 });
        await page.waitForTimeout(500);
        await page.screenshot({ path: `${shots}/${size.name}-${theme}-tour-note.png` });
        await next();
      });
      await step("Stop it first", () => page.locator('[data-tour="pause"]').click());
      await step("Message the agent", async () => {
        const v = await page.locator(".inputrow input").inputValue();
        if (!/^hold B0708/.test(v)) failures.push(`${label}: composer not prefilled (${v})`);
        await page.locator(".inputrow").getByRole("button", { name: "Send" }).click();
      });
      await step("It lands between steps", () => page.locator('[data-tour="resume"]').click());
      await step("Credited to you", async () => {
        await page.waitForTimeout(500);
        await page.screenshot({ path: `${shots}/${size.name}-${theme}-tour-credit.png` });
        await next();
      });
      await step("Hand it over", () => page.locator(".popover").getByRole("button", { name: "Hand over control" }).click());
      await step("Watch the forecast move", async () => {
        await next();
      });
      await step("Money waits for an approver", async () => {
        for (let i = 0; i < 75; i++) {
          if (await card.filter({ hasText: "The record" }).count()) break;
          const approve = page.locator(".ap-pending .btn.primary").first();
          if (await approve.count()) await approve.click();
          await page.waitForTimeout(800);
        }
      });
      await step("The record", async () => {
        await page.waitForTimeout(500);
        await page.screenshot({ path: `${shots}/${size.name}-${theme}-tour-record.png` });
        await next();
      });
      await step("Now try it on your own work");
      await noSideScroll(page, label);
      const done = await page.locator(".item.done").count();
      if (!done) failures.push(`${label}: the run did not finish`);
    } catch (e) {
      failures.push(`${label}: stopped at "${await card.textContent().catch(() => "?")}": ${String(e).split("\n")[0]}`);
      await page.screenshot({ path: `${shots}/${size.name}-${theme}-tour-FAILED.png` });
    }
    if (errors.length) failures.push(`${label}: console errors: ${errors.join(" / ")}`);
    await ctx.close();
  }
}

await browser.close();
if (failures.length) {
  console.log("FAILED\n- " + failures.join("\n- "));
  process.exit(1);
}
console.log(`ok: ${pages.length * sizes.length} page checks and ${3} tour runs passed; screenshots in ${shots}`);
