// An unavailable initial list and a dropped stream exercise different retry paths.
const baseConnectionAPI=host.api;
let connectionReads=0;
host.api=async(path,body)=>{
 if(path.startsWith('/api/overview')){
  const n=++connectionReads;
  if(n!==1)await pause(writeDelay||140);
  if(n<=2)throw Error('Synthetic workspace unavailable '+n);
 }
 return baseConnectionAPI(path,body);
};

// --- actions ---
const loadFailure=title=>[...scope().querySelectorAll('[role="alert"]')].find(el=>shown(el)&&el.textContent.includes(title));
const chatsFailed=()=>loadFailure('Your chats didn’t load');
const requestsFailed=()=>loadFailure('Couldn’t load what needs you');
const retryButtons=()=>buttons().filter(b=>label(b)==='Try again'||label(b)==='Connecting…');
const connecting=brief(()=>{
 const buttons=retryButtons();
 return buttons.length>0&&buttons.every(b=>b.disabled&&label(b)==='Connecting…')&&buttons.some(onScreen);
});
assert(connectionReads===1&&chatsFailed(),'exact first list refused');
await tap('connectchoices.chats',control('Try again',chatsFailed()),connecting,'both retry controls show one attempt',
 ()=>connectionReads===2&&visibleText('Synthetic workspace unavailable 2')&&control('Try again',chatsFailed())?.disabled===false);
await tap('connectchoices.requests',button(/^Requests/),()=>onScreen(requestsFailed()),'Requests retains the failed workspace and offers retry');
await retire();
await tap('connectchoices.requests-retry',control('Try again',requestsFailed()),connecting,'retry from Requests updates both buttons',
 ()=>connectionReads===3&&!requestsFailed()&&retryButtons().length===0&&[...scope().querySelectorAll('h1,h2')].some(e=>e.textContent==='Requests'&&onScreen(e)));
await tap('connectchoices.chats-return',button(/^Chats/),()=>!!initialChat(),'the recovered chat list is usable');
await retire();
for(const fn of [...listeners])fn({type:'disconnect'});
await until(()=>control('Try again')&&visibleText('Connection lost.'),'transport loss visible');
const before=connectionReads;
await tap('connectchoices.retry-now',control('Try again'),connecting,'manual retry interrupts the scheduled delay and shows the current attempt',
 ()=>connectionReads===before+1&&retryButtons().length===0&&!visibleText('Connection lost.')&&!!initialChat());
assert(listeners.size===1,'exactly one replacement stream');
