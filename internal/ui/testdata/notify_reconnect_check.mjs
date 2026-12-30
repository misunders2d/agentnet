// A slow reconnect snapshot must not replace the sender set updated by
// group catch-up. Model only the local membership read and the relay PUT.
import assert from 'node:assert/strict';
import {Engine,memoryStore} from '../static/engine.mjs';

for (const fail of [false,true]) {
  const store=memoryStore(), e=new Engine({store,base:'https://fixture.invalid'});
  await store.write([{s:'kv',k:'notify',v:{rev:3,synced:3,enabled:true,chat_mutes:1}}]);
  const started=Promise.withResolvers(), release=Promise.withResolvers(), writes=[];
  let members=[];
  e.notifyInfo=async()=>({});
  e.notifySenders=async()=> {
    const snapshot=members;
    if (!snapshot.length) {
      started.resolve();
      await release.promise;
      if (fail) throw Error('interrupted reconnect');
    }
    return snapshot;
  };
  e.call=async(method,path,prefs)=> {
    assert.equal(method,'PUT');
    assert.equal(path,'/v1/notify/prefs');
    writes.push(prefs.senders);
  };
  const opening=e.reconcileNotify();
  await started.promise;
  members=[{address:'member/phone',fingerprint:'a'.repeat(64)}];
  const arrivals=[e.syncNotify(),e.syncNotify()];
  await new Promise(resolve=>setImmediate(resolve));
  release.resolve();
  if (fail) await assert.rejects(opening,/interrupted reconnect/);
  else await opening;
  await Promise.all(arrivals);
  assert.deepEqual(writes,fail?[members]:[[],members],'one current sender update wins after reconnect');
}
