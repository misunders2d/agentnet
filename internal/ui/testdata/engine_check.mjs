// The browser device's engine for engine_test.go: runs static/engine.mjs in
// node against a real test Hub (trusted by its own certificate through
// NODE_EXTRA_CA_CERTS), with an in-memory store, answering one JSON request
// per line on stdin with one JSON line on stdout.
import { Engine, HubError, memoryStore, probeStore, sameOrigin, autoNameTries, inviteDays } from "../static/engine.mjs";
import * as wire from "../static/wire.mjs";
import { createHash, randomBytes } from "node:crypto";
import { createInterface } from "node:readline";

// Optional Apple WebKit simulation (bugs 312279 + 262499): drop X25519 keys in
// IDB and emit distinct valid Ed25519 signatures on every call.
const edP = (1n << 255n) - 19n, edL = (1n << 252n) + 27742317777372353535851937790883648493n;
const edMod = (a, m = edP) => ((a % m) + m) % m;
const edPow = (a, e, m = edP) => { let r = 1n; for (a = edMod(a, m); e > 0n; e >>= 1n, a = edMod(a * a, m)) if (e & 1n) r = edMod(r * a, m); return r; };
const edD = edMod(-121665n * edPow(121666n, edP - 2n)), edGy = edMod(4n * edPow(5n, edP - 2n));
const edGx = 15112221349535400772501151409588531511454012693041857206046113283949847762202n;
const edAdd = ([X1, Y1, Z1, T1], [X2, Y2, Z2, T2]) => {
  const A = edMod((Y1 - X1) * (Y2 - X2)), B = edMod((Y1 + X1) * (Y2 + X2)), C = edMod(2n * edD * T1 * T2), E = edMod(2n * Z1 * Z2);
  const F = edMod(B - A), G = edMod(E - C), H = edMod(E + C), I = edMod(B + A);
  return [edMod(F * G), edMod(H * I), edMod(G * H), edMod(F * I)];
};
const edMul = (k, Q = [edGx, edGy, 1n, edMod(edGx * edGy)]) => { let R = [0n, 1n, 1n, 0n]; for (; k > 0n; k >>= 1n, Q = edAdd(Q, Q)) if (k & 1n) R = edAdd(R, Q); return R; };
const edLE = (b) => b.reduceRight((a, x) => (a << 8n) | BigInt(x), 0n);
const edEncInt = (n) => Uint8Array.from({ length: 32 }, (_, i) => Number((n >> BigInt(i * 8)) & 255n));
const edEncPt = ([X, Y, Z]) => { const zi = edPow(Z, edP - 2n), x = edMod(X * zi), y = edMod(Y * zi), b = edEncInt(y); b[31] |= Number((x & 1n) << 7n); return b; };
const edSha512 = (...ps) => { const h = createHash("sha512"); for (const p of ps) h.update(p); return new Uint8Array(h.digest()); };
function randEd25519(seed, pub, msg) {
  const h = edSha512(seed); h[0] &= 248; h[31] &= 127; h[31] |= 64;
  const a = edLE(h.subarray(0, 32)), r = edMod(edLE(edSha512(h.subarray(32), randomBytes(32), msg)), edL), R = edEncPt(edMul(r));
  const k = edMod(edLE(edSha512(R, pub, msg)), edL), S = edEncInt(edMod(r + k * a, edL));
  return Uint8Array.from([...R, ...S]);
}
let appleEd25519 = false, dropJoinReplyOnce = false;
const edSeeds = new WeakMap(), wrappedEdSeeds = new Map();
const origGen = crypto.subtle.generateKey, origWrap = crypto.subtle.wrapKey, origUnwrap = crypto.subtle.unwrapKey, origSign = crypto.subtle.sign;
crypto.subtle.generateKey = async function (alg, extractable, usages) {
  if (appleEd25519 && (alg === "Ed25519" || alg?.name === "Ed25519")) {
    const tmp = await origGen.call(this, alg, true, usages);
    const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", tmp.privateKey));
    const info = { seed: pkcs8.slice(-32), pub: new Uint8Array(await crypto.subtle.exportKey("raw", tmp.publicKey)) };
    if (extractable) { edSeeds.set(tmp.privateKey, info); return tmp; }
    const priv = await crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, false, ["sign"]);
    edSeeds.set(priv, info);
    return { privateKey: priv, publicKey: tmp.publicKey };
  }
  return origGen.call(this, alg, extractable, usages);
};
crypto.subtle.wrapKey = async function (fmt, key, ...rest) {
  const ct = await origWrap.call(this, fmt, key, ...rest);
  if (edSeeds.has(key)) wrappedEdSeeds.set(Buffer.from(ct).toString("hex"), edSeeds.get(key));
  return ct;
};
crypto.subtle.unwrapKey = async function (fmt, ct, ...rest) {
  const key = await origUnwrap.call(this, fmt, ct, ...rest);
  const info = wrappedEdSeeds.get(Buffer.from(ct).toString("hex"));
  if (info) edSeeds.set(key, info);
  return key;
};
crypto.subtle.sign = async function (alg, key, data) {
  const name = typeof alg === "string" ? alg : alg?.name;
  if (appleEd25519 && name === "Ed25519" && edSeeds.has(key)) {
    const { seed, pub } = edSeeds.get(key);
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(ArrayBuffer.isView(data) ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data);
    return randEd25519(seed, pub, bytes).buffer;
  }
  return origSign.call(this, alg, key, data);
};
const keysInVal = (v) => v instanceof CryptoKey ? [v] : v && typeof v === "object" && !ArrayBuffer.isView(v) ? Object.values(v).flatMap(keysInVal) : [];
function dropX25519Store(st) {
  const read = (v) => keysInVal(v).some((k) => k.algorithm.name === "X25519") ? null : v;
  const out = { ...st };
  for (const m of ["get", "getMany", "all", "after", "prefix"]) out[m] = async (...a) => { const v = await st[m](...a); return Array.isArray(v) ? v.map(read) : read(v); };
  return out;
}

