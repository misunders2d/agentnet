// Hold the membership read and the relay response independently. Changes
// before dispatch replace the snapshot; changes after dispatch serialize.
import assert from 'node:assert/strict';
import {Engine,memoryStore} from '../static/engine.mjs';

const tick=()=>new Promise(resolve=>setImmediate(resolve));
const members=[{address:'member/phone',fingerprint:'a'.repeat(64)}];
for (const scenario of ['stale','read failure','PUT failure','during PUT']) {
  const store=memoryStore(), e=new Engine({store,base:'https://fixture.invalid'});
  await store.write([{s:'kv',k:'notify',v:{rev:3,synced:2,enabled:true,chat_mutes:1}}]);
  const started=Promise.withResolvers(), release=Promise.withResolvers(), confirm=Promise.withResolvers(), writes=[];
  let current=[], settled=false;
  e.notifyInfo=async()=>({});
  e.notifySenders=async()=> {
    const snapshot=current;
    if (!snapshot.length && scenario!=='during PUT') {
      started.resolve();
      await release.promise;
      if (scenario==='read failure') throw Error('interrupted reconnect');
    }
    return snapshot;
  };
  e.call=async(method,path,prefs)=> {
    assert.equal(method,'PUT');
    assert.equal(path,'/v1/notify/prefs');
    writes.push(prefs.senders);
    if (!prefs.senders.length) {
      assert.equal(scenario,'during PUT','stale snapshot reached the relay');
      started.resolve();
      await release.promise;
    } else {
      await confirm.promise;
      if (scenario==='PUT failure') throw Error('relay refused');
    }
  };
  const opening=e.reconcileNotify().finally(()=>{settled=true;});
  await started.promise;
  current=members;
  const result=Promise.allSettled([opening,e.syncNotify(),e.syncNotify()]);
  await tick();
  assert.equal(writes.length,scenario==='during PUT'?1:0,'only one in-flight writer');
  release.resolve();
  await tick();
  assert.deepEqual(writes,scenario==='during PUT'?[[],members]:[members],'only one fresh PUT');
  assert.equal(settled,false,'original caller waits for the fresh response');
  if (scenario!=='during PUT') assert.equal((await e.notifyState()).synced,2);
  confirm.resolve();
  for (const outcome of await result) {
    if (scenario==='PUT failure') assert.match(outcome.reason.message,/relay refused/);
    else assert.equal(outcome.status,'fulfilled');
  }
  assert.equal((await e.notifyState()).synced,scenario==='PUT failure'?2:3);
}

// A missing relay offer cannot confirm a pending preference revision.
{
  const e=new Engine({store:memoryStore(),base:'https://fixture.invalid'});
  e.notifyInfo=async()=>null;
  assert.equal(await e.changeNotify(st=>{st.enabled=true;}),false);
  assert.equal((await e.notifyState()).synced,0);
}
