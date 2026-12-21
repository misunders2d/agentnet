// One other computer's report. Its synthetic host only records these decisions.
const reportHost='fixture-report/server',reportID='3'.repeat(32),reportKey='55555555-66666666-77777777-88888888';
const reportItem=(n,kind,state,excerpt,extra={})=>({id:n.toString(16).padStart(32,'0'),from:peer.address,key:reportKey,
 kind,state,blocker:state==='held'?'approval':'acceptance',since:Math.floor(Date.now()/1000)-600,attempt:2,excerpt,actionable:true,...extra});
const allowReport=reportItem(7301,'task','awaiting','Fixture report to allow',{proposal:{
 asker:peer.address,question:'Fixture proposal question',proposal:'Fixture proposed task',confirmed_by:peer.address,edited:false}});
const declineReport=reportItem(7302,'task','awaiting','Fixture report to decline');
const answerReport=reportItem(7303,'question','held','Fixture report to answer');
const stopReport=reportItem(7304,'task','running','Fixture report to stop');
const againReport=reportItem(7305,'task','failed','Fixture report to ask again');
// Its needs-human result is answered in its chat, so it must offer no row here.
const chatReport=reportItem(7306,'question','needs_human','Fixture report answered in chat');
const reportReason='Fixture reason for this exact report',reportAnswer='Fixture answer for this exact report';
overview.review=[{id:reportID,peer:reportHost,kind:'message',notice:true,why:'Requests wait there',
 excerpt:'5 requests reported',at:now,report:{host:reportHost,at:now,
 items:[allowReport,declineReport,answerReport,stopReport,againReport,chatReport]}}];
const reportWrites=new Map([
 [allowReport.id,{item:allowReport,action:'accept',text:'',state:'accepted'}],
 [declineReport.id,{item:declineReport,action:'decline',text:reportReason,state:'declined'}],
 [answerReport.id,{item:answerReport,action:'reply',text:reportAnswer}],
 [stopReport.id,{item:stopReport,action:'cancel',text:'',state:'cancel_requested'}],
 [againReport.id,{item:againReport,action:'accept',text:'',state:'queued'}],
]);
let reportInFlight=()=>{},dismissRefused=false;
const reportAPI=host.api.bind(host);
host.api=async(path,body)=>{
 if(path==='/api/act'&&body?.do==='resolve'&&body.id===reportID){
  await pause(90);
  if(!dismissRefused){dismissRefused=true;throw Error('Fixture report dismissal refused');}
  overview.review=[];emit();
  return {note:'Fixture report dismissed'};
 }
 if(path!=='/api/operator/decide')return reportAPI(path,body);
 const write=reportWrites.get(body?.id),{send_id,...request}=body||{};
 const exact=write&&{host:reportHost,id:write.item.id,key:reportKey,action:write.action,expect:write.item.state,
  attempt:2,text:write.text,report:reportID};
 assert(exact&&!write.done&&Object.keys(request).length===Object.keys(exact).length&&
  Object.entries(exact).every(([key,value])=>request[key]===value)&&(write.action!=='reply'||!!send_id),
  'exact report decision');
 await pause(90);
 reportInFlight(write.item);
 if(!write.refused){write.refused=true;throw Error(write.item.excerpt+' refused');}
 write.done=true;
 if(write.state){write.item.result={decision:'fixture',state:write.state,refused:''};emit();}
 return {note:'Fixture report decision queued'};
};

// --- actions ---
const reportTap=(id,...args)=>tap('reportchoices.'+id,...args);
const reportRow=item=>[...scope().querySelectorAll('li')].filter(el=>shown(el)&&el.textContent.includes(item.excerpt)).at(-1);
const rowChoice=(item,name)=>reportRow(item)&&control(name,reportRow(item));
const decisions=item=>reports.apiCalls.filter(c=>c.path==='/api/operator/decide'&&c.request?.id===item.id);
const checkOutcomes=(item,outcomes)=>assert(JSON.stringify(decisions(item).map(c=>c.ok))===JSON.stringify(outcomes),
 'one request per confirmed choice for '+item.excerpt);
const claimed=item=>!!reportRow(item)?.textContent.includes('Sent from here.');
const rowSays=(item,words)=>[...(reportRow(item)?.querySelectorAll('p')||[])].some(p=>onScreen(p)&&p.textContent===words);
const openChoice=(id,item,name)=>reportTap(id,rowChoice(item,name),
 ()=>onScreen(sheet(name+'?'))&&sheet(name+'?').textContent.includes(item.excerpt),'confirmation names this exact report');
const reportText=name=>sheet(name+'?')?.querySelector('textarea');

await reportTap('requests',button(/^Requests/),()=>onScreen(control(/^Reports from other computers/)),'Requests lists reports from other computers');
await reportTap('disclose',control(/^Reports from other computers/),()=>!!rowChoice(allowReport,'Allow there'),'reported requests become visible');
assert(!reportRow(chatReport),'a needs-human result is answered in its chat, never on a report row');
const proposal=reportRow(allowReport).querySelector('details');
await reportTap('proposal',proposal.querySelector('summary'),
 ()=>proposal.open&&onScreen([...proposal.querySelectorAll('p')].find(p=>p.textContent.includes('Fixture proposed task'))),
 'how this exact task was chosen becomes visible');

