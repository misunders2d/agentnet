// A synthetic needs-human result in the chat, with an exact continuation.
const choiceQuestion='Which approved budget applies to this request?';
const choiceAnswer='Use the approved December budget.';
const choiceRefusal='Synthetic continuation response unavailable';
const choiceID='d'.repeat(32);
const continuation={host:overview.me.address,id:choiceID,key:overview.me.fingerprint,attempt:2};
view.messages.push({...clone(view.messages.at(-1)),id:choiceID,lid:choiceID,dir:'in',
 from:peer.address,kind:'question',body:'Check the December budget',at:now,
 state:'needs_human',job_detail:choiceQuestion,continuation,actions:['resolve']});
const choiceAPI=host.api,choicePath='/api/operator/decide';
let answerAttempts=0;
host.api=async(path,body)=>{
 if(path!==choicePath)return choiceAPI(path,body);
 assert(body.host===continuation.host&&body.id===choiceID&&body.key===continuation.key&&
  body.attempt===2&&body.action==='continue'&&body.expect==='needs_human'&&
  body.text===choiceAnswer&&!!body.send_id,'answer binds the exact continuation and text');
 await pause(25);
 if(++answerAttempts===1)throw Error(choiceRefusal);
 return {note:'Fixture continuation submitted'};
};

// --- actions ---
await chat();
const turn=()=>root.querySelector('[data-mid="'+choiceID+'"] [data-agent-needs-you]');
const answerSheet=()=>sheet('Answer your agent');
const answerField=()=>answerSheet()?.querySelector('textarea');
const calls=()=>reports.apiCalls.filter(c=>c.path===choicePath);
const status=(state,words)=>{
 const slot=turn()?.querySelector('[data-attention-reply="'+state+'"]');
 const paragraphs=slot?.querySelectorAll('p');
 return onScreen(paragraphs?.[0])&&paragraphs[0].textContent===choiceAnswer&&
  onScreen(paragraphs[1])&&paragraphs[1].textContent.includes(words);
};
const sending=brief(()=>status('pending','Sending answer… Not yet confirmed.'));
const retry=()=>turn()&&control('Retry exact answer',turn());
await until(turn,'inline needs-human turn');
await tap('messagechoices.reply',control('Reply',turn()),
 ()=>onScreen(answerField())&&answerSheet().textContent.includes(choiceQuestion),
 'answer sheet shows the exact question',()=>onScreen(answerField())&&calls().length===0);
await fill('messagechoices.answer',answerField(),choiceAnswer,
 ()=>answerField()?.value===choiceAnswer&&!control('Send answer',answerSheet())?.disabled,
 'exact answer typed and Send answer available');
await tap('messagechoices.send-refused',control('Send answer',answerSheet()),sending,
 'inline answer becomes visibly pending',
 ()=>!answerSheet()&&status('failed',choiceRefusal)&&onScreen(retry())&&
  calls().length===1&&calls()[0].ok===false);
await retire();
await tap('messagechoices.retry',retry(),sending,'same inline answer returns to pending',
 ()=>status('submitted','Answer submitted. Waiting for the updated request.')&&
  calls().length===2&&calls()[1].ok===true&&
  JSON.stringify(calls()[0].request)===JSON.stringify(calls()[1].request)&&!retry());
