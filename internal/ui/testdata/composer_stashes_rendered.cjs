// Inert host, actual skin and IndexedDB. Close Chromium and remove the source
// before checking restored File bytes in another process on the same profile.
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const assert = require("node:assert/strict");
const {chromium} = require(process.env.AGENTNET_PLAYWRIGHT);
const {server} = require("./composer_latency_rendered.cjs");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "stashes-"));
const profile = path.join(temp, "profile");
const errors = [];
let context, origin, page, field, list, trigger;
const button = name => list.getByRole("button", {name, exact:true});
const value = text => page.waitForFunction(text => shadowRootEl.querySelector("form[data-conv] textarea")?.value === text, text);
const noSend = async () => {
  assert.deepEqual(await page.evaluate(() => fixture.requests.map(r => r.path).filter(p =>
    /^\/api\/(send|dm\/send|dm\/agent\/ask|act|request\/followup|schedule\/[^?]+)($|\?)/.test(p))), []);
  assert.deepEqual(errors, []);
};
async function launch(touch) {
  context = await chromium.launchPersistentContext(profile, {headless:true, hasTouch:touch,
    executablePath:process.env.AGENTNET_CHROMIUM || "/usr/bin/chromium", reducedMotion:"reduce",
    viewport:{width:touch ? 390 : 1152,height:800}});
  await context.route("**/*", r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
  page = context.pages()[0];
  page.setDefaultTimeout(6000);
  page.on("pageerror", e => errors.push(e.message));
  await page.addInitScript(() => {
    const url = URL.createObjectURL, revoke = URL.revokeObjectURL;
    window.restored = [];
    window.fileURLs = new Set();
    URL.createObjectURL = file => {
      const result = url.call(URL, file);
      if (file instanceof File) { restored.push(file); fileURLs.add(result); }
      return result;
    };
    URL.revokeObjectURL = value => { fileURLs.delete(value); revoke.call(URL, value); };
  });
}
async function open(kind, args = {}) {
  if (await page.evaluate(() => !!window.fixture)) await noSend();
  await page.goto(origin + "/?" + new URLSearchParams({skin:"comic",kind,rows:10,stash:1,...args}));
  await page.waitForFunction(() => window.ready);
  await page.evaluate(k => k === "agent" ? openTarget("1".repeat(32), "message") : openTarget(fixture.thread.id, "conversation"), kind);
  field = page.locator("form[data-conv] textarea");
  trigger = page.getByRole("button",{name:"Stashed messages",exact:true});
  list = page.getByRole("dialog",{name:"Stashed messages"});
  if ("readonly" in args || "frozen" in args || "absent" in args) return;
  await field.waitFor();
}
async function holdStorage() {
  await page.evaluate(async () => {
      const db=await new Promise(resolve=>{const q=indexedDB.open("agentnet.stashes");q.onsuccess=()=>resolve(q.result);});
      const tx=db.transaction("entries","readwrite");
      window.releaseWrite=false;
      const hold=()=>{if(!window.releaseWrite)tx.objectStore("entries").count().onsuccess=hold;};
      hold(); tx.oncomplete=()=>db.close();
    });
}
async function stash(text) {
  await field.fill(text);
  await field.press("Control+s");
  await value("");
}
async function unseenDrafts(bytes) {
  const workspace = "cross-tab";
  const suffix = ".drafts." + workspace + ".draft.v1." + "c".repeat(64);
  const key = "agentnet.messenger" + suffix;
  // Same-page storage writes deliver no event here. This reproduces the gap
  // after another tab commits its record but before this Store sees it.
  async function finishWithNewerDraft(text, recordKey = key) {
    const record = await page.evaluate(({key,text}) => {
      const token = () => crypto.randomUUID().replaceAll("-", "");
      const record = JSON.stringify({text,__an_draft_revision:token(),__an_draft_write:token()});
      localStorage.setItem(key,record);
      window.releaseWrite = true;
      return record;
    }, {key:recordKey,text});
    await list.getByRole("alert").filter({hasText:"The draft changed."}).waitFor();
    assert.equal(await page.evaluate(k => localStorage.getItem(k), recordKey), record);
    await list.getByText("local photo",{exact:true}).waitFor();
    assert.equal(await button("Restore").count(),1);
    await noSend();
  }
  await open("dm",{workspace});
  await field.fill("local photo");
  await page.locator('form[data-conv] input[type=file]').setInputFiles({name:"local.png",mimeType:"image/png",buffer:bytes});
  await page.getByRole("list",{name:"Files to send"}).waitFor();
  await trigger.tap();
  await button("Stash current draft").waitFor();
  await holdStorage();
  await button("Stash current draft").tap();
  await list.getByText("Stashing…").waitFor({timeout:1100});
  await finishWithNewerDraft("other tab during save");
  assert.match(await list.getByRole("alert").innerText(),/Message stashed. Draft not cleared/);
  assert.equal(await field.inputValue(),"local photo");
  assert.equal(await page.evaluate(() => fileURLs.size),1);

  await open("dm",{workspace});
  await value("other tab during save");
  await field.fill("");
  await trigger.tap();
  await list.getByText("local.png").waitFor();
  await holdStorage();
  await button("Restore").tap();
  await list.getByText("Restoring…").waitFor({timeout:1100});
  await finishWithNewerDraft("other tab during restore");
  assert.equal(await field.inputValue(),"");
  assert.equal(await page.evaluate(() => fileURLs.size),0);

  await open("dm",{workspace});
  await value("other tab during restore");
  await field.fill("");
  await trigger.tap();
  await list.getByText("local.png").waitFor();
  for (const method of ["getItem","setItem"]) {
    await page.evaluate(({key,method}) => {
      const original = Storage.prototype[method];
      Storage.prototype[method] = function(k,...args) {
        if (k === key) throw new DOMException("refused","QuotaExceededError");
        return original.call(this,k,...args);
      };
      window.allowStorage = () => { Storage.prototype[method] = original; };
    }, {key,method});
    await button("Restore").tap();
    await list.getByRole("alert").filter({hasText:method === "getItem" ? "Storage unavailable" : "could not be saved"}).waitFor();
    await page.evaluate(() => allowStorage());
    assert.equal(await field.inputValue(),"");
    assert.equal(await page.evaluate(() => fileURLs.size),0);
  }
  await button("Restore").tap();
  await value("local photo");
  assert.equal(await page.evaluate(() => fileURLs.size),1);
  await noSend();

  // Office shares the stash but has no draft yet. Even an unseen erase
  // must win. Once loaded, that same empty revision permits restoration.
  await open("dm",{workspace,skin:"office"});
  await trigger.tap(); await list.getByText("local.png").waitFor();
  await holdStorage();
  await button("Restore").tap();
  await list.getByText("Restoring…").waitFor({timeout:1100});
  await finishWithNewerDraft("", "office" + suffix);
  await open("dm",{workspace,skin:"office"});
  await trigger.tap(); await button("Restore").tap();
  await value("local photo");
  await noSend();
}
async function blockedRestore() {
  await button("Restore").last().tap();
  await list.getByRole("alert").filter({hasText:/recipients changed or are unavailable/}).waitFor();
  assert.equal(await field.inputValue(), "");
  assert.equal(await page.getByRole("list", {name:"Files to send"}).count(),0);
  assert.equal(await button("Delete").last().isEnabled(), true);
}
async function empty() {
  await trigger.tap();
  await list.getByText("No stashed messages here.").waitFor();
  assert.equal(await button("Restore").count(),0);
  await button("Close").tap();
}

(async () => {
  try {
    await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
    origin = "http://127.0.0.1:" + server.address().port;
    await launch(false);
    await open("dm",{seed:1,collision:1});
    const seed = await page.evaluate(() => fixture.seed);
    const visible = "@Pi @Vitalii hold this";
    await value(visible);
    const source = path.join(temp,"photo.png");
    const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4//8/AwAI/AL+KDvwuAAAAABJRU5ErkJggg==","base64");
    fs.writeFileSync(source,bytes);
    await page.locator('form[data-conv] input[type=file]').setInputFiles(source);
    await page.getByRole("list",{name:"Files to send"}).waitFor();
    await field.press("Control+s");
    await value("");
    assert.equal(await page.getByRole("list",{name:"Files to send"}).count(),0);
    await stash("second");
    await field.press("Control+s");
    await list.getByText("second").waitFor();
    assert.equal(await button("Restore").count(),2);
    await page.screenshot({path:path.join(process.env.AGENTNET_SCREENSHOTS,"stashes-desktop.png")});
    await noSend();
    await context.close();
    fs.unlinkSync(source);

    await launch(true);
    for (const params of [{device:1},{owner:1},{realm:"other"},{workspace:"other"}]) {
      await open("dm",params); await empty();
    }
    // Same owner sees the file but cannot restore a changed or missing
    // recipient, or mistake another sender's logical ID for the stored parent.
    for (const params of [{peer:1},{hostkey:"changed"},{agentChanged:1},{unavailable:1},{incomingOnly:1}]) {
      await open("dm",params);
      await trigger.tap(); await list.getByText("photo.png").waitFor();
      await blockedRestore();
    }
    // An absent peer must fail the chat open. The owner can still delete
    // the saved file without an editor or any way to restore to that chat.
    await open("dm",{absent:1});
    await page.getByText(/Couldn’t open this conversation/).waitFor();
    assert.equal(await field.count(),0);
    await trigger.tap(); await list.getByText("photo.png").waitFor();
    assert.equal(await button("Restore").last().isDisabled(),true);
    assert.equal(await button("Delete").last().isEnabled(),true);
    await open("dm",{frozen:1});
    await trigger.tap(); await list.getByText("photo.png").waitFor();
    assert.equal(await button("Restore").last().isDisabled(),true);
    assert.equal(await button("Delete").last().isEnabled(),true);
    await open("dm",{readonly:1});
    await page.getByText("Drafts are read-only in this window",{exact:true}).first().waitFor();
    assert.equal(await trigger.count(),0);
    await open("dm",{platform:"android",linked:1,helper:1,browserDM:1});
    await field.fill("occupied");
    await trigger.tap();
    await list.getByText("second").waitFor();
    assert.equal(await button("Restore").first().isDisabled(),true);
    await page.screenshot({path:path.join(process.env.AGENTNET_SCREENSHOTS,"stashes-touch.png")});
    await button("Stash current draft first").tap();
    await value("");
    await list.getByText("occupied").waitFor();
    assert.equal(await button("Restore").count(),3);
    await button("Restore").last().tap();
    await value(visible);
    const restored = await page.evaluate(async () => {
      const f=window.restored.at(-1), d=JSON.parse(localStorage.getItem("agentnet.messenger.drafts.default.draft.v1."+"c".repeat(64)));
      return {name:f.name, type:f.type, bytes:[...new Uint8Array(await f.arrayBuffer())], draft:d};
    });
    assert.deepEqual(restored.bytes,[...bytes]);
    assert.equal(restored.name,"photo.png"); assert.equal(restored.type,"image/png");
    for (const [key,v] of Object.entries(seed)) assert.deepEqual(restored.draft[key],v,key);
    await page.locator("form").getByText("Retained",{exact:true}).waitFor();
    await trigger.tap(); await list.getByText("occupied").waitFor();
    await button("Delete").last().tap(); await button("Cancel").tap();
    assert.equal(await button("Restore").count(),3);
    await button("Delete").last().tap(); await button("Confirm delete").tap();
    await list.getByText("photo.png").waitFor({state:"hidden"});
    await value(visible);
    await noSend();

    // A different skin uses the same stash codec, with its own ordinary draft.
    await open("dm",{skin:"office",platform:"browser"});
    await trigger.tap(); await list.getByText("occupied").waitFor();
    assert.equal(await button("Restore").count(),2);
    await holdStorage();
    await button("Restore").last().tap();
    await list.getByText("Restoring…").waitFor({timeout:1100});
    await page.evaluate(() => { fixture.host.workspace.handle="other-mount"; window.releaseWrite=true; });
    await list.waitFor({state:"hidden"});
    assert.equal(await field.inputValue(),"");
    await noSend();
    await open("dm",{skin:"office",platform:"browser"});
    // Hold a real overlapping IDB transaction and prove the input stays live.
    await holdStorage();
    await field.fill("held");
    await field.press("Control+s"); await field.press("Control+s");
    await page.getByText("Stashing…",{exact:true}).waitFor({timeout:1100});
    assert.equal(await field.inputValue(),"held");
    await field.fill("newer");
    await page.evaluate(()=>{window.releaseWrite=true;});
    await page.getByText("Stashing…",{exact:true}).waitFor({state:"hidden"});
    assert.equal(await field.inputValue(),"newer");
    await trigger.tap(); await list.getByText("held",{exact:true}).waitFor();
    assert.equal(await button("Restore").count(),3);
    await button("Close").tap();
    await page.evaluate(() => {
      const add=IDBObjectStore.prototype.add;
      IDBObjectStore.prototype.add=function(...args){
        const result=add.apply(this,args);
        if(this.name==="files")this.transaction.abort();
        return result;
      };
    });
    await field.press("Control+s");
    await page.getByText("Stash storage unavailable.",{exact:true}).first().waitFor();
    assert.equal(await field.inputValue(),"newer");
    await trigger.tap(); await list.getByText("held",{exact:true}).waitFor();
    assert.equal(await button("Restore").count(),3);
    await noSend();

    await open("topic",{skin:"comic",conflict:1});
    await empty();
    await stash("group main");
    await open("topic",{skin:"comic",joined:1});
    await trigger.tap(); await list.getByText("group main").waitFor();
    await blockedRestore();
    await button("Delete").tap(); await button("Confirm delete").tap();
    await list.getByText("No stashed messages here.").waitFor();
    await open("topic",{skin:"comic"});
    await empty(); await stash("new group main");
    await page.getByRole("button",{name:/Topic 1/}).first().tap();
    await page.locator("[data-mid]").filter({hasText:"Retained message 9"}).first().waitFor();
    await empty(); await stash("topic stash");
    await trigger.tap(); await list.getByText("topic stash").waitFor();
    assert.equal(await button("Restore").count(),1);
    await button("Restore").tap(); await value("topic stash"); await noSend();
    await open("agent",{skin:"office"});
    await empty(); await stash("agent thread");
    await trigger.tap(); await list.getByText("agent thread").waitFor();
    await button("Restore").tap(); await value("agent thread"); await noSend();
    await unseenDrafts(bytes);
    const device = {workspace:"plain-device",platform:"android",plainDevice:1};
    await open("agent",device);
    await page.locator('form[data-conv] input[type=file]').setInputFiles({name:"device.png",mimeType:"image/png",buffer:bytes});
    await page.getByRole("list",{name:"Files to send"}).waitFor();
    await stash("plain device draft");
    for (const change of [{devicePin:"changed"},{peerPin:"changed"}]) {
      await open("agent",{...device,...change});
      await trigger.tap(); await list.getByText("device.png").waitFor();
      await blockedRestore();
    }
    await open("agent",device);
    await trigger.tap(); await button("Restore").tap();
    await value("plain device draft");
    await page.getByRole("list",{name:"Files to send"}).getByText("device.png").waitFor();
    // A restored draft does not make a legacy device thread writable.
    await page.locator('form[data-conv] button[type=submit]').tap();
    await page.getByText(/Old device conversations are read only now/).first().waitFor();
    assert.equal(await field.inputValue(),"plain device draft");
    assert(await page.getByRole("list",{name:"Files to send"}).getByText("device.png").isVisible());
    await noSend();
    console.log("Restart, file bytes, quote, targets, keyboard, touch, unseen draft revisions, storage failures, held/aborted writes, read-only, device pins, identity and chat scopes passed. No sends.");
  } catch (error) {
    console.error(errors, await page?.evaluate(()=>window.shadowRootEl?.textContent?.slice(-700)).catch(()=>null));
    throw error;
  } finally {
    await context?.close(); server.close(); fs.rmSync(temp,{recursive:true,force:true});
  }
})().catch(error => { console.error(error); process.exitCode=1; });