// stats counts what a catch-up costs (backlog_test.go): requests by method
// and path shape, store reads and writes, and page changes. latency delays
// every request as a phone's network does; writeDelay every store write as
// a phone's strict IndexedDB commit does.
const stats = { req: {}, reads: 0, rows: 0, scans: {}, writes: 0, changed: 0, renders: 0, pushed: 0, admitInner: 0, inboxWrites: 0, acking: 0, acksAtOnce: 0, ackIDs: 0, maxAckIDs: 0 };
const scanned = (s, v) => { stats.reads++; stats.rows += v.length; stats.scans[s] = (stats.scans[s] || 0) + v.length; return v; };
let latency = 0, writeDelay = 0;
let conflictSend = "", sendConflicts = 0;
let dropAcks = false;
let ackGate = null; // holdAcks: receipts wait here until released
let legacyAcks = false;
// page stands in for an open skin: on a change it reads the overview and
// the open DM again, one read at a time (a change meanwhile reads again
// once), as the Classic skin's refetch does.
let pageConv = "", pageBusy = false, pageAgain = false;
async function pageRefetch() {
  if (pageBusy) { pageAgain = true; return; }
  pageBusy = true;
  try {
    do { pageAgain = false; stats.renders++; await engine.api("/api/overview"); await engine.api("/api/dm?id=" + pageConv); } while (pageAgain);
  } catch (e) { /* the next change reads again */ } finally { pageBusy = false; }
}
const onChange = () => { stats.changed++; if (pageConv) pageRefetch(); };
// Count stream deliveries and attempts that reach ordinary admission.
const counting = (e) => {
  const dispatch = e.dispatch.bind(e);
  e.dispatch = (event, data) => {
    if (event === "message") stats.pushed++;
    return dispatch(event, data);
  };
  const admitInner = e.admitInner.bind(e);
  e.admitInner = (...args) => {
    stats.admitInner++;
    return admitInner(...args);
  };
  e.listen(onChange);
  return e;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const counted = (st) => ({ ...st,
  all: async (s) => scanned(s, await st.all(s)),
  after: async (s, k, n) => scanned(s, await st.after(s, k, n)),
  prefix: async (s, p) => scanned(s, await st.prefix(s, p)),
  async write(ops, checks) {
    stats.writes++; if (writeDelay) await sleep(writeDelay);
    if (conflictSend && ops.some(o => o.s === "outbox" && o.v?.conv === conflictSend && o.v.sub === "event")) {
      const key = "room-memberships/" + conflictSend;
      if (!checks?.some(c => c.s === "kv" && c.k === key && c.v === undefined)) throw Error("Fixture expected absent room ledger check.");
      conflictSend = ""; sendConflicts++;
      // A concurrent empty ledger snapshot changes storage, not authority.
      // The real checked write must abort before any send is committed.
      await st.write([{s:"kv", k:key, v:[]}]);
    }
    await st.write(ops, checks);
    stats.inboxWrites += ops.filter(o => o.s === "inbox" && o.v !== undefined).length;
  } });
const raw = memoryStore(); // the test's own reads (count) are not counted
let store = counted(raw);
let engine = null;
let offline = false, dropPosts = false, receiptReads = 0;
let firstStreamGate=null;const streamRuns=[];
const realFetch = globalThis.fetch.bind(globalThis);
const activeFetches=new Map(),recentFetches=[];
// A network that can be switched off, as a phone on a train, or that
// loses only the messages posted.
const fetchNet = async (url, opts) => {
  const path=(opts?.method||"GET")+" "+new URL(url).pathname.replace(/[0-9a-f]{32,}/g,":id");
  activeFetches.set(path,(activeFetches.get(path)||0)+1);
  let status="network_error";
  let streamRun=null;
  if(new URL(url).pathname==="/v1/stream"){
    streamRun={session:engine.session,waitingLink:!!engine.waitingLink,membersHeader:null};streamRuns.push(streamRun);
    if(firstStreamGate&&streamRuns.length===1)await firstStreamGate.promise;
  }
  try {
    if(offline||(dropPosts&&opts?.method==="POST"&&url.endsWith("/v1/messages")))throw new TypeError("fetch failed");
    const response=await realFetch(url,opts);status=response.status;if(streamRun)streamRun.membersHeader=response.headers.get("Agentnet-Members");return response;
  } finally {
    const n=activeFetches.get(path)-1;if(n)activeFetches.set(path,n);else activeFetches.delete(path);
    recentFetches.push({path,status});if(recentFetches.length>16)recentFetches.shift();
  }
};
// notifyCalls stands in for the relay's notification API (NOTIFY.md §3)
// until the Hub has it: the relay then lists notify1, and every call to it
// is recorded with its signature headers present.
let notifyCalls = null;
const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { "Content-Type": "application/json" } });
// forged stands in for a server that lies: for a person id, a different
// (validly signed) record at a step already pinned, served as that
// person's chain and in its device's profile. An honest Hub never does.
const forged = new Map(); // person id -> { record, address }
let staleTime = false, failPublish = false;
async function fetchImpl(url, opts = {}) {
  const u = new URL(url);
  if (failPublish && (opts.method || "GET") === "PUT" && u.pathname === "/v1/person") return new Response(JSON.stringify({ error: "storage error" }), { status: 500 });
  if (staleTime && (opts.method || "GET") === "PUT" && u.pathname === "/v1/person") { // signed on a clock 10 min off (MEL-885)
    const clock = Date.now; let signed;
    try { Date.now = () => clock() - 600_000; signed = await wire.signRequest(engine.keys, engine.address, "PUT", u.pathname + u.search, opts.body); }
    finally { Date.now = clock; }
    opts = { ...opts, headers: { ...opts.headers, ...signed } };
  }
  const shape = (opts.method || "GET") + " " + u.pathname.replace(/[0-9a-f]{32,}/g, ":id");
  stats.req[shape] = (stats.req[shape] || 0) + 1;
  if (shape.endsWith("/ack") && shape.startsWith("POST /v1/messages/")) { // receipts sent at once, at most
    const body = JSON.parse(typeof opts.body === "string" ? opts.body : new TextDecoder().decode(opts.body));
    const ids = 1 + (body.also?.length || 0);
    stats.ackIDs += ids;
    stats.maxAckIDs = Math.max(stats.maxAckIDs, ids);
    stats.acksAtOnce = Math.max(stats.acksAtOnce, ++stats.acking);
    try { if (dropAcks) throw Error("Synthetic ACK lost before reaching relay"); if (ackGate) await ackGate.held; if (latency) await sleep(latency); return await fetchNet(url, opts); } finally { stats.acking--; }
  }
  if (latency) await sleep(latency);
  if (legacyAcks && shape === "GET /v1/version") {
    const response = await fetchNet(url, opts);
    if (!response.ok) return response;
    const version = await response.json();
    return json({ ...version, features: version.features.filter(f => f !== "ack-page1") });
  }
  if ((opts.method || "GET") === "GET" && u.pathname.startsWith("/v1/messages/")) receiptReads++;
  for (const [person, f] of forged) {
    if (u.pathname === "/v1/persons/" + person + "/chain") return json({ records: [JSON.parse(f.record)], more: false });
    if (u.pathname === "/v1/agents/" + f.address + "/profile") {
      const real = await (await fetchNet(url, opts)).json();
      return json({ ...real, person: JSON.parse(f.record) });
    }
  }
  if (notifyCalls && u.pathname.startsWith("/v1/notify")) {
    notifyCalls.push({ method: opts.method || "GET", path: u.pathname, body: opts.body ? JSON.parse(opts.body) : null,
      signed: !!(opts.headers && opts.headers["X-Agentnet-Agent"]) });
  }
  if (dropJoinReplyOnce && (opts.method || "GET") === "POST" && (u.pathname === "/v1/join" || u.pathname === "/v1/google/join")) {
    dropJoinReplyOnce = false;
    await fetchNet(url, opts); // delivered to the Hub, reply lost to the browser
    throw new TypeError("fetch failed");
  }
  return fetchNet(url, opts);
}
// A browser's push service, as the page's adapter gives it to the engine:
// a subscription of the right shape (an FCM endpoint, a P-256 key, 16
// bytes of auth). Nothing is ever pushed to it in the tests.
const b64url = (b) => Buffer.from(b).toString("base64url");
const fakePush = { supported: () => true, subscribed: 0,
  async subscribe(key) {
    this.subscribed++;
    this.key = key;
    if (!this.sub) {
      const kp = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
      this.sub = { endpoint: "https://fcm.googleapis.com/fcm/send/agentnet-test-" + wire.newID(),
        p256dh: b64url(new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey))), auth: b64url(crypto.getRandomValues(new Uint8Array(16))) };
    }
    return this.sub;
  },
  async current(key) { return this.subscribe(key); } };

