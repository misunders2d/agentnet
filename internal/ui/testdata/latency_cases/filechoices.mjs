const fileChoicesAPI=host.api;
const fileRequests=[];
let requestableFile;
host.api=async(path,body)=>{
 if(path!=='/api/file/request')return fileChoicesAPI(path,body);
 const attempt={body:clone(body)};
 fileRequests.push(attempt);
 if(!writeDelay)await pause(120);
 assert(body.id===requestableFile.id&&body.index===requestableFile.file.index,'Get it targets the exact attachment');
 if(fileRequests.length===1){attempt.result='refused';throw Error('Synthetic attachment request refused');}
 requestableFile.file.availability='requested';
 attempt.result='requested';
 emit();
 return {};
};

// --- actions ---
await chat();
const recent=view.messages.at(-1);
const addFile=(id,file)=>view.messages.push({
 ...clone(recent),id,lid:id,dir:'in',from:peer.address,unread:false,body:'',attachments:[file],
});
const audioName='fixture-blocked.wav',remoteName='fixture-request.zip';
const audioID='a'.repeat(32),requestID='b'.repeat(32);
const wav=new Uint8Array(8044),header=new DataView(wav.buffer);
for(const [offset,tag] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']])wav.set(new TextEncoder().encode(tag),offset);
for(const [offset,value] of [[4,8036],[16,16],[24,8000],[28,8000],[40,8000]])header.setUint32(offset,value,true);
for(const [offset,value] of [[20,1],[22,1],[32,1],[34,8]])header.setUint16(offset,value,true);
wav.fill(128,44);
const remote={index:0,name:remoteName,size:123,availability:'requestable'};
requestableFile={id:requestID,file:remote};
addFile(requestID,remote);
addFile(audioID,{index:0,name:audioName,size:wav.length,openable:true});
const originalFile=host.file;
const reads=[];
host.file=async(id,index,dir)=>{
 if(id!==audioID)return originalFile(id,index,dir);
 assert(index===0&&dir==='in','Play reads the exact incoming audio');
 const read={settled:false};
 reads.push(read);
 if(reads.length===1){
  await pause(120);
  read.settled=true;
  throw Error('Synthetic audio read refused');
 }
 if(reads.length===2)await new Promise(resolve=>{read.release=resolve;});
 else await pause(120);
 read.settled=true;
 return {bytes:wav.slice()};
};
emit();
const group=()=>active('[role="group"][aria-label="Audio '+audioName+'"]');
const play=()=>control('Play audio '+audioName);
const close=()=>control('Close audio '+audioName);
const status=()=>group()?.querySelector('[role="status"]');
const pending=()=>play()?.getAttribute('aria-busy')==='true'&&!!close()&&status()?.textContent==='Loading audio…';
const player=()=>group()?.querySelector('audio');
const idle=()=>!!play()&&play()?.getAttribute('aria-busy')!=='true'&&!close()&&!player();
await until(play,'incoming audio offers Play');
await tap('filechoices.audio-refused',play(),brief(pending),'audio card shows loading and Close before refusal',
 ()=>reads.length===1&&reads[0].settled&&idle()&&status()?.textContent==='Synthetic audio read refused');
await tap('filechoices.audio-retry-held',play(),pending,'retry replaces the refusal with local loading',
 ()=>reads.length===2&&!!reads[1].release&&!reads[1].settled&&pending());
await tap('filechoices.audio-cancel',close(),()=>idle()&&!status(),'Close restores the idle audio card while the read is held',
 ()=>idle()&&!status()&&reads.length===2&&!reads[1].settled);
reads[1].release();
await until(()=>reads[1].settled,'cancelled read returned its bytes');
await frame();
assert(idle()&&!status(),'late bytes did not restore the cancelled audio player');
await tap('filechoices.audio-retry-play',play(),brief(pending),'Play starts one fresh read with local loading',
 ()=>reads.length===3&&reads[2].settled&&player()?.readyState>=2&&player().duration===1&&!!close());
await tap('filechoices.audio-close',close(),idle,'Close removes the decoded player and restores Play',
 ()=>idle()&&!status()&&reads.length===3);
host.file=originalFile;

const get=()=>control('Get it');
const requestPending=count=>brief(()=>control('Asking…')?.disabled===true&&!get()&&
 reports.apiCalls.filter(call=>call.path==='/api/file/request').length===count&&
 fileRequests.filter(attempt=>attempt.result!==undefined).length===count-1);
await tap('filechoices.request-refused',get(),requestPending(1),'Get it shows Asking while the request waits',
 ()=>fileRequests.length===1&&fileRequests[0].result==='refused'&&get()?.disabled===false&&visibleText('Synthetic attachment request refused'));
await tap('filechoices.request-retry',get(),requestPending(2),'the same button shows Asking before confirmation',
 ()=>fileRequests.length===2&&fileRequests[1].result==='requested'&&!get()&&active('[title="'+remoteName+'"]')?.parentElement.textContent.includes('asked the device it came from for it'));
