// Run through ~/bin/heavy-run. Playwright intercepts every page request and WebSocket.
// The same in-memory server continues running while the browser tab is closed or reloaded.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {memoryVillage} from '../test/memory-village.mjs';
import {join, login, request, saveLineup, type, waitFor} from '../test/room-flow.mjs';
import {header, newSecret, openFrame, sealFrame} from '../public/secure.js';
import {PrivateCall, roomVersion} from '../public/private-call.js';

const {chromium, webkit, devices} = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url)('playwright');
const origin = 'https://village.example.invalid';
const profiles = {pc:[chromium, devices['Desktop Chrome']], android:[chromium, devices['Pixel 7']], iphone:[webkit, devices['iPhone 13']]};
for (const profile of process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(profiles)) {
  const [engine, options] = profiles[profile];
  const browser = await engine.launch();
  const context = await browser.newContext(options);
  const errors = [], cleanup = [];
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  const server = memoryVillage({after:fn => cleanup.push(fn)});
  try {
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/villages') return route.fulfill({json:{villages:[]}});
      const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      try { await route.fulfill({path:new URL('../public/' + file, import.meta.url).pathname}); }
      catch { await route.abort(); }
    });
    let connection, blocked, noReplies, latest, holdResume;
    const logins = [];
    await context.routeWebSocket('**/live', async route => {
      const {ws,nonce} = await server.open();
      connection = ws;
      route.onMessage(data => {
        if (ws === blocked) return;
        if (typeof data === 'string') {
          const msg = JSON.parse(data);
          if (msg.type === 'resume' || msg.type === 'join') logins.push([msg.type,msg.peer.identity]);
          if (msg.type === 'resume' && holdResume) {
            holdResume(() => ws.send(data)); holdResume = null; return;
          }
        }
        ws.send(data);
      });
      route.onClose(() => ws.close());
      ws.on('close', code => route.close({code}));
      ws.on('message', (data, binary) => {
        if (ws === blocked || ws === noReplies) return;
        if (!binary && JSON.parse(data).state) latest = JSON.parse(data).state;
        route.send(binary ? data : data.toString());
      });
      route.send(JSON.stringify({type:'challenge',nonce}));
    });
    const key = newSecret(), host = await login(server,'create','村主',key);
    await saveLineup(host.ws,{wolf:2,citizen:6});
    const otherSeats = [];
    for (let i=2;i<=7;i++) otherSeats.push(await join(server,host,'席'+i,key));
    let page = await context.newPage();
    await page.goto(origin+'/?v='+host.code+'#k='+key);
    await page.locator('#name').fill('戻る人');
    const waiting = waitFor(host.ws,m=>m.state?.joinRequests?.some(q=>q.name==='戻る人'),15000);
    await page.locator('#enter').click();
    const q = (await waiting).state.joinRequests[0];
    host.ws.send(JSON.stringify({type:'approve',turn:0,requestId:q.id}));
    await page.locator('#tab-chat').click();
    const me = latest.me;
    const see = text => page.locator('#chatFeed .msg-body p').filter({hasText:text}).first().waitFor({state:'attached'});
    const say = async text => {
      await page.locator('#sayText').fill(text);
      await page.locator('#sendChat').click();
      await see(text);
    };
    await say('待合室で読んだ発言');
    // The OS can leave readyState at OPEN even though no packets travel either way.
    blocked = connection;
    const oldVoice = latest.players.find(p=>p.id===me).peer.voice;
    const resumed = waitFor(host.ws,m=>m.state?.players.some(p=>p.id===me && p.connected && p.peer.voice!==oldVoice),10000);
    await page.evaluate(() => {
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('online'));
    });
    await resumed;
    await page.waitForFunction(() => !document.querySelector('#sayText').disabled && document.querySelector('#chatFeed').textContent.includes('待合室で読んだ発言'));
    assert.equal(logins.length,2);
    await page.reload();
    await see('待合室で読んだ発言');
    assert(await page.locator('#view-chat').isVisible());
    assert.equal(await page.locator('#chatFeed .msg-body p').count(),1);
    // Make the handoff take long enough for a message to arrive in the original tab.
    const original = page, replacement = await context.newPage();
    await replacement.goto(origin+'/?v='+host.code);
    const paused = new Promise(resolve => { holdResume = resolve; });
    await replacement.locator('#resumeSeats button').click();
    await paused;
    await replacement.locator('#cancelResume').click();
    await replacement.locator('#resumeSeats button:enabled').waitFor();
    assert(await original.locator('#room').isVisible());
    const held = new Promise(resolve => { holdResume = resolve; });
    await replacement.locator('#resumeSeats button').click();
    const allowResume = await held;
    await say('復帰の認証中に元のタブに残った発言');
    const sender = new PrivateCall(host.endpoint, message => assert.fail(message));
    const snapshot = await request(host.ws,{type:'refresh'},m=>m.type==='state');
    sender.update(snapshot.state);
    const incoming = '復帰の認証中に村主から届いた発言';
    let sent = false;
    for (let i=0;i<100 && !sent;i++) {
      sent = await sender.sendChat('typed',incoming,()=>true,wire=>host.ws.send(wire));
      if (!sent) await new Promise(resolve=>setTimeout(resolve,10));
    }
    assert(sent);
    await see(incoming);
    sender.close();
    allowResume(); page = replacement;
    await see('復帰の認証中に元のタブに残った発言');
    await see(incoming);
    assert.equal(await page.locator('#chatFeed .msg-body p').count(),3);
    await original.locator('#homeScreen').waitFor();
    await original.close();
    // Reject only the next chat read. The identity and seat token remain available.
    await page.addInitScript(() => {
      if (!sessionStorage.getItem('fail-history-read')) return;
      sessionStorage.removeItem('fail-history-read');
      const get = IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.get = function(key) {
        if (Array.isArray(key) && key[0] === 'history') throw Error('履歴の読み込みを中断');
        return get.call(this,key);
      };
    });
    await page.waitForFunction(() => Object.keys(localStorage).every(k=>!k.startsWith('tsukimachi-pending-chat:')));
    await page.evaluate(()=>sessionStorage.setItem('fail-history-read','1'));
    await page.reload();
    await page.locator('#room').waitFor();
    assert((await page.locator('#message').textContent()).includes('履歴を読み込めなかった'));
    await page.reload();
    await see('復帰の認証中に元のタブに残った発言');
    console.log(profile, '待合室の履歴を保って応答のない回線と再読み込みから復帰');
    async function act(msg, phase) {
      const reply = await request(host.ws,{turn:latest.turn,...msg},m=>m.state?.phase===phase);
      return reply.state;
    }
    await act({type:'start'},'night');
    const day = await request(host.ws,{type:'cut',turn:1},m=>m.state?.phase==='day');
    await request(host.ws,{type:'say',turn:day.state.turn,text:'昼に読んだ発言'},m=>m.state?.chat.length===1);
    await see('昼に読んだ発言');
    blocked = connection;
    await page.locator('#sayText').fill('回線が戻ったら送る');
    await page.locator('#sendChat').click();
    assert.equal(await page.locator('#sayText').inputValue(),'回線が戻ったら送る');
    connection.close();
    await page.waitForFunction(()=>!document.querySelector('#sendChat').disabled);
    await page.locator('#sendChat').click();
    await see('回線が戻ったら送る');
    await page.waitForFunction(()=>document.querySelector('#sayText').value==='');
    assert.equal(latest.chat.filter(m=>m.text==='回線が戻ったら送る').length,1);
    noReplies = connection;
    const delivered = waitFor(host.ws,m=>m.state?.chat.at(-1)?.text==='受理後に回線が切れた発言');
    await page.locator('#sayText').fill('受理後に回線が切れた発言');
    await page.locator('#sendChat').click();
    await delivered;
    connection.close();
    await see('受理後に回線が切れた発言');
    assert.equal(await page.locator('#sayText').inputValue(),'');
    assert.equal(latest.chat.filter(m=>m.text==='受理後に回線が切れた発言').length,1);
    const role = latest.role;
    const offline = waitFor(host.ws,m=>m.state?.players.find(p=>p.id===me)?.connected===false);
    connection.close(); await page.close(); await offline;
    await request(host.ws,{type:'say',turn:day.state.turn,text:'離席中の公開発言'},m=>m.state?.chat.at(-1)?.text==='離席中の公開発言');
    const vote = (await request(host.ws,{type:'cut',turn:day.state.turn},m=>m.state?.phase==='vote')).state;
    await request(host.ws,{type:'choose',turn:vote.turn,target:me},m=>m.state?.choice===me);
    const night = (await request(host.ws,{type:'cut',turn:vote.turn},m=>m.state?.phase==='night')).state;
    assert.equal(night.players.find(p=>p.id===me).alive,false);
    page = await context.newPage();
    await page.goto(origin);
    await page.locator('#resumeSeats button').click();
    await page.locator('#room').waitFor();
    assert.equal(latest.me,me); assert.equal(latest.role,role);
    assert.equal(latest.chatChannel,'afterlife');
    assert.equal(await page.locator('#mic').getAttribute('aria-pressed'),'false');
    await see('離席中の公開発言');
    await page.locator('#chatPicker [data-room="afterlife"]').click();
    await page.locator('#privateText').fill('この夜のあの世の発言');
    await page.locator('#sendPrivate').click();
    const graveLine=()=>page.locator('#privateFeed .msg-body p').filter({hasText:'この夜のあの世の発言'}).waitFor();
    await graveLine();
    await page.reload();
    await graveLine();
    assert.equal(await page.locator('#privateHeading').innerText(),'あの世専用チャット');
    console.log(profile, 'タブを閉じている間に処刑された席を復元し、同じ夜のあの世の履歴を再表示');
    await request(host.ws,{type:'cut',turn:night.turn},m=>m.state?.phase==='day');
    await page.waitForFunction(()=>document.querySelector('#mastPhase').textContent.includes('昼'));
    await graveLine();
    const otherGhost = latest.players.find(p=>!p.alive && p.id!==me);
    const peer = [host,...otherSeats][otherGhost.id-1];
    const ghost = new PrivateCall(peer.endpoint,message=>assert.fail(message));
    ghost.update((await request(peer.ws,{type:'refresh'},type('state'))).state);
    const version = roomVersion('afterlife'), originalRef = {id:crypto.randomUUID()};
    let posted = false;
    for (let i=0;i<100 && !posted;i++) {
      posted = await ghost.sendChat('typed','昼に届いた墓場の発言',()=>true,wire=>peer.ws.send(wire),version,'afterlife',originalRef);
      if (!posted) await new Promise(resolve=>setTimeout(resolve,10));
    }
    assert(posted);
    const parent = page.locator('#privateFeed .message').filter({hasText:'昼に届いた墓場の発言'});
    await parent.scrollIntoViewIfNeeded();
    if (profile==='android') {
      const touch = await context.newCDPSession(page), box = await parent.locator('p').boundingBox();
      await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:box.x+6,y:box.y+6}]});
      await page.locator('#privateFeed .reply-open').waitFor();
      await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await touch.detach();
    } else await parent.click({button:'right'});
    await parent.locator('.reply-button').click();
    assert.equal(await page.locator('#replyExcerpt').innerText(),'昼に届いた墓場の発言');
    await page.locator('#privateText').fill('墓場だけに返事');
    const incomingReply = waitFor(peer.ws,Buffer.isBuffer);
    await page.locator('#sendPrivate').click();
    const bytes = Uint8Array.from(await incomingReply), received = [];
    await ghost.receive(bytes.buffer,()=>assert.fail(),(...args)=>received.push(args));
    assert.equal(received[0][2],'墓場だけに返事');
    assert.equal(received[0][3].replyTo,originalRef.id);
    assert(await ghost.sendChat('typed','こちらでも読めました',()=>true,wire=>peer.ws.send(wire),version,'afterlife',
      {id:crypto.randomUUID(),replyTo:received[0][3].id}));
    const answer = page.locator('#privateFeed .message').filter({hasText:'こちらでも読めました'});
    await answer.locator('blockquote').waitFor();
    assert((await answer.locator('blockquote').innerText()).includes('墓場だけに返事'));
    ghost.close();
    console.log(profile, '昼のあの世チャットで相手の発言に返信し、相手からの返信にも元の発言を表示');
    await page.locator('#chatPicker [data-room="main"]').click();
    await see('離席中の公開発言');
    assert(!(await page.locator('#chatFeed').textContent()).includes('あの世の発言'));
    assert(await page.locator('#sayText').isDisabled());
    const oldTab = page;
    page = await context.newPage();
    await page.goto(origin+'/?v='+host.code);
    await page.locator('#resumeSeats button').click();
    await see('離席中の公開発言');
    if (engine === chromium) await page.locator('#listen[aria-checked="true"]').waitFor({state:'attached'});
    await oldTab.locator('#homeScreen').waitFor();
    await oldTab.close();
    assert(logins.every(([,identity])=>identity===logins[0][1]));
    assert(logins.slice(1).every(([kind])=>kind==='resume'));
    for (const guest of otherSeats) await request(guest.ws,{type:'leave'},type('left'));
    await page.waitForFunction(()=>document.querySelector('#mastPhase').textContent.includes('ゲーム終了'));
    await say('前の対戦の感想戦');
    const disconnected=waitFor(host.ws,m=>m.state?.players.some(p=>p.id===me && !p.connected));
    connection.close();
    await disconnected;
    await request(host.ws,{type:'again',turn:latest.turn},m=>m.state?.phase==='lobby');
    await page.waitForFunction(()=>document.querySelector('#mastPhase').textContent.includes('待合室'));
    assert.equal(await page.locator('#chatFeed .msg-body p').count(),0);
    if (engine === chromium) {
      // Observe the actual decoded PCM at the Web Audio output, including after
      // interruption. No microphone or audio device is required for this signal.
      await page.evaluate(()=>{
        window.playedSignals=0;
        const start=AudioBufferSourceNode.prototype.start;
        AudioBufferSourceNode.prototype.start=function(...args){
          if(this.buffer?.length===640 && this.buffer.getChannelData(0)[0]===0.25){
            window.callAudio=this.context;
            window.playedSignals++;
          }
          return start.apply(this,args);
        };
      });
      const listener=latest.players.find(p=>p.id===me);
      const keys=await host.endpoint.link(host.code,listener.name,listener.peer);
      const pcm=new DataView(new ArrayBuffer(1280));
      for(let i=0;i<640;i++)pcm.setInt16(2*i,i%32<16?8192:-8192,true);
      let seq=0;
      const sendSignal=async()=>host.ws.send(await sealFrame(header(latest.turn,++seq),1,[[me,keys.send]],pcm));
      // Both peers derive fresh keys asynchronously after rejoining.
      for(let i=0;i<30 && !await page.evaluate(()=>window.playedSignals);i++){
        await sendSignal();
        await new Promise(resolve=>setTimeout(resolve,50));
      }
      assert(await page.evaluate(()=>window.playedSignals>0));
      await page.evaluate(()=>window.callAudio.suspend());
      const listenHere=page.getByRole('button',{name:'参加者の声を聞く'});
      await listenHere.waitFor();
      if(options.hasTouch)await listenHere.tap(); else await listenHere.click();
      await listenHere.waitFor({state:'hidden'});
      const previousCount=await page.evaluate(()=>window.playedSignals);
      await sendSignal();
      await page.waitForFunction(n=>window.playedSignals>n,previousCount);
      assert.equal(await page.locator('#mic').getAttribute('aria-pressed'),'false');
      await page.locator('#tab-voice').click();
      await page.evaluate(async()=>{
        const ctx=window.callAudio, tone=ctx.createOscillator(), gain=ctx.createGain();
        const input=ctx.createMediaStreamDestination();
        tone.connect(gain); gain.gain.value=0.001; gain.connect(input); tone.start();
        navigator.mediaDevices.getUserMedia=async()=>input.stream;
        // Worklet fetches bypass Playwright routing. Load the production module
        // from the intercepted asset without opening a network listener.
        const moduleURL=URL.createObjectURL(await (await fetch('/mic.js')).blob());
        const add=ctx.audioWorklet.addModule.bind(ctx.audioWorklet);
        ctx.audioWorklet.addModule=()=>add(moduleURL);
      });
      await page.locator('#mic').focus();
      const transmitted=waitFor(host.ws,Buffer.isBuffer,5000);
      await page.keyboard.press('Space');
      const frame=await transmitted;
      assert.equal(await page.locator('#mic').getAttribute('aria-pressed'),'true');
      await page.locator('#mic').click();
      const decoded=new DataView(await openFrame(frame,1,keys.receive));
      const peak=Math.max(...Array.from({length:640},(_,i)=>Math.abs(decoded.getInt16(2*i,true))));
      assert(peak>0 && peak<=33);
      assert.equal(await page.locator('#mic').getAttribute('aria-pressed'),'false');
      console.log(profile,'再戦後と再生中断後に村主の音声を再生し、小さいマイク入力が村主に届くことも確認');
    }
    await request(host.ws,{type:'recruit',turn:latest.turn,open:true,key},m=>m.state?.public);
    await page.locator('#tab-voice').click();
    await page.getByRole('button',{name:'村主さんの声を消す'}).click();
    await page.reload();
    await page.getByRole('button',{name:'村主さんの声を戻す'}).waitFor();
    assert.equal(await page.locator('#mic').getAttribute('aria-pressed'),'false');
    // Headless WebKit has no audio device. Simulate only the receiver's running
    // context for this switch check; the page, seat storage and reload stay real.
    if (engine === webkit) await page.evaluate(async () => {
      const {Voice} = await import('/audio.js');
      Voice.prototype.listen = async function() { this.context = {state:'running'}; this.onChange(); };
    });
    const listen = page.locator('#listen');
    const toggleListen = () => options.hasTouch ? listen.tap() : listen.click();
    if (await listen.getAttribute('aria-checked') === 'false') await toggleListen();
    await page.locator('#listen[aria-checked="true"]').waitFor();
    await toggleListen();
    assert.equal(await listen.getAttribute('aria-checked'),'false');
    await page.reload();
    await page.locator('#tab-voice').click();
    assert.equal(await page.locator('#listen').getAttribute('aria-checked'),'false');
    assert(await page.locator('#listenStatus').isHidden());
    console.log(profile, 'タブ引き継ぎ中の発言、履歴の読み込み失敗、未達と受理済みの昼発言、再戦、消音設定の復元を確認');
    await page.locator(options.isMobile ? '#mobileLeaveBtn' : '#leave').click();
    await page.locator('#confirmLeave').click();
    await page.locator('#homeScreen').waitFor();
    await page.reload();
    await page.waitForFunction(async () => (await (await import('/seat.js')).savedSessions()).length===0);
    assert(await page.locator('#resumeSeats').isHidden());
    const restored = await page.evaluate(async () => {
      const {readHistory,writeHistory,forgetSeat} = await import('/seat.js');
      const id = crypto.randomUUID(), key = 'tsukimachi-pending-chat:'+id;
      localStorage.setItem(key,JSON.stringify({seq:1}));
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function(k,v) {
        if (k === key) throw new DOMException('full','QuotaExceededError');
        return set.call(this,k,v);
      };
      try { await writeHistory(id,{seq:2}); return (await readHistory(id)).seq; }
      finally { Storage.prototype.setItem = set; await forgetSeat(id); }
    });
    assert.equal(restored,2);
    assert.deepEqual(errors,[]);
    console.log(profile, '夜明けの権限切り替え・離席中の公開履歴・退出後の席削除を確認');
  } catch (error) {
    const page = context.pages().at(-1);
    if (page) console.error(profile, errors, await page.evaluate(async () => {
      const {savedSessions,readHistory} = await import('/seat.js');
      const [saved] = await savedSessions(), history = saved && await readHistory(saved.seatId);
      return {url:location.pathname + location.search, home:!document.getElementById('homeScreen').hidden,
        channel:document.getElementById('chatChannel').textContent, feed:document.getElementById('chatFeed').textContent,
        saved:history?.local.map(m=>[m.scope,m.text])};
    }).catch(() => 'page unavailable'));
    throw error;
  } finally {
    await context.close();
    for (const fn of cleanup) fn();
    await browser.close();
  }
}
