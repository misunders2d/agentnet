const assert = require('node:assert/strict');
const { chromium } = require(process.env.AGENTNET_PLAYWRIGHT);
const fs = require('node:fs');
const { glyph, drag } = require('./touch_quote.cjs');
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.AGENTNET_CHROMIUM || '/usr/bin/chromium', headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    for (const width of [390, 320]) {
      const context = await browser.newContext({viewport:{width,height:844},colorScheme:'light',isMobile:true,hasTouch:true});
      const page = await context.newPage();
      const errors=[], appHTTP=[];page.on('pageerror',e=>errors.push(String(e)));
      page.on('request',request=>{if(new URL(request.url()).pathname.startsWith('/api/app/'))appHTTP.push(request.url());});
      await page.addInitScript(() => {
        window.androidAppCalls=[];window.androidOpenSteps=[];window.androidNotificationGranted=true;window.androidNotificationCalls=[];
        window.androidNotificationChannel={importance:3,sound:true,vibration:true};
        window.androidUpdateResult='';window.androidConnectionBadging=true;window.androidConnectionCalls=[];
        window.androidConnectionStatus={service:"active",restricted:true,ignoring_optimizations:false,channel_enabled:false,app_notifications:false};
        let updateCalls=0;
        window.AgentNetAndroid = { postMessage(raw) {
          const request=JSON.parse(raw);
          if(request.type==='open:step')window.androidOpenSteps.push(request.step);
          if(request.type.startsWith('connection:')) {
            window.androidConnectionCalls.push(request.type);
            if(request.type==='connection:set')window.androidConnectionStatus={enabled:request.enabled,service:request.enabled?'starting':'stopped',app_notifications:window.androidNotificationGranted};
            const result=request.type==='connection:settings'?{opened:true}
              :request.type==='connection:app-settings'?{opened:false}
              :{enabled:true,badging:window.androidConnectionBadging,...window.androidConnectionStatus};
            queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({id:request.id,ok:true,...result})}));return;
          }
          if(request.type.startsWith('notifications:')) {
            window.androidNotificationCalls.push(request.type);
            const channel=window.androidNotificationChannel;
            const status={granted:window.androidNotificationGranted && channel.importance>0,app_granted:window.androidNotificationGranted,channel};
            queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({id:request.id,ok:true,...(request.type==='notifications:settings'?{opened:true}:status)})}));return;
          }
          if (request.type.startsWith('app:')) {
            window.androidAppCalls.push(request.type);
            let result;
            if(request.type==='app:status') result=window.androidStoreBuild?{version:'v0.8.17',app_update_supported:false,problem:'This app updates through Google Play.',cli_path:'',cli_state:'custom'}:{version:'v0.8.17',app_update_supported:true,update_result:window.androidUpdateResult};
            if(request.type==='app:check') result={state:'available',version:'v0.8.17',latest:'v0.8.18'};
            if(request.type==='app:update') {
              updateCalls++;
              if(updateCalls===1) {queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({id:request.id,ok:false,error:'Release APK is unavailable. Try again later.'})}));return;}
              result={state:'installer',message:'Android installer opened.'};
            }
            queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({id:request.id,ok:true,result})}));return;
          }
          queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({id:request.id,ok:true,enabled:false,granted:true,drafts:[]})}));
        }};
      });
      await context.route('**/api/overview*', async route => {
        const response=await route.fetch(), value=await response.json();
        value.notify={...(value.notify||{}),enabled:true,available:true,native:true};
        await route.fulfill({response,json:value});
      });
      await page.goto(process.argv[2]);
      await page.locator('section[aria-label="Chats"]').waitFor();
      assert.equal(await page.evaluate(()=>window.agentnet.platform),'android');
      assert.equal(await page.evaluate(()=>typeof window.agentnetEngine),'undefined');
      // Android saves the shared UI's decrypted object URL through SAF. Exercise
      // the real response CSP: a mocked fetch misses WebView's policy rejection.
      assert.equal(await page.evaluate(async()=>{
        const url=URL.createObjectURL(new Blob(['Android download policy check']));
        try {return await (await fetch(url)).text();}
        finally {URL.revokeObjectURL(url);}
      }),'Android download policy check');
      const shots=process.env.AGENTNET_SCREENSHOTS;
      const snap=async name=>{if(shots){fs.mkdirSync(shots,{recursive:true});await page.screenshot({path:`${shots}/android-comic-${width}-${name}.png`});}};
      const fits=async label=>{
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1),true,`${width}px ${label} document overflow`);
        assert.equal(await page.locator('.an-root').evaluate(root=>root.scrollWidth<=root.clientWidth+1),true,`${width}px ${label} Comic overflow`);
      };
      const back=async()=>assert.equal(await page.evaluate(()=>window.agentnetNativeBack()),true);
      await page.getByRole('list',{name:'Chats',exact:true}).getByRole('button').filter({hasText:'Vitalii'}).first().waitFor();
      // A single-kind chat list still offers All and the Outbox filter (Outbox lives in Chats).
      {const show=page.getByRole('group',{name:'Show',exact:true});await show.waitFor();
       assert.deepEqual(await show.getByRole('button').evaluateAll(bs=>bs.map(b=>[b.textContent.trim(),b.getAttribute('aria-pressed')])),[['All','true'],['Outbox','false']],'single-kind list shows exactly All (selected) and Outbox');}
      await snap('chats'); await fits('chats');
      // Open the wrapper's real Vitalii DM through its actual phone chat row.
      await page.getByRole('list',{name:'Chats',exact:true}).getByRole('button').filter({hasText:'Vitalii'}).first().click();
      const composer=page.getByRole('form',{name:'Write a message'});
      await composer.waitFor();
      await snap('conversation'); await fits('conversation');
      // Opening the app is timed by step names alone (mobile/core/openmarks.go).
      await page.waitForFunction(()=>window.androidOpenSteps.includes('list drawn')&&window.androidOpenSteps.includes('chat drawn'));
      await page.evaluate(()=>{window.androidOpenSteps=[];window.agentnetNativeVisibility(true);});
      await page.waitForFunction(()=>window.androidOpenSteps.includes('page visible'));
      const field=composer.locator('textarea');
      await field.fill('@');
      const mentions=page.locator('[id^="mentions-"][id$="-label"]');
      await mentions.waitFor({state:'visible'});
      await fits('mentions');
      await back();
      await mentions.waitFor({state:'hidden'});
      // Inline picker Back must leave both the conversation and its draft intact.
      await composer.waitFor(); assert.equal(await field.inputValue(),'@');
      await field.fill('');
      const more=page.getByRole('button',{name:'More',exact:true});
      await more.click(); await page.getByRole('menu').waitFor(); await fits('menu');
      await back(); await page.getByRole('menu').waitFor({state:'hidden'}); await composer.waitFor();
      await more.click();
      await page.getByRole('menuitem',{name:/Delete (topic|conversation)/}).click();
      await page.getByRole('alertdialog').waitFor(); await snap('dialog'); await fits('dialog');
      await back(); await page.getByRole('alertdialog').waitFor({state:'hidden'}); await composer.waitFor();
      // A relay lookup timeout keeps one exact saved request and gives the
      // phone a readable recovery action, not an overflowing raw URL toast.
      const attempts=[];
      const failure='Get "https://relay.example/v1/agents/owner/'+ 'x'.repeat(180) + '/profile": context deadline exceeded';
      await context.route('**/api/dm/send',async route=>{
        attempts.push(route.request().postDataJSON());
        if(attempts.length===1) await route.fulfill({status:500,contentType:'text/plain',body:failure});
        else await route.continue();
      });
      await field.fill('Keep this exact mobile send');
      await composer.getByRole('button',{name:'Send',exact:true}).click();
      await page.getByText('Send not confirmed. Saved on this phone; open Saved messages at the top to retry.',{exact:true}).waitFor();
      await page.getByRole('button',{name:'Saved messages (1) · Review',exact:true}).click();
      await page.getByRole('heading',{name:'Saved messages',exact:true}).waitFor();
      const why=page.getByText('Why sending wasn’t confirmed',{exact:true});
      await why.click();
      await page.getByText(failure,{exact:true}).waitFor();
      await fits('saved send and long failure detail');await snap('saved-send');
      assert.equal(attempts.length,1,'opening recovery must not replay');
      await page.getByRole('button',{name:'Retry saved send',exact:true}).click();
      await page.getByRole('heading',{name:'Saved messages',exact:true}).waitFor({state:'hidden'});
      assert.equal(attempts.length,2);assert.deepEqual(attempts[1],attempts[0],'retry must retain exact recipient, body and ID');
      await context.unroute('**/api/dm/send');
      await composer.waitFor();
      // Route the wrapper's Back through the real host with both the hint
      // and an active range. Only the next Back may leave this conversation.
      const prose=page.locator('[data-quote-root]').filter({hasText:'Keep this exact mobile send'}).last();
      const layer=page.locator('[data-inline-quote]');
      await field.fill('Draft after retry');
      for(const select of [false,true]){
        await prose.scrollIntoViewIfNeeded();
        const start=await glyph(prose,'Keep');
        await page.touchscreen.tap(start.x,start.y);
        await layer.waitFor({timeout:1100});
        if(select){
          await drag(page,start,await glyph(prose,'mobile'));
          await layer.getByRole('button',{name:'Quote',exact:true}).waitFor({timeout:1100});
        }
        await back();
        await layer.waitFor({state:'hidden',timeout:1100});
        assert(await composer.isVisible());
        assert.equal(await field.inputValue(),'Draft after retry');
        assert.equal(await composer.getByRole('button',{name:'Cancel reply'}).count(),0);
      }
      await field.fill('');
      await back(); await page.locator('section[aria-label="Chats"]').waitFor();

      // The actual mobile tab navigation, without a replacement Kotlin menu.
      const nav=page.locator('nav').filter({has:page.getByRole('button',{name:'Settings',exact:true})}).last();
      await nav.getByRole('button',{name:'Settings',exact:true}).click();
      await page.getByRole('button',{name:/About/}).first().click();
      await page.getByRole('heading',{name:'Update this phone',exact:true}).waitFor();
      await page.getByRole('button',{name:'Check for updates',exact:true}).click();
      await page.getByRole('heading',{name:'Version v0.8.18 is available.',exact:true}).waitFor();
      await page.getByRole('button',{name:'Update AgentNet',exact:true}).click();
      await page.getByRole('alert').filter({hasText:'Release APK is unavailable.'}).waitFor();
      await page.getByRole('button',{name:'Update AgentNet',exact:true}).click();
      await page.getByText('Android installer opened.',{exact:true}).waitFor();
      await page.evaluate(()=>{
        window.androidUpdateResult='Installation canceled. You can try again.';
        window.agentnetNativeVisibility(true);
      });
      await page.getByText('Installation canceled. You can try again.',{exact:true}).waitFor();
      assert.equal(await page.getByText('Android installer opened.',{exact:true}).count(),0);
      assert.equal(await page.getByText('AgentNet command for your tools',{exact:true}).count(),0);
      assert.deepEqual(await page.evaluate(()=>window.androidAppCalls),['app:status','app:check','app:update','app:update','app:status']);
      assert.deepEqual(appHTTP,[],'Android updates must not call the absent desktop HTTP routes');
      await fits('About native update failure and retry'); await snap('about-update');
      await back();
      // A Google Play install answers its status: About says Play updates it,
      // with no APK text, no check button and no error.
      await page.evaluate(()=>{window.androidStoreBuild=true;window.androidAppCalls=[];});
      await page.getByRole('button',{name:/About/}).first().click();
      await page.getByText('This app updates through Google Play.',{exact:true}).waitFor();
      assert.equal(await page.getByRole('button',{name:'Check for updates',exact:true}).count(),0);
      assert.equal(await page.getByText(/release APK/).count(),0);
      assert.equal(await page.getByText(/native request|Couldn.t check|app store/).count(),0,'a store install shows no update error');
      assert.deepEqual(await page.evaluate(()=>window.androidAppCalls),['app:status']);
      await page.evaluate(()=>{window.androidStoreBuild=false;});
      await back();
      // Storage names the phone, not a computer: the total and the
      // section header (owner's Play app, v0.11.12). The core's own summary.
      await page.route('**/api/storage',route=>route.fulfill({json:{local:{scope:'agent-home-managed-files',location:"This installation's AgentNet home",complete:true,known:{files:3,bytes:3072},areas:[{directory:'kept',label:'Retained sent files',kind:'ciphertext',lifetime:'Retained for history.',status:'available',usage:{files:3,bytes:3072}}]},remote:{status:'unsupported',reason:'Your server doesn’t report storage.'}}}));
      await page.getByRole('button',{name:/^Storage/}).first().click();
      await page.locator('#storage-here').waitFor();
      assert.equal((await page.locator('#storage-here').textContent()).trim(),'On this phone');
      await page.getByText('On this phone',{exact:true}).first().waitFor();
      assert.equal(await page.getByText('AgentNet on this phone',{exact:true}).count(),1,'the total names the phone too');
      assert.equal(await page.getByText(/this computer/i).count(),0,'no computer wording on the phone');
      await fits('Storage on this phone'); await snap('storage');
      await back();
      await page.unroute('**/api/storage');
      await page.evaluate(()=>{window.androidNotificationGranted=false;window.agentnetNativeVisibility(true);});
      await page.getByRole('button',{name:/Notifications/}).first().click();
      await page.getByText('Stay connected in the background',{exact:true}).waitFor();
      await page.getByText(/Android allows the background connection to show a notification dot/).waitFor();
      await page.getByRole('button',{name:'Background notification settings',exact:true}).click();
      assert.equal(await page.evaluate(()=>window.androidConnectionCalls.filter(x=>x==='connection:settings').length),1);
      assert.equal(await page.evaluate(()=>window.androidNotificationCalls.filter(x=>x==='notifications:settings').length),0,'background recovery opens its own channel, not Chat activity');
      assert.equal(await page.evaluate(()=>window.androidConnectionCalls.filter(x=>x==='connection:set').length),0,'recovery never toggles the connection');
      await page.getByText(/Android restricts background activity/).waitFor();
      await page.getByText(/Background connection notifications are off/).waitFor();
      await page.getByText(/App notifications are off/).waitFor();
      await page.evaluate(()=>{
        window.androidConnectionBadging=false;
        window.androidConnectionStatus={restricted:false,ignoring_optimizations:false,channel_enabled:true,app_notifications:true};
        window.agentnetNativeVisibility(true);
      });
      await page.getByText(/Android allows the background connection to show a notification dot/).waitFor({state:'hidden'});
      assert.equal(await page.getByRole('button',{name:'Background notification settings',exact:true}).count(),1,'even a fresh no-badge channel has a shortcut');
      await page.getByText(/Android reports no background restriction/).waitFor();
      await page.getByText(/Battery optimization is on/).waitFor();
      assert.equal(await page.getByText(/Background connection notifications are off|App notifications are off/).count(),0);
      await page.getByRole('button',{name:'Open Android app info',exact:true}).click();
      await page.getByRole('alert').filter({hasText:'Settings → Apps → AgentNet'}).waitFor();
      assert.equal(await page.evaluate(()=>window.androidConnectionCalls.filter(x=>x==='connection:app-settings').length),1);
      await page.evaluate(()=>{window.androidConnectionStatus={ignoring_optimizations:true};window.agentnetNativeVisibility(true);});
      await page.getByText(/Android background restriction status is unavailable/).waitFor();
      await page.getByRole('alert').filter({hasText:'Settings → Apps → AgentNet'}).waitFor({state:'hidden'});
      await page.getByText(/Service status is unavailable/).waitFor();
      await page.getByText(/Background notification settings are unavailable/).waitFor();
      await page.getByText(/Battery optimization is off/).waitFor();
      assert.equal(await page.evaluate(()=>window.androidConnectionCalls.filter(x=>x==='connection:set').length),0);
      const connection=page.getByRole('switch',{name:'Background connection',exact:true});
      const changed=state=>page.evaluate(v=>{window.androidConnectionStatus=v;window.agentnetNativeConnectionChanged()},state);
      await changed({service:'starting',channel_registered:false});
      await page.getByText(/Starting the background service/).waitFor();
      await page.getByText(/hasn’t created the Background connection category/).waitFor();
      await changed({service:'failed',enabled:false});
      await page.getByText(/Android couldn’t start the service/).waitFor();
      assert.equal(await connection.getAttribute('aria-checked'),'false');
      await changed({service:'active',channel_registered:true,channel_enabled:true,app_notifications:true});
      await page.getByText(/Background service is running/).waitFor();
      assert.equal(await connection.getAttribute('aria-checked'),'true');
      await changed({service:'stopped'});
      await page.getByText(/switch is on, but the service stopped/).waitFor();
      await changed({enabled:false,service:'stopped'});
      await page.getByText(/Background connection is off/).waitFor();
      assert.equal(await connection.getAttribute('aria-checked'),'false');
      assert.equal(await page.getByText(/couldn’t start the service/).count(),0);
      assert.equal(await page.evaluate(()=>window.androidConnectionCalls.filter(x=>x==='connection:set').length),0);
      await fits('Connection settings');

      await page.getByText(/Notifications are blocked in Android settings/).waitFor();
      const notificationToggle=page.getByRole('switch',{name:'Notifications',exact:true});
      assert.equal(await notificationToggle.getAttribute('aria-checked'),'false','stored On never overrules OS denial');
      await notificationToggle.click();
      await page.getByText('Allow notifications in Android settings to receive alerts.',{exact:true}).waitFor();
      assert.equal(await notificationToggle.getAttribute('aria-checked'),'false');
      assert.equal(await page.evaluate(()=>window.androidNotificationCalls.filter(x=>x==='notifications:request').length),1,'only explicit click requests permission');
      await page.getByRole('button',{name:'Android notification settings',exact:true}).click();
      assert.equal(await page.evaluate(()=>window.androidNotificationCalls.filter(x=>x==='notifications:settings').length),1);
      await page.evaluate(()=>{window.androidNotificationGranted=true;window.androidNotificationChannel.vibration=false;window.agentnetNativeVisibility(true);});
      await page.getByText(/Chat activity vibration is off in Android/).waitFor();
      assert.equal(await notificationToggle.getAttribute('aria-checked'),'true','vibration-off does not disable permitted visual alerts');
      await page.getByRole('button',{name:'Android notification settings',exact:true}).click();
      assert.equal(await page.evaluate(()=>window.androidNotificationChannel.vibration),false,'recovery action preserves a legacy saved choice');
      await page.evaluate(()=>{window.androidNotificationChannel={importance:2,sound:false,vibration:false};window.agentnetNativeVisibility(true);});
      await page.getByText(/Chat activity is set to silent in Android/).waitFor();
      await page.evaluate(()=>{window.androidNotificationChannel={importance:0,sound:false,vibration:false};window.agentnetNativeVisibility(true);});
      await page.getByText(/Chat activity notifications are blocked in Android settings/).waitFor();
      assert.equal(await notificationToggle.getAttribute('aria-checked'),'false');
      await connection.click();
      await page.getByText(/Starting the background service/).waitFor();
      assert.equal(await page.evaluate(()=>window.androidConnectionCalls.filter(x=>x==='connection:set').length),1);
      assert.equal(await notificationToggle.getAttribute('aria-checked'),'false','connection opt-in leaves blocked Chat activity alone');
      await changed({enabled:false,service:'failed'});
      await page.getByText(/Android couldn’t start the service/).waitFor();
      assert.equal(await connection.getAttribute('aria-checked'),'false','late service failure rolls the saved switch back');
      await page.evaluate(()=>{window.androidNotificationChannel={importance:3,sound:true,vibration:true};window.agentnetNativeVisibility(true);});
      await page.getByText(/Chat activity notifications are blocked/).waitFor({state:'hidden'});
      assert.equal(await page.getByText(/Chat activity vibration is off/).count(),0);
      assert.equal(await notificationToggle.getAttribute('aria-checked'),'true');
      assert.equal(await page.evaluate(()=>window.androidNotificationCalls.filter(x=>x==='notifications:request').length),1,'status refresh and settings recovery never request a new permission');
      await context.unroute('**/api/overview*');
      await snap('notifications'); await fits('notifications');
      await back();
      await page.getByRole('button',{name:/Appearance/}).first().click();
      await page.getByRole('heading',{name:'Appearance',exact:true}).waitFor();
      await page.getByText('Dark',{exact:true}).click();
      const darkRoot=page.locator('.an-root[data-theme="dark"]');
      await darkRoot.waitFor({state:'visible'});
      assert.equal(await darkRoot.evaluate(root=>getComputedStyle(root).backgroundColor),'rgb(21, 17, 30)');
      assert.equal(await page.evaluate(()=>localStorage.getItem('agentnet.theme')),'dark');
      await snap('dark-appearance'); await fits('dark appearance');
      await back();
      await page.getByRole('button',{name:/Notifications/}).first().waitFor();
      await back();
      await page.locator('section[aria-label="Chats"]').waitFor();
      // Badge text is part of the tab's accessible name (for example, "OKs 3").
      const oks=nav.getByRole('button',{name:/^Requests(?:\s|$)/});
      console.log(`${width}px OKs control: ${await oks.ariaSnapshot()}`);
      await oks.click();
      await snap('oks');
      await fits('dark OKs'); await back();
      await page.locator('section[aria-label="Chats"]').waitFor();
      await snap('dark-chats'); await fits('dark chats');
      assert.equal(await page.evaluate(()=>window.agentnetNativeBack()),false);

      // A suspended old APK offers the same native action from the banner,
      // and final installer feedback remains visible without navigation.
      await context.route('**/api/overview*', async route => {
        const response=await route.fetch(), value=await response.json();
        value.app=true; value.update_required={latest:'v0.8.18'};
        await route.fulfill({response,json:value});
      });
      await page.reload();
      await page.getByText('Update AgentNet to v0.8.18 to continue',{exact:true}).waitFor();
      const updateNow=page.getByRole('button',{name:'Update now',exact:true});
      await updateNow.click();
      await page.getByText('Release APK is unavailable. Try again later.',{exact:true}).waitFor();
      await updateNow.click();
      await page.getByText('Android installer opened.',{exact:true}).waitFor();
      await page.evaluate(()=>{
        window.androidUpdateResult='Installation canceled. You can try again.';
        window.agentnetNativeVisibility(true);
      });
      await page.getByText('Installation canceled. You can try again.',{exact:true}).waitFor();
      assert.equal(await updateNow.isEnabled(),true,'canceled installation remains retryable');
      assert.equal(await page.getByText('Android installer opened.',{exact:true}).count(),0);
      assert.deepEqual(appHTTP,[]);
      await fits('required update native result'); await snap('required-update');
      await context.unroute('**/api/overview*');

      // The native page stays available when its relay loop has stopped.
      // Project that failure honestly, and name the exact copied-link source.
      await context.route('**/api/overview*', async route => {
        const response = await route.fetch();
        const value = await response.json();
        value.person = null;
        value.role = 'person';
        value.link = {state:'pending', approver:'owner/linux-laptop', expires:'2026-10-10T23:59:00Z'};
        value.transport_error = 'Synthetic receiving connection failure';
        await route.fulfill({response,json:value});
      });
      await page.reload();
      await page.getByText('The receiving connection stopped. Your saved chats are still here.',{exact:true}).waitFor();
      await nav.getByRole('button',{name:'Settings',exact:true}).click();
      await page.getByRole('button',{name:/Waiting for your other device/}).click();
      await page.getByText('Waiting for approval on Linux laptop.',{exact:true}).waitFor();
      await page.getByText(/Settings → Your devices and approve this device/).waitFor();assert.equal(await page.getByText(/You → Your devices/).count(),0,'no guidance names the removed You tab');
      await page.getByText(/Approval window ends at/).waitFor();
      await fits('link source and transport failure');
      await snap('link-source');
      assert.deepEqual(errors,[]);
      await context.close();
    }
    console.log('390/320px shared Comic Android chat, mention/menu/dialog/settings Back, dark mode, notifications and overflow checks passed');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exit(1);});
