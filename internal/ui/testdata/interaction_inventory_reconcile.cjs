#!/usr/bin/env node
/* Reconciles phase-one source IDs with JSON lines emitted by latency runner. */
const fs=require('node:fs');
const [inventoryFile,runnerFile,outFile]=process.argv.slice(2);
if(!inventoryFile||!runnerFile||!outFile)throw Error('usage: node interaction_inventory_reconcile.cjs inventory.json runner.log output.json');
const inventory=JSON.parse(fs.readFileSync(inventoryFile,'utf8'));
const reports=[];for(const line of fs.readFileSync(runnerFile,'utf8').split(/\r?\n/)){const at=line.indexOf('{');if(at<0)continue;try{const x=JSON.parse(line.slice(at)),report=x.report||x;if(Array.isArray(report.seenControls))reports.push(report);}catch{}}
const seen=new Set(reports.flatMap(r=>r.seenControls||[])),fired=new Set(reports.flatMap(r=>r.firedControlIds||[]).map(x=>x.replace(/#on[A-Z][\w$-]*$/,''))),gaps=reports.flatMap(r=>r.untaggedInteractive||[]);
// Named-expectation rows qualify only on their own evidence; generic trusted rows stay diagnostic.
const namedHandlerOK=x=>typeof x.control_id==='string'&&x.predicate_error==null&&x.is_trusted===true&&x.target_match===true&&x.dispatch_ok===true&&x.mixed_synthetic===false&&x.expected_at_input===false&&x.true_before_input===false&&x.handler_fired===true&&[x.input_at,x.visible_at,x.input_to_visible_ms,x.handler_at].every(Number.isFinite)&&x.handler_at>=x.input_at&&x.handler_at<=x.visible_at&&(x.label_activation_at===undefined||Number.isFinite(x.label_activation_at)&&x.label_activation_at>=x.input_at&&x.label_activation_at<=x.handler_at)&&Math.abs(x.visible_at-x.input_at-x.input_to_visible_ms)<1e-6&&x.input_to_visible_ms>=0&&x.input_to_visible_ms<1000;
const selectIDs=new Set(inventory.controls.filter(r=>r.population==='comic-react'&&r.element==='select'&&r.handlers?.includes('onChange')).map(r=>r.definition_id));
// The chosen option has no click handler. Its source owner and surviving
// selected node must both agree with the exact select that received input.
const ownerKey=(r,start)=>JSON.stringify([r.source_ref.path,start]);
const selectOwners=new Map(inventory.controls.filter(r=>selectIDs.has(r.definition_id)&&Number.isInteger(r.node?.start))
 .map(r=>[ownerKey(r,r.node.start),r.definition_id]));
const optionOwners=new Map(inventory.controls.filter(r=>r.population==='comic-react'&&r.element==='option')
 .map(r=>[r.definition_id,Number.isInteger(r.node?.selectStart)?selectOwners.get(ownerKey(r,r.node.selectStart)):null]));
const fileIDs=new Set(inventory.controls.filter(r=>r.population==='comic-react'&&r.element==='input'&&
 r.handlers?.includes('onChange')&&/\btype="file"/.test(r.node?.attrs||'')).map(r=>r.definition_id));
const fileNames=new Map([
 ['compose.portable-file',['portable-proof.txt']],
 ['soundchoices.wav',['Audio.wav']],
 ['media.photo-select',['fixture-photo.png']],
 ['media.video-select',['fixture-video.mp4','fixture-video.webm']],
 ['media.unsupported-select',['fixture-unsupported.mp4']],
]);
const fileOK=(x,action,report)=>report.engine==='chromium'&&x.assertion_kind==='named-file'&&
 x.status==='executed-pass'&&x.action_id===action.id&&fileIDs.has(x.control_id)&&
 x.control_id.endsWith(action.id==='soundchoices.wav'?'/Settings.sound.tsx#submit/input/onChange#1':'/Composer.tsx#candidate/input/onChange#1')&&namedHandlerOK(x)&&
 x.input_event==='change'&&x.first_true_at===x.visible_at&&x.preexisting===false&&
 x.intervening_inputs===0&&x.file_identity===true&&Number.isSafeInteger(x.file_size)&&x.file_size>0&&
 fileNames.get(action.id)?.includes(x.file_name)===true&&[x.request_at,x.ack_at].every(Number.isFinite)&&
 x.request_at<=x.input_at&&x.handler_at<=x.ack_at;
const calendarTypes=new Map(inventory.controls.filter(r=>r.population==='comic-react'&&r.element==='input'&&r.handlers?.includes('onChange'))
 .map(r=>[r.definition_id,r.node?.attrs?.match(/\btype="(date|time)"/)?.[1]]).filter(([,type])=>type));
const formIDs=new Set(inventory.controls.filter(r=>r.population==='comic-react'&&r.element==='form'&&r.handlers?.includes('onSubmit')).map(r=>r.definition_id));
const submitIDs=new Set(inventory.controls.filter(r=>r.population==='comic-react'&&/^(?:Button|button)$/.test(r.element)).map(r=>r.definition_id));
const submitOK=x=>x.assertion_kind==='named-submit'&&x.status==='executed-pass'&&formIDs.has(x.form_id)&&submitIDs.has(x.control_id)&&
 x.trusted_submit===true&&namedHandlerOK(x)&&x.first_true_at===x.visible_at&&
 [x.activation_at,x.ack_at].every(Number.isFinite)&&x.input_at<=x.activation_at&&
 x.activation_at<=x.handler_at&&x.handler_at<=x.ack_at;
const pictureClicks=new Set(inventory.controls.filter(r=>r.population==='comic-react'&&r.kind==='native-property-handler'&&r.source_ref.path==='internal/ui/static/pictures.mjs').map(r=>r.definition_id));
const clickOK=x=>{
 const picture=pictureClicks.has(x.control_id);
 if(picture&&x.activation_type!=='click')return false;
 const grid=x.control_id==='agentnet:internal/ui/web/src/features/Emoji.tsx#EmojiCell/button/#1';
 const context=x.activation_type==='contextmenu';
 const double=/[/,]onDoubleClick(?=[,#])/.test(x.control_id);
 if(double!==(x.activation_type==='dblclick')||double&&x.input_event!=='pointerdown')return false;
 if(!context&&x.activation_handler?.endsWith('#onContextMenu'))return false;
 if(context&&(!/[\/,]onContextMenu(?=[,#])/.test(x.control_id)||x.input_event!=='pointerdown'))return false;
 if(!picture&&!context&&!double&&!grid&&(!/[\/,]onClick(?=[,#])/.test(x.control_id)||!/[\/,]on(?:MouseMove|PointerEnter|Focus)(?=[,#])/.test(x.control_id)))return true;
 const handler=grid?'agentnet:internal/ui/web/src/features/Emoji.tsx#keys/Picker.Root/onEmojiSelect,onKeyDown#1#onEmojiSelect':x.control_id+(context?'#onContextMenu':double?'#onDoubleClick':'#onClick');
 return x.activation_handler===handler&&[x.activation_at,x.ack_at].every(Number.isFinite)&&x.input_at<=x.activation_at&&x.activation_at<=x.handler_at&&x.handler_at<=x.ack_at;
};
// Wheel rows: Chromium only, the one timeline scroller (its own onWheel and onScroll), a trusted upward wheel and
// that scroller's own trusted scroll before the fresh rows; no other scroll, input or scripted event in between.
const wheelIDs=new Set(inventory.controls.filter(r=>r.population==='comic-react'&&r.element==='div'&&
 r.source_ref.path==='internal/ui/web/src/features/Conversation.timeline.tsx'&&r.handlers?.includes('onWheel')&&r.handlers.includes('onScroll')).map(r=>r.definition_id));
const wheelOK=(x,report)=>report.engine==='chromium'&&x.assertion_kind==='named-wheel'&&x.status==='executed-pass'&&
 wheelIDs.size===1&&wheelIDs.has(x.control_id)&&namedHandlerOK(x)&&x.input_event==='wheel'&&x.handler_event==='scroll'&&
 x.wheel_delta_y<0&&Number.isFinite(x.scroll_from)&&x.scroll_at_handler<x.scroll_from&&x.scroll_at_handler>=x.scroll_from+x.wheel_delta_y-1&&x.first_true_at===x.visible_at&&x.intervening_inputs===0&&
 x.other_scrolls===0&&x.wheel_delta_mode===0&&[x.request_at,x.ack_at,x.request_to_visible_ms].every(Number.isFinite)&&
 x.request_at<=x.input_at&&x.request_at<=x.ack_at&&Math.abs(x.visible_at-x.request_at-x.request_to_visible_ms)<1e-6&&x.request_to_visible_ms<1100;
const namedOK=x=>!optionOwners.has(x.control_id)&&!wheelIDs.has(x.control_id)&&clickOK(x)&&x.assertion_kind==='named-expectation'&&x.form_id===undefined&&!fileIDs.has(x.control_id)&&!selectIDs.has(x.control_id)&&!calendarTypes.has(x.control_id)&&x.input_event!=='beforeinput'&&x.input_event!=='input'&&x.edit_at===undefined&&namedHandlerOK(x);
const textOK=x=>x.assertion_kind==='named-text'&&!fileIDs.has(x.control_id)&&!selectIDs.has(x.control_id)&&!calendarTypes.has(x.control_id)&&namedHandlerOK(x)&&x.input_event==='beforeinput'&&
 /[\/,]on(?:Change|Input)(?=[,#])/.test(x.control_id)&&Number.isFinite(x.edit_at)&&
 x.edit_at>=x.input_at&&x.edit_at<=x.handler_at&&x.first_true_at===x.visible_at&&
 x.field_visible===true&&x.field_matches===true&&x.intervening_inputs===0&&x.complete_multiline_input!==false;
const selectOK=x=>x.assertion_kind==='named-select'&&selectIDs.has(x.control_id)&&namedHandlerOK(x)&&
 x.input_event==='keydown'&&x.trusted_change===true&&[x.request_at,x.change_at,x.ack_at,x.request_to_visible_ms].every(Number.isFinite)&&
 x.request_at<=x.input_at&&x.handler_at<=x.ack_at&&Math.abs(x.visible_at-x.request_at-x.request_to_visible_ms)<1e-6&&
 x.change_at>=x.input_at&&x.change_at<=x.handler_at&&x.first_true_at===x.visible_at&&
 typeof x.selected_from==='string'&&typeof x.selected_value==='string'&&x.selected_from!==x.selected_value&&
 x.selected_at_input===x.selected_from&&x.selected_to===x.selected_value&&
 x.field_visible===true&&x.field_matches===true&&x.intervening_inputs===0;
const selectedOption=x=>x.option_at_change&&x.status==='executed-pass'&&selectOK(x)&&
 optionOwners.get(x.option_at_change)===x.control_id&&x.option_at_change===x.option_visible&&
 x.option_value===x.selected_to?x.option_at_change:null;
const calendarOK=x=>x.assertion_kind==='named-calendar'&&x.status==='executed-pass'&&
 calendarTypes.has(x.control_id)&&calendarTypes.get(x.control_id)===x.calendar_type&&namedHandlerOK(x)&&
 x.input_event==='keydown'&&x.trusted_change===true&&['input','change'].includes(x.calendar_event)&&x.calendar_event===x.calendar_handler_event&&
 [x.request_at,x.change_at,x.ack_at,x.request_to_visible_ms].every(Number.isFinite)&&
 x.request_at<=x.input_at&&x.input_at<=x.change_at&&x.change_at<=x.handler_at&&
 Math.max(x.handler_at,x.change_at)<=x.ack_at&&Math.abs(x.visible_at-x.request_at-x.request_to_visible_ms)<1e-6&&
 x.first_true_at===x.visible_at&&typeof x.calendar_from==='string'&&typeof x.calendar_value==='string'&&
 x.calendar_from!==x.calendar_value&&x.calendar_to===x.calendar_value&&
 x.field_visible===true&&x.field_matches===true&&x.intervening_inputs===0;
// Library-primitive rows: a separate kind, only for source-attributed bindings (see latency_fixture.mjs PRIMITIVES),
// qualified by the owned primitive's own state transition; they never borrow handler evidence.
const PRIMITIVE_BINDINGS={
 'agentnet:internal/ui/web/src/features/WorkspaceSwitcher.tsx#refresh/Popover.Trigger/#1':['Popover.Trigger','open'],
 'agentnet:internal/ui/web/src/ui/ImageViewer.tsx#step/Dialog.Close/#1':['Dialog.Close','close'],
 'agentnet:internal/ui/web/src/features/Message.files.html.tsx#step/Menu.Trigger/#1':['Menu.Trigger','open'],
 'agentnet:internal/ui/web/src/features/TextFormatting.tsx#controls/Menu.SubmenuTrigger/#1':['Menu.SubmenuTrigger','open'],
 'agentnet:internal/ui/web/src/features/Message.files.html.tsx#step/Dialog.Close/#1':['Dialog.Close','close'],
 'agentnet:internal/ui/web/src/features/Conversation.header.tsx#copyLink/Menu.Trigger/#1':['Menu.Trigger','open'],
 'agentnet:internal/ui/web/src/features/Conversation.topics.tsx#leaveNew/Menu.Trigger/#1':['Menu.Trigger','open'],
 'agentnet:internal/ui/web/src/features/GroupAdmin.tsx#MemberMenu/Menu.Trigger/#1':['Menu.Trigger','open'],
 'agentnet:internal/ui/web/src/features/PersonTopics.tsx#hiddenNeeds/Menu.Trigger/#1':['Menu.Trigger','open'],
 'agentnet:internal/ui/web/src/features/Emoji.tsx#tab/Menu.Trigger/#1':['Menu.Trigger','open'],
 'agentnet:internal/ui/web/src/features/Conversation.alltopics.tsx#f/Dialog.Close/#1':['Dialog.Close','close'],
 'agentnet:internal/ui/web/src/features/TextFormatting.tsx#controls/Button/#1':['Dialog.Close','close'],
 'agentnet:internal/ui/web/src/features/Conversation.alltopics.tsx#f/Dialog.Close/#2':['Dialog.Close','close'],
 'agentnet:internal/ui/web/src/features/Approvals.reports.tsx#native/Collapsible.Trigger/#1':['Collapsible.Trigger','disclose'],
 'agentnet:internal/ui/web/src/features/Approvals.sheets.tsx#Details/Collapsible.Trigger/#1':['Collapsible.Trigger','disclose'],
 'agentnet:internal/ui/web/src/features/Approvals.card.tsx#dismiss/summary/#1':['details/summary','toggle'],
 'agentnet:internal/ui/web/src/features/Reminders.tsx#past/summary/#1':['details/summary','toggle'],
 'agentnet:internal/ui/web/src/features/Approvals.reports.tsx#send/summary/#2':['details/summary','toggle'],
 'agentnet:internal/ui/web/src/features/Message.tsx#needsHumanDetail/summary/#1':['details/summary','toggle'],
 'agentnet:internal/ui/web/src/features/Approvals.card.tsx#dismiss/summary/#2':['details/summary','toggle'],
 'agentnet:internal/ui/web/src/features/Approvals.card.tsx#ProposalConfirmation/summary/#1':['details/summary','toggle'],
 'agentnet:internal/ui/web/src/features/Approvals.held.tsx#archiveable/summary/#1':['details/summary','toggle'],
 'agentnet:internal/ui/web/src/features/Approvals.held.tsx#copies/summary/#1':['details/summary','toggle'],
 'agentnet:internal/ui/web/src/features/Approvals.tsx#request/summary/#1':['details/summary','toggle'],
 'agentnet:internal/ui/web/src/features/BrowserAppSetup.tsx#others/summary/#1':['details/summary','toggle'],
 'agentnet:internal/ui/web/src/features/BrowserAppSetup.tsx#others/summary/#2':['details/summary','toggle'],
 'agentnet:internal/ui/web/src/features/RoomPanel.rows.tsx#AboutAgents/summary/#1':['details/summary','toggle'],
 'agentnet:internal/ui/web/src/features/Conversation.import.tsx#audienceLabel/summary/#1':['details/summary','toggle'],
 'agentnet:internal/ui/web/src/features/Conversation.organize.tsx#undo/summary/#1':['details/summary','toggle'],
 'agentnet:internal/ui/web/src/features/Composer.schedule.tsx#renderRow/summary/#1':['details/summary','toggle'],
 'agentnet:internal/ui/web/src/features/Message.tsx#run/summary/#1':['details/summary','toggle'],
 'agentnet:internal/ui/web/src/features/Message.tsx#needsHumanDetail/summary/#2':['details/summary','toggle'],
 'agentnet:internal/ui/web/src/features/Message.actions.tsx#Toolbar/Menu.Trigger/#1':['Menu.Trigger','open'],'agentnet:internal/ui/web/src/features/Message.actions.tsx#Toolbar/button/#1':['Popover.Trigger','open'],'agentnet:internal/ui/web/src/ui/Sheet.tsx#Sheet/Dialog.Close/#1':['Dialog.Close','close'],'agentnet:internal/ui/web/src/features/Message.actions.tsx#Confirm/Button/#1':['Dialog.Close','close'],'agentnet:internal/ui/web/src/features/Message.reactions.tsx#AddReaction/button/#1':['Popover.Trigger','open'],'agentnet:internal/ui/web/src/features/Message.actions.tsx#DetailsSheet/summary/#1':['details/summary','toggle'],
 'agentnet:internal/ui/web/src/features/DefaultAgent.tsx#Choice/Radio.Root/#1':['Radio.Root','select'],
 'agentnet:internal/ui/web/src/features/Settings.appearance.tsx#pick/Radio.Root/#1':['Radio.Root','select'],
 'agentnet:internal/ui/web/src/ui/Details.tsx#Details/Collapsible.Trigger/#1':['Collapsible.Trigger','disclose']};
const transitionOK=(x,kind)=>{
 if(kind==='select')return x.primitive_from==='unchecked'&&x.primitive_at_input==='unchecked'&&x.primitive_to==='checked';
 if(kind==='disclose'||kind==='toggle')return x.primitive_at_input===x.primitive_from&&(
  x.primitive_from==='collapsed'&&x.primitive_to==='expanded'||x.primitive_from==='expanded'&&x.primitive_to==='collapsed');
 return true;
};
const primitiveOK=x=>{const b=PRIMITIVE_BINDINGS[x.control_id];return !!b&&x.assertion_kind==='primitive-'+b[1]&&x.primitive===b[0]&&x.primitive_kind===b[1]&&x.primitive_binding_ok===true&&transitionOK(x,b[1])&&x.predicate_error==null&&x.is_trusted===true&&x.target_match===true&&x.dispatch_ok===true&&x.mixed_synthetic===false&&x.expected_at_input===false&&x.own_at_input===false&&x.true_before_input===false&&x.intervening_inputs===0&&(b[1]==='open'?x.owned_popup_preexisting===false:x.unrelated_changes===0)&&[x.input_at,x.first_true_at,x.visible_at,x.input_to_visible_ms].every(Number.isFinite)&&x.visible_at===x.first_true_at&&Math.abs(x.visible_at-x.input_at-x.input_to_visible_ms)<1e-6&&x.input_to_visible_ms>=0&&x.input_to_visible_ms<1000;};
// Keep each observation separate, including repeated samples at the same viewport.
// A failing 10x sample must block the definition without rewriting the normal sample.
const observations=reports.map(r=>{
 const scale=r.historyScale===1||r.historyScale===10?r.historyScale+'x':'unknown-scale';
 const cell=[r.writeDelayMs?'held':'normal',r.suite,r.viewport?r.viewport.width+'x'+r.viewport.height:'?',r.engine||'?',
  scale,r.runnerOS||'?',r.requestedViewport?.isMobile?'mobile':'default',r.teamsPart||r.portableVector||'baseline'].join('/');
 const entries=(r.actions||[]).filter(a=>a.trusted).map(a=>({...a.trusted,cell,option_control_id:selectedOption(a.trusted),
  form_control_id:submitOK(a.trusted)?a.trusted.form_id:null,
  qualified:namedOK(a.trusted)||submitOK(a.trusted)||textOK(a.trusted)||selectOK(a.trusted)||calendarOK(a.trusted)||fileOK(a.trusted,a,r)||wheelOK(a.trusted,r)||primitiveOK(a.trusted)}));
 return {r,cell,entries};
});
const named=observations.flatMap(x=>x.entries);
// One measurement per input. A form's submit event must name the same
// button and run the tagged owning handler. A click alone proves neither.
const byControl=(entries,id)=>entries.filter(x=>x.control_id===id||x.option_control_id===id||x.form_control_id===id);
const namedRows=id=>byControl(named,id);
const trusted=reports.flatMap(r=>r.trusted_interactions||[]), scopedFiles=(process.env.AGENTNET_INTERACTION_SCOPE_FILES||'').split(',').filter(Boolean), rows=inventory.controls.filter(x=>x.population==='comic-react'), byFile=new Map();for(const row of rows){const key=row.source_ref.path;(byFile.get(key)||byFile.set(key,[]).get(key)).push(row);}
const attempts=id=>trusted.filter(x=>x.control_id===id), executed=id=>attempts(id).some(x=>x.status==='executed-pass'), failed=id=>!executed(id)&&attempts(id).some(x=>['executed-fail','failed'].includes(x.status)), unreachableRow=id=>!executed(id)&&!failed(id)&&attempts(id).some(x=>['unreachable','not_run'].includes(x.status)), dimensions=(id)=>{const a=attempts(id),seenKinds=new Set(a.map(x=>x.input_kind));return{normal_history:'not_run',history_10x:'not_run',cold:'not_run',warm:a.length?'run':'not_run',sync:'not_run',offline:'not_run',failing_backend:'not_run',touch:seenKinds.has('tap')?'run':'not_run',keyboard:seenKinds.has('keyboard')?'run':'not_run',platform_apply:'not_run',native_db_sync_contention:'not_run'};};
// Named dispositions are mutually exclusive and sum to the exact denominator: within_bound (every observed named
// row qualifies), failed (some observed named row does not), not_executed (no named row). Generic counters stay apart.
const disposition=(ids,rowsOf=namedRows)=>{const within_bound=ids.filter(x=>rowsOf(x).length&&rowsOf(x).every(r=>r.qualified)).length,failed=ids.filter(x=>rowsOf(x).some(r=>!r.qualified)).length,not_executed=ids.filter(x=>!rowsOf(x).length).length;if(within_bound+failed+not_executed!==ids.length)throw Error('named dispositions do not reconcile to '+ids.length);return{within_bound,named_attempted:within_bound+failed,named_failed:failed,failed,not_executed};};
const summary=(name,items)=>{const ids=items.map(x=>x.definition_id),ownGaps=gaps.filter(g=>g.nearest_control&&ids.includes(g.nearest_control));return{feature_file:name,inventory:ids.length,rendered:ids.filter(x=>seen.has(x)||attempts(x).some(a=>a.status!=='unreachable')).length,fired_trusted:ids.filter(x=>attempts(x).some(a=>a.fired_trusted)).length,change_asserted:ids.filter(x=>attempts(x).some(a=>a.change_asserted)).length,...disposition(ids),generic_diagnostic_pass:ids.filter(executed).length,generic_failed:ids.filter(failed).length,generic_not_executed:ids.filter(x=>!executed(x)&&!failed(x)&&!unreachableRow(x)).length,generic_unreachable:ids.filter(unreachableRow).length,never_rendered:ids.filter(x=>!seen.has(x)&&!attempts(x).some(a=>a.status!=='unreachable')),rendered_not_fired:ids.filter(x=>(seen.has(x)||attempts(x).length)&&!attempts(x).some(a=>a.fired_trusted)),untagged_rendered:ownGaps,dimensions:Object.fromEntries(items.map(x=>[x.definition_id,dimensions(x.definition_id)]))};};
const files=[...byFile].sort(([a],[b])=>a.localeCompare(b)).map(([file,items])=>summary(file,items)), scopedRows=rows.filter(r=>scopedFiles.some(file=>r.source_ref.path.endsWith('/'+file)));
const applicability_rule={navigation_or_read_only:'normal and 10x history; cold and warm view; synchronization/catch-up; touch and keyboard where exposed; platform apply where platform-owned.',text_or_selection:'normal and 10x history; cold and warm view; synchronization/catch-up; repeated input; keyboard and touch variants; platform apply where exposed.',local_mutation:'normal and 10x history; cold and warm view; synchronization/catch-up; repeated input; offline and failing backend/recovery; touch and keyboard where exposed; platform apply where platform-owned.',permission_or_capability:'normal and 10x history where the screen contains history; cold and warm view; synchronization/catch-up; capability/permission boundary plus refusal/recovery; touch and keyboard where exposed; platform apply where platform-owned.',native_bridge:'native platform apply plus its applicable normal/10x, cold/warm, synchronization, offline/failing and input-mode dimensions.'};
const unreachable=scopedRows.filter(r=>unreachableRow(r.definition_id)||!attempts(r.definition_id).length).map(r=>({control_id:r.definition_id,file:r.source_ref.path,line:r.source_ref.line,reason:attempts(r.definition_id).find(a=>a.status==='unreachable')?.reason||(seen.has(r.definition_id)?'rendered in fixture but no trusted-input fixture state':'fixture state path not run')}));
const result={schema:'agentnet-interaction-reconciliation/v2',review:{complete:false},reports:reports.length,input_dispatch:[...new Set(reports.map(r=>r.inputDispatch))],comic_react:{total:summary('TOTAL',rows),scope:summary('SCOPE',scopedRows),by_feature_file:files,trusted_interactions:trusted,named_expectations:{rows:named,bound:named.filter(x=>x.control_id).length,unbound:named.filter(x=>!x.control_id).length,qualified_rows:named.filter(x=>x.qualified).length,primitive_rows:named.filter(x=>String(x.assertion_kind).startsWith('primitive-')).length,primitive_qualified:named.filter(x=>String(x.assertion_kind).startsWith('primitive-')&&x.qualified).length,unknown_binding:named.filter(x=>x.control_id&&!rows.some(r=>r.definition_id===x.control_id)).map(x=>x.control_id),cells:observations.filter(x=>x.r.engine).map(({r,cell,entries})=>({
 cell,execution:r.execution||null,ok:r.ok??null,named_rows:entries.length,
 definitions:disposition(rows.map(x=>x.definition_id),id=>byControl(entries,id))
})),rule:'a definition is within_bound only when every observed named row for it qualifies (handler kind, or a source-attributed primitive own-state transition); failed and unexecuted cells are listed; applicability of unobserved cells is not certified'},unreachable},unattributed_untagged_rendered:gaps.filter(g=>!g.nearest_control),populations_without_rendered_binding:['overlay','standalone','static','native-desktop','native-android'],applicability_rule,notes:'Only trusted Playwright input plus an asserted visible local change qualifies execution. Mocked fixture cannot prove native DB/sync contention.'};
fs.writeFileSync(outFile,JSON.stringify(result,null,2)+'\n');
const brief=s=>Object.fromEntries(['inventory','rendered','within_bound','failed','not_executed','generic_failed','generic_not_executed','generic_unreachable'].map(k=>[k,s[k]]));
console.log(JSON.stringify({reports:reports.length,comic:brief(result.comic_react.total),scope:brief(result.comic_react.scope),unreachable:unreachable.length,untagged:gaps.length}));
