// The host advertises the Windows capability. Never touch system audio.
const soundAPI=host.api,soundWrites=[];
overview.notify.sound=true;
let soundSaved={source:'system',respect_dnd:false,volume:100,revision:0},soundRefusal=true;
host.api=async(path,body)=>{
 if(path!=='/api/notify/sound'&&path!=='/api/notify/sound-preview')return soundAPI(path,body);
 if(body===undefined)return clone(soundSaved);
 soundWrites.push({path,body});
 await pause(70);
 if(path==='/api/notify/sound-preview')return clone(soundSaved);
 if(soundRefusal){soundRefusal=false;throw Error('Synthetic sound write refused');}
 const {file,...settings}=body;
 soundSaved={...settings,revision:soundSaved.revision+1};
 return clone(soundSaved);
};

// --- actions ---
await settings('Notifications');
const box=()=>active('section[aria-labelledby="windows-sound-title"]');
const source=()=>box()?.querySelector('select'),volume=()=>box()?.querySelector('input[type="range"]');
const save=()=>control('Save sound settings'),preview=()=>control('Play preview');
const soundStatus=text=>[...box().querySelectorAll('[role="alert"],[role="status"]')].some(e=>e.textContent===text&&onScreen(e));
await until(()=>source()?.value==='system','saved Windows sound loaded');
await fill('soundchoices.chime',source(),'chime',()=>source().value==='chime'&&!!volume()&&!save().disabled,'chime selected and volume available');
await tap('soundchoices.preview',preview(),brief(()=>preview().disabled&&soundStatus('Starting preview…')),'preview pending without changing the saved sound',()=>soundStatus('Preview started.')&&!preview().disabled);
assert(soundWrites.length===1&&soundWrites[0].path==='/api/notify/sound-preview'&&soundWrites[0].body.source==='chime'&&soundSaved.source==='system','preview never saves');
await fill('soundchoices.default',source(),'system',()=>source().value==='system'&&!volume()&&!preview()&&save().disabled,'Windows sound selected and custom controls gone');
const choose=()=>control('Choose WAV file');
await fill('soundchoices.custom',source(),'custom',()=>source().value==='custom'&&!!choose()&&save().disabled&&preview().disabled,'missing WAV prevents preview and save');
const wav=Uint8Array.from('524946462600000057415645666d74201000000001000100401f0000803e00000200100064617461020000000001'.match(/../g),x=>parseInt(x,16));
const file=new File([wav],'Audio.wav',{type:'audio/wav'});
choose().scrollIntoView({block:'center'});await frame();
const chosen=()=>[...box().querySelectorAll('[aria-live]')].some(e=>e.textContent===file.name&&onScreen(e))&&!preview().disabled&&!save().disabled;
await measure('soundchoices.wav',()=>{
 const el=box().querySelector('input[type=file]'),dt=new DataTransfer();dt.items.add(file);el.files=dt.files;el.dispatchEvent(new Event('change',{bubbles:true}));
},chosen,'selected WAV filename visible, preview and save available',chosen,{file});
const quiet=()=>active('[role="switch"][aria-label="Respect Windows Do Not Disturb"]');
await tap('soundchoices.quiet',quiet(),()=>quiet().getAttribute('aria-checked')==='true','quiet mode selected locally');
for(const retry of [false,true]){
 const done=retry?'Sound settings saved on this device.':'Synthetic sound write refused';
 await tap(retry?'soundchoices.retry':'soundchoices.refuse',save(),brief(()=>save().disabled&&soundStatus('Saving sound settings…')&&!soundStatus('Synthetic sound write refused')),'show pending on the sound card before the host answers',()=>soundStatus(done)&&save().disabled===retry);
 const {body,path}=soundWrites.at(-1);
 assert(soundWrites.length===(retry?3:2)&&path==='/api/notify/sound'&&body.source==='custom'&&body.respect_dnd&&body.revision===0&&body.file_name===file.name&&body.file===btoa(String.fromCharCode(...wav)),'save uses exact WAV and revision once');
 assert(soundSaved.source===(retry?'custom':'system')&&source().value==='custom','refusal keeps the draft and retry saves it');
}
