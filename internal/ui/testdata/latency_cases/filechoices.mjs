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
const requestPending=count=>brief(()=>get()?.disabled===true&&
 reports.apiCalls.filter(call=>call.path==='/api/file/request').length===count&&
 fileRequests.filter(attempt=>attempt.result!==undefined).length===count-1);
await tap('filechoices.request-refused',get(),requestPending(1),'the exact Get it button disables while the request waits',
 ()=>fileRequests.length===1&&fileRequests[0].result==='refused'&&get()?.disabled===false&&visibleText('Synthetic attachment request refused'));
await tap('filechoices.request-retry',get(),requestPending(2),'retry disables the same file button before confirmation',
 ()=>fileRequests.length===2&&fileRequests[1].result==='requested'&&!get()&&active('[title="'+remoteName+'"]')?.parentElement.textContent.includes('asked the device it came from for it'));

const canvas=document.createElement('canvas');
canvas.width=64;
canvas.height=48;
const context=canvas.getContext('2d');
const stream=canvas.captureStream(25);
const recorder=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8'});
const chunks=[];
const recorded=new Promise(resolve=>{
 recorder.ondataavailable=event=>chunks.push(event.data);
 recorder.onstop=()=>resolve(new Blob(chunks,{type:'video/webm'}));
});
recorder.start();
for(const color of ['#369','#c63','#396']){
 context.fillStyle=color;
 context.fillRect(0,0,64,48);
 await pause(60);
}
recorder.stop();
const clip=new Uint8Array(await (await recorded).arrayBuffer());
stream.getTracks().forEach(track=>track.stop());
const videoID='c'.repeat(32),albumID='d'.repeat(32),videoName='fixture-inline.webm',albumName='fixture-album.webm';
presentationFiles.set(videoID+':0',clip);
presentationFiles.set(albumID+':0',clip);
const still=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
presentationFiles.set(albumID+':1',new Uint8Array(await still.arrayBuffer()));
const movie=name=>({index:0,name,size:clip.length,openable:true});
addFile(videoID,movie(videoName));
addFile(albumID,movie(albumName));
view.messages.at(-1).attachments.push({index:1,name:'fixture-album.png',size:still.size,openable:true});
emit();
const inlinePlay=()=>control('Play video '+videoName);
const videoGroup=()=>active('[role="group"][aria-label="Video '+videoName+'"]');
const inlinePlayer=()=>videoGroup()?.querySelector('video');
const videoReady=el=>el?.readyState>=2&&el.videoWidth===64&&el.videoHeight===48;
await until(inlinePlay,'incoming video offers Play');
inlinePlay().scrollIntoView({block:'nearest'});
await until(()=>inlinePlay()?.getAttribute('data-poster')==='ready','poster read finishes before Play');
await tap('filechoices.video-play',inlinePlay(),brief(()=>inlinePlay()?.getAttribute('aria-busy')==='true'&&!!control('Close video '+videoName)),
 'video shows loading and Close immediately',()=>videoReady(inlinePlayer()));
await tap('filechoices.video-close',control('Close video '+videoName),()=>!!inlinePlay()&&!inlinePlayer(),
 'Close unloads decoded video and restores Play',()=>!!inlinePlay()&&!inlinePlayer()&&!control('Close video '+videoName));

const tile=()=>control('Open video '+albumName);
const albumVideo=()=>active('[role="dialog"] [role="group"][aria-label="Video '+albumName+'"]');
await until(tile,'album offers the exact video tile');
await tap('filechoices.album-video',tile(),()=>!!albumVideo()&&!!control('Close video '+albumName,albumVideo()),
 'album opens the selected video card while its read is pending',
 ()=>videoReady(albumVideo()?.querySelector('video')));
