// TestConversationLinkStore supplies the real Store bundle and fake localStorage.
const assert = require('node:assert/strict');
const {File} = require('node:buffer');

module.exports = async function checkMergedDrafts(Store, host, records) {
  const from = '1'.repeat(64), to = '2'.repeat(64), id = '3'.repeat(32), pid = '4'.repeat(32), topic = '5'.repeat(32);
  const peer = {person:'briar'}, me = {address:'me/pc',fingerprint:'11111111-11111111-11111111-11111111'};
  const agent = {pid, can_ask:true, host:{address:'me/agent',fingerprint:'22222222-22222222-22222222-22222222'}};
  const message = {id, dir:'in', topic, kind:'message', body:'original'};
  const author = {...message, verified_agent:true, agent_author_pid:pid};
  const request = {...message, dir:'out', kind:'task', pid, from:me.address, target:agent.host, exec:{host:agent.host.address,state:'done'}};
  const file = new File(['exact bytes'], 'original.txt');
  const original = {text:'  unchanged  ', topic, replyTo:id, quote:{to:id,at:0,len:3,text:'ori'}, files:[{file,key:'file',staged:'old'}]};
  const summary = {id:to, peer, role:'member'};
  const view = {...summary, scope:['c:'+from,'c:'+to], topics:[{id:topic}], agents:[agent], messages:[message]};
  const o = {kind:'dm',id:from}, destination = {id:to,person:peer.person};
  let count = 0;
  async function check(name, {patch, listed, cached, draft = original, selected = destination, success = false} = {}) {
    records.clear();
    const calls = [], s = new Store({...host,workspaces:undefined,api:async(path,body) => {
      calls.push({path,body});
      if (path.startsWith('/api/dm?') && path.includes(from)) return {...view,...patch};
      throw Error('No second destination read or submission');
    }});
    s.state = {...s.state,overview:{me,dms:[{...summary,...listed}]},views:cached || {}};
    s.setDraft(from,draft);
    await s.open(o,true,{draft,destination:selected});
    assert.equal(s.get().pending,null,name);
    assert.equal(s.get().open.id,success ? to : from,name);
    if (success) {
      const moved = s.draft(to);
      assert.deepEqual(moved,{...draft,files:[{file,key:'file',staged:undefined,url:undefined}]},name);
      assert.equal(s.get().drafts[from],undefined,name);
      assert.equal(moved.files[0].file,file,name);
      assert.equal(s.get().views[to].peer.person,peer.person,name);
    } else {
      assert.equal(s.get().failedOpen,s.get().open,name);
      assert.equal(s.draft(from),draft,name);
      assert.equal(s.get().drafts[to],undefined,name);
    }
    assert.equal(calls.filter(c => c.path.startsWith('/api/dm?')).length,1,name);
    assert(!calls.some(c => /ask|send|followup|stage|upload/.test(c.path)),name);
    s.stop();
    count++;
  }
  for (const patch of [{peer:undefined},{peer:null},{peer:{}},{role:'visitor'},{role:'human_guest'},{role:'former_member'},{frozen:'removed'}]) {
    await check('redirect '+JSON.stringify(patch),{patch});
    await check('overview '+JSON.stringify(patch),{listed:patch});
    for (const key of [from,to]) await check('cached '+key[0]+JSON.stringify(patch),{cached:{[key]:{...view,id:key,...patch}}});
  }
  await check('same key with absent peer',{patch:{id:from,peer:undefined}});
  await check('different cached person',{cached:{[from]:{...view,id:from,peer:{person:'else'}}}});
  await check('newer destination',{cached:{[to]:{...view,seq:2}}});
  // Before recovery the earliest root belongs to the former person.
  // Another recovery can leave a former person on the second root too.
  for (const key of [from,to]) {
    const old = {...view,id:key,scope:['c:'+key],seq:1,peer:{person:'former'}};
    const cached = {[key]:old}, patch = {seq:2};
    await check('verified recovery with stale '+key[0],{cached,patch,success:true});
    await check('unlabelled recovery '+key[0],{cached,patch,selected:null});
    await check('changed recipient '+key[0],{cached,patch,selected:{...destination,person:'former'}});
    await check('changed root '+key[0],{cached,patch,selected:{...destination,id:from}});
    await check('newer cached recipient '+key[0],{cached,patch:{seq:0}});
    await check('same revision '+key[0],{cached,patch:{seq:1}});
    await check('unknown earlier scope '+key[0],{cached:{[key]:{...old,scope:undefined}},patch});
    await check('conflicting merged recipient '+key[0],{cached:{[key]:{...old,scope:view.scope}},patch});
    await check('unrelated cached root '+key[0],{cached:{[key]:{...old,scope:[...old.scope,'c:unrelated']}},patch});
    for (const change of [{peer:null},{frozen:'removed'},{role:'visitor'},{kind:'group'}])
      await check('invalid earlier view '+key[0]+JSON.stringify(change),{cached:{[key]:{...old,...change}},patch});
    await check('missing original root '+key[0],{cached,patch:{...patch,scope:['c:'+to]}});
  }
  const prior = 'c:'+'7'.repeat(64);
  await check('second recovery retains both earlier families',{
    cached:{
      [to]:{...view,peer:{person:'first'},seq:1,scope:['c:'+to]},
      [from]:{...view,id:from,peer:{person:'second'},seq:2,scope:['c:'+from,prior]},
    },
    patch:{seq:3,scope:[...view.scope,prior]},success:true,
  });
  for (const row of [author,request]) {
    const messages = [row];
    await check('exact implicit '+row.kind,{patch:{messages},success:true});
    for (const agents of [[],[{...agent,can_ask:false}],[{...agent,topic:'other'}]])
      await check('unavailable implicit '+row.kind,{patch:{messages,agents}});
    await check('intentional ordinary reply '+row.kind,{draft:{...original,plainReply:true},patch:{messages,agents:[]},success:true});
  }
  const answer = {...message,id,reply_to:'6'.repeat(32),pid};
  const ancestry = [answer,{...request,id:answer.reply_to}];
  await check('implicit continuation via ancestry',{patch:{messages:ancestry},success:true});
  await check('unavailable continuation via ancestry',{patch:{messages:ancestry,agents:[]}});
  await check('mismatched executor',{patch:{messages:[{...request,target:{...request.target,fingerprint:'other'}}]}});
  const lid = {...message, id:'another',lid:id};
  for (const row of [lid,{...message,deleted:true},{...message,event:'joined'},{...message,topic_event:{}},{...message,topic:'other'}])
    await check('invalid reply '+JSON.stringify(row),{patch:{messages:[row]}});
  await check('outgoing local id',{patch:{messages:[{...lid,dir:'out'}]},success:true});
  await check('deleted exact beats outgoing local id',{patch:{messages:[{...lid,dir:'out'},{...message,deleted:true}]}});
  await check('file only',{draft:{text:'',files:original.files},success:true});
  // Retry retires the held read. Its late success or failure cannot move
  // anything or steal focus from a newer navigation to the same source.
  for (const fail of [false,true]) {
    records.clear();
    let release, reads = 0;
    const s = new Store({...host,workspaces:undefined,api:async path => {
      if (!path.startsWith('/api/dm?')) return {};
      if (++reads === 1) return new Promise((resolve,reject) => {
        release = () => fail ? reject(Error('late failure')) : resolve(view);
      });
      if (reads === 2) return view;
      return {...view,id:from};
    }});
    s.state = {...s.state,overview:{me,dms:[summary]}};
    s.setDraft(from,original);
    const held = s.open(o,true,{draft:original,destination});
    const first = s.get().open;
    await Promise.all([s.retryOpen(first),s.retryOpen(first)]);
    assert.equal(reads,2);
    assert.equal(s.get().open.id,to);
    assert.equal(s.draft(to).files[0].file,file);
    await s.open(o,true);
    s.setDraft(from,{text:'newer input'});
    const current = s.get().open;
    release();
    await held;
    assert.equal(s.get().open,current);
    assert.equal(s.get().failedOpen,null);
    assert.equal(s.draft(from).text,'newer input');
    assert.equal(s.draft(to).text,original.text);
    s.stop();
    count++;
  }
  console.log('merged DM draft store checks PASS:',count);
};
