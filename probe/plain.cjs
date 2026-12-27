// Pages without AgentNet: does this machine's WebKit pause on its first drawing?
const {webkit,chromium}=require(process.env.AGENTNET_PLAYWRIGHT);
const row=(i,c)=>`<div class="r ${c}">Message ${i} with some ordinary words in it</div>`;
const V={
 text:['.r{padding:8px}',''],
 rounded:['.r{margin:8px;padding:8px;border-radius:12px;box-shadow:0 1px 4px #0004;background:#eee}',''],
 fade:['.r{padding:8px;animation:f .2s}@keyframes f{from{opacity:0}}',''],
 slide:['main{animation:s .2s}@keyframes s{from{transform:translateX(40px)}}.r{padding:8px}',''],
 pulse:['.r{padding:8px;animation:p 2s infinite}@keyframes p{50%{opacity:.5}}',''],
 blur:['main{backdrop-filter:blur(8px)}.r{padding:8px;filter:blur(.3px)}',''],
 resize:['main{height:300px;width:500px;background:linear-gradient(#eef,#fee);border-radius:14px;box-shadow:0 2px 12px #0005}.r{padding:8px}','resize'],
 scroll:['main{height:600px;overflow:auto;scrollbar-width:thin}.r{padding:8px}','scroll'],
};
const run=async(name,type,opt)=>{
 const b=await type.launch({headless:true});
 for(let round=0;round<(+process.env.ROUNDS||4);round++)for(const [v,[css,mode]] of Object.entries(V)){
  const c=await b.newContext({viewport:{width:1440,height:960},reducedMotion:opt}),p=await c.newPage();
  await p.goto('about:blank');
  await p.setContent(`<style>body{margin:0;font:16px sans-serif}${css}</style><main><h1>First</h1></main>`);
  const r=await p.evaluate(async({rows,mode})=>{
   const f=()=>new Promise(requestAnimationFrame),t0=performance.now();let last=t0,max=0,at=0,drew=0,add=false;
   while(performance.now()-t0<3500){await f();const n=performance.now();if(n-last>max){max=n-last;at=last-t0;}last=n;
    if(!add&&n-t0>400){add=true;const m=document.querySelector('main');m.innerHTML=rows;if(mode==='resize'){m.style.width='1100px';m.style.height='800px';}if(mode)m.scrollTop=m.scrollHeight;drew=n-t0;}}
   return {max:Math.round(max),at:Math.round(at),drew:Math.round(drew)};
  },{rows:Array.from({length:60},(_,i)=>row(i,'x')).join(''),mode});
  console.log('PLAIN',name,opt,v,'round',round,'longest pause',r.max,'ms at',r.at,'ms; rows added at',r.drew);
  await c.close();
 }
 await b.close();
};
(async()=>{await run('webkit',webkit,'no-preference');})().catch(e=>{console.error(e);process.exit(1);});