async function handle(req) {
  switch (req.op) {
  case "init":
    legacyAcks = !!req.legacyAcks;
    if (req.notify) notifyCalls = [];
    if (req.appleWebKit) { appleEd25519 = true; store = counted(dropX25519Store(raw)); }
    engine = counting(new Engine({ store, base: req.base, fetch: fetchImpl, push: fakePush }));
    await engine.load();
    await probeStore(store);
    return { joined: engine.joined };
  case "dropJoinReplyOnce":
    dropJoinReplyOnce = true; return {};
  case "join":
    return { address: await engine.join(req.code, req.name) };
  case "mel736OneProbes": {
    const mem=memoryStore(),e=new Engine({store:mem,base:"https://fixture.invalid",fetch:()=>{throw Error("unexpected network")}}),keys=await wire.newKeys();
    e.keys=keys;e.address="peer/browser";e.fp=await wire.fingerprint(await wire.publicEntry(keys,e.address));
    const mine=await wire.newRoster(keys,e.address,"Peer");e.me=await e.personRecord([mine],"self",null);
    await mem.write([{s:"kv",k:"person",v:e.me}]);
    const rosters=await Promise.all(req.rosters.map(wire.parseRoster));for(const r of rosters)await wire.verifyFirst(r);
    const ps=await Promise.all(rosters.map(r=>e.personRecord([r],"pinned",null))),[old,next,third]=ps;
    const save=async p=>mem.write([{s:"persons",k:p.person,v:p}]);await save(old);await save(next);
    const leave=async p=>{for(const d of p.devices)await mem.write([{s:"kv",k:"revoked-device/"+d.address+"/"+d.fingerprint,v:{address:d.address,fingerprint:d.fingerprint}}]);await mem.write([{s:"kv",k:"continuity-head/"+p.person,v:{person:p.person,hash:p.hash}}]);};
    let checks=0;const assert=(ok,why)=>{if(!ok)throw Error("MEL736: "+why);checks++;};
    assert((await e.logicalPersons()).get(old.person)===old.person,"live aliases");
    await leave(old);assert((await e.logicalPersons()).get(old.person)===next.person,"Bohdan split remains");
    const roots=[];for(const p of [old,next]){const r=await wire.newRoot(keys,{person:e.me.person,roster:e.me.hash,address:e.address,fingerprint:e.fp},{person:p.person,roster:p.hash}),id=await wire.rootID(r);roots.push({id,root:wire.rootJSON(r),peer:p.person,created:r.created,creator:e.address});await mem.write([{s:"convs",k:id,v:roots.at(-1)}]);}
    const original=wire.newID(),lid=wire.newID(),other=wire.newID();await mem.write([{s:"inbox",k:original,v:{id:original,lid,conv:roots[0].id,kind:"message",body:"old history",at:1,read:true,fp:old.fingerprint}},{s:"inbox",k:other,v:{id:other,lid:other,conv:roots[1].id,kind:"message",body:"new history",at:2,read:false,fp:next.fingerprint}}]);
    assert((await e.continuityDMs(roots[0].id)).length===2,"DM union");assert(await e.currentDM(roots[0].id)===roots[1].id,"current root routing");
    assert(await e.logicalReply(roots[1].id,lid,true,"Conversation",true)===lid,"cross-root reply");
    let strict=false;try{await e.logicalReply(roots[1].id,lid,true,"Conversation");}catch(_){strict=true;}assert(strict,"native context crossed roots");
    const read=await e.readView(roots[0].id),rows=await e.messagingMessages(roots[0].id,read.inbox,read.outbox,read);
    assert(rows.some(r=>r.id===original&&r.read)&&rows.some(r=>r.id===other&&!r.read),"read state lost");
    assert(await e.localCurrentDM(roots[0].id)===roots[1].id,"chat actions act on the current DM");assert(rows.some(r=>r.other_dm)&&rows.some(r=>!r.other_dm&&r.sub!=="continuity"),"only the current DM's messages are shareable");
    const merged = (await e.overview(false)).dms;
    assert(merged.length===1 && merged[0].id===(await e.continuityDMs(roots[0].id))[0].id && merged[0].peer.person===next.person,"list and open must share the earliest root and current peer");
    const family=await e.continuityDMs(roots[0].id);await e.continuityNotices(family[0].id,family);assert((await mem.all("inbox")).filter(r=>r.sub==="continuity").length===1,"notice duplicated");
    const reopened=new Engine({store:mem,base:e.base});reopened.me=e.me;assert((await reopened.logicalPersons()).get(old.person)===next.person,"restart split");
    await mem.write([{s:"persons",k:next.person,v:{...next,state:"conflict",email_claim:true}}]);
    e.chain=async id=>[rosters[id===old.person?0:1]];e.directory=async address=>({revoked:address===old.devices[0].address,fingerprint:address===old.devices[0].address?old.fingerprint:next.fingerprint});
    await e.refreshContinuity();assert((await mem.get("persons",next.person)).state==="pinned"&&(await e.logicalPersons()).get(old.person)===next.person,"frozen claim did not retry on evidence");
    await save(third);assert((await e.logicalPersons()).get(old.person)===old.person,"ambiguous candidate aliases");await leave(next);assert((await e.logicalPersons()).get(old.person)===third.person,"second recovery");
    const secondFamily=await e.continuityDMs(roots[0].id);await e.continuityNotices(secondFamily[0].id,secondFamily);await e.continuityNotices(secondFamily[0].id,secondFamily);assert((await mem.all("inbox")).filter(r=>r.sub==="continuity").length===2,"second recovery notice count");
    // Stale head marker and directory failures never publish completeness.
    await mem.write([{s:"kv",k:"continuity-head/"+old.person,v:{person:old.person,hash:"0".repeat(64)}}]);assert((await e.logicalPersons()).get(old.person)===old.person,"stale head aliases");
    e.chain=async()=>[rosters[0]];e.directory=async()=>{throw new HubError(503,"unavailable","fixture unavailable")};let failed=false;try{await e.continuityHead(old);}catch(_){failed=true;}assert(failed,"directory failure swallowed");
    e.directory=async()=>({revoked:true,fingerprint:old.devices[0].fingerprint});await e.continuityHead(old);assert((await e.logicalPersons()).get(old.person)===third.person,"directory retry failed");
    const m=p=>({person:p.person,roster:p.hash,admission:{conv:"",realm:"",person:p.person,roster:p.hash,seq:0,prev:"",history:[],by:""}}),packet={state:{members:[m(old),m(third)]},withdrawals:[]};
    assert((await e.logicalGroupMembers(packet)).length===1,"hand-added group duplicates");
    const all=mem.all;let personScans=0;
    mem.all=s=>{if(s==="persons")personScans++;return all(s);};
    const selected=await e.logicalGroupMember(packet,old.person);
    assert(selected?.person===third.person&&personScans===1,"recover membership from one person snapshot");
    const current=await e.groupPeople(packet);
    mem.all=all;
    assert(personScans===2,"audience must take exactly one fresh person snapshot");
    assert(current.length===1&&current[0].person===third.person&&current[0].devices[0].fingerprint===third.fingerprint,"group uses recovered device");
    packet.state.members=[];assert((await e.logicalGroupMembers(packet)).length===0,"removed group resurrected");
    for(const withdrawal of [false,true]){
      const conv="0".repeat(64),realm=wire.newID(),member=(p,seq)=>({...m(p),admission:{...m(p).admission,conv,realm,seq}}),ma=member(old,0),mb=member(next,1);
      const initial={conv,realm,seq:0,members:[ma]},restored={conv,realm,seq:1,members:[ma,mb]},removed={conv,realm,seq:2,members:[ma]};
      const p=withdrawal?{proof:[initial],state:restored,withdrawals:[{conv,realm,person:next.person,admission:await wire.groupAdmissionHash(mb.admission)}]}:{proof:[initial,restored],state:removed,withdrawals:[]};
      assert((await e.logicalGroupMembers(p)).length===0,"second recovery resurrected "+(withdrawal?"withdrawn":"removed")+" family");
      p.proof.push(p.state);p.state={...p.state,seq:p.state.seq+1,members:[...p.state.members,member(third,p.state.seq+1)]};
      const admitted=await e.logicalGroupMembers(p);assert(admitted.length===1&&admitted[0].person===third.person,"later explicit family re-admission rejected");
    }
    // Recovery carries ordinary messaging membership, never administrator role.
    const adminStore=memoryStore(),adminEngine=new Engine({store:adminStore,base:e.base}),me={...next,state:"self"};
    adminEngine.me=me;adminEngine.address=next.devices[0].address;adminEngine.fp=next.devices[0].fingerprint;
    await adminStore.write([{s:"persons",k:old.person,v:old},{s:"kv",k:"person",v:me},{s:"kv",k:"continuity-head/"+old.person,v:{person:old.person,hash:old.hash}},...old.devices.map(d=>({s:"kv",k:"revoked-device/"+d.address+"/"+d.fingerprint,v:{address:d.address,fingerprint:d.fingerprint}}))]);
    const adminPacket={root:{},proof:[],state:{conv:"1".repeat(64),realm:wire.newID(),seq:0,title:"Admin boundary",members:[{...m(old),admin:true}]},withdrawals:[]};
    adminEngine.groupTurnEvidence=async()=>({packet:adminPacket,g:{}});
    adminEngine.managedGroupInvitation=async()=>({status:"pending",proposal:{state:adminPacket.state,target:third.person}});
    adminEngine.call=async()=>{throw Error("unexpected administrator network call")};
    assert((await adminEngine.groupPeople(adminPacket))[0].admin===false,"projected administrator role inherited");
    assert((await adminEngine.groupTarget(adminPacket.state,[],[])).person===next.person,"ordinary recovered membership lost");
    const denied=async(fn,message)=>{let error="";try{await fn();}catch(e){error=e.message;}assert(error===message,"recovered admin gate: "+error);};
    const rename=()=>adminEngine.manageGroup({conv:adminPacket.state.conv,action:"rename",title:adminPacket.state.title});
    await denied(rename,"Current person administrator required.");
    await denied(()=>adminEngine.cancelGroup({id:wire.newID()}),"Current inviting administrator required.");
    await denied(()=>adminEngine.leaveGroup(adminPacket.state.conv),"Exact current group membership required.");
    const admittedAdmin={...m(next),admin:false};adminPacket.state.members.push(admittedAdmin);
    await denied(rename,"Current person administrator required.");
    admittedAdmin.admin=true;
    assert((await rename()).queued===false&&(await adminEngine.groupPeople(adminPacket))[0].admin===true,"explicit administrator grant rejected");
    const own=new Engine({store:mem,base:e.base});own.me={...third,state:"self"};assert((await own.logicalPersons()).get(old.person)===third.person,"recovered own person");
    e.groupRecord=async()=>({});assert((await e.continuityNotices("held-group")).length===0,"unavailable group context blocks notices instead of history");
    const ordinary=new Engine({store:memoryStore(),base:e.base});ordinary.me=e.me;ordinary.groupRecord=async()=>{throw Error("ordinary group notice requested current context")};assert((await ordinary.continuityNotices("ordinary-held-group")).length===0,"ordinary held group cannot render");
    ordinary.changed=()=>{throw Error("empty continuity refresh rendered again")};ordinary.syncContinuityGroups=async()=>{throw Error("empty continuity refresh scanned groups")};await ordinary.refreshContinuity();assert(true,"empty continuity refresh must be inert");
    const background=new Engine({store:memoryStore(),base:e.base});let attempts=0;
    background.syncContinuityGroupsOnce=async()=>{if(++attempts===1)await background.store.write([{s:"kv",k:"conflict-probe",v:1}],[{s:"kv",k:"conflict-probe",v:"stale"}]);};
    await background.syncContinuityGroups();assert(attempts===2,"background storage conflict did not retry");
    let release,passes=0;const gate=new Promise(r=>release=r);background.refreshContinuityOnce=async()=>{if(++passes===1)await gate;};
    const firstRefresh=background.refreshContinuity(),secondRefresh=background.refreshContinuity();release();await Promise.all([firstRefresh,secondRefresh]);assert(passes===2,"coalesced evidence wake was lost");
    return {passed:true,checks};
  }
  case "googleReviewProbes": {
    const ownerKeys = await wire.newKeys(), ownerAddress = "g-fixture/laptop", email = "person@example.com";
    const head = await wire.newRoster(ownerKeys, ownerAddress, "Person", email), hash = await wire.rosterHash(head);
    const approver = await wire.publicEntry(ownerKeys, ownerAddress), approverFP = await wire.fingerprint(approver);
    for (const scenario of ["first-race", "expired", "roster_stale", "too_many_devices", "bad_step", "network", "server", "address_taken", "landed-expired"]) {
      const mem = memoryStore(), keys = await wire.newKeys(), address = "g-fixture/browser";
      const oldFirst = await wire.newRoster(keys, address, "Person", email);
      const link = { email, person: head.person, seq: head.seq, roster: hash, approver: { address: ownerAddress, fingerprint: approverFP },
        expires: Math.floor(Date.now()/1000) + (scenario.includes("expired") || scenario === "expired" ? -1 : 600), offer: wire.newID(),
        join: await wire.joinConsent(keys, address, head.person, head.seq+1, hash) };
      await mem.write([{s:"kv",k:"google_joining",v:{keys,address,email,first:scenario === "first-race" ? wire.rosterJSON(oldFirst) : null,link:scenario === "first-race" ? null : link}}]);
      const e = new Engine({store:mem,base:"https://fixture.invalid",fetch:()=>{throw Error("external fetch forbidden")}});
      let attempts = 0;
      e.call = async (method,path,body) => {
        if(path.endsWith("prepare")) {
          const nextAddr = scenario === "address_taken" && attempts > 0 ? "g-fixture/browser-2" : address;
          return {address:nextAddr,email,name:"Person",head:wire.rosterJSON(head),approver:JSON.parse(wire.marshalPublic(approver)),enrolled:scenario === "landed-expired"};
        }
        if(!path.endsWith("join")) throw Error("unexpected request " + path);
        if(typeof body === "string") body = JSON.parse(body);
        attempts++;
        if(scenario === "expired" && body.link.expires <= Math.floor(Date.now()/1000)) throw Error("expired consent reused");
        if(scenario === "landed-expired" && body.link.expires !== link.expires) throw Error("landed consent rewritten");
        if(attempts === 1 && !["expired","landed-expired"].includes(scenario)) {
          const code = scenario === "first-race" ? "roster_stale" : scenario;
          throw new HubError(scenario === "network" ? 0 : scenario === "server" ? 503 : code === "bad_step" ? 400 : 409,code,"fixture refusal");
        }
        if(!body.link) throw Error("fresh retry did not use current head");
        if(scenario === "address_taken" && body.public.address !== "g-fixture/browser-2") throw Error("address_taken retry did not move to new address");
        return {};
      };
      try { await e.joinGoogle("mock", "browser"); } catch(error) {
        const saved = await mem.get("kv","google_joining"), definite = ["first-race","roster_stale","too_many_devices","bad_step","address_taken"].includes(scenario);
        if(definite && (saved.link || saved.first || saved.address)) throw Error(scenario + " intent not cleared");
        if(!definite && !saved.link) throw Error(scenario + " exact intent lost");
        await e.joinGoogle("mock","browser");
      }
      if(!e.joined) throw Error(scenario + " retry not joined");
      if(scenario === "address_taken" && e.address !== "g-fixture/browser-2") throw Error("address_taken joined wrong address: " + e.address);
    }
    // tryNames retries a saved suffixed address first so a lost reply on
    // browser-2 reuses exact keys instead of consuming the invite again.
    {
      const mem = memoryStore(), e = new Engine({store:mem,base:"https://fixture.invalid",fetch:()=>{throw Error("external fetch forbidden")}});
      await mem.write([{s:"kv",k:"joining",v:{address:"g-fixture/windows-browser-2",keys:await wire.newKeys()}}]);
      const tried = [];
      const got = await e.tryNames("windows-browser", async (name) => { tried.push(name); return "g-fixture/" + name; });
      if(got !== "g-fixture/windows-browser-2" || tried[0] !== "windows-browser-2") throw Error("tryNames did not retry saved suffix first: " + tried.join(","));
    }
    // Pending link never expires locally from wall clock while offline (an
    // offline browser may already be approved on the relay); Start again is
    // allowed only after relay-confirmed rejection (expired/refused) and an
    // atomic store check prevents stale tabs or transient IDB failures from
    // deleting enrolled keys.
    {
      const mem = memoryStore();
      let nowSec = 2000000000;
      const e = new Engine({store:mem,base:"https://fixture.invalid",now:()=>nowSec*1000,fetch:()=>{throw Error("external fetch forbidden")}});
      const keys = await wire.newKeys(), pub = await wire.publicEntry(keys, "g-fixture/windows-browser");
      const fp = await wire.fingerprint(pub);
      await mem.write([
        {s:"kv",k:"identity",v:{address:"g-fixture/windows-browser",keys,fingerprint:fp,joined:nowSec*1000}},
        {s:"kv",k:"link",v:{google:true,state:"pending",person:head.person,approver:ownerAddress,approver_key:approverFP,expires:nowSec+540,seq:1}},
      ]);
      await e.load();
      if(e.canStartAgain()) throw Error("pending link allowed start again");
      const ov1 = await e.overview();
      if(ov1.link?.state !== "pending" || !ov1.link?.expires || ov1.link?.approver) throw Error("google pending overview link wrong: " + JSON.stringify(ov1.link));
      nowSec += 540 + 60*60; // well past expiry while still offline: MUST NOT delete enrolled key
      if(e.canStartAgain() || (await e.overview()).link?.state !== "pending") throw Error("offline pending browser allowed deletion before relay check");
      // Transient IndexedDB error during finishLink (including pins write) must
      // roll back atomically: zero pins, no person, link stays pending (never
      // failed), and approved identity is preserved.
      const join = await wire.joinConsent(keys, "g-fixture/windows-browser", head.person, head.seq + 1, hash);
      const step1 = await wire.nextRoster(ownerKeys, ownerAddress, head, [...head.devices, pub], join, head.label, [...(head.human_keys || [approverFP]), fp]);
      e.chain = async () => [head, step1];
      const realWrite = mem.write.bind(mem);
      let failOnce = true, sawAtomicPins = false;
      mem.write = async (ops, checks) => {
        if (ops.some((op) => op.s === "pins") && ops.some((op) => op.s === "kv" && op.k === "person") && ops.some((op) => op.s === "kv" && op.k === "link")) {
          sawAtomicPins = true;
        }
        if (failOnce) { failOnce = false; throw new DOMException("transient IDB abort", "AbortError"); }
        return realWrite(ops, checks);
      };
      let idbThrew = false;
      try { await e.finishLink(); } catch { idbThrew = true; }
      mem.write = realWrite;
      if (!sawAtomicPins || !idbThrew || e.link?.state !== "pending" || e.canStartAgain() || (await mem.get("kv", "person")) || (await mem.all("pins")).length !== 0 || !(await mem.get("kv", "identity"))) {
        throw Error("transient IDB error during finishLink left partial state or poisoned link: " + JSON.stringify(e.link));
      }
      // Generic "revoked" from relay stream while waitingLink must NOT map to
      // "expired" or permit deleting the identity key.
      const revokedFetch = async () => new Response(JSON.stringify({ code: "revoked", error: "agent revoked" }), { status: 403, headers: { "Content-Type": "application/json" } });
      e.fetch = revokedFetch;
      await e.streamOnce();
      if (e.link?.state !== "pending" || e.canStartAgain() || !(await mem.get("kv", "identity"))) {
        throw Error("generic revoked mapped waitingLink to expired/resettable: " + JSON.stringify(e.link));
      }
      // Stale concurrent finishLink (seq 1) must NOT overwrite a newer already-
      // committed person roster (seq 2).
      const eStale = new Engine({store:mem,base:"https://fixture.invalid",now:()=>nowSec*1000,fetch:()=>{throw Error("external fetch forbidden")}});
      await eStale.load();
      let releaseStale;
      const stalePaused = new Promise((r) => { releaseStale = r; });
      eStale.chain = async () => { await stalePaused; return [head, step1]; };
      const staleRun = eStale.finishLink();
      // Main engine finishes linking first, then advances roster to seq 2.
      await e.finishLink();
      if (!e.me || e.link?.state !== "linked" || e.canStartAgain() || (await mem.all("pins")).length !== 2) {
        throw Error("finishLink retry after transient IDB error did not atomically link and pin both devices");
      }
      const newerPerson = { ...e.me, seq: 2 };
      await mem.write([{ s: "kv", k: "person", v: newerPerson }]);
      releaseStale();
      await staleRun;
      const keptAfterStale = await mem.get("kv", "person");
      if (keptAfterStale?.seq !== 2 || eStale.me?.seq !== 2) {
        throw Error("stale finishLink overwrote newer roster seq 2 with seq " + keptAfterStale?.seq);
      }
    }
    // Failed post-approval verification keeps identity intact; stale tabs cannot
    // wipe a newer tab's identity; only confirmed expired/refused resets atomically.
    {
      const mem = memoryStore();
      const keysA = await wire.newKeys(), pubA = await wire.publicEntry(keysA, "g-fixture/tab-a");
      const fpA = await wire.fingerprint(pubA);
      await mem.write([
        {s:"kv",k:"identity",v:{address:"g-fixture/tab-a",keys:keysA,fingerprint:fpA,joined:2000000000000}},
        {s:"kv",k:"link",v:{google:true,state:"pending",person:head.person,approver:ownerAddress,approver_key:approverFP,expires:2000000540,seq:1}},
      ]);
      const eA = new Engine({store:mem,base:"https://fixture.invalid",fetch:()=>{throw Error("external fetch forbidden")}});
      await eA.load();
      await eA.setLink("failed", "roster mismatch");
      if (eA.canStartAgain()) throw Error("failed post-approval link offered Start again");
      let refusedFailed = false;
      try { await eA.resetFailedLink(); } catch { refusedFailed = true; }
      if (!refusedFailed || !(await mem.get("kv", "identity"))) throw Error("resetFailedLink deleted failed-link identity");

      // Relay-confirmed expired in tab A, then tab B enrolls & links a new identity:
      // stale tab A must refuse to delete tab B's identity!
      await mem.write([{s:"kv",k:"link",v:{google:true,state:"expired",person:head.person,approver:ownerAddress,approver_key:approverFP,expires:2000000540,seq:1}}]);
      await eA.load();
      if (!eA.canStartAgain()) throw Error("relay-confirmed expired link did not allow Start again");
      const keysB = await wire.newKeys(), pubB = await wire.publicEntry(keysB, "g-fixture/tab-b");
      const fpB = await wire.fingerprint(pubB);
      await mem.write([
        {s:"kv",k:"identity",v:{address:"g-fixture/tab-b",keys:keysB,fingerprint:fpB,joined:2000000100000}},
        {s:"kv",k:"person",v:{person:head.person,label:"Owner",address:"g-fixture/tab-b",fingerprint:fpB,state:"self",devices:[]}},
        {s:"kv",k:"link",v:{google:true,state:"linked",person:head.person,seq:1}},
      ]);
      let staleRefused = false;
      try { await eA.resetFailedLink(); } catch { staleRefused = true; }
      const keptId = await mem.get("kv", "identity"), keptPerson = await mem.get("kv", "person");
      if (!staleRefused || keptId?.address !== "g-fixture/tab-b" || keptPerson?.address !== "g-fixture/tab-b") {
        throw Error("stale tab deleted newly linked identity: " + JSON.stringify(keptId));
      }

      // Fresh confirmed expired state resets cleanly and restores googleNonce.
      const mem2 = memoryStore();
      const e2 = new Engine({store:mem2,base:"https://fixture.invalid",fetch:()=>{throw Error("external fetch forbidden")}});
      await mem2.write([
        {s:"kv",k:"identity",v:{address:"g-fixture/windows-browser",keys:keysA,fingerprint:fpA,joined:2000000000000}},
        {s:"kv",k:"link",v:{google:true,state:"expired",person:head.person,approver:ownerAddress,approver_key:approverFP,expires:2000000540,seq:1}},
      ]);
      await e2.load();
      await e2.resetFailedLink();
      if(e2.joined || e2.canStartAgain()) throw Error("resetFailedLink left device joined");
      if(!(await e2.googleNonce())) throw Error("googleNonce failed after resetFailedLink");
    }
    const mem=memoryStore(), e=new Engine({store:mem,base:"https://fixture.invalid",fetch:()=>{throw Error("external fetch forbidden")}});
    const spoofKeys=await wire.newKeys(), spoof=await wire.newRoster(spoofKeys,"g-spoof/phone","Spoof",email);
    e.chain=async id=>id===head.person?[head]:[spoof];
    await e.pinChain(head.person);
    let blocked=false;try { await e.pinChain(spoof.person); } catch { blocked=true; }
    const conflicting=await mem.get("persons",spoof.person);
    if(!blocked || conflicting.state!=="conflict" || e.personView(conflicting).email) throw Error("duplicate email displayed as pinned person");
    // MEL-736: while the server still lists the earlier device, the claim
    // stays frozen; once it revoked every one, the person who joined afresh
    // with that email is pinned and what it held is retried.
    const headFP=(await mem.get("persons",head.person)).devices[0].fingerprint;
    let revoked=false;e.retryHeld=async()=>{};e.endRecipient=async()=>{};
    e.directory=async address=>{if(address!==ownerAddress)throw Error("unexpected directory "+address);return {fingerprint:headFP,revoked};};
    await mem.write([{s:"held",k:"held-1",v:{id:"held-1",from:"g-spoof/phone",reason:"identity_conflict",envelope:"{}",at:1}}]);
    let still;try { still=await e.pinChain(spoof.person); } catch { still=null; }
    if((still && still.state!=="conflict") || (await mem.get("persons",spoof.person)).state!=="conflict") throw Error("claim released while its holder is live");
    revoked=true;
    const rejoined=await e.pinChain(spoof.person);
    if(rejoined.state!=="pinned" || e.personView(rejoined).email!==email) throw Error("rejoined person not pinned with its email: "+rejoined.state);
    if((await mem.get("persons",head.person)).state!=="pinned") throw Error("earlier person not kept");
    if(!(await mem.get("kv","revoked-device/"+ownerAddress+"/"+headFP))) throw Error("earlier device not recorded as revoked");
    if((await mem.get("held","held-1")).reason!=="proof_pending") throw Error("held message not released to the proof retry");
    return {passed:true};
  }
  case "googleKeys": {
    const nonce = await engine.googleNonce();
    const pending = await store.get("kv", "google_joining");
    return { nonce, public: wire.marshalPublic(await wire.publicEntry(await wire.openKeys(pending.keys), "google/" + req.name)) };
  }
  case "googleJoin":
    return { address: await engine.joinGoogle(req.token, req.name) };
  case "staleTime": // publishing the person is signed at a time far off
    staleTime = !!req.on; return {};
  case "failPublish": // publishing the person meets a relay failure (500)
    failPublish = !!req.on; return {};
  case "failPersonWrite": { // the next write of this device's person fails here
    const write = store.write;
    store.write = async (ops, ...rest) => { if (ops.some(o => o.k === "person")) { store.write = write; throw Error("Invented storage failure"); } return write(ops, ...rest); };
    return {};
  }
  case "skew": // this engine's clock runs req.s seconds fast (MEL-885)
    engine.now = () => Date.now() + req.s * 1000; return {};
  case "joinLink": // a device link from another device of the person (its QR's text)
    return { address: await engine.joinAndLink(req.code, req.name) };
  case "joinAuto": // under an automatic name: base, base-2 … while taken
    return { address: await engine.joinAuto(req.code, req.base) };
  case "joinLinkAuto": // a device link, under an automatic name
    return { address: await engine.joinAndLinkAuto(req.code, req.base) };
  case "tunables": // the engine's copies of Go's tunables, for parity tests
    return { autoNameTries, inviteDays };
  case "decodeInvite": // wire.decodeInvite, for parity with Go
    return { v: wire.decodeInvite(req.code) };
  case "person":
    return await engine.createPerson(req.label);
  case "holdFirstStream": {
    if(streamRuns.length)throw Error("first stream already started");
    let release;const promise=new Promise(r=>release=r);firstStreamGate={promise,release};return {};
  }
  case "releaseFirstStream":
    if(!firstStreamGate)throw Error("first stream was not held");firstStreamGate.release();return {};
  case "streamState":
    return {session:engine.session,generation:engine.typing.generation,streams:streamRuns,...(req.profile?{profile:await engine.profile(engine.address)}:{})};
  case "reconnectStream":
    engine.abort?.abort();return {session:engine.session,generation:engine.typing.generation,streams:streamRuns.length};
  case "start":
    engine.start();
    return {};
  case "testHumanCaps": { // signed old/new reader ads, only on this test device
    // The stream's connected/member flags precede onConnect's capability
    // publication. Wait for that session's ad before modifying it; never
    // fabricate an old reader from an absent record.
    let old;
    const deadline = Date.now() + 20000;
    while (!old) {
      const profile = await engine.profile(engine.address);
      old = (profile.caps || []).map(wire.parseCaps).find(c => c.session === engine.session);
      if (old) break;
      if (Date.now() >= deadline) throw Error("own session capabilities were not published");
      await sleep(100);
    }
    const caps = old.caps.filter(c => ![wire.CapHumanParticipation, wire.CapRoom].includes(c));
    if (req.supported) caps.push(wire.CapHumanParticipation);
    const clock = Date.now;
    let record;
    try { Date.now = () => (old.ts + 1) * 1000; record = await wire.newCaps(engine.keys, engine.address, engine.session, caps); }
    finally { Date.now = clock; }
    await engine.call("PUT", "/v1/caps", wire.capsJSON(record));
    return {};
  }
  case "receiptReads": return { count: receiptReads };
  case "dropAcks":
    dropAcks = req.on;
    return {};
  case "holdAcks": // receipts wait until released (on: false)
    if (req.on && !ackGate) { let open; ackGate = { held: new Promise((r) => { open = r; }) }; ackGate.open = open; }
    if (!req.on && ackGate) { ackGate.open(); ackGate = null; }
    return {};
  case "stats": { // what was counted since the last reset; latency and writeDelay are set for what follows
    const out = structuredClone(stats);
    if (req.reset) Object.assign(stats, { req: {}, reads: 0, rows: 0, scans: {}, writes: 0, changed: 0, renders: 0, pushed: 0, admitInner: 0, inboxWrites: 0, acksAtOnce: stats.acking, ackIDs: 0, maxAckIDs: 0 }); // acking: those under way
    if (req.latency !== undefined) latency = req.latency;
    if (req.writeDelay !== undefined) writeDelay = req.writeDelay;
    if (req.page !== undefined) pageConv = req.page;
    return out;
  }
  case "heldRetryProbes": {
    // Reuse the real signed over-page carriers, but make lookup cost
    // deterministic: one negative lookup per device per evidence pass,
    // not one per envelope. New Fay evidence arrives during the first
    // pass, after its negative response was captured.
    const results = [];
    for (const status of [200, 404]) {
      const mem = memoryStore();
      await mem.write([
        ...await Promise.all(["identity", "person"].map(async k => ({s:"kv",k,v:await raw.get("kv",k)}))),
        ...(await raw.all("pins")).map(v => ({s:"pins",k:v.address,v})),
        ...(await raw.all("held")).map(v => ({s:"held",k:v.id,v})),
      ]);
      const e = new Engine({store:mem,base:"https://fixture.invalid",fetch:()=>{throw Error("external fetch forbidden")}});
      await e.load();
      let available = false, gusProfiles = 0, fayProfiles = 0;
      e.call = async (method, path) => {
        if (method === "GET" && path === "/v1/agents/" + req.unproven + "/profile") {
          gusProfiles++;
        } else if (method === "GET" && path === "/v1/agents/" + req.address + "/profile") {
          fayProfiles++;
          if (available) return {person:req.person};
          available = true;
          e.retryHeld(); // evidence wake while the old negative result is in flight
        } else if (method === "GET" && path.startsWith("/v1/persons/" + req.person.person + "/chain?")) {
          return {records:[req.person],more:false};
        } else if (method === "POST" && path.endsWith("/ack")) {
          return {};
        } else throw Error("unexpected held proof request " + method + " " + path);
        if (status === 404) throw new HubError(404, "not_found", "person unavailable");
        return {};
      };
      await e.retryHeld();
      const held = await mem.all("held"), inbox = await mem.all("inbox");
      results.push({status,gusProfiles,fayProfiles,held:held.length,
        gusOnly:held.every(h => h.from === req.unproven && h.reason === "proof_pending"),
        admitted:inbox.length,body:inbox[0]?.body});
    }
    return {results};
  }
  case "status":
    return { connected: engine.connected, revoked: engine.revoked, members: engine.members.current, link: engine.link ? engine.link.state : "" };
  case "receiveState": { // Bounded timeout evidence; no keys, plaintext or encrypted carriers.
    const rows=async s=>(await raw.all(s)).map(r=>({id:r.id,lid:r.lid,conv:r.conv,kind:r.kind,sub:r.sub,ts:r.ts,at:r.at,state:r.state,reason:r.reason,detail_code:r.detail_code})).sort((a,b)=>(a.at||0)-(b.at||0));
    const pending=await raw.prefix("kv","receive-pending/"),identity=await raw.get("kv","identity"),own=await raw.get("kv","person");
    const inbox=await rows("inbox"),held=await rows("held"),receipts=await rows("receipts");
    return {connected:engine.connected,running:engine.running,closing:engine.closing,revoked:engine.revoked,generation:engine.receiveGeneration,
      retryActive:!!engine.receiveRetryRun,retryAgain:!!engine.receiveRetryAgain,receiving:[...engine.receiving.keys()].slice(0,32),cursor:await raw.get("kv","receive-retry-cursor"),
      identityCurrent:identity?.address===engine.address&&identity?.fingerprint===engine.fp,ownState:own?.state,ownRecipient:!!own?.devices.some(d=>d.address===engine.address&&d.fingerprint===engine.fp),
      pendingCount:pending.length,pending:pending.slice(0,32).map(r=>({id:r.id,at:r.at,currentRecipient:r.address===engine.address&&r.fingerprint===engine.fp})),
      inboxCount:inbox.length,inbox:inbox.slice(0,32),heldCount:held.length,held:held.slice(0,32),receiptCount:receipts.length,receipts:receipts.slice(0,32),
      pushed:stats.pushed,requests:stats.req,activeFetches:Object.fromEntries(activeFetches),recentFetches};
  }
  case "api":
    return { v: await engine.api(req.path, req.body) };
  case "reminderState": // terminal facts as well as the page's pending reminders
    return { rows: await engine.reminders(true), marks: await store.prefix("kv", "reminder-mark/" + engine.me.person + "/") };
  case "replayOwnState": { // fresh, signed quiet carriers made by the test's own linked native key
    const env = wire.parseEnvelope(req.envelope);
    if (env.v !== 2 || env.kind !== "message" || env.attn || env.to !== engine.address) throw Error("Expected an exact quiet own-state fixture carrier.");
    await engine.admit(req.envelope, env); // normal key, roster and generation admission
    if (engine.readSyncRun) await engine.readSyncRun;
    if (engine.reminderSyncRun) await engine.reminderSyncRun;
    return { held: (await store.get("held", env.id)) || null, inbox: (await store.get("inbox", env.id)) || null };
  }
  case "conflictSend":
    if (req.conv) conflictSend = req.conv;
    return { fired: sendConflicts };
  case "offline":
    offline = req.on;
    if (offline) engine.offline();
    else engine.online();
    return {};
  case "forge": // a lying server: another record for req.person, as its chain, in req.address's profile and in its member list
    forged.set(req.person, { record: req.record, address: req.address });
    for (const m of engine.members.list) if (m.person?.id === req.person) m.person.hash = await wire.rosterHash(await wire.parseRoster(req.record));
    return {};
  case "dropPosts":
    dropPosts = req.on;
    return {};
  case "flush": // what a ping or a connection does with the kept messages
    if (req.connected) { // as a connection does before its member list has come
      engine.connected = true;
      try { await engine.flushOutbox(); } finally { engine.connected = false; }
    } else {
      await engine.flushOutbox();
    }
    return {};
  case "stopStream": // no events come: the next change is seen only by asking
    engine.stop();
    return {};
  case "outbox": { // a kept message; a file's ciphertext as its length
    let rec = null;
    if (req.readSync) { // exact private fixture selector; at most one carrier returned
      const q=req.readSync,matches=[];
      wire.parseReadSync(JSON.stringify({v:2,person:engine.me.person,roster:engine.me.hash,refs:[],marks:[q.mark]}));
      for(const row of await store.outboxSub(wire.SubReadSync)) {
        if(row.to!==q.to||row.recipient_fp!==q.fingerprint||row.read_owner!==engine.me.person||row.required_cap!==wire.CapReadSyncV2)continue;
        const r=wire.parseReadSync(row.body);
        if(r.v===2&&r.person===engine.me.person&&r.marks.some(m=>["conv","fingerprint","lid","state","rev","writer"].every(k=>m[k]===q.mark[k])))matches.push(row);
        if(matches.length===2)throw Error("Ambiguous exact read-sync fixture carrier");
      }
      rec=matches[0]||null;
    } else rec = (await store.get("outbox", req.id)) || null;
    if (rec && rec.files) rec.files = rec.files.map((f) => ({ ...f, ct: f.ct ? f.ct.length : null }));
    return { rec };
  }
  case "reload": { // the page is reloaded: a new engine over the same stored data
    engine.stop();
    engine = counting(new Engine({ store, base: req.base, fetch: fetchImpl, push: fakePush }));
    await engine.load();
    engine.start();
    return { joined: engine.joined };
  }
  case "tamperPin": { // the pin of address now names another key (as if it changed); returns the one it named
    const pin = await store.get("pins", req.address);
    await store.write([{ s: "pins", k: req.address, v: { ...pin, json: req.json, fingerprint: req.fingerprint, pending: null } }]);
    engine.pubs.clear();
    return { json: pin.json, fingerprint: pin.fingerprint };
  }
  case "sameOrigin":
    sameOrigin(req.hub, req.base);
    return {};
  case "notifyCalls": { // the notification API calls since the last look
    const out = notifyCalls || [];
    notifyCalls = notifyCalls ? [] : null;
    return { calls: out, subscribed: fakePush.subscribed, key: fakePush.key || "" };
  }
  case "channel":
    return { chan: await wire.notifyChannel(req.conv, req.fp || engine.fp) };
  case "sendFiles": { // a DM message with files, as the page gives File objects
    const files = req.files.map((f) => { const bytes = new Uint8Array(Buffer.from(f.b64, "base64")); return { name: f.name, size: bytes.length, bytes }; });
    let preview_file;
    if (req.preview) {
      const bytes = new Uint8Array(Buffer.from(req.preview.b64, "base64"));
      preview_file = { name: req.preview.name, size: bytes.length, arrayBuffer: async () => bytes.buffer };
    }
    return { v: await engine.api("/api/dm/send", { conv: req.conv, body: req.body || "", files, preview_file }) };
  }
  case "schedule": { // a schedule action, with files as the page gives them
    const body = { ...req.body };
    if (body.files) body.files = body.files.map((f) => { const bytes = new Uint8Array(Buffer.from(f.b64, "base64")); return { name: f.name, size: bytes.length, bytes }; });
    return { v: await engine.api("/api/schedule/" + req.do, body) };
  }
  case "requestFollowup": { // a reply to an agent's answer (a correction), with files as the page gives them
    const files = (req.files || []).map((f) => { const bytes = new Uint8Array(Buffer.from(f.b64, "base64")); return { name: f.name, size: bytes.length, bytes }; });
    return { v: await engine.api("/api/request/followup", { conv: req.conv, ref: req.ref, id: req.id, body: req.body || "", files }) };
  }
  case "holdUploads": { // uploads wait for releaseUploads; the start of one is awaited by sendFilesLater
    const orig = engine.uploadBlob.bind(engine);
    held = {};
    held.gate = new Promise((r) => { held.open = r; });
    held.started = new Promise((r) => { held.start = r; });
    engine.uploadBlob = async (...args) => { held.start(); await held.gate; return orig(...args); };
    return {};
  }
  case "sendFilesLater": { // sendFiles, answered once its first upload is under way
    const files = req.files.map((f) => { const bytes = new Uint8Array(Buffer.from(f.b64, "base64")); return { name: f.name, size: bytes.length, bytes }; });
    // The stream is stopped to isolate profile reads; a simulated live
    // connection still lets MEL-547's background outbox begin the upload.
    if (req.connected) engine.connected = true;
    held.send = engine.api("/api/dm/send", { conv: req.conv, body: req.body || "", files });
    let timer;
    try {
      await Promise.race([
        held.started,
        held.send.then(() => new Promise(() => {})), // durable return precedes the upload
        new Promise((_, reject) => { timer = setTimeout(() => reject(Error("held upload did not start")), 5000); }),
      ]);
    } finally { clearTimeout(timer); }
    return {};
  }
  case "releaseUploads": {
    held.open();
    const saved = await held.send;
    await engine.outboxPass; // observe the post-upload gate, not just the local save
    return { v: saved };
  }
  case "hubStatus": // what the relay says of a message this device sent
    return { v: await engine.call("GET", "/v1/messages/" + req.id) };
  case "convRoot":
    return { root: (await store.get("convs", req.conv)).root };
  case "openFile": {
    const f = await engine.api("/api/file?id=" + req.id + "&i=" + req.i + (req.dir ? "&dir=" + req.dir : ""));
    return { name: f.name, size: f.size, image: f.image, b64: Buffer.from(f.bytes).toString("base64") };
  }
  case "notifyPrefs": // what the relay holds for this device
    return await engine.call("GET", "/v1/notify/prefs");
  case "inboxRec":
    return { rec: (await store.get("inbox", req.id)) || null };
  case "count":
    return { n: (await raw.all(req.store)).length };
  case "keys": {
    const id = await store.get("kv", "identity");
    let exported = true;
    try { await crypto.subtle.exportKey("pkcs8", id.keys.box); } catch (e) { exported = false; }
    return { extractable: id.keys.sign.extractable || id.keys.box.extractable, exported, fingerprint: id.fingerprint,
      public: wire.marshalPublic(await wire.publicEntry(id.keys, id.address)) };
  }
  }
  throw new Error("unknown op " + req.op);
}

let held = null; // holdUploads
const rl = createInterface({ input: process.stdin });
for await (const line of rl) {
  let out;
  try {
    out = await handle(JSON.parse(line));
  } catch (e) {
    out = { error: e.message, status: e.status };
  }
  process.stdout.write(JSON.stringify(out) + "\n");
}
process.exit(0);