// Cancel discards the typed reason and sends nothing.
await openChoice('decline-open',declineReport,'Decline there');
assert(control('Decline there',sheet('Decline there?')).disabled,'a decline needs its reason');
const typeText=(id,name,value)=>fill('reportchoices.'+id,reportText(name),value,
 ()=>reportText(name)?.value===value&&control(name,sheet(name+'?'))?.disabled===false,'exact text enables this decision');
await typeText('decline-draft','Decline there','Fixture discarded reason');
const discarded=sheet('Decline there?');
await reportTap('decline-cancel',control('Cancel',discarded),()=>!discarded.isConnected,'exact confirmation closes');
checkOutcomes(declineReport,[]);
await openChoice('decline-reopen',declineReport,'Decline there');
assert(reportText('Decline there').value==='','Cancel discarded the earlier reason');
await typeText('decline-reason','Decline there',reportReason);

// The confirmation closes at input. Sample the row while its write is still held.
const actionable=[];
let watchedName='';
reportInFlight=item=>{
 assert(!claimed(item)||item===answerReport,'no result claimed while the write is held');
 if(item!==answerReport&&rowChoice(item,watchedName)?.disabled===false)actionable.push(item.excerpt);
};
const confirmReport=async(id,item,name,complete)=>{
 const dialog=sheet(name+'?');watchedName=name;
 await reportTap(id,control(name,dialog),()=>!dialog.isConnected,'exact confirmation closes with no result claimed',complete);
};
for(const [id,item,name,result] of [
 ['decline',declineReport,'Decline there','was declined'],
 ['allow',allowReport,'Allow there','was accepted'],
 ['stop',stopReport,'Stop there','is stopping'],
 ['again',againReport,'Ask again there','is queued'],
]){
 if(item!==declineReport)await openChoice(id+'-open',item,name);
 await confirmReport(id+'-refused',item,name,
  ()=>decisions(item).at(-1)?.ok===false&&rowChoice(item,name)?.disabled===false&&!claimed(item)&&visibleText(item.excerpt+' refused'));
 checkOutcomes(item,[false]);
 await openChoice(id+'-again-open',item,name);
 if(item===declineReport)assert(reportText(name).value===reportReason,'a refused decline keeps its reason');
 await confirmReport(id+'-retry',item,name,
  ()=>rowSays(item,'Sent from here. Now it '+result+' there.')&&!rowChoice(item,name));
 checkOutcomes(item,[false,true]);
}

const answerStatus=(state,words)=>{
 const slot=reportRow(answerReport)?.querySelector('[data-attention-reply="'+state+'"]'),[text,status]=slot?.querySelectorAll('p')||[];
 return onScreen(text)&&text.textContent===reportAnswer&&onScreen(status)&&status.textContent.includes(words);
};
const answering=brief(()=>answerStatus('pending','Sending answer… Not yet confirmed.'));
const retryAnswer=()=>rowChoice(answerReport,'Retry exact answer');
await openChoice('answer-open',answerReport,'Answer there');
await typeText('answer-text','Answer there',reportAnswer);
await reportTap('answer-refused',control('Answer there',sheet('Answer there?')),answering,'exact answer is pending on its row',
 ()=>!sheet('Answer there?')&&answerStatus('failed',answerReport.excerpt+' refused')&&onScreen(retryAnswer()));
checkOutcomes(answerReport,[false]);
await reportTap('answer-retry',retryAnswer(),answering,'same answer is pending again',
 ()=>answerStatus('submitted','Answer submitted. Waiting for the updated request.')&&!retryAnswer());
checkOutcomes(answerReport,[false,true]);
assert(JSON.stringify(decisions(answerReport)[0].request)===JSON.stringify(decisions(answerReport)[1].request),
 'retry keeps the exact answer and send ID');
answerReport.result={decision:'fixture',state:'answered',refused:''};emit();
await until(()=>rowSays(answerReport,'Sent from here. Now it was answered there.'),'host result replaces the submitted answer');

const dismissButton=()=>control('Dismiss this report');
const dismissals=()=>JSON.stringify(reports.apiCalls.filter(c=>c.path==='/api/act'&&c.request?.id===reportID).map(c=>c.ok));
const marking=()=>[...scope().querySelectorAll('[data-dismiss-pending]')].some(el=>onScreen(el)&&el.textContent==='Marking one item as handled…');
const dismissing=brief(()=>!reportRow(allowReport)&&marking());
await reportTap('dismiss-refused',dismissButton(),dismissing,'exact report leaves while its dismissal is shown pending',
 ()=>!marking()&&dismissButton()?.disabled===false&&!!reportRow(allowReport)&&visibleText('Fixture report dismissal refused')&&dismissals()==='[false]');
await reportTap('dismiss-retry',dismissButton(),dismissing,'exact report leaves again while pending',
 ()=>!marking()&&!reportRow(allowReport)&&!dismissButton()&&dismissals()==='[false,true]');
// A closed confirmation must leave its decision pending on the row: an unchanged,
// enabled choice hides the held write and lets a second tap send it again.
assert(!actionable.length,'decision still offered while its write was in flight: '+actionable.join(', '));
