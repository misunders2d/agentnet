const assert = require("node:assert/strict");
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT || "playwright-core");

async function main() {
  const [url, conv, dupConv] = process.argv.slice(2);
  const browser = await chromium.launch({ headless: true, executablePath: process.env.AGENTNET_CHROMIUM || "/usr/bin/chromium" });
  try {
    for (const skin of ["comic", "office"]) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
      await context.addInitScript((s) => { try { localStorage.setItem("agentnet.skin", s); } catch (_) {} }, skin);
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(url, { waitUntil: "networkidle" });
      await page.locator('[data-part="chat-row"]', { hasText: "My agents" }).first().click();
      const field = page.locator(`[data-part="composer"][data-conv="${conv}"] textarea`);
      await field.waitFor({ state: "visible", timeout: 10000 });
      // Wait for agent catalog names ("Your Pi · Linux laptop") to finish loading in the shadow root.
      await page.locator('[data-part="composer"] button[aria-label="Mention someone"]').click();
      await page.locator('[role="listbox"] [role="option"]', { hasText: "Your Pi · Linux laptop" }).first().waitFor({ state: "visible", timeout: 5000 });
      await field.press("Escape");

      // 1. Plain-text @<known agent> in 1-member My agents shows visible warning + 1-tap Ask agent button.
      await field.click();
      await field.fill("@Your Pi · Linux laptop morning! what's the weather today?");
      await field.evaluate((el) => { el.setSelectionRange(el.value.length, el.value.length); });
      const warn = page.locator("[data-plain-agent-warning]");
      await warn.waitFor({ state: "visible", timeout: 5000 });
      const warnText = (await warn.textContent()) || "";
      assert.match(warnText, /@Your Pi · Linux laptop.*is plain text/i, skin + " warning names plain-text agent");
      assert.match(warnText, /no agent will reply/i, skin + " warning explains no agent will reply");

      // 2. Clicking "Ask agent" converts plain text into an active agent target immediately.
      await warn.locator('button:has-text("Ask agent")').click();
      await warn.waitFor({ state: "hidden", timeout: 5000 });
      await page.locator('[data-part="composer"] span:text-is("Asking Your Pi · Linux laptop")').waitFor({ state: "visible", timeout: 5000 });

      // 3. Simulated Android IME compositionstart -> transient tail mutation -> compositionend restoring text keeps the mention.
      await field.evaluate((el) => {
        const setVal = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
        el.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "laptop" }));
        setVal.call(el, "@Your Pi · Linux lapto morning! what's the weather today?");
        el.setSelectionRange(22, 22);
        el.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true, data: "lapto" }));
        setVal.call(el, "@Your Pi · Linux laptop morning! what's the weather today?");
        el.setSelectionRange(23, 23);
        el.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true, data: "laptop" }));
        el.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "laptop" }));
      });
      await page.locator('[data-part="composer"] span:text-is("Asking Your Pi · Linux laptop")').waitFor({ state: "visible", timeout: 5000 });
      assert.equal(await warn.count(), 0, skin + " warning stays hidden when IME composition preserves mention");

      // 4. Genuine edit breaking the mention shows visible dropped-mention status when '@' remains.
      await field.evaluate((el) => {
        const setVal = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
        setVal.call(el, "@Your Pi · Linux lapto morning!");
        el.setSelectionRange(22, 22);
        el.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: false }));
      });
      await page.locator('[data-part="composer"] [role="status"]:has-text("no longer tagged")').waitFor({ state: "visible", timeout: 5000 });

      // 5. Duplicate visible agent names show "Choose agent" and open the picker instead of guessing a PID.
      await page.goto(url, { waitUntil: "networkidle" });
      await page.locator('[data-part="chat-row"]', { hasText: "Dup agents" }).first().click();
      const dupField = page.locator(`[data-part="composer"][data-conv="${dupConv}"] textarea`);
      await dupField.waitFor({ state: "visible", timeout: 10000 });
      await page.locator('[data-part="composer"] button[aria-label="Mention someone"]').click();
      await page.locator('[role="listbox"] [role="option"]', { hasText: "Your Pi · Linux laptop" }).first().waitFor({ state: "visible", timeout: 5000 });
      await dupField.press("Escape");
      await dupField.click();
      await dupField.fill("@Your Pi · Linux laptop ping");
      const choose = page.locator('[data-plain-agent-warning] button:has-text("Choose agent")');
      await choose.waitFor({ state: "visible", timeout: 5000 });
      await choose.click();
      await page.locator('[role="listbox"] [role="option"]').first().waitFor({ state: "visible", timeout: 5000 });
      assert.equal(await page.locator('[data-part="composer"] span:has-text("Asking")').count(), 0, skin + " Choose agent must not guess a PID");
      assert.deepEqual(errors, [], skin + " zero page errors");
      await context.close();
    }
    console.log("mention guard rendered PASS");
  } finally {
    await browser.close();
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
