// MEL-976. Use the real Conversation and its separate composer with the
// held-write, synthetic-host fixture in local_changes_rendered.cjs.
const assert = require('node:assert/strict');
const sticker = '🥁 [Sticker · Bongo fox · an1/ablobfoxbongo]';
const before = 'For [@Old](agentnet:person/old) replace';
exports.fixture = `
import {Conversation} from './src/features/Conversation';
const touch=innerWidth<600, group=count===1000, scope=group?topic:'';
f.posts=[];
f.platform=touch?'android':group?'browser':'daemon';
f.draft={text:'Separate [@Peer](agentnet:person/peer) draft',topic:scope};
const self=overview.person, peer=view.peer;
const agent={pid:'whole',agent_id:'a',host:self,inviter:self,state:'active',can_ask:true};
const guest={pid:'guest',state:'active',host:{label:'Guest',person:'visitor',address:'visitor/phone'},inviter:peer,topic:scope};
Object.assign(view,{
 kind:group?'group':'dm',title:group?'Group':'',role:touch&&!group?'human_guest':'member',
 members:[self,peer],guests:[guest,{...guest,pid:'wrong-guest',topic:'other'}],
 agents:[agent,{...agent,pid:'scoped',topic},{...agent,pid:'wrong-topic',agent_id:'b',topic:'other'},
  {...agent,pid:'off',agent_id:'c',can_ask:false},{...agent,pid:'gone',agent_id:'d',state:'dismissed'}],
});
if(view.role==='human_guest')view.guests.push({...guest,pid:'mine',host:self,host_here:true,can_send:true});
for(const m of view.messages)m.topic=scope;
const message=view.messages.at(-1);
// Edit above the bottom. At the very end, scroll anchoring can hide a
// button moving between pointer down and up when the list disappears.
if(!touch){
  for(const [i,m] of view.messages.splice(0,10).entries()){
    const id=String(count+i+1).padStart(32,'0');
    view.messages.push({...m,id,lid:id,at:new Date(Date.parse(message.at)+(i+1)*60000).toISOString()});
  }
}
message.body='> Quoted\\n> [](agentnet:quote/v1/'+message.quote+'/0/6)\\n\\n${before}\\n\\n${sticker}';
if(group && touch){
  overview.my_agents=conv;
  view.title='My agents';
  Object.assign(message,{kind:'question',pid:'whole'});
}
f.changeRoster=async state=>{for(const a of view.agents)if(a.agent_id==='a')a.state=state;view.seq++;await store.refreshOpen()};
`;

