// Bounded own-human bootstrap over existing signed envelopes and age blobs.
// No archive child is a live turn; ordinary admission remains the authority.
import * as wire from './wire.mjs';
const utf8=new TextEncoder(),decode=new TextDecoder('utf-8',{
  fatal:true
});
const outgoing='history-archive/out/',incoming='history-archive/in/';
const inert=new Set(['history',wire.SubDeviceHistory,wire.SubRootSync,wire.SubGroupProof,wire.SubGroupContext]);
const yieldTurn=()=>new Promise(r=>setTimeout(r,0));
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>keys.includes(k));
// Large parts are gzip-compressed (Go envelope.EncodeHistoryArchivePart). A
// device without the standard streams neither advertises nor packs ha2.
export const archiveCompression=()=>typeof CompressionStream==='function'&&typeof DecompressionStream==='function';
export async function compressPart(bytes){
  const out=new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  if(out.length>wire.HistoryArchiveMaxPart)throw Error('Archive part exceeds bound.');
  return out;
}
// Inflation stops past the plaintext bound; corrupt, multi-member or trailing
// data fails closed (the stream rejects it, as Go's single-stream reader does).
export async function inflatePart(bytes){
  if(!(bytes instanceof Uint8Array)||bytes.length<1||bytes.length>wire.HistoryArchiveMaxPart)throw Error('Archive part exceeds bound.');
  const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader(),parts=[];
  let n=0;
  for(;;){
    let step;
    try{step=await reader.read();}catch{throw Error('Corrupt archive part.');}
    if(step.done)break;
    n+=step.value.length;
    if(n>wire.HistoryArchiveMaxBytes){reader.cancel().catch(()=>{});throw Error('Archive part inflates past its bound.');}
    parts.push(step.value);
  }
  const out=new Uint8Array(n);let at=0;
  for(const part of parts){out.set(part,at);at+=part.length;}
  return out;
}
export async function parseArchivePart(bytes,count){
  return parseArchiveChunk(await inflatePart(bytes),count);
}
export async function parseArchiveChunk(bytes,count){
  if(!(bytes instanceof Uint8Array)||bytes.length>wire.HistoryArchiveMaxBytes)throw Error('Archive exceeds bound.');
  const chunk=JSON.parse(decode.decode(bytes));
  if(!exact(chunk,['v','entries'])||chunk.v!==2||!Array.isArray(chunk.entries)||chunk.entries.length!==count||count<1||count>wire.HistoryArchiveMaxEntries)throw Error('Invalid archive chunk.');
  const children=new Set();
  for(const entry of chunk.entries){
    if(!exact(entry,['envelope','blobs'])||!entry.envelope||typeof entry.envelope!=='object'||!Array.isArray(entry.blobs)||entry.blobs.length>8)throw Error('Invalid archive entry.');
    const env=wire.parseEnvelope(entry.envelope);
    if(children.has(env.id))throw Error('Duplicate archive child.');
    children.add(env.id);
    if(env.v!==wire.Version2||env.kind!=='message'||env.ts<=0||!wire.validID(env.id)||!wire.validAddress(env.from)||!wire.validAddress(env.to)||!env.ct.length||env.ct.length>wire.MaxCiphertext||env.sig.length!==64||env.attn||env.chan||env.session||env.fallback)throw Error('Archive child is not inert.');
    const refs=new Set();
    for(const ref of env.blobs){
      if(!wire.validID(ref.id)||!wire.validHash(ref.sha256)||!Number.isSafeInteger(ref.size)||ref.size<1||refs.has(ref.id))throw Error('Invalid archive child blob reference.');
      refs.add(ref.id);
    }
    const ids=new Set();
    for(const blob of entry.blobs){
      if(!exact(blob,['id','ct'])||!wire.validID(blob.id)||typeof blob.ct!=='string'||ids.has(blob.id))throw Error('Invalid archive structural blob.');
      ids.add(blob.id);
      const ref=env.blobs.find(r=>r.id===blob.id),ct=wire.unb64(blob.ct,'archive structural ciphertext');
      if(!ref||ct.length!==ref.size||wire.hex(await wire.sha256(ct))!==ref.sha256)throw Error('Corrupt archive structural ciphertext.');
    }
  }
  return chunk;
}
// A child staged again after its part ends keeps that part's requirements:
// an erased copy can no longer be classified from its plaintext. Group
// proof/context carriers keep their own exact required_cap across repacks.
const inheritedRequired=(child,job)=>{
  const bases=[wire.steerRequirementBase(child.required_cap),wire.steerRequirementBase(job.required_cap)];
  const proactive=bases.some(b=>b===wire.CapProactiveAgent||b===wire.CapTopicContext+"+"+wire.CapProactiveAgent);
  const snapshot=bases.some(b=>b===wire.CapTopicContext||b===wire.CapTopicContext+"+"+wire.CapProactiveAgent);
  const guest=wire.guestAgentCopy(child)||wire.guestAgentCopy(job);
  const steer=wire.steerCopy(child)||wire.steerCopy(job);
  const audience=wire.conversationAudienceCopy(child)||wire.conversationAudienceCopy(job);
  if(!proactive&&!snapshot&&!guest&&!steer&&!audience)return {};
  const base=snapshot?(proactive?wire.CapTopicContext+"+"+wire.CapProactiveAgent:wire.CapTopicContext):proactive?wire.CapProactiveAgent:(wire.steerRequirementBase(child.required_cap)||wire.steerRequirementBase(job.required_cap)||wire.CapHistoryArchive);
  return {required_cap:wire.conversationAudienceRequirement(wire.steerRequirement(wire.guestAgentRequirement(base,guest),steer),audience)};
};
const inherited=(child,job)=>[wire.SubGroupProof,wire.SubGroupContext].includes(child.sub)?{}:({resources_cap:!!(child.resources_cap||job.resources_cap),topic_resources_cap:!!(child.topic_resources_cap||job.topic_resources_cap),revision_files_cap:!!((child.body?false:job.revision_files_cap)||wire.revisionFilesCopy(child)),shared_title_cap:!!(child.shared_title_cap||job.shared_title_cap),mention_cap:!!(child.mention_cap||job.mention_cap),organization_cap:!!(child.organization_cap||job.organization_cap),...inheritedRequired(child,job)});
export function historyArchive(e,Hold,StoreConflict,retryable){
  async function authority(manifest,from,key,checks=[]){
    return e.readSyncAuthority(manifest,from,key,e.address,e.fp,checks);
  }
  async function supported(dev){
    if(!archiveCompression()||!await e.recipientAvailable(dev)||!await e.ownHistoryAuthority(dev))return false;
    const pin=await e.store.get('pins',dev.address);
    if(!pin||pin.pending||pin.fingerprint!==dev.fingerprint)return false;
    try{
      const [ok]=await e.ctlSupport(dev.address,pin,wire.CapHistoryArchive);
      return ok;
    }catch(error){
      // Capability discovery cannot strand durable history while offline.
      // Keep the existing per-message path until support is proven.
      if(retryable(error))return false;
      throw error;
    }
  }
  // The existing source cursor and exact sealed staging rows commit together.
  // Chunk encryption and blob I/O happen later, outside production and SSE.
  async function prepare(copies,ops,checks,dev){
    if(!await e.recipientAvailable(dev,checks))throw new StoreConflict();
    const withRevisionFiles=v=>wire.revisionFilesCopy(v)?{...v,revision_files_cap:true}:v;
    const live=copies.filter(r=>r.fresh_live).map(v=>({
      s:'outbox',k:v.id,v:withRevisionFiles(v)
    }));
    copies=copies.filter(r=>!r.fresh_live);
    if(!copies.length||!await supported(dev))return [...live,...copies.map(v=>({
      s:'outbox',k:v.id,v:withRevisionFiles(v)
    })),...ops];
    if(!await e.ownHistoryAuthority(dev,checks))throw Error('Archive recipient authority changed.');
    return [...live,...copies.map(row=>{
      if(!inert.has(row.sub))throw Error('Archive source is not inert.');
      return {
        s:'outbox',k:row.id,v:{
          ...row,recipient_fp:dev.fingerprint,state:'archive_staged',archive_chunk:'',...wire.retainedAgentActionRequirements(row)
        }
      };
    }),...ops];
  }
  // Parts packed before ha2 are version 1, which an upgraded device refuses.
  // Nothing already sent may be lost: once per start, every child of such a
  // part is staged again for a version 2 part (receivers deduplicate), and
  // an unsent one stops holding the window. Children whose structural
  // ciphertext was released on acceptance are marked not delivered, so
  // history catch-up seals them afresh, as the Go client's schema step does.
  async function sweepVersion1(){
    if(e.archiveSwept)return;
    for(const job of await e.store.prefix('kv',outgoing)){
      if(!job.manifest||job.manifest.format===wire.HistoryArchiveFormat||job.swept||!['prepared','published','accepted'].includes(job.state))continue;
      const ops=[],checks=[{s:'kv',k:outgoing+job.id,v:job}];
      for(const id of job.children||[]){
        const child=await e.store.get('outbox',id);
        if(!child||child.archive_chunk!==job.id||!['archive_staged','archive_accepted'].includes(child.state))continue;
        checks.push({s:'outbox',k:id,v:child});
        const released=(child.files||[]).some(f=>!f.ct);
        ops.push({s:'outbox',k:id,v:{...child,archive_chunk:'',...(released?{state:'not_delivered',detail:'Copied again in a version 2 history part.'}:{state:'archive_staged',...inherited(child,job)})}});
      }
      const descriptor=await e.store.get('outbox',job.id);
      if(descriptor&&['queued','waiting','archive_uploading'].includes(descriptor.state)){
        checks.push({s:'outbox',k:job.id,v:descriptor});
        ops.push({s:'outbox',k:job.id,v:{...descriptor,state:'not_delivered',detail:'Replaced by a version 2 history part.'}});
      }
      ops.push({s:'kv',k:outgoing+job.id,v:{...job,ct:null,children:[],state:['prepared','published'].includes(job.state)?'expired':job.state,swept:true}});
      if(job.state==='prepared')ops.push({s:'files',k:'archive-out/'+job.id,v:undefined});
      try{await e.store.write(ops,checks);}catch(error){if(error instanceof StoreConflict)return;throw error;}
    }
    // A version 1 part still importing here can never be read again; its
    // source sends every copy in it again, so the job closes.
    for(const job of await e.store.prefix('kv',incoming)){
      if(job.state==='done'||job.manifest?.format===wire.HistoryArchiveFormat)continue;
      try{await e.store.write([{s:'kv',k:incoming+job.id,v:{...job,state:'done',error:''}},{s:'files',k:'archive/'+job.id,v:undefined}],[{s:'kv',k:incoming+job.id,v:job}]);}catch(error){if(error instanceof StoreConflict)return;throw error;}
    }
    e.archiveSwept=true;
  }
  // The signed send second of chat history text a page may carry (Go
  // archivePackFor's r.page); 0 for any other staged row.
  function pageTS(row){
    if(e.eagerHistory||row.sub!=='history'||!row.conv||!row.body||row.files?.length)return 0;
    try{const ts=wire.parseHistory(row.body).ts;return Number.isSafeInteger(ts)&&ts>0?ts:0;}catch{return 0;}
  }
  async function pack(){
    await sweepVersion1();
    // A durable terminal descriptor may outlive its receipt callback after a crash.
    const jobs=await e.store.prefix('kv',outgoing);
    for(const job of jobs){
      if(job.state!=='published')continue;
      const descriptor=await e.store.get('outbox',job.id);
      if(['delivered','expired'].includes(descriptor?.state))await receipt(descriptor);
    }
    const own=await e.store.get('kv','person');
    for(const dev of own?.devices||[]){
      if(dev.address===e.address)continue;
      // Count first: only a destination with a part to pack is read, and
      // then at most one part's rows, in packing order.
      let pending=await e.store.archivePendingCount(dev.address,dev.fingerprint),rows=[];
      if(!pending)continue;
      try{
        // Up to HistoryArchiveWindow parts travel at once. A part goes when
        // full, or when none is in flight (the newest page at once, the
        // last partial part after its predecessors); otherwise production
        // keeps filling it instead of each page making its own round trip.
        let outstanding=(await e.store.prefix('kv',outgoing)).filter(j=>j.to===dev.address&&j.recipient_fp===dev.fingerprint&&['prepared','published'].includes(j.state)).length;
        const pageEntries=windowRows();
        while(pending>0&&outstanding<wire.HistoryArchiveWindow){
          if(outstanding>0&&pending<pageEntries)break; // cannot be full yet
          rows=await e.store.archivePending(dev.address,dev.fingerprint,wire.HistoryArchivePackEntries);
          if(!rows.length)break;
          // Go archivePackFor (MEL-646): chat history text, DM and group,
          // goes as pages of one chat each, named with the chat and the
          // signed send seconds they span; group proofs and contexts, sync
          // state and carried files go eagerly, and first, since a reader
          // admits a page's group turns against them. Rows of another kind
          // or chat are left for their own part, so carriers staged between
          // turns never cut a chat into short pages.
          const lead=rows.find(r=>!pageTS(r))||rows[0],page=pageTS(lead)?lead.conv:'';
          const maxEntries=page?pageEntries:wire.HistoryArchivePackEntries,maxBytes=page?wire.HistoryPageMaxBytes:wire.HistoryArchiveMaxBytes;
          let first=0,last=0,skipped=false;
          const checks=[],{
            own,pin
          }=await gate(lead,checks),entries=[],chosen=[];
          let size=utf8.encode(JSON.stringify({v:2,entries:[]})).length,full=false;
          for(const row of rows){
            const ts=pageTS(row);
            if(page?!ts||row.conv!==page:ts){skipped=true;continue;} // complete: another kind or chat follows in its own part
            const current=await e.groupRead(checks,'outbox',row.id);
            if(current?.state!=='archive_staged'||current.archive_chunk)break;
            const envelope=JSON.parse(row.envelope),env=wire.parseEnvelope(envelope),blobs=[];
            for(const f of row.files||[]){
              const ref=env.blobs.find(b=>b.id===f.attachment.blob.id);
              if(!ref||!f.ct||f.ct.length!==ref.size||wire.hex(await wire.sha256(f.ct))!==ref.sha256)throw Error('Archive structural ciphertext unavailable.');
              blobs.push({
                id:ref.id,ct:wire.b64(f.ct)
              });
            }
            const entry={
              envelope,blobs
            },grown=size+utf8.encode(JSON.stringify(entry)).length+(entries.length?1:0);
            if(grown>maxBytes){
              if(!entries.length)throw Error('One archive record exceeds the part bound.');
              full=true;
              break;
            }
            size=grown;
            entries.push(entry);
            chosen.push(current);
            if(ts){first=first?Math.min(first,ts):ts;last=Math.max(last,ts);}
            if(entries.length===maxEntries){full=true;break;}
          }
          full||=skipped;
          if(!entries.length||!full&&outstanding>0)break;
          // A chat's first page goes at once (its newest messages); later
          // pages wait to be full, or for the chat's end or catch-up's.
          if(page&&!full&&(await e.historyBook())[dev.address]?.state==='running'&&(await e.store.prefix('kv',outgoing)).some(j=>j.to===dev.address&&j.recipient_fp===dev.fingerprint&&j.page?.conv===page))break;
          const sealed=await wire.encryptFile(await compressPart(utf8.encode(JSON.stringify({
            v:2,entries
          }))),page?wire.historyPageName({conv:page,first,last}):'agentnet-history-v2.json.gz',await e.pubOf(pin)),id=wire.newID();
          const manifest={
            v:1,person:own.person,roster:own.hash,count:entries.length,format:wire.HistoryArchiveFormat
          };
          const shared_title_cap=chosen.some(row=>row.shared_title_cap);
          const resources_cap=chosen.some(row=>row.resources_cap||wire.conversationResources(row.topic_event)||row.sub==='history'&&row.body&&wire.conversationResources(wire.parseHistory(row.body).topic_event));
          const topic_resources_cap=chosen.some(row=>row.topic_resources_cap||wire.scopedResources(row)||row.sub==='history'&&row.body&&wire.scopedResources(wire.parseHistory(row.body)));
          const revision_files_cap=chosen.some(wire.revisionFilesCopy);
          const mention_cap=chosen.some(row=>row.mention_cap||row.required_cap===wire.CapMentionReaction),organization_cap=chosen.some(row=>row.organization_cap||row.required_cap===wire.CapAgentOrganization);
          const proactive=chosen.some(row=>[wire.CapProactiveAgent,wire.CapTopicContext+"+"+wire.CapProactiveAgent].includes(wire.steerRequirementBase(row.required_cap))||row.sub==='history'&&row.body&&wire.proactiveAgent({...wire.parseHistory(row.body),conv:row.conv}));
          let snapshot=false;for(const row of chosen)snapshot ||= await e.snapshotCopy(row);
          const baseRequirement=snapshot?(proactive?wire.CapTopicContext+"+"+wire.CapProactiveAgent:wire.CapTopicContext):proactive?wire.CapProactiveAgent:wire.CapHistoryArchive;
          const required_cap=wire.conversationAudienceRequirement(wire.steerRequirement(wire.guestAgentRequirement(baseRequirement,chosen.some(wire.guestAgentCopy)),chosen.some(wire.steerCopy)),chosen.some(wire.conversationAudienceCopy));
          await gate(lead,checks);
          // The sealed part lives in the files store until it is uploaded:
          // job rows are scanned on every wake and stay small.
          await e.store.write([{
            s:'files',k:'archive-out/'+id,v:{ct:sealed.ct,history_part:true}
          },{
            s:'kv',k:outgoing+id,v:{
              id,to:rows[0].to,recipient_fp:rows[0].recipient_fp,manifest,attachment:sealed.attachment,required_cap,mention_cap,organization_cap,shared_title_cap,resources_cap,topic_resources_cap,revision_files_cap,order:chosen[0].send_order??chosen[0].at,state:'prepared',children:chosen.map(r=>r.id),...(page?{page:{conv:page,first,last}}:{})
            }
          },...chosen.map(row=>({
            s:'outbox',k:row.id,v:{
              ...row,archive_chunk:id,...(wire.revisionFilesCopy(row)?{revision_files_cap:true}:{})
            }
          }))],checks);
          pending-=chosen.length;
          outstanding++;
        }
      }catch{
        await sourceFailure(rows[0]);
      }
    }
  }
  async function sourceFailure(row){
    if(!row)return;
    const current=await e.store.get('outbox',row.id);
    if(current?.state==='archive_staged')await e.store.write([{
      s:'outbox',k:row.id,v:{
        ...current,detail:'Archive catch-up remains incomplete; its recipient authority, structural ciphertext or size needs attention.'
      }
    }],[{
      s:'outbox',k:row.id,v:current
    }]);
  }
  async function gate(row,checks=[]){
    const own=await e.groupRead(checks,'kv','person'),dev=own?.devices.find(d=>d.address===row.to&&d.fingerprint===row.recipient_fp);
    if(!dev||!await e.ownHistoryAuthority(dev,checks))throw Error('Archive destination is no longer a current own human device.');
    if(!await e.recipientAvailable(dev,checks))throw Object.assign(Error('That device was removed from the server.'),{code:'recipient_revoked'});
    const pin=await e.groupRead(checks,'pins',dev.address),[ok]=await e.ctlSupport(dev.address,pin,wire.CapHistoryArchive);
    if(!await e.recipientAvailable(dev,checks))throw Object.assign(Error('That device was removed from the server.'),{code:'recipient_revoked'});
    if(!ok)throw Object.assign(Error('Archive reader capability unavailable.'),{code:'history_archive_unsupported'});
    if(wire.steerCopy(row))await e.followupDeliveryGate(row);
    return {
      own,dev,pin
    };
  }
  async function admit(n,env,pin){
    const manifest=wire.parseHistoryArchive(n.body),checks=[],page=wire.parseHistoryPageName(n.attachments[0]?.name);
    await authority(manifest,env.from,pin.fingerprint,checks);
    const key=incoming+env.id,prior=await e.groupRead(checks,'kv',key);
    if(prior&&(JSON.stringify(prior.manifest)!==JSON.stringify(manifest)||JSON.stringify(prior.attachment)!==JSON.stringify(n.attachments[0])||prior.from_key!==pin.fingerprint))throw new Hold('invalid','Conflicting archive descriptor.');
    const order=prior?prior.order:Math.max(e.now(),(await e.groupRead(checks,'kv','history-archive/in-order')||0)+1);
    const ops=prior?[]:[{
      s:'kv',k:key,v:{
        id:env.id,from:env.from,from_key:pin.fingerprint,manifest,attachment:n.attachments[0],index:0,order,state:'pending',...(page?{conv:page.conv,first:page.first,last:page.last,keep:true}:{})
      }
    },{s:'kv',k:'history-archive/in-order',v:order}];
    ops.checks=checks;
    // A page part (Go admitHistoryArchive) is catalogued and acknowledged at
    // once: its ciphertext stays on the Hub until this device scrolls back,
    // and the source's window is not held hostage to unread pages. The ack
    // asks the Hub to keep it past delivery (Go pageAttachments), or releases
    // a page already imported, unavailable or deleted past here.
    ops.archivePending=!page&&!prior?.retained;
    if(page)ops.archiveAttachments=prior&&(prior.state==='done'||prior.state==='gone'||prior.released||(e.deletedAt?.get(page.conv)||0)>=page.last)?'release':'keep';
    ops.archive=true;
    return ops;
  }
  async function uploadPass(){
    for(const row of (await e.store.prefix('kv',outgoing)).sort((a,b)=>(a.order??0)-(b.order??0)||a.id.localeCompare(b.id))){
      if(e.closing||!e.connected)return;
      if(row.state!=='prepared')continue;
      try{
        const checks=[];
        await gate(row,checks);
        const part=await e.store.get('files','archive-out/'+row.id);
        if(!part?.ct)throw Error('Archive part ciphertext unavailable.');
        await e.uploadBlob(row.to,row.attachment.blob,part.ct);
        const {
          pin
        }=await gate(row,checks),at=e.now(),body=JSON.stringify(row.manifest);
        const envelope=await wire.seal({
          v:2,id:row.id,from:e.address,to:row.to,ts:Math.floor(at/1000),kind:'message',sub:wire.SubHistoryArchive,replica:true,body,attachments:[row.attachment]
        },e.keys,await e.pubOf(pin));
        const previous=await e.groupRead(checks,'kv',outgoing+row.id);
        if(previous?.state!=='prepared')continue;
        await e.store.write([{
          s:'outbox',k:row.id,v:{
            id:row.id,to:row.to,recipient_fp:row.recipient_fp,sub:wire.SubHistoryArchive,body,envelope,at,aside:true,state:'queued',required_cap:row.required_cap||wire.CapHistoryArchive,mention_cap:row.mention_cap,organization_cap:row.organization_cap,shared_title_cap:row.shared_title_cap,resources_cap:row.resources_cap,topic_resources_cap:row.topic_resources_cap,revision_files_cap:row.revision_files_cap,attachments:[row.attachment],files:[{
              attachment:row.attachment,uploaded:true
            }]
          }
        },{
          s:'kv',k:outgoing+row.id,v:{
            ...row,state:'published'
          }
        },{s:'files',k:'archive-out/'+row.id,v:undefined}],checks);
        e.queueOutbox();
      }catch{
        const current=await e.store.get('kv',outgoing+row.id);
        if(current?.state==='prepared'&&current.error!=='transfer_pending')try{await e.store.write([{
          s:'kv',k:outgoing+row.id,v:{
            ...current,error:'transfer_pending'
          }
        }],[{s:'kv',k:outgoing+row.id,v:current}]);}catch(error){if(!(error instanceof StoreConflict))throw error;}
      }
    }
  }
  // Go archivePagesReady: requested pages, then any part already started (a
  // restart mid-page finishes it), eager parts, then a chat's recent window:
  // its newest waiting page while fewer than one page of rows is imported at
  // or above it (judged by send-second range, ties counting as recent: a held
  // descriptor can be admitted after an older one). A source's first page
  // can be a sliver (whatever its first paced turns staged), so the window is
  // topped up page by page, newest first, as TDLib asks getChatHistory again
  // when it returns fewer messages than asked. A gone page, or a finished one
  // of unknown size, counts as full. Live messages never hide recent history.
  // Telegram getHistory loads older text only when the view asks
  // for it (td MessagesManager get_history_impl).
  const windowRows=()=>e.historyPageEntries>0&&e.historyPageEntries<wire.HistoryPageEntries?e.historyPageEntries:wire.HistoryPageEntries;
  function pageWanted(job,shown){
    if(!job.conv)return true;
    if((e.deletedAt?.get(job.conv)||0)>=job.last)return false;
    if(job.requested&&job.error)return false; // the reader's retry clears the error (Go RequestOlderHistory)
    if(job.requested||job.index>0)return true; // ciphertext kept here by an earlier build alone is not a start
    return (shown.get(job.conv)?.fullAt||0)<job.last;
  }
  // Keep only the newest finished pages needed to fill a chat's window.
  // A page at the cutoff sees the full window too, including same-second ties.
  function ended(shown,j,limit){
    if(!j?.conv||(j.state!=='done'&&j.state!=='gone'))return;
    let recent=shown.get(j.conv);
    if(!recent)shown.set(j.conv,recent={pages:[],fullAt:0});
    if(recent.fullAt>=j.last)return;
    recent.pages.push([j.last,j.state==='gone'||!(j.index>0)?limit:j.index]);
    recent.pages.sort((a,b)=>b[0]-a[0]);
    let rows=0;
    const full=recent.pages.findIndex(([,n])=>(rows+=n)>=limit);
    if(full<0)return;
    recent.fullAt=recent.pages[full][0];
    recent.pages.length=full+1;
  }
  // Go dropKeptPages: page ciphertext an earlier build kept here ahead of a
  // request that will never be imported (its chat was deleted past it, or
  // the page ended unavailable) is removed. A page deleted past here is
  // released on the Hub once (Go historyPageKeepSchema). A waiting page an
  // earlier build catalogued with a plain ack is acknowledged once more with
  // keep (Go historyPageKeepSchema's last step); nothing is fetched.
  async function dropKept(jobs){
    let mightHaveChanged=false;
    for(const job of jobs){
      if(!job.conv||job.state==='done')continue;
      if(!job.keep&&!job.released&&job.state!=='gone'&&(e.deletedAt?.get(job.conv)||0)<job.last){
        mightHaveChanged=true;
        try{await e.store.write([{s:'kv',k:incoming+job.id,v:{...job,keep:true}},{s:'receipts',k:job.id,v:{id:job.id,state:'delivered',attachments:'keep'}}],[{s:'kv',k:incoming+job.id,v:job}]);e.flushReceipts().catch(()=>{});}
        catch(error){if(!(error instanceof StoreConflict))throw error;}
        continue;
      }
      const release=!job.released&&job.state!=='gone'&&(e.deletedAt?.get(job.conv)||0)>=job.last;
      if(!release&&!job.retained)continue;
      if(!release&&job.state!=='gone'&&(e.deletedAt?.get(job.conv)||0)<job.last)continue;
      mightHaveChanged=true;
      try{
        await e.store.write([{s:'kv',k:incoming+job.id,v:{...job,retained:false,...(release?{released:true}:{})}},{s:'files',k:'archive/'+job.id,v:undefined},...(release?[releaseOp(job)]:[])],[{s:'kv',k:incoming+job.id,v:job}]);
        if(release)e.flushReceipts().catch(()=>{});
      }
      catch(error){if(!(error instanceof StoreConflict))throw error;}
    }
    return mightHaveChanged;
  }
  async function importPass(){
    await sweepVersion1();
    let all=await e.store.prefix('kv',incoming);
    if(await dropKept(all))all=await e.store.prefix('kv',incoming);
    const shown=new Map(),limit=windowRows(),waiting=[];
    for(const j of all){
      if(j.state==='done'||j.state==='gone')ended(shown,j,limit);
      else waiting.push(j);
    }
    // A chat with nothing imported yet goes before another chat's top-up.
    const rank=j=>j.conv&&j.requested?0:!j.conv&&j.retained||j.index>0?1:!j.conv?2:shown.has(j.conv)?4:3;
    waiting.sort((a,b)=>(a.order??0)-(b.order??0)||a.id.localeCompare(b.id));
    waiting.sort((a,b)=>rank(a)-rank(b)||(a.conv&&b.conv?b.last-a.last:0));
    for(let job of waiting){
      if(e.closing)return;
      if(!pageWanted(job,shown))continue;
      const startIndex=job.index;
      let published=startIndex,publishedAt=0;
      try{
        const checks=[];
        await authority(job.manifest,job.from,job.from_key,checks);
        let retained=await e.store.get('files','archive/'+job.id),chunk=null;
        if(!retained){
          if(!e.connected)return;
          let ct;
          try{ct=await e.getBytes('/v1/blobs/'+job.attachment.blob.id+'/data',job.attachment.blob.size);}
          catch(error){
            // A page whose ciphertext the Hub no longer holds is terminal:
            // the chat shows "unavailable" instead of retrying forever.
            if(job.conv&&error?.status===404){
              const current=await e.store.get('kv',incoming+job.id);
              if(current)await e.store.write([{s:'kv',k:incoming+job.id,v:{...current,state:'gone',requested:false,error:'gone'}},releaseOp(current)],[{s:'kv',k:incoming+job.id,v:current}]);
              e.flushReceipts().catch(()=>{});
              e.changed(true);
              continue;
            }
            throw error;
          }
          // Both hashes/decryption must pass before the descriptor can be acked.
          chunk=await parseArchivePart(await wire.decryptFile(ct,job.attachment,e.keys),job.manifest.count);
          await authority(job.manifest,job.from,job.from_key,checks);
          const current=await e.groupRead(checks,'kv',incoming+job.id);
          job={
            ...current,retained:true,state:'importing',error:''
          };
          await e.store.write([{
            s:'files',k:'archive/'+job.id,v:{
              ct
            }
          },{
            s:'kv',k:incoming+job.id,v:job
          },...(job.conv?[]:[{
            s:'receipts',k:job.id,v:{
              id:job.id,state:'delivered'
            }
          }])],checks);
          retained={
            ct
          };
          e.flushReceipts().catch(()=>{
          });
        }
        // The first fetch already decrypted and parsed this part; only a
        // resumed import (after a restart) reads the retained copy.
        chunk||=await parseArchivePart(await wire.decryptFile(retained.ct,job.attachment,e.keys),job.manifest.count);
        while(job.index<chunk.entries.length){
          if(e.closing)return;
          await importEntry(job,chunk.entries[job.index]);
          job=await e.store.get('kv',incoming+job.id);
          const now=performance.now();
          if(published===startIndex||job.index-published>=32||now-publishedAt>=500){
            e.changed(true);
            published=job.index;
            publishedAt=now;
          }
          await yieldTurn();
        }
      }catch{
        const key=incoming+job.id,current=await e.store.get('kv',key);
        if(!current||current.state==='done'||current.state==='gone'||current.released)continue;
        // Go pageSourceGone: a page whose writer has since left this person
        // (removed, revoked or re-keyed) can never be admitted: unavailable.
        const own=current.conv&&await e.store.get('kv','person');
        const gone=own&&!own.devices?.some(d=>d.address===current.from&&d.fingerprint===current.from_key);
        if(gone||current.error!=='import_pending'){
          const next=gone?{...current,state:'gone',requested:false,error:'gone'}:{...current,error:'import_pending'};
          const checks=[{s:'kv',k:key,v:current}];
          if(gone)checks.push({s:'kv',k:'person',v:own});
          try{await e.store.write([{s:'kv',k:key,v:next},...(gone?[releaseOp(current)]:[])],checks);}
          catch(error){if(error instanceof StoreConflict)continue;throw error;}
          if(gone)e.flushReceipts().catch(()=>{});
          if(gone||current.requested)e.changed(true,current.conv);
        }
      }finally{
        if(job?.conv)ended(shown,await e.store.get('kv',incoming+job.id),limit);
        if(job?.index>published)e.changed(true);
        if(job?.index>startIndex&&!e.closing)e.retryHeld().catch(()=>{});
      }
    }
  }
  // releaseOp: the delivered ack that releases page job's ciphertext on the
  // Hub (Go pageAttachments): written with the change that ends its wait.
  const releaseOp=job=>({s:'receipts',k:job.id,v:{id:job.id,state:'delivered',attachments:'release'}});
  async function importEntry(job,entry){
    const data=JSON.stringify(entry.envelope),env=wire.parseEnvelope(data),checks=[];
    await authority(job.manifest,job.from,job.from_key,checks);
    if(env.from!==job.from||env.to!==e.address)throw Error('Archive child endpoint mismatch.');
    const pin=await e.groupRead(checks,'pins',job.from),n=await wire.open(data,e.keys,e.address,await e.pubOf(pin));
    if(!inert.has(n.sub)||n.kind!=='message'||n.target||n.pid&&![wire.SubGroupProof,wire.SubGroupContext].includes(n.sub)||n.sub==='history'&&!n.replica)throw Error('Archive child is not inert history.');
    const blobOps=[];
    for(const b of entry.blobs){
      const ref=env.blobs.find(r=>r.id===b.id);
      if(!ref||![wire.SubGroupProof,wire.SubGroupContext].includes(n.sub))throw Error('Unreferenced archive structural blob.');
      const ct=wire.unb64(b.ct,'archive ciphertext');
      if(ct.length!==ref.size||wire.hex(await wire.sha256(ct))!==ref.sha256)throw Error('Corrupt archive structural ciphertext.');
      blobOps.push({
        s:'files',k:'ct/'+b.id,v:{
          ct
        }
      });
    }
    if(blobOps.length)await e.store.write(blobOps,checks);
    await e.importArchiveChild(data,env,job,checks);
  }
  function worker(name,work){
    const running=name+'Run',again=name+'Again';
    e[again]=true;
    if(!e[running])e[running]=(async()=>{
      do{
        e[again]=false;
        await work();
      }
      while(e[again]&&!e.closing);
    })().finally(()=>{
      e[running]=null;
      // A wake that came after the last pass ended but before this
      // cleared would otherwise be lost (a receipt opening the window).
      if(e[again]&&!e.closing)worker(name,work);
    });
    return e[running];
  }
  function wake(){
    const upload=worker('archiveUpload',async()=>{
      if(e.connected&&!e.closing){
        await pack();
        await uploadPass();
      }
    });
    const incoming=worker('archiveImport',importPass);
    const running=Promise.allSettled([upload,incoming]);
    e.archiveRun=running;
    running.finally(()=>{
      if(e.archiveRun===running)e.archiveRun=null;
    });
    return running;
  }
  async function receipt(row){
    const key=outgoing+row.id,job=await e.store.get('kv',key);
    if(!job||['accepted','expired'].includes(job.state))return;
    if(!['delivered','expired'].includes(row.state))return;
    const ops=[],checks=[{s:'kv',k:key,v:job}];
    for(const id of job.children){
      const child=await e.store.get('outbox',id);
      checks.push({s:'outbox',k:id,v:child});
      if(['archive_staged','not_delivered'].includes(child?.state)&&child.archive_chunk===row.id)ops.push({
        s:'outbox',k:id,v:{
          ...child,...(row.state==='expired'?{state:'archive_staged',archive_chunk:'',...inherited(child,job)}:{state:'archive_accepted',...(child.files?{files:child.files.map(file=>({...file,ct:null}))}:{})})
        }
      });
    }
    ops.push({
      s:'kv',k:key,v:{
        ...job,state:row.state==='expired'?'expired':'accepted',children:[] // a terminal job is never read for its children again
      }
    });
    try{await e.store.write(ops,checks);}
    catch(error){if(error instanceof StoreConflict)return receipt(row);throw error;}
    e.runHistory().catch(()=>{
    });
    wake().catch(()=>{
    });
  }
  // On-demand page parts (MEL-646) reach dev: catch-up then fills each
  // chat's first window before its ordinary walk (MEL-942). Unproven support
  // keeps the ordinary order.
  async function onDemand(dev){
    if(e.eagerHistory)return false;
    try{return await supported(dev);}catch{return false;}
  }
  return {
    prepare,admit,gate,wake,receipt,onDemand,windowRows
  };
}