exports.check = async ({page,row,width,count,menu,measureEdit}) => {
  const touch = width < 600, group = count === 1000;
  const area = row.getByRole('textbox',{name:'New text'});
  const bottom = page.locator('form').getByRole('button',{name:'Mention someone',exact:true});
  const edit = row.getByRole('button',{name:'Mention someone in edit'});
  const options = row.getByRole('option');
  const agent = options.filter({hasText:'Link'});
  const posts = () => page.evaluate(()=>fixture.posts);
  const draft = () => page.evaluate(()=>fixture.store.draft('c'.repeat(64)));
  const original = await draft();
  assert.equal(original.text,'Separate [@Peer](agentnet:person/peer) draft');
  await menu('Edit');
  await area.waitFor();
  assert.equal(await area.inputValue(),'For @Old replace');
  assert(await bottom.isDisabled());
  const bounds = await edit.boundingBox();
  assert(bounds.width >= 44 && bounds.height >= 44);
  if(group && touch)await row.getByText(/original agent may receive this edit/).waitFor();
  const choose = el => touch ? el.tap() : el.click();
  const list = row.getByRole('listbox');
  await measureEdit(page,'button','click','[role=listbox]');
  await choose(edit);
  await list.waitFor();
  assert.equal(await options.count(),3,'scoped agent, peer and guest only');
  assert.equal(await options.getByText('Ask',{exact:true}).count(),0);
  assert.equal(await agent.count(),1);
  await page.evaluate(()=>fixture.changeRoster('dismissed'));
  await agent.waitFor({state:'hidden'});
  await page.evaluate(()=>fixture.changeRoster('active'));
  await agent.waitFor();
  if(!touch){
    // Make a short roster overflow and expose a thumb even in headless Chromium.
    const style = await page.addStyleTag({content:`
      [role=listbox]{max-height:100px}
      [role=listbox]::-webkit-scrollbar{width:16px}
      [role=listbox]::-webkit-scrollbar-thumb{background:gray}
    `});
    await list.scrollIntoViewIfNeeded();
    const box = await list.boundingBox();
    const top = await list.evaluate(el=>el.scrollTop);
    const x = box.x + box.width - 8;
    await page.mouse.move(x,box.y+20);
    await page.mouse.down();
    await page.mouse.move(x,box.y+75,{steps:5});
    await page.mouse.up();
    assert(await list.isVisible(),'dragging the scrollbar keeps the list open');
    assert(await list.evaluate(el=>el.scrollTop)>top,'dragging the thumb scrolls the list');
    await style.evaluate(el=>el.remove());
  }
  await choose(row.getByText('Mention someone here',{exact:true}));
  assert(await list.isVisible(),'pressing the header keeps the list open');
  assert(await area.evaluate(el=>el.matches(':focus')));
  await choose(page.locator('form textarea'));
  await list.waitFor({state:'hidden'});
  await choose(edit);
  await list.waitFor();
  await area.press('Escape');
  await list.waitFor({state:'hidden'});
  if(group)await area.press('Escape');
  else {
    await choose(edit);
    await list.waitFor();
    await choose(row.getByRole('button',{name:'Cancel',exact:true}));
  }
  await area.waitFor({state:'hidden'});
  assert(await bottom.isEnabled());
  assert.deepEqual(await draft(),original);
  await menu('Edit');
  await area.waitFor();
  assert.equal(await area.inputValue(),'For @Old replace');
  // A non-Latin key value with physical Digit2, plus IME and AltGr exclusions.
  const shortcut = extra => area.evaluate((el,extra)=>!el.dispatchEvent(new KeyboardEvent('keydown',
    {key:'ц',code:'Digit2',bubbles:true,cancelable:true,...extra})),extra);
  for(const extra of [{ctrlKey:true,isComposing:true},{ctrlKey:true,keyCode:229},{ctrlKey:true,altKey:true},{metaKey:true,shiftKey:true}])
    assert.equal(await shortcut(extra),false);
  await area.evaluate(el=>el.setSelectionRange(9,el.value.length));
  assert(await shortcut({metaKey:true}));
  await list.waitFor();
  await area.press('ArrowDown');
  await area.press('Tab');
  assert.equal(await area.inputValue(),'For @Old @Peer ');
  await measureEdit(page,'typed','input','[role=listbox]');
  await area.pressSequentially('@Gue');
  await list.waitFor();
  assert.equal(await options.count(),1);
  await area.press('Enter');
  assert.equal(await area.inputValue(),'For @Old @Peer @Guest ');
  assert(await shortcut({ctrlKey:true}));
  await list.waitFor();
  await area.press('Escape');
  await choose(edit);
  await agent.waitFor();
  await measureEdit(page,'pick','click','[data-message-bubble] [role=status]');
  await choose(agent);
  const note = row.getByText('This mention only links to the agent. It won’t start or rerun work.',{exact:true});
  await note.waitFor();
  assert.equal(await area.inputValue(),'For @Old @Peer @Guest @Your agent history on Laptop ');
  assert.deepEqual(await posts(),[]);
  assert.deepEqual(await draft(),original);
  const id = String(count).padStart(32,'0'), parent=String(count-1).padStart(32,'0');
  const text = '> Quoted\n> [](agentnet:quote/v1/'+parent+'/0/6)\n\nFor [@Old](agentnet:person/old) [@Peer](agentnet:person/peer) [@Guest](agentnet:guest/guest) [@Your agent history on Laptop](agentnet:agent/'+(group?'scoped':'whole')+')\n\n'+sticker;
  const expected = {p:'/api/message/edit',b:{conv:'c'.repeat(64),id,dir:'out',base_rev:1,text}};
  await measureEdit(page,'save','keydown','[data-message-change=pending]','visible','Enter');
  await area.press('Enter');
  await row.locator('[data-message-change=pending]').waitFor();
  await page.waitForFunction(()=>fixture.writes.length===1 && fixture.editTimings.save?.presentedUpperMs!==undefined);
  assert.deepEqual(await posts(),[expected]);
  assert(await bottom.isEnabled());
  await page.evaluate(()=>fixture.finish(0,true));
  await row.getByRole('button',{name:'Edit again'}).click();
  await note.waitFor();
  assert(await bottom.isDisabled());
  await choose(edit);
  await list.waitFor();
  await choose(row.getByRole('button',{name:'Save',exact:true}));
  await page.waitForFunction(()=>fixture.writes.length===2);
  await page.evaluate(()=>fixture.finish(1));
  await row.locator('[data-message-change]').waitFor({state:'hidden'});
  await row.locator('[data-tag=agent]').last().waitFor();
  assert.deepEqual(await posts(),[expected,expected],'only explicit edit and retry, no ask/send/follow-up');
  assert.deepEqual(await draft(),original);
  assert(await bottom.isEnabled());
  const timings = await page.evaluate(()=>Object.fromEntries(Object.entries(fixture.editTimings).map(([key,t])=>[key,t.presentedUpperMs])));
  for(const key of ['button','typed','pick','save'])assert(timings[key]<1100,key+': '+timings[key]);
  console.log(JSON.stringify({width,count,group,timings}));
};
