// 公開村の画面の確認（模擬画面）。待ち受けをせずに、本体の画面を画面なしのブラウザで動かす。
// ・ブラウザからの読み込みは、すべてこのスクリプトがファイルから直接返す（ポートを開けない）。
// ・村のサーバーの代わりは、ページの中で本物の game.mjs が務める。
// ・村の一覧（/villages・/village）は、このスクリプトが答える。
// 使い方（重いブラウザ作業なので、必ず順番待ちの仕組みを通して1本だけ動かす）：
//   PLAYWRIGHT_FROM=<playwright が入っている node_modules/ の場所> bash ~/bin/heavy-run node scripts/screen-check.mjs [画像の出力先]
// playwright はこのプロジェクトの依存に入れていない（本番に要らないため）。入っている場所を PLAYWRIGHT_FROM で渡す。
import { mkdir, readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url);
const { chromium } = require('playwright');

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const OUT = join(process.argv[2] || join(tmpdir(), 'tsukimachi-screen-check'), '/');
await mkdir(OUT, { recursive: true });
const ORIGIN = 'https://village.example.invalid';
const types = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', mp3: 'audio/mpeg', txt: 'text/plain; charset=utf-8' };
const CSP = "default-src 'self'; connect-src 'self' wss://village.example.invalid; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const KEY = randomBytes(32).toString('base64url');

const problems = [];
const check = (ok, label, detail = '') => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (detail ? '  → ' + detail : '')); if (!ok) problems.push(label); };

// サーバーの一覧の代わり。場面ごとに書き換える。
const common = { voice: true, appeals: 'first', minPlayers: 5, seconds: 60, discussion: 4, voteSeconds: 100, nightSeconds: 120 };
const HAJIME = { code: 'HAJIME', host: 'コハク', players: 4, seats: 5, counts: { citizen: 3, wolf: 1, seer: 1 }, ...common };
const NINE = { code: 'NINE99', host: 'ルリ', players: 3, seats: 9, counts: { citizen: 3, wolf: 2, seer: 1, medium: 1, guard: 1, traitor: 1 }, ...common, voice: false, appeals: 'daily' };
const world = { list: [HAJIME, NINE], gone: false, listFails: false };

const init = key => {
  const ready = Promise.all([import('/__sim/game.mjs'), import('/secure.js'), import('/rules.js')]);
  const sim = window.__sim = { room: null, player: null, ws: null, game: null, sent: [], full: false };
  const deliver = (ws, msg) => setTimeout(() => ws.onmessage?.({ data: JSON.stringify(msg) }), 0);
  // 村の鍵は、画面がこの村の記録に入れた物を読む（作った村でも、一覧から入った村でも同じ）。
  const secret = () => { for (let i = 0; i < sessionStorage.length; i++) { try { const v = JSON.parse(sessionStorage.getItem(sessionStorage.key(i))); if (v?.secret) return v.secret; } catch {} } return key; };
  const seatPlayer = async (name, roomKey) => {
    const p = sim.game.addPlayer(sim.room, name);
    const endpoint = await sim.secure.newEndpoint(roomKey, name, await sim.secure.newIdentity());
    sim.endpoints.set(p.id, endpoint);
    p.peer = endpoint.peer;
    return p;
  };
  sim.endpoints = new Map();
  sim.push = refreshId => {
    if (!sim.player || sim.player.left || !sim.room.players.includes(sim.player)) return;
    const state = sim.game.view(sim.room, sim.player);
    if (sim.room.phase === 'lobby' && sim.player.id === sim.room.host) state.joinRequests = [];
    deliver(sim.ws, { type: 'state', state: JSON.parse(JSON.stringify(state)), refreshId });
  };
  sim.add = async names => { for (const name of names) await seatPlayer(name, secret()); sim.push(); };
  sim.host = () => sim.room.players.find(p => p.id === sim.room.host);
  sim.asHost = msg => { sim.game.act(sim.room, sim.host(), { ...msg, turn: sim.room.turn }, Date.now()); sim.push(); };
  sim.finish = () => { sim.game.advance(sim.room, sim.room.deadline); sim.push(); };
  sim.expire = message => deliver(sim.ws, { type: 'expired', message });
  class FakeSocket {
    static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
    constructor() {
      this.readyState = 1; sim.ws = this;
      ready.then(([game, secure, rules]) => { sim.game = game; sim.secure = secure; sim.rules = rules; deliver(this, { type: 'challenge', nonce: 'A'.repeat(43) }); });
    }
    async send(data) {
      const msg = JSON.parse(data);
      sim.sent.push(msg);
      if (msg.type === 'resume' && sim.player) {
        if (sim.player.peer.identity !== msg.peer.identity) throw Error('復帰した席の端末が違います。');
        sim.player.peer = msg.peer;
        deliver(this, {type:'session', code:sim.room.code, token:'t'});
        sim.push();
        return;
      }
      if (msg.type === 'refresh') { sim.push(msg.refreshId); return; }
      if (msg.type === 'join' && msg.code === 'ABC234') {
        deliver(this, {type:'waiting', expiresAt:Date.now()+180_000});
        return;
      }
      if (msg.type === 'create' || msg.type === 'join') {
        if (msg.type === 'create') {
          sim.room = sim.game.newRoom('SIMUL8', msg.voiceEnabled, msg.capacity ? { capacity: msg.capacity } : {});
          sim.player = sim.game.addPlayer(sim.room, msg.name);
        } else {
          // 一覧から入った村：村主と3人がいて、5人のスタンダードで募集している所へ入る。
          if (sim.full) { deliver(this, { type: 'error', message: 'この村は満員です。' }); return; }
          sim.room = sim.game.newRoom(msg.code, true);
          for (const name of ['コハク', 'ミドリ', 'アカネ', 'ソラ']) await seatPlayer(name, key);
          const host = sim.host();
          sim.game.act(sim.room, host, { type: 'preset', preset: 'custom', counts: sim.rules.recommended('standard', 5), turn: sim.room.turn }, Date.now());
          sim.game.act(sim.room, host, { type: 'recruit', open: true, turn: sim.room.turn }, Date.now());
          sim.player = sim.game.addPlayer(sim.room, msg.name);
        }
        sim.player.peer = msg.peer;
        deliver(this, { type: 'session', code: sim.room.code, token: 't' });
        sim.push();
        return;
      }
      if (msg.type === 'leave') { deliver(this, { type: 'left', message: '村を退出しました。' }); return; }
      try { sim.game.act(sim.room, sim.player, msg, Date.now()); }
      catch (e) { deliver(this, { type: 'error', message: e.message, command: msg.type }); }
      sim.push();
    }
    close() { this.readyState = 3; }
  }
  window.WebSocket = FakeSocket;
};

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
async function open(viewport, path = '/') {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) return route.abort();
    const json = (status, body) => route.fulfill({ status, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
    if (url.pathname === '/villages') return world.listFails ? route.fulfill({ status: 503 }) : json(200, { villages: world.list });
    if (url.pathname === '/village') {
      const card = world.list.find(v => v.code === url.searchParams.get('v'));
      return card && !world.gone ? json(200, { ...card, key: KEY }) : json(404, { message: 'この村は、いま参加者を募集していません。' });
    }
    const pages = {'/':'public/index.html', '/broadcast':'public/broadcast.html'};
    const file = pages[url.pathname] || (url.pathname.startsWith('/__sim/') ? url.pathname.slice(7) : 'public' + url.pathname);
    if (file.includes('..')) return route.fulfill({ status: 404 });
    try {
      // game.mjs の一部は Node の乱数を使う。ページの中では同じ形の代わりを渡す。
      if (url.pathname === '/__sim/random.js') return route.fulfill({ status: 200, body: 'export const randomInt = (a, b) => b === undefined ? Math.floor(Math.random() * a) : a + Math.floor(Math.random() * (b - a));', headers: { 'Content-Type': types.js, 'Content-Security-Policy': CSP } });
      let body = await readFile(ROOT + file);
      if (url.pathname.startsWith('/__sim/')) body = body.toString().replace("from 'node:crypto'", "from '/__sim/random.js'");
      await route.fulfill({ status: 200, body, headers: { 'Content-Type': types[file.split('.').pop()] ?? 'application/octet-stream', 'Content-Security-Policy': CSP, 'Cache-Control': 'no-store' } });
    } catch { await route.fulfill({ status: 404 }); }
  });
  const page = await context.newPage();
  page.on('pageerror', e => { problems.push('pageerror: ' + e.message); console.log('PAGE ERROR', e.message); });
  page.on('console', m => { if (m.type() === 'error' && !/404|503|Loading the image 'data:,'/.test(m.text())) { problems.push('console: ' + m.text()); console.log('CONSOLE ERROR', m.text()); } });
  await page.addInitScript(init, KEY);
  await page.goto(ORIGIN + path);
  return page;
}
const text = (page, sel) => page.locator(sel).innerText();
const pressed = (page, id) => page.locator('#' + id).getAttribute('aria-pressed');
const overflow = page => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
async function tab(page, id) {
  const room = page.locator('#room');
  await room.waitFor();
  if (!(await room.getAttribute('class')).split(' ').includes('in-play')) {
    await page.locator('#tab-' + id).click();
    return;
  }
  const close = page.locator('#closePlayCo');
  if (await close.isVisible()) {
    if (id !== 'co') await close.click();
  }
  if (id === 'co') {
    const trigger = page.locator('#playCoButton');
    if (await trigger.isVisible() && !await close.isVisible()) await trigger.click();
    const details = page.locator('#playCoDetails');
    if (!await details.evaluate(el => el.open)) await details.locator('summary').first().click();
  } else if (id === 'chat') {
    await page.locator('#composerHistory').click();
  } else if (id === 'all') {
    const open = page.locator('#playJournal[open] > summary, #playVoice[open] > summary');
    if (await open.count()) await open.first().click();
    await page.locator('#playBoard').focus();
  } else {
    const panel = page.locator(id === 'voice' ? '#playVoice' : '#playJournal');
    if (!(await panel.evaluate(el=>el.open))) await panel.locator('summary').first().click();
  }
}
const room = (page, fn, arg) => page.evaluate(fn, arg);

for (const width of [390,1280]) {
  const page=await open({width,height:800});
  await page.click('#createTab'); await page.fill('#name','アオ'); await page.click('#enter');
  await page.waitForSelector('#room:not([hidden])');
  await room(page,async()=>{
    const sim=window.__sim, r=sim.room;
    await sim.add(['ユキ','レン','ハル','ナギ','スズ','ソラ','ヒナ','サクラ']);
    const roles=['わら人形','独裁者','賢狼','名探偵','baker','新聞配達','citizen','seer','citizen'];
    r.players.forEach((p,i)=>{p.role=roles[i];});
    Object.assign(r,{phase:'day',day:1,turn:1,deadline:Date.now()+90000,customCounts:sim.rules.roleCounts(roles)});
    sim.push();
  });
  await page.waitForFunction(()=>document.querySelector('#myRoleName').textContent==='わら人形');
  const main = page.locator('#playAction'), log = page.locator('#playLog #chatCard');
  check(await main.isVisible() && await log.isVisible() && await page.locator('#tabs').isHidden(),
    width+'px：開始すると行動とチャットが一画面に並ぶ');
  check((await page.locator('#playCo #playReference').isVisible()) === (width > 680),
    width+'px：PCはCO表が右側に常設される');
  if (width <= 680) {
    await page.fill('#sayText','書きかけ');
    await page.click('#playCoButton');
    check(await page.locator('#playCoBody #currentClaims').isVisible(), 'スマホの下から今日のCO表を開ける');
    await page.click('#closePlayCo');
    check(await page.locator('#sayText').inputValue()==='書きかけ', 'CO表を閉じると同じ下書きに戻れる');
  }
  const opening=page.context().waitForEvent('page');
  await tab(page,'stage');
  await page.click('#openBroadcast');
  const capture=await opening;
  await capture.locator('.board-roster').waitFor();
  await tab(page,'all'); await page.click('#reveal');
  await room(page,()=>{
    const sim=window.__sim,r=sim.room;
    sim.game.act(r,r.players[1],{turn:r.turn,type:'power',ability:'edict',ids:[1]},Date.now());
    sim.push();
  });
  const prompt=page.locator('.declaration-card[data-type=action]');
  await prompt.waitFor();
  check((await prompt.innerText()).includes('道連れを選ぶ') && await prompt.evaluate(e=>!!e.closest('dialog[open]')),
    width+'px：役職説明を開いていても、わら人形本人に選択ボタンが出る');
  await capture.locator('.declaration-card[data-type=roleEvent]').waitFor();
  check((await text(capture,'.declaration-card[data-type=roleEvent]')).includes('ユキ が独裁者を宣言') &&
    !await capture.locator('[data-type=action],[data-type=private]').count(),width+'px：配信には本物の独裁宣言が届く');
  await room(page,()=>window.__sim.ws.onclose({code:1006}));
  await page.waitForFunction(()=>window.__sim.sent.some(m=>m.type==='resume') && !!document.querySelector('[data-type=action]'));
  check(!await page.locator('.declaration-card[data-type=private],.declaration-card[data-type=roleEvent]').count(),
    width+'px：復帰すると未決定の追加行動だけが戻る');
  await prompt.getByRole('button',{name:'行動を選ぶ'}).click();
  const choice=page.locator('form[data-ability=revenge]');
  await choice.locator('select').selectOption('9'); await choice.getByRole('button').click();
  await capture.locator('.declaration-card[data-type=secondaryLoss]').waitFor();
  check((await text(capture,'.declaration-card[data-type=secondaryLoss]')).includes('サクラ が道連れ') &&
    !await prompt.count(),width+'px：選択後に道連れになった人が公開され、追加行動の通知が消える');
  await room(page,()=>{const sim=window.__sim;sim.player=sim.room.players[2];sim.push();});
  await page.waitForFunction(()=>document.querySelector('#myRoleName').textContent==='賢狼');
  await room(page,()=>{
    const sim=window.__sim,r=sim.room;
    sim.game.act(r,sim.player,{turn:r.turn,type:'power',ability:'attack',ids:[7]},Date.now());
    sim.finish();sim.push();
  });
  const own=page.locator('.declaration-card[data-type=private]').filter({hasText:'襲撃先 ソラ は市民です'});
  await own.waitFor();
  const published=capture.locator('.declaration-card[data-type=morning]');
  await published.waitFor();
  check((await own.innerText()).includes('自分だけ') && await own.count()===1 &&
    (await published.innerText()).includes('パンが焼けました') && (await published.innerText()).includes('新聞：') &&
    !(await capture.locator('body').innerText()).includes('襲撃先 ソラ は市民です'),
    width+'px：同じ朝の新聞とパンは配信にも出て、賢狼の判定は本人に一度だけ出る');
  await capture.evaluate(()=>{
    window.shownReports=[];
    new MutationObserver(records=>{
      for(const record of records) for(const node of record.addedNodes) {
        if(node.matches?.('.declaration-card[data-type=seer]')) window.shownReports.push(node.querySelector('strong').textContent);
      }
    }).observe(document.body,{subtree:true,childList:true});
  });
  await room(page,()=>{
    const sim=window.__sim, r=sim.room, seer=r.players[7];
    sim.game.act(r,seer,{turn:r.turn,type:'claim',role:'seer'},Date.now());
    for(const result of ['black','white','white'])sim.game.act(r,seer,{turn:r.turn,type:'report',kind:'seer',target:2,result},Date.now());
    sim.push();sim.push();
  });
  await capture.waitForFunction(()=>window.shownReports.length>=3);
  check(JSON.stringify(await capture.evaluate(()=>window.shownReports))===JSON.stringify(['ユキ → 黒','ユキ → 白','ユキ → 白']),
    width+'px：一度に届いたCOと3件の報告を、同文の再報告まで一件ずつ表示する');
  await page.context().close();
}

// 配信者が2日目の途中で開いたウィンドウへ、参加画面から実際の BroadcastChannel で盤面を渡す。
{
  const page = await open({width:1280,height:720});
  await page.click('#createTab');
  await page.fill('#name', 'コハク');
  await page.click('#enter');
  await page.waitForSelector('#room:not([hidden])');
  await room(page, async () => {
    const sim = window.__sim;
    await sim.add(['アオ','ユキ','サクラ','ソラ','ヒナ','アカネ','ツバキ','ルリ','ハル','セナ','ユズ','アサヒ','ミナト','ハク','カナデ','ナギ','マヒル','シオン','ミドリ']);
    const r = sim.room, players = r.players;
    const act = (p, type, fields = {}) => sim.game.act(r, p, {type, turn:r.turn, ...fields}, Date.now());
    act(players[0], 'preset', {preset:'custom',counts:{wolf:4,citizen:12,seer:1,medium:1,guard:1,traitor:1}});
    act(players[0], 'start'); act(players[0], 'cut');
    for (const [i, role] of ['seer','medium','guard','seer','medium'].entries()) act(players[i], 'claim', {role});
    act(players[0], 'report', {kind:'seer',target:players[7].id,result:'white',resultDay:0});
    act(players[1], 'report', {kind:'medium',target:players[9].id,result:'white',resultDay:0});
    act(players[3], 'report', {kind:'seer',target:players[8].id,result:'black'});
    act(players[0], 'say', {text:'今日は占いの結果から話しましょう。'});
    r.day = 2;
    for (const [index,cause] of [[4,'後追い'],[6,'人狼の襲撃'],[9,'処刑']]) {
      players[index].alive = false;
      players[index].fx.cause = cause;
    }
    r.news.push({day:1,kind:'execution',text:'ハル が処刑されました。'}, {day:2,kind:'nightLoss',text:'アカネ が夜に倒れました。'});
    r.votes.push({day:1,runoff:false,result:'ハル が処刑されました。',rows:players.map(p=>({voter:p.id,target:players[9].id})),graveRows:[]});
    act(players[1], 'report', {kind:'medium',target:players[9].id,result:'black',resultDay:1});
    act(players[0], 'report', {kind:'seer',target:players[5].id,result:'white',resultDay:1});
    for (const [i, text] of ['昨夜の結果をお願いします。','ハルさんを調べました。','投票先も確認してみます。','ヒナさんは白でした。'].entries()) act(players[i], 'say', {text});
    sim.push();
  });
  await tab(page, 'all');
  const popup = page.context().waitForEvent('page');
  await tab(page,'stage');
  await page.click('#openBroadcast');
  const capture = await popup;
  await capture.waitForSelector('.board-message');
  check(await text(capture, '.board-day') === '2日目' && await capture.locator('.board-seat').count() === 20 &&
    await text(capture, '.board-roster .board-caption span') === '全20人　／　生存 17人　脱落 3人', '2日目から配信を開くと20席の生存・脱落を表示する');
  check(await text(capture, '.board-message:first-child p') === 'ヒナさんは白でした。' && (await text(capture, '.board-message:last-child')).includes('占い結果を報告　ヒナ → 白'),
    '村内チャットの手入力と本人の結果報告が新しい順に届く');
  for (const [width,height] of [[1920,1080],[1280,720],[390,844]]) {
    await capture.setViewportSize({width,height});
    await page.setViewportSize({width,height});
    await tab(page,'co');
    const seerRows=page.getByRole('table',{name:'占い結果の公開履歴'}).locator('tbody tr');
    const mediumRows=page.getByRole('table',{name:'霊能結果の公開履歴'}).locator('tbody tr');
    check(await seerRows.count()===3 && await mediumRows.count()===2 &&
      (await mediumRows.first().innerText()).includes('2日目に報告') && (await mediumRows.last().innerText()).includes('初夜'),
      width+'px：占いと霊能の両方で以前の報告と当日の報告が一緒に読める');
    await page.selectOption('#coDay','1');
    check(await seerRows.count()===2 && await mediumRows.count()===1, width+'px：1日目のCO表には翌日公開した報告が混ざらない');
    await page.selectOption('#coDay','2');
    for (const [screen, selector, target] of [['参加者・通話','#voiceSeats',page],['配信','.board-seats',capture]]) {
      if (target === page) await tab(page, screen === '全体' ? 'all' : 'voice');
      const stamps = await target.locator(selector + ' .loss-stamp').evaluateAll(nodes => nodes.map(stamp=>{
        const box = stamp.getBoundingClientRect(), seat = stamp.closest('li').getBoundingClientRect();
        const fits = box.width > 0 && box.left >= seat.left && box.right <= seat.right;
        return [stamp.textContent, stamp.dataset.kind, !!stamp.querySelector('svg path') && fits];
      }));
      check(JSON.stringify(stamps) === JSON.stringify([['自死','self',true],['噛まれ','bite',true],['吊られ','execution',true]]),
        width + 'pxの' + screen + 'で、3種類の死因の絵と文字が各席に収まる');
    }
    const fits = await capture.evaluate(() => {
      const bounds = el => el.getBoundingClientRect();
      const panels = [...document.querySelectorAll('.board-roster,.board-chat,.board-history,.board-progress,.board-deck')];
      const roster = bounds(panels[0]);
      return document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth &&
        panels.every(el => bounds(el).height > 0 && bounds(el).bottom <= innerHeight) &&
        [...document.querySelectorAll('.board-seat')].every(el => bounds(el).top >= roster.top && bounds(el).bottom <= roster.bottom) &&
        ['.board-name','.board-message p','.board-history-text','.news-text'].every(s => {
          const el = document.querySelector(s), clip = el.closest('.board-scroll,.board-roster');
          return bounds(el).height > 0 && bounds(el).bottom <= bounds(clip).bottom;
        });
    });
    check(fits, width + '×' + height + 'で全席とチャット・CO・進行の最新行が一枚に収まる');
    if (width >= 1280) {
      const compact = await capture.evaluate(() => {
        const seats = document.querySelector('.board-seats').getBoundingClientRect();
        const progress = document.querySelector('.board-progress').getBoundingClientRect();
        const roster = document.querySelector('.board-roster').getBoundingClientRect();
        const chat = document.querySelector('.board-chat').getBoundingClientRect();
        return seats.width * seats.height < innerWidth * innerHeight * .09 &&
          progress.width > roster.width && progress.top === roster.top && progress.bottom === chat.bottom;
      });
      check(compact, width + '×' + height + 'で20席が画面の9%以内に収まり、村の進行が名簿とチャットの隣に広く表示される');
    }
    await capture.screenshot({path:OUT + '配信用-' + width + '.png'});
  }
  await capture.setViewportSize({width:1280,height:720});
  await capture.click('#older-claims summary');
  await room(page, () => window.__sim.asHost({type:'say',text:'次はソラさん、お願いします。'}));
  await capture.waitForFunction(() => document.querySelector('.board-message p')?.textContent === '次はソラさん、お願いします。');
  check(await capture.locator('#older-claims').evaluate(d => d.open) && await capture.locator('.board-message').count() === 5,
    'チャットの更新で6件目が入れ替わり、開いたCO履歴を保つ');
  await room(page, () => {
    const sim = window.__sim;
    sim.room.phase = 'defense'; sim.room.appealQueue = [1,2]; sim.push();
  });
  await capture.waitForSelector('.board-speaking');
  check((await text(capture, '.board-speaking')).includes('次に話す人　アオ') && (await text(capture, '.board-seat[data-status=speaker]')).includes('コハク'),
    '弁明に入ると現在と次の発言者がヘッダーと席で分かる');
  await room(page, () => { const sim = window.__sim; sim.room.phase = 'night'; sim.push(); });
  await capture.waitForSelector('#broadcastBoard[data-phase="night"]');
  check((await text(capture, '.board-latest-loss')).includes('アカネ が夜に倒れました。') && (await text(capture, '.board-message:first-child')).includes('次はソラさん'),
    '夜も昼の公開発言と直近の脱落を表示する');
  await room(page, () => {
    const sim = window.__sim;
    sim.room.phase = 'ended'; sim.asHost({type:'again'});
  });
  await capture.waitForSelector('#broadcastBoard[data-phase="lobby"]');
  check(!await page.locator('#miniSeats .loss-stamp,#voiceSeats .loss-stamp').count() && !await capture.locator('.loss-stamp').count(), '再戦すると全体・通話・配信のスタンプが消える');
  check(!await capture.locator('.board-message,.board-history-row,.board-seat-claim').count(), '再戦の配信に前の村の発言・CO・報告が残らない');
  const candidate = await room(page, () => {
    const sim=window.__sim, r=sim.room;
    sim.asHost({type:'preset',preset:'custom',counts:{wolf:4,市長:1,baker:1,citizen:14}});
    sim.asHost({type:'moderation',...r.moderation,appeals:'off',showVotes:false});
    sim.asHost({type:'start'});sim.asHost({type:'cut'});sim.asHost({type:'vote'});
    const mayor=r.players.find(p=>p.role==='市長'), target=r.players.find(p=>p.role==='citizen');
    sim.game.act(r,mayor,{type:'choose',target:target.id,turn:r.turn},Date.now());
    sim.asHost({type:'cut'});return target.name;
  });
  await tab(page,'stage');
  await page.locator('#voteRounds tbody tr').first().waitFor();
  const headers=await page.locator('#voteRounds thead th').allTextContents();
  const candidateRow=page.locator('#voteRounds tbody tr').filter({has:page.getByRole('rowheader',{name:candidate,exact:true})});
  const count=await candidateRow.locator('td').innerText();
  check(headers.join('・')==='候補・得票数' && count==='2票',
    '非公開投票では参加者の投票表で市長の2票を候補の得票として読める',headers.join('・')+' / '+candidate+' '+count);
  await capture.locator('#board-vote summary').click();
  const tally=await capture.locator('#board-vote ul').innerText();
  check(tally.includes(candidate+'　2票') && !tally.includes('→'),'配信の非公開投票表にも候補別の得票だけが出る');
  check(await capture.locator('.board-message').filter({hasText:'パンが焼けました。'}).count()===1,'配信にもパンのシステム発言が一件届く');
  await page.context().close();
}

// Exercise both delivery paths: public state updates and a real encrypted chat between simulated seats.
for (const width of [1280, 390]) {
  const page = await open({width, height:844});
  await page.click('#createTab');
  await page.fill('#name', 'コハク');
  await page.click('#enter');
  await page.locator('#room').waitFor();
  await room(page, async () => {
    const sim = window.__sim;
    await sim.add(['アオ', 'ユキ', 'ナギ', 'ハル', 'ミドリ', 'ソラ']);
    const r = sim.room, me = sim.player, sender = r.players[1];
    sim.asHost({type:'preset', preset:'custom', counts:{wolf:2,citizen:5,'恋人':2}});
    sim.asHost({type:'start'}); sim.asHost({type:'cut'});
    for (const p of r.players) {
      p.role = p.id <= 2 ? 'wolf' : 'citizen';
      p.fx.partners = p.id <= 2 ? [3-p.id] : [];
    }
    sim.push();
    const {PrivateCall, roomVersion} = await import('/private-call.js');
    const client = new PrivateCall(sim.endpoints.get(sender.id), msg => { throw Error(msg); });
    client.update(sim.game.view(r, sender));
    sim.senderReady = () => {
      client.update(sim.game.view(r, sender));
      return [...client.peers.values()].every(peer => peer.keys);
    };
    sim.say = text => {
      sim.game.act(r,sender,{type:'say', turn:r.turn, text},Date.now()); sim.push();
    };
    sim.whisper = async (roomId, text, kind = 'typed') => {
      client.update(sim.game.view(r, sender));
      const {HEADER, PART, CHAT_VERSION} = sim.secure;
      let delivery;
      await client.sendChat(kind,text,()=>true, wire => {
        for (let pos=HEADER; pos<wire.length; pos+=PART) {
          if (wire[pos] !== me.id) continue;
          const frame = new Uint8Array(HEADER+PART);
          frame.set(wire.subarray(0,HEADER)); frame.set(wire.subarray(pos,pos+PART),HEADER); frame[HEADER] = sender.id;
          delivery = sim.ws.onmessage({data:frame.buffer});
        }
      }, roomId ? roomVersion(roomId) : CHAT_VERSION, roomId);
      await delivery;
      return !!delivery;
    };
  });
  await page.waitForFunction(() => window.__sim.senderReady() && document.querySelector('#mastTitle').textContent.includes('昼'));
  check(await page.locator('#reveal.wolf-role').isVisible() && await text(page,'#myRoleName')==='人狼' &&
    await page.locator('#myRoleIcon').getAttribute('href')==='#i-wolf', width+'px：人狼の席に狼の印と本人の役職名が見える');
  await page.locator('#sayText').fill('どのタブでも書ける');
  const wolfRoom=page.locator('#chatDock [data-room="pack"]'), villageRoom=page.locator('#chatDock [data-room="main"]');
  await wolfRoom.click();
  await page.locator('#privateText').fill('仲間にだけ見せる下書き');
  await villageRoom.click();
  check(await page.locator('#sayText').inputValue()==='どのタブでも書ける' && await villageRoom.getAttribute('aria-pressed')==='true',
    width+'px：入力欄のボタンで村に戻ると、村宛の下書きだけが出る');
  await wolfRoom.click();
  check(await page.locator('#privateText').inputValue()==='仲間にだけ見せる下書き' && await page.locator('#sayForm').isHidden(),
    width+'px：人狼を押すと仲間宛の下書きと送信ボタンに切り替わる');
  await villageRoom.click();
  for (const id of ['co','stage','voice','chat','all']) {
    await tab(page,id);
    const inView = await page.locator('#sayText').evaluate(el => {
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.top >= 0 && rect.bottom <= innerHeight && rect.right <= innerWidth;
    });
    check(inView && await page.locator('#sayText').inputValue() === 'どのタブでも書ける',
      width+'pxの'+id+'で村内チャットの入力欄と下書きが見える');
  }
  await page.click('#sendChat');
  await page.waitForFunction(() => document.querySelector('#sayText').value === '' && window.__sim.room.chat.at(-1)?.text === 'どのタブでも書ける');
  await tab(page,'all');
  const popup = page.context().waitForEvent('page');
  await tab(page,'stage');
  await page.click('#openBroadcast');
  const capture = await popup;
  await capture.locator('.board-roster').waitFor();
  check(!await capture.locator('.role-banner').count(),width+'px：配信用の盤面には本人用の役職帯を出さない');
  await page.bringToFront();
  await tab(page,'co');
  await room(page, () => window.__sim.asHost({type:'say', text:'自分の発言'}));
  await page.waitForFunction(() => document.querySelector('#chatFeed').textContent.includes('自分の発言'));
  const bubble = page.locator('#chatNotice');
  check(await bubble.isHidden(), width+'px：自分の発言では通知しない');
  await tab(page,'all');
  await page.focus('#playBoard');
  const longPublic='村への発言です。'.repeat(20);
  await room(page, line => window.__sim.say(line), longPublic);
  await bubble.waitFor();
  const layout = await bubble.evaluate(async el=>{
    await Promise.all(el.getAnimations().map(animation=>animation.finished));
    const box = el.getBoundingClientRect(), dock = el.parentElement.getBoundingClientRect();
    const content = document.getElementById('workspace').getBoundingClientRect();
    return {fits:box.right <= innerWidth && box.top >= content.bottom && box.left > dock.left &&
      box.right > dock.right-25 && (innerWidth > 680 || box.bottom <= document.querySelector('#playCoButton').getBoundingClientRect().top),
      focus:document.activeElement.id};
  });
  check(layout.fits && await text(page,'#chatNoticeRoom') === '村全体' && await bubble.getAttribute('data-tone') === 'village' &&
    layout.focus === 'playBoard',width+'px：人狼の公開発言も村全体の色で右に出て、操作とタブに重ならずフォーカスを保つ',JSON.stringify(layout));
  const previewText=page.locator('#chatNoticeText');
  const clippedToOneLine=el=>el.scrollWidth>el.clientWidth && getComputedStyle(el).textOverflow==='ellipsis'
    && el.clientHeight<=Math.ceil(parseFloat(getComputedStyle(el).lineHeight));
  check(await previewText.evaluate(clippedToOneLine), width+'px：160文字の村チャットでも通知本文は1行に収まる');
  await bubble.click();
  check(await page.locator('#chatFeed .msg-body p').last().textContent()===longPublic, width+'px：通知を押すと村チャットに160文字すべて表示される');
  const original = page.locator('#chatFeed .message').last();
  await original.locator('p').hover(); await page.mouse.down();
  await page.waitForSelector('#chatFeed .reply-open'); await page.mouse.up();
  await original.getByRole('button',{name:/返信/}).click();
  check(await page.locator('#replyExcerpt').innerText()===longPublic, width+'px：長押しで返信を選ぶと元の発言が入力欄に付く');
  await page.locator('#sayText').fill('この発言に返信'); await page.locator('#sendChat').click();
  await page.locator('#chatFeed blockquote').waitFor();
  check((await page.locator('#chatFeed blockquote').innerText()).includes(longPublic) && await page.locator('#replyBar').isHidden(),
    width+'px：村に届いた返信に元の発言が付き、送信後に返信先が消える');
  await tab(page,'co');
  await tab(page,'all');
  await room(page, () => window.__sim.say('ひとつ前の発言'));
  await bubble.waitFor();
  await room(page, () => window.__sim.say('新しい発言'));
  await page.waitForFunction(()=>document.querySelector('#chatNoticeText').textContent === '新しい発言');
  await bubble.click();
  check(await page.locator('#view-chat').isVisible() && await bubble.isHidden() && (await text(page,'#chatFeed')).includes('新しい発言'),
    width+'px：連投は最新の1件になり、押すと村チャットが開く');
  await room(page, () => window.__sim.whisper('pack','相談その一'));
  check(await bubble.isHidden() && await page.locator('#chatPicker [data-room="pack"] small').isVisible(),width+'px：チャット中は他の部屋の新着を未読印だけで知らせる');
  await tab(page,'voice');
  await room(page, () => window.__sim.whisper('pack','人狼の相談'));
  await bubble.waitFor();
  check(await bubble.getAttribute('data-tone') === 'wolf' && await text(page,'#chatNoticeRoom') === '人狼' &&
    await text(page,'#chatNoticeSender') === 'アオ' && await text(page,'#chatNoticeText') === '人狼の相談',
    width+'px：通話中に受信・復号した人狼チャットは赤い専用通知に出る');
  await bubble.click();
  check(await page.locator('#chatPicker [data-room="pack"]').getAttribute('aria-pressed') === 'true' &&
    (await text(page,'#privateFeed')).includes('人狼の相談'),width+'px：専用通知から正しい秘密の会話を直接開ける');
  const longPrivate='A'.repeat(159)+'終';
  await tab(page,'voice');
  await room(page, line=>window.__sim.whisper('pack',line), longPrivate);
  await bubble.waitFor();
  check(await previewText.evaluate(clippedToOneLine),width+'px：空白のない160文字の人狼チャットでも通知本文は1行に収まる');
  await bubble.click();
  const privateLine=page.locator('#privateFeed .msg-body p').last();
  check(await privateLine.textContent()===longPrivate && await privateLine.evaluate(el=>el.scrollWidth<=el.clientWidth),
    width+'px：人狼チャットでは長文の末尾まで折り返して読める');
  await room(page, () => { const ws = window.__sim.ws; ws.readyState=3; ws.onclose({code:1006}); });
  await page.waitForFunction(() => window.__sim.sent.some(m=>m.type==='resume') && !document.querySelector('#privateText').disabled && window.__sim.senderReady());
  check(await privateLine.textContent()===longPrivate && await page.locator('#privateFeed .msg-body p').count()===3,
    width+'px：自動再接続後も同じ人狼の部屋を開き、受信済みの3件を一度ずつ読める');
  await tab(page,'stage');
  await room(page, () => window.__sim.whisper('lovers-1-2','二人の相談'));
  await bubble.waitFor();
  check(await bubble.getAttribute('data-tone') === 'private' && (await text(page,'#chatNoticeRoom')).includes('恋人') &&
    await text(page,'#chatNoticeText') === '二人の相談',width+'px：同じ送信者でも恋人の会話は中央の別の通知になる');
  check(!await capture.locator('#chatNotice').count() && !/二人の相談|人狼の相談/.test(await text(capture,'.game-board')),
    width+'px：配信用画面に専用チャットの通知や本文が出ない');
  await room(page, () => {
    const sim=window.__sim;
    sim.player.fx.partners=[]; sim.room.players[1].fx.partners=[]; sim.push();
  });
  await bubble.waitFor({state:'hidden'});
  check(!(await bubble.textContent()).includes('二人の相談'),width+'px：恋人の会話に参加できなくなると通知の本文も消える');
  const captionDelivered = await room(page, () => window.__sim.whisper(null,'音声からの発言','caption'));
  check(captionDelivered && await bubble.isHidden() && (await page.locator('#chatFeed').textContent()).includes('音声からの発言'),
    width+'px：文字起こしは履歴に入り、通知で発言を遮らない');
  await tab(page,'all');
  await room(page, () => window.__sim.say('時間で閉じる発言'));
  await bubble.waitFor();
  await page.screenshot({path:OUT+'チャット通知-'+width+'.png',animations:'disabled'});
  await bubble.waitFor({state:'hidden',timeout:8000});
  await room(page, () => window.__sim.push());
  await tab(page,'chat'); await tab(page,'all');
  check(await bubble.isHidden() && (await page.locator('#chatNoticeText').textContent()) === '',
    width+'px：通知は自動で消え、同じ履歴の再受信やタブ移動で再表示しない');
  await room(page, () => {
    const sim = window.__sim, r = sim.room;
    r.phase = 'night'; r.turn++;
    for (const p of r.players.slice(0,2)) { p.alive=false; p.fx.cause='処刑'; }
    sim.push();
  });
  await page.waitForFunction(()=>!!document.querySelector('#chatPicker [data-room=afterlife]'));
  await room(page, () => window.__sim.whisper(null,'あの世の発言'));
  await bubble.waitFor();
  check(await text(page,'#chatNoticeRoom') === 'あの世' && await bubble.getAttribute('data-room') === 'afterlife' &&
    await bubble.getAttribute('data-tone') === 'afterlife',width+'px：夜に届いたあの世の発言から専用の会話を開ける');
  await bubble.click();
  await room(page, () => { const sim=window.__sim; sim.room.phase='day'; sim.room.turn++; sim.room.day++; sim.push(); });
  await page.waitForFunction(()=>document.querySelector('#mastTitle').textContent.includes('昼'));
  await bubble.waitFor({state:'hidden'});
  check(!(await page.locator('#chatFeed').textContent()).includes('あの世の発言') && (await page.locator('#privateFeed').innerText()).includes('あの世の発言'),
    width+'px：夜明けをまたいでもあの世だけで発言を読み返せる');
  check(await room(page, () => window.__sim.whisper('afterlife','昼の墓場')), width+'px：昼の墓場で暗号文を相手の端末に送る');
  const ghostLine=page.locator('#privateFeed .message').filter({hasText:'昼の墓場'});
  await ghostLine.click({button:'right'}); await ghostLine.locator('.reply-button').click();
  check(await page.locator('#replyExcerpt').innerText()==='昼の墓場', width+'px：昼もあの世で返信先を選べる');
  await room(page, () => {window.__sim.player.alive=true; window.__sim.push();});
  await page.waitForFunction(()=>!document.querySelector('#chatPicker [data-room=afterlife]'));
  check(await page.locator('#replyBar').isHidden() && !(await page.locator('#view-chat').textContent()).includes('昼の墓場') &&
    !(await text(capture,'.game-board')).includes('昼の墓場'), width+'px：復活すると墓場の履歴と返信先が消え、配信にも出ない');
  await page.context().close();
}

// ═════════ 参加者：一人で来て、村の一覧から5人目として入る ═════════
for (const [label, viewport] of [['スマホ', { width: 390, height: 844 }], ['PC', { width: 1280, height: 900 }]]) {
  console.log('\n── 参加者（' + label + '）');
  world.list = [HAJIME, NINE]; world.gone = false; world.listFails = false;
  const page = await open(viewport);
  await page.waitForSelector('.village-card');
  check(await pressed(page, 'findTab') === 'true' && await page.locator('#entryForm').isHidden(), 'トップ画面は「村を探す」から始まる');
  const cards = await page.locator('.village-card').allInnerTexts();
  check(cards.length === 2, '募集している村が2つ並ぶ', cards.map(c => c.split('\n')[0]).join(' / '));
  const first = cards[0].replace(/\s+/g, ' ');
  check(['はじめての5人村', 'あと1人で開始', '市民3・人狼1・占い師1', '声を聞きながら文字でも返せます', '初日は席順で発言', '村主 コハク', 'この村を見る'].every(t => first.includes(t)), '札に、村の呼び名・あと何人・配役・話し方・初日の進め方・村主の名前が出る', first);
  const second = cards[1].replace(/\s+/g, ' ');
  check(['スタンダード 9人村', 'あと6人で開始', '全員が文字で遊ぶ村', '毎朝、席順で発言'].every(t => second.includes(t)), '9人の文字だけの村も見分けられる', second);
  check(!(await page.content()).includes(KEY), '一覧を見ただけでは、村の鍵はページに届いていない');
  check(await overflow(page) <= 0, label + '：トップ画面が横にはみ出さない');
  await page.locator('.entry').screenshot({ path: OUT + label + '-1-一覧.png' });

  // 一覧が空の時・読めない時
  world.list = [];
  await page.click('#refreshVillages');
  await page.waitForSelector('#villagesEmpty:not([hidden])');
  check((await text(page, '#villagesEmpty')).includes('いま参加者を募集している村はありません'), '募集している村が無い時は、そう伝えて「村をつくる」を案内する');
  world.list = [HAJIME, NINE];
  await page.click('#refreshVillages');
  await page.waitForSelector('.village-card');
  world.listFails = true;
  await page.click('#refreshVillages');
  await page.waitForTimeout(300);
  check(await page.locator('.village-card').count() === 2, '一覧を読み直せなかった時は、前の一覧を残す');
  world.listFails = false;

  // 村の決まりを読む
  await page.locator('.village-card').first().getByRole('button', { name: 'この村を見る' }).click();
  await page.waitForSelector('#villageDialog[open]');
  const rules = (await text(page, '#villageDialog')).replace(/\s+/g, ' ');
  check(['はじめての5人村', '村主 コハク', 'いま4人 あと1人で開始', '市民 3', '人狼 1', '占い師 1', '初日の朝は席順で一人60秒 → 話し合い4分 → 投票100秒 → 夜120秒', 'マイクが無くても遊べます', '暴言を言わない', '村主の承認は要りません', '運営のサーバーが預かっています'].every(t => rules.includes(t)), '村の決まり（配役・話し方・進み方・おやくそく・承認なし・鍵の預かり）が読める', rules.slice(0, 120) + '…');
  await page.locator('#villageRules .role-link', { hasText: '占い師' }).click();
  await page.waitForSelector('#roleGuideDialog[open]');
  check((await text(page, '#roleGuideTitle')) === '占い師' && await page.locator('#roleStartTip').isHidden(), '配役を押すと、その役職の説明が読める');
  await page.click('#closeRoleGuide');
  check(await page.locator('#villageDialog').evaluate(d => d.open), '説明を閉じると、村の決まりに戻る');
  check(await overflow(page) <= 0, label + '：村の決まりが横にはみ出さない');
  await page.locator('#villageDialog').screenshot({ path: OUT + label + '-2-決まり.png' });

  // 名前が空・長すぎる時は入らない
  await page.fill('#villageNick', 'あ'.repeat(17));
  await page.evaluate(() => document.querySelector('#villageNick').removeAttribute('maxlength'));
  await page.fill('#villageNick', 'あ'.repeat(17));
  await page.click('#enterVillage');
  await page.waitForSelector('#villageNote:not([hidden])');
  check((await text(page, '#villageNote')).includes('1〜16文字'), '長すぎる名前は、入る前に知らせる');

  // 締め切られていた時
  world.gone = true;
  await page.fill('#villageNick', 'ユズ');
  await page.click('#enterVillage');
  await page.waitForSelector('#villageDialog:not([open])', { state: 'attached' });
  check((await text(page, '#message')).includes('募集を締め切りました') && await page.locator('#homeScreen').isVisible() && await page.locator('#villageFields').isEnabled(), '入る直前に締め切られた村は、そう伝えて一覧に戻す');
  world.gone = false;

  // 最後の一席を取られた時
  await page.evaluate(() => { window.__sim.full = true; });
  await page.locator('.village-card').first().getByRole('button', { name: 'この村を見る' }).click();
  await page.click('#enterVillage');
  await page.waitForFunction(() => document.querySelector('#message').textContent.includes('満員'));
  await page.waitForFunction(() => !document.querySelector('#findTab').disabled);
  check(await page.locator('#homeScreen').isVisible() && await page.locator('#villageBrowser').isVisible(), '最後の一席を先に取られた時は「満員」と伝えて一覧に戻す');
  await page.evaluate(() => { window.__sim.full = false; });

  // 承認なしで待合室に入る
  await page.locator('.village-card').first().getByRole('button', { name: 'この村を見る' }).click();
  check(await page.inputValue('#villageNick') === 'ユズ', '入れた名前は、次の村でも入ったままになる');
  await page.click('#enterVillage');
  await page.waitForSelector('#room:not([hidden])');
  await page.waitForFunction(() => window.__sim.room?.players.length === 5 && document.querySelector('#allAlert')?.textContent.includes('そろいました'));
  const sent = await room(page, () => window.__sim.sent.filter(m => ['create', 'join'].includes(m.type)).map(m => [m.type, m.name, m.code]));
  check(JSON.stringify(sent.at(-1)) === '["join","ユズ","HAJIME"]' && await page.locator('#waiting').isHidden(), '村主の承認を待たずに待合室へ入る', JSON.stringify(sent.at(-1)));
  const alert = (await text(page, '#allAlert')).replace(/\s+/g, ' ');
  check(alert.includes('5人そろいました') && alert.includes('村主が開始を押すと始まります。'), '待合室に「5人そろいました」と出る', alert);
  check((await text(page, '#mastAlive')) === '参加 5 / 5 人', '見出しの人数は、配役の人数（5人）が基準', await text(page, '#mastAlive'));
  await page.screenshot({ path: OUT + label + '-3-待合室.png' });
  await tab(page, 'stage');
  check(await page.locator('#moderationPreview').isVisible() && (await text(page, '#plannedSeats')).includes('定員') &&
    (await text(page, '#actionBody')).includes('村全体のボイスはオン') &&
    !await page.locator('#moderationCard :is(input,select,button):visible,#lobbyCapacity:visible,#editCounts:visible,#roomVoice:visible').count() &&
    !await page.getByRole('button', {name:'ゲームを始める'}).count(),
    '参加者の待合室では村の決まりを読め、開始・配役編集・定員・司会・ボイスの操作は見えない');

  // 相手ごとに声を消す
  await tab(page, 'voice');
  await page.waitForSelector('#voiceSeats .seat-mute');
  check(await page.locator('#voiceSeats .seat-mute').count() === 4 && await page.locator('#voiceSeats li', { hasText: '（自分）' }).locator('.seat-mute').count() === 0, '通話席に、自分以外の4人それぞれの「声を消す」が出る');
  await page.getByRole('button', { name: 'ミドリさんの声を消す' }).click();
  const seat = page.locator('#voiceSeats li', { hasText: 'ミドリ' });
  check((await seat.locator('small').innerText()) === '声を消しています' && (await seat.locator('.seat-mute').innerText()) === '声を戻す' && await page.locator('#voiceSeats .seat-mute[aria-pressed=true]').count() === 1, '押した相手だけ「声を消しています」になり、「声を戻す」に変わる');
  check(await room(page, () => window.__sim.sent.every(m => !/mute/i.test(m.type))), '声を消したことは、サーバーにも相手にも送らない');
  check(await overflow(page) <= 0, label + '：通話席が横にはみ出さない');
  await page.locator('#view-voice').screenshot({ path: OUT + label + '-4-声を消す.png' });

  // 開始：役職の説明がひとりでにひらく
  await tab(page, 'all');
  await room(page, () => window.__sim.asHost({ type: 'start' }));
  await page.waitForSelector('#roleGuideDialog[open]');
  const role = await room(page, () => window.__sim.rules.roles[window.__sim.player.role][0]);
  check((await text(page, '#roleGuideTitle')) === role && await page.locator('#roleStartTip').isVisible(), '始まると同時に、自分の役職（' + role + '）の説明がひらく');
  check((await text(page, '#roleStartTip')).includes('「自分の役職」からいつでも読み返せます'), 'はじめての人向けの一言が添えてある');
  await page.locator('#roleGuideDialog').screenshot({ path: OUT + label + '-5-役職.png' });
  await page.click('#closeRoleGuide');
  check(await page.locator('#myRoleName').isVisible() && await text(page, '#myRoleName') === role, '説明を閉じても、本人の役職名が見える');
  await page.click('#reveal');
  await page.waitForSelector('#roleGuideDialog[open]');
  check(await page.locator('#roleStartTip').isHidden(), 'あとで自分で開いた時は、開始時の一言は出ない');
  await page.click('#closeRoleGuide');

  check(await page.locator('#hostControls').isHidden(), '参加者の全体には村主専用の進行操作を表示しない');
  const previousHost = await room(page, () => {
    const sim = window.__sim, previous = sim.room.host;
    sim.room.host = sim.player.id; sim.push(); return previous;
  });
  await tab(page,'stage');
  await page.locator('#cutScene').waitFor();
  check(await text(page, '#hostControls h2') === '村主専用の進行操作' && await page.locator('#hostControls summary').isVisible(),
    '村主を引き継ぐと時間カットと場面移動がその席に現れる');
  await room(page, id => { const sim = window.__sim; sim.room.host = id; sim.push(); }, previousHost);
  await page.locator('#hostControls').waitFor({state:'hidden'});
  check(await page.locator('#cutScene').isHidden(), '村主が交代すると元の村主の時間カットも消える');

  check(await room(page, () => window.__sim.room.phase) === 'night' && (await text(page, '#heroNote')).includes('初日犠牲者（CPU）'), '募集した村も初夜から始まり、CPUの襲撃が案内される');
  await tab(page,'all');
  const originalSeat = await room(page, () => {
    const sim = window.__sim, id = sim.player.id;
    sim.player = sim.room.players.find(p => p.role === 'seer'); sim.push();
    return id;
  });
  await page.waitForFunction(() => document.querySelector('#lastReading').textContent.includes('（白）'));
  check(await page.locator('#reveal .role-preview').isVisible() && await page.locator('form[data-ability="scan"]').count() === 0, '初日白出しでは初夜に白判定が届き、手動で占う欄は出ない');
  await room(page, id => {
    const sim = window.__sim;
    sim.player = sim.room.players.find(p => p.id === id); sim.finish();
  }, originalSeat);
  await page.waitForSelector('#speakerStrip:not([hidden])');
  // 最初の朝：席順で一人ずつ、自分の順番が分かる
  check(await room(page, () => window.__sim.room.phase) === 'appeal', '募集した村の最初の朝は、席順の発言から始まる');
  check(await page.locator('#overviewClaimButton').isDisabled() && (await text(page,'#overviewClaimButton')).includes('自分の発言順'), label + '：発言を待つ人にはCOできるタイミングが分かる');
  const next = (await text(page, '#speakerNext')).replace(/\s+/g, ' ');
  check(next === '次に話す人 ミドリさん' && (await text(page, '#speakerOrder')) === 'あなたは5番目', '5人目に入った人には「あなたは5番目」と出る', next + ' ／ ' + await text(page, '#speakerOrder'));
  const orderBox = await page.locator('#speakerOrder').boundingBox();
  check(orderBox.height < 34, label + '：「あなたは5番目」が途中で折り返さない', '高さ ' + Math.round(orderBox.height) + 'px');
  check((await text(page, '#starterTip')).includes('まだ何も分からなくて大丈夫です。自分の番が来たら'), '最初の朝に、はじめての人向けの一言が出る', await text(page, '#starterTip'));
  await tab(page,'co');
  check(await page.locator('#coPlain').isVisible() && (await text(page, '#coPlain')).includes('役職を名乗った人の一覧'), 'CO表に、やさしい説明が添えてある');
  await tab(page,'all');
  check(await overflow(page) <= 0, label + '：最初の朝が横にはみ出さない');
  await page.screenshot({ path: OUT + label + '-6-最初の朝.png' });
  await room(page, () => window.__sim.finish());
  await page.waitForFunction(() => document.querySelector('#speakerNext').textContent.includes('アカネ'));
  check((await text(page, '#speakerOrder')) === 'あなたは5番目', '前の人が話し終えても、自分の番号は変わらない', await text(page, '#speakerOrder'));
  await room(page, () => { window.__sim.finish(); window.__sim.finish(); });
  await page.waitForFunction(() => document.querySelector('#speakerNext').textContent.includes('（あなた）'));
  check(await page.locator('#speakerOrder').isHidden(), '次が自分の時は「次に話す人（あなた）」だけにする', (await text(page, '#speakerNext')).replace(/\s+/g, ' '));
  await room(page, () => window.__sim.finish());
  await page.waitForFunction(() => document.querySelector('#starterTip').textContent.startsWith('あなたの番です'));
  const claimButton = page.locator('#overviewClaimButton');
  check(await claimButton.isEnabled() && await claimButton.evaluate(el => {
    const r = el.getBoundingClientRect();
    return r.height >= 44 && r.top >= 0 && document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('button')===el;
  }), label + '：自分の番になると、スクロールせず全体のCOボタンを押せる');
  await page.screenshot({path:OUT + label + '-全体のCO.png'});
  check(await page.locator('#speakerMic #mic').isVisible() && await page.locator('#mic').isEnabled() && await page.locator('#mic').getAttribute('aria-pressed') === 'false',
    label+'：発言順が来た人は全体の発言帯でマイクを切り替えられ、押す前はマイクがオフ');
  // Workletの読み込みはページの模擬通信を通らないため、入力の取得だけ無音トラックで置き換える。
  await page.evaluate(async () => {
    const {Voice} = await import('/audio.js');
    const audio = new AudioContext();
    Voice.prototype.enable = async function () {
      this.stream = audio.createMediaStreamDestination().stream;
      window.__testTrack = this.stream.getAudioTracks()[0];
    };
  });
  const mic = page.locator('#mic');
  const turnMicOn = async () => {
    await mic.press('Space');
    await page.waitForFunction(() => document.querySelector('#mic').getAttribute('aria-pressed') === 'true');
  };
  await turnMicOn();
  check(await page.evaluate(() => window.__testTrack.readyState === 'live'), label+'：キーを離してもマイクはオン');
  if (viewport.width <= 680) {
    await page.click('#playCoButton');
    check(await page.evaluate(() => window.__testTrack.readyState === 'ended'), 'スマホでCO表を開くと画面の裏にあるマイクが止まる');
    await page.click('#closePlayCo');
    await turnMicOn();
  }
  await tab(page,'stage');
  check(await page.locator('#liveMicDock #mic').isVisible() && await mic.getAttribute('aria-pressed')==='true',
    label+'：進行表を見ながら送話を続け、その場でマイクを切れる');
  await mic.click();
  check(await page.evaluate(() => window.__testTrack.readyState === 'ended'), label+'：もう一度押すとマイクを閉じる');
  await tab(page,'all');
  check(!await page.getByRole('button',{name:'文字で発言'}).count() && await page.locator('#sayText').isVisible() && await page.locator('#sayText').isEnabled(),
    label+'：自分の番には全体の画面から直接村内チャットに書ける');
  check(true, '自分の番には「あなたの番です。一言だけでも大丈夫」と出る', await text(page, '#starterTip'));
  await turnMicOn();
  await room(page, () => window.__sim.finish());
  await page.waitForFunction(() => window.__sim.room.phase === 'day');
  await page.waitForFunction(() => document.querySelector('#starterTip').textContent.includes('気になったことを一言どうぞ'));
  check(true, '話し合いに入ると「気になったことを一言どうぞ。声でも文字でも」と出る');
  check(await page.locator('#speakerActions').isHidden() && await page.locator('#playMic #mic').count() === 1, label+'：発言順が終わると自由討論の行動欄から送話できる');
  check(await page.evaluate(() => window.__testTrack.readyState === 'ended'), label+'：オンのまま発言順が終われば送話を止める');
  await room(page, () => window.__sim.asHost({type:'vote'}));
  const choice = page.locator('#ballotChoices label').first(), confirm = page.locator('#confirmBallot');
  await choice.click();
  check(await confirm.isEnabled() && await confirm.evaluate(el => {
    const r = el.getBoundingClientRect();
    return (innerWidth > 680 || el.parentElement.id === 'ballotDock') && document.elementFromPoint(r.x+r.width/2,r.y+r.height/2) === el;
  }), label+'：候補を選ぶと、確定ボタンをその場で押せる');
  await confirm.click();
  await page.waitForFunction(() => document.querySelector('#confirmBallot').textContent.includes('投票済み'));
  check(await confirm.isDisabled(), label+'：受付後に同じボタンで投票済みと分かる');
  check(await page.locator('#ballotFields').isHidden() && (await text(page,'#actionTitle')).includes('さんに投票しました'), label+'：確定後は同じ欄に受付結果が出る');
  await page.click('#changeBallot');
  await page.locator('#ballotChoices label').nth(1).click();
  check(await confirm.isEnabled() && !(await confirm.innerText()).includes('済み'), label+'：別の候補を選ぶと変更を確定できる');
  await tab(page,'co');
  check(await confirm.isDisabled() === false && await choice.locator('input').isChecked() === false, label+'：CO表を参照しても二人目の仮選択が保たれる');
  await tab(page,'all');
  await confirm.click();
  await page.waitForFunction(()=>document.querySelector('#confirmBallot').textContent.includes('投票済み'));
  await page.context().close();

  // 開始前に村主に席を外された時
  const out = await open(viewport);
  await out.locator('.village-card').first().getByRole('button', { name: 'この村を見る' }).click();
  await out.fill('#villageNick', 'ユズ');
  await out.click('#enterVillage');
  await out.waitForSelector('#room:not([hidden])');
  await tab(out,'stage');
  if(label==='PC'){
    await out.click('#verifyPeople');await out.locator('#verifyDialog[open]').waitFor();
  }else{
    await out.click('#mobileLeaveBtn');await out.locator('#leaveDialog[open]').waitFor();
  }
  await room(out, () => window.__sim.expire('村主がこの席を外しました。'));
  await out.waitForSelector('#homeScreen:not([hidden])');
  await out.waitForSelector('.village-card');
  check((await text(out, '#message')) === '村主がこの席を外しました。' && await pressed(out, 'findTab') === 'true', '席を外された人には理由が出て、「村を探す」に戻る');
  check(!await out.locator('dialog[open]').count() && !await out.locator('#fingerprints').textContent(),
    label+'：席を外された後は確認画面が閉じ、前の村の端末番号も消える');
  await out.context().close();
}

// ═════════ 村主：村を作って募集する ═════════
for (const [label, viewport] of [['スマホ', { width: 390, height: 844 }], ['PC', { width: 1280, height: 900 }]]) {
  console.log('\n── 村主（' + label + '）');
  world.list = [];
  const page = await open(viewport);
  await page.click('#createTab');
  check(await page.inputValue('#createKind') === 'friends' && await page.locator('#createLineupField').isHidden() && await page.locator('#createCapacityField').isVisible() && (await text(page, '#enter')) === '村をつくる', '「村をつくる」は、何も選ばなければ今までどおり友達だけの村');
  await page.selectOption('#createKind', 'recruit');
  check(await page.locator('#createLineupField').isVisible() && await page.locator('#createCapacityField').isHidden() && (await text(page, '#enter')) === '村をつくって募集する', '「参加者を募集する」を選ぶと、人数と配役の欄が出る');
  check(await page.inputValue('#createSize') === '5' && await page.locator('#createSize option').count() === 16, '人数は5〜20人から選ぶ（最初は5人）');
  const five = await page.locator('#createRecommend option').allInnerTexts();
  check(five.length === 4 && five[0] === 'はじめての5人村（スタンダード）', '5人では4通りの配役から選ぶ', five.join('、'));
  check((await text(page, '#createLineupSummary')).startsWith('市民3・人狼1・占い師1。'), '選んだ配役の中身が出る', await text(page, '#createLineupSummary'));
  check((await text(page, '#createKeyNote')).includes('通話の鍵は運営のサーバーが預かります') && (await text(page, '#createKeyNote')).includes('友達だけの村は今までどおり'), '作る前に、鍵を預けることを伝える');
  await page.selectOption('#createSize', '9');
  check(await page.locator('#createRecommend option').count() === 13 && await page.inputValue('#createRecommend') === 'standard', '9人にすると13通りになる');
  await page.selectOption('#createSize', '5');
  check(await overflow(page) <= 0, label + '：村を作る画面が横にはみ出さない');
  await page.locator('.entry').screenshot({ path: OUT + label + '-7-村をつくる.png' });

  await page.fill('#name', 'コハク');
  await page.click('#enter');
  await page.waitForSelector('#room:not([hidden])');
  await page.waitForFunction(() => window.__sim.room?.open === true);
  const made = await room(page, () => ({ open: window.__sim.room.open, isPublic: window.__sim.room.public, counts: Object.fromEntries(Object.entries(window.__sim.room.customCounts).filter(([, n]) => n)), appeals: window.__sim.room.moderation.appeals, sent: window.__sim.sent.map(m => m.type), key: window.__sim.sent.find(m => m.type === 'recruit').key, capacity: window.__sim.room.capacity }));
  check(made.isPublic && JSON.stringify(made.counts) === '{"citizen":3,"wolf":1,"seer":1}' && made.appeals === 'first', '作るとすぐ、選んだ配役で募集が始まり、初日の朝が席順になる', JSON.stringify(made.counts) + ' ' + made.appeals);
  check(/^[\w-]{43}$/.test(made.key) && made.sent.join() === 'create,preset,recruit', '募集を始める時にだけ、村の鍵をサーバーへ預ける', made.sent.join(' → '));
  await page.waitForFunction(() => document.querySelector('#allAlert').textContent.includes('あと4人で開始'));
  const alert = (await text(page, '#allAlert')).replace(/\s+/g, ' ');
  check(alert.includes('募集中 1 / 5人 あと4人で開始') && alert.includes('「いま遊べる村」に出ています'), '待合室に「募集中 1 / 5人 あと4人で開始」と出る', alert);
  await room(page, () => window.__sim.add(['ミドリ', 'アカネ', 'ソラ']));
  await page.waitForFunction(() => document.querySelector('#allAlert').textContent.includes('あと1人で開始'));
  check((await text(page, '#mastAlive')) === '参加 4 / 5 人', '4人入ると「あと1人で開始」「参加 4 / 5 人」になる');
  await page.screenshot({ path: OUT + label + '-8-村主の待合室.png' });
  await room(page, () => window.__sim.add(['ユズ']));
  await page.waitForFunction(() => document.querySelector('#allAlert').textContent.includes('5人そろいました'));
  check((await text(page, '#allAlert')).includes('「ゲームを始める」を押すと始まります。'), '5人目が入ると「5人そろいました」と出て、開始を案内する');

  // 進行タブ：募集の切り替えと、席を外す
  await tab(page, 'stage');
  check((await text(page, '#actionTitle')) === '参加者を集める' && await page.getByRole('button', { name: '募集を止める' }).isVisible(), '「進行」に「参加者を集める」と「募集を止める」が出る');
  check(await page.locator('#lobbyCapacity').isVisible() && await page.locator('#editCounts').isVisible() &&
    await page.locator('#roomVoice').isVisible() && await page.locator('#moderationEditor').isVisible(),
    '村主の待合室では定員・配役・村全体のボイス・司会設定を操作できる');
  await page.locator('#actionBody details summary', { hasText: '入ってきた人の席を外す' }).click();
  const row = page.locator('#actionBody details .tool-row', { hasText: 'ユズさん' });
  await row.getByRole('button', { name: '席を外す' }).click();
  check(await room(page, () => window.__sim.room.players.length) === 5 && await page.locator('#actionBody details .tool-row', { hasText: 'ユズさん' }).getByRole('button', { name: '本当に外す' }).isVisible(), '「席を外す」は一度押しただけでは外れず、「本当に外す」に変わる');
  check(await overflow(page) <= 0, label + '：進行の画面が横にはみ出さない');
  await page.locator('#actionCard').screenshot({ path: OUT + label + '-9-席を外す.png' });
  await page.locator('#actionBody details .tool-row', { hasText: 'ユズさん' }).getByRole('button', { name: '本当に外す' }).click();
  await page.waitForFunction(() => window.__sim.room.players.length === 4);
  await page.waitForFunction(() => document.querySelector('#allAlert').textContent.includes('あと1人で開始'));
  check((await room(page, () => window.__sim.room.players.map(p => p.name).join())) === 'コハク,ミドリ,アカネ,ソラ', 'もう一度押すと、その人の席だけが外れ、また「あと1人で開始」に戻る');
  check(await page.locator('#actionBody details').evaluate(d => d.open), '外したあとも、席を外す欄は開いたまま');

  await page.getByRole('button', { name: '募集を止める' }).click();
  await page.waitForFunction(() => window.__sim.room.open === false);
  await page.waitForFunction(() => document.querySelector('#allAlert').textContent.includes('募集を止めています'));
  check((await text(page, '#mastAlive')) === '参加 4 / 20 人' && await page.getByRole('button', { name: '募集を再開する' }).isVisible(), '「募集を止める」で募集が止まり、「募集を再開する」に変わる', await text(page, '#mastAlive'));
  await page.getByRole('button', { name: '募集を再開する' }).click();
  await page.waitForFunction(() => window.__sim.room.open === true);
  check(await page.locator('#recruitDialog').evaluate(d => !d.open) && await room(page, () => window.__sim.sent.at(-1).key === undefined), '再開する時は、確かめの画面も鍵の送り直しも無い');

  // 配役を募集中に空へ戻せない
  await room(page, () => window.__sim.ws.send(JSON.stringify({ type: 'preset', preset: 'custom', counts: {}, turn: window.__sim.room.turn })));
  await page.waitForFunction(() => document.querySelector('#message').textContent.includes('募集中は、始められる配役だけ保存できます'));
  check(await room(page, () => window.__sim.room.customCounts.wolf) === 1, '募集中は、始められない配役に変えられない');
  await page.context().close();

  // 友達だけの村は今までどおり
  const friends = await open(viewport);
  await friends.click('#createTab');
  await friends.fill('#name', '村主');
  await friends.click('#enter');
  await friends.waitForSelector('#room:not([hidden])');
  await friends.waitForFunction(() => window.__sim.room?.players.length === 1);
  await room(friends, () => window.__sim.add(['友達A', '友達B', '友達C', '友達D']));
  await friends.waitForFunction(() => window.__sim.room.players.length === 5);
  const sentTypes = await room(friends, () => window.__sim.sent.map(m => m.type).join());
  check(sentTypes === 'create' && await room(friends, () => !window.__sim.room.open && !window.__sim.room.public), '友達だけの村は、作っても配役も募集も送らない', sentTypes);
  const strip = (await text(friends, '#allAlert')).replace(/\s+/g, ' ');
  check(await friends.locator('#reveal').isHidden(), '配役前の待合室では自分の役職欄は出ない');
  check(strip.includes('村コード SIMUL8（待合室）') && (await text(friends, '#mastAlive')) === '参加 5 / 20 人', '友達だけの村の待合室の帯と人数は今までどおり', strip);
  await tab(friends, 'voice');
  await friends.waitForFunction(() => document.querySelectorAll('#voiceSeats li').length === 5);
  check(await friends.locator('.seat-mute').count() === 0, '友達だけの村には「声を消す」を出さない');
  await tab(friends, 'stage');
  check((await text(friends, '#actionTitle')) === '友達を招待' && await friends.locator('#actionBody details', { hasText: '入ってきた人の席を外す' }).count() === 0, '友達だけの村の「進行」は「友達を招待」のまま、接続中の席は外せない');
  const recruit = friends.getByRole('button', { name: '参加者を募集する' });
  check(await recruit.isDisabled() && (await text(friends, '#actionBody')).includes('募集するには、先に配役を決めてください。'), '配役が決まるまで「参加者を募集する」は押せない');
  await room(friends, () => window.__sim.ws.send(JSON.stringify({ type: 'preset', preset: 'custom', counts: window.__sim.rules.recommended('standard', 5), turn: window.__sim.room.turn })));
  await friends.waitForFunction(() => window.__sim.room.customCounts.wolf === 1);
  await friends.getByRole('button', { name: '参加者を募集する' }).click();
  await friends.waitForSelector('#recruitDialog[open]');
  check((await text(friends, '#recruitDialog')).includes('通話の鍵を運営のサーバーが預かります') && (await text(friends, '#recruitDialog')).includes('預けた鍵は取り消せません'), 'あとから募集する時は、鍵を預けることを先に確かめる');
  await friends.locator('#recruitDialog').screenshot({ path: OUT + label + '-10-募集の確認.png' });
  await friends.click('#cancelRecruit');
  check(await room(friends, () => !window.__sim.room.public && window.__sim.sent.every(m => m.type !== 'recruit')), '「やめる」を押せば、何も送らず友達だけの村のまま');
  // この村は初日白出しをオフにして、占う本人の画面で判定の到着を確かめる。
  await room(friends, () => window.__sim.asHost({type:'preset',preset:'custom',counts:{wolf:1,seer:1,medium:1,'怪盗':1,citizen:1}}));
  check(await friends.locator('#firstWhite').isChecked(), '初日白出しの初期設定はオン');
  await friends.uncheck('#firstWhite');
  await friends.click('#saveModeration');
  await friends.waitForFunction(() => window.__sim.room.moderation.firstWhite === false);
  await friends.getByRole('button', { name: 'ゲームを始める' }).first().click();
  await friends.waitForFunction(() => window.__sim.room.phase !== 'lobby');
  await friends.waitForSelector('#myRoleName');
  check(await room(friends, () => window.__sim.room.phase) === 'night' && await friends.locator('#roleGuideDialog').evaluate(d => !d.open), '友達だけの村も初夜から始まり、役職はひとりでに開かない');
  const myRole = await room(friends, () => window.__sim.rules.roles[window.__sim.player.role][0]);
  for (const id of ['all', 'voice', 'chat', 'co', 'stage']) {
    await tab(friends, id);
    await friends.locator('#workspace').evaluate(el => { el.scrollTop = el.scrollHeight; });
    const roleVisible = await friends.locator('#myRoleName').evaluate(el => {
      const box = el.getBoundingClientRect();
      const banner = el.closest('button').getBoundingClientRect();
      return banner.top === 0 && banner.bottom <= document.querySelector('#workspace').getBoundingClientRect().top + 1 &&
        document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === el;
    });
    const inCoSheet = id === 'co' && await friends.locator('#playCoSheet[open]').count();
    check((roleVisible || inCoSheet) && await text(friends, '#myRoleName') === myRole, id + 'タブをスクロールしても自分の役職名が見える');
  }
  check(await friends.locator('#starterTip').isHidden() && await friends.locator('#miniCoPlain').isHidden() && await friends.locator('#coPlain').isHidden(), '友達だけの村には、はじめての人向けの一言を出さない');
  const asRole = role => room(friends, role => {
    const sim = window.__sim;
    sim.player = sim.room.players.find(p => p.role === role);
    sim.push();
    return sim.player.id;
  }, role);
  await tab(friends, 'all');
  const wolfId = await asRole('wolf');
  const bite = friends.locator('form[data-ability="attack"]');
  await bite.waitFor({state:'attached'});
  const firstAttackTitle = await text(friends,'#actionTitle');
  check(await bite.evaluate(form => form.closest('details')?.open === false) && firstAttackTitle.includes('襲撃は自動'), '人狼の初夜は自動襲撃が先に出て、任意の投票は閉じている', firstAttackTitle);
  await friends.locator('#powers details summary').click();
  await bite.getByRole('button', {name:'初日犠牲者（CPU）'}).click();
  check(await bite.getByRole('button').count() === 1, '初夜に人狼が選べる噛み先はCPU一人だけ');
  const seerId = await room(friends, () => window.__sim.room.players.find(p => p.role === 'seer').id);
  await asRole('怪盗');
  const steal = friends.locator('form[data-ability="steal"]');
  await steal.locator('select').selectOption(String(seerId));
  await steal.getByRole('button', {name:'この相手に決定'}).click();
  await steal.getByText('選択済み').waitFor();
  check((await text(friends, '#instruction')).includes('次の日の夜') && (await text(friends, '#mastTitle')) === '初夜', '怪盗は初夜に盗む相手を選べて、能力を使える晩が案内される');
  await asRole('seer');
  const scan = friends.locator('form[data-ability="scan"]');
  await scan.locator('select').selectOption(String(wolfId));
  await scan.getByRole('button', {name:'この相手を占う'}).click();
  await friends.waitForFunction(() => document.activeElement.id === 'reveal');
  check(await scan.count() === 0 && (await text(friends, '#readingTitle')) === '占い師の占い結果（自分だけ）' && (await text(friends, '#lastReading')).includes('人狼です（黒）') && (await text(friends, '#mastTitle')) === '初夜', '占った直後、初夜のまま「占い師の占い結果」に黒判定が出る');
  await tab(friends, 'chat');
  check(await friends.locator('#reveal .role-preview').isVisible() && (await text(friends, '#lastReading')).includes('（黒）'), 'チャットを開いても自分の占い結果を読み返せる');
  await friends.click('#reveal');
  check((await text(friends,'#roleResultHistory')).includes('初夜　占い師の占い結果') && (await text(friends,'#roleResultHistory')).includes('（黒）'),
    label+'：役職帯から自分に届いた占いの日時と判定が開く');
  await friends.click('#closeRoleGuide');
  await asRole('medium');
  await friends.waitForFunction(() => document.querySelector('#readingTitle').textContent.includes('霊能結果'));
  check(!(await text(friends, '#lastReading')).includes('（黒）'), '霊能者の画面には占い師の結果が出ない');
  await room(friends, () => window.__sim.finish());
  await asRole('seer');
  await friends.waitForFunction(() => document.querySelector('#myRoleName').textContent === '占い師');
  check((await text(friends, '#lastReading')).includes('占う相手を決定すると') && await scan.count() === 0, '盗んだ占い師には初夜の占い結果が移らず、昼にはまだ占えない');
  const mediumId = await asRole('medium');
  await tab(friends, 'co');
  check(await friends.locator('#reportForm').isHidden(), '役職を名乗る前は報告フォームを表示しない');
  const {citizen, wolf} = await room(friends, () => {
    const {players} = window.__sim.room;
    return Object.fromEntries(['citizen','wolf'].map(role => {
      const {id, name} = players.find(p => p.role === role);
      return [role, {id, name}];
    }));
  });
  for (const [kind, target, result] of [['seer', wolf, 'black'], ['medium', citizen, 'white']]) {
    await tab(friends,'all');
    await friends.click('#overviewClaimButton');
    await friends.selectOption('#claimRole', kind);
    await friends.click('#claimSubmit');
    await friends.locator('#overviewClaimPanel').waitFor({state:'hidden'});
    await friends.click('#reportButton');
    const submit = friends.getByRole('button', {name:kind === 'seer' ? '占い結果を報告' : '霊能結果を報告', exact:true});
    await submit.waitFor();
    check(await friends.locator('#reportForm select:visible').count() === 3 && await friends.locator('#reportForm button:visible').count() === 1
      && !await friends.locator('#reportTarget option[value="' + mediumId + '"]').count(), '名乗った役職に合わせて日付・相手・白黒を選ぶ（' + kind + '）');
    await friends.selectOption('#reportTarget', String(target.id));
    await friends.selectOption('#reportResult', result);
    await submit.click();
    await tab(friends,'co');
    const panel = friends.locator('#coRows [data-role="' + kind + '"]');
    const quote = '「' + target.name + 'さんは' + (result === 'black' ? '黒' : '白') + '」';
    await panel.locator('.record-name .co-report-line').filter({hasText:quote}).waitFor();
    check(await panel.locator('.record-name .co-report-line').textContent() === quote, 'CO表は名前の横にセリフで報告を表示する（' + kind + '）');
    if (kind === 'seer') await panel.screenshot({ path: OUT + label + '-11-占い報告.png' });
    if (kind === 'medium') {
      await panel.locator('.earlier-co-results summary').click();
      check((await panel.locator('.earlier-co-results').innerText()).includes('占い結果 「' + wolf.name + 'さんは黒」'), '同じ日の名乗り直しでも、前の役職の報告は種類付きで読み返せる');
    }
  }
  await friends.waitForFunction(() => document.querySelectorAll('#reportList tbody tr').length === 2);
  const reportSection = heading => friends.locator('#reportList section').filter({has:friends.getByRole('heading', {name:heading, exact:true})});
  const seerReports = await reportSection('占い結果の報告').innerText(), mediumReports = await reportSection('霊能結果の報告').innerText();
  check(seerReports.includes('初夜') && mediumReports.includes('1日目に報告') && await friends.locator('#reportList table:visible').count()===2, '占いと霊能は判定時期・報告日・相手・白黒を折り畳まず一覧表示する');
  check(seerReports.includes(wolf.name) && !seerReports.includes(citizen.name) && mediumReports.includes(citizen.name) && !mediumReports.includes(wolf.name), '公開報告の履歴は報告した時点のCOに合わせて分かれる');
  const broadcast = await room(friends, async () => {
    const {room, player, game} = window.__sim;
    const {publicBoard, drawBoard} = await import('/board.js');
    const root = document.createElement('div');
    drawBoard(root, publicBoard(game.view(room, player)));
    return Object.fromEntries([...root.querySelectorAll('.board-history-columns section')].map(section => [section.querySelector('h3').textContent, section.textContent]));
  });
  check(broadcast['占い結果の報告']?.includes(wolf.name) && !broadcast['占い結果の報告'].includes(citizen.name) && broadcast['霊能結果の報告']?.includes(citizen.name) && !broadcast['霊能結果の報告'].includes(wolf.name), '配信用画面でも占い報告と霊能報告にそれぞれ該当する相手だけが出る');
  await tab(friends, 'chat');
  await room(friends, () => window.__sim.asHost({type:'vote'}));
  await friends.click('#openBallotCo');
  check(await text(friends, '#ballotCoRows .record-name .co-report-line') === '「' + citizen.name + 'さんは白」', '投票から開くCO表でも最新の報告がセリフで読める');
  await friends.click('#closeBallotCo');
  await room(friends, () => {
    const sim = window.__sim;
    const target = sim.room.players.find(p => p.role === 'citizen');
    sim.game.act(sim.room, sim.player, {type:'choose',turn:sim.room.turn,target:target.id}, Date.now());
    sim.finish();
  });
  await friends.waitForFunction(() => document.querySelector('#lastReading').textContent.includes('（白）'));
  check((await text(friends, '#readingTitle')) === '霊能者の霊能結果（自分だけ）' && (await text(friends, '#lastReading')).includes('人狼ではありませんでした（白）'), '開いているタブの「霊能者の霊能結果」で処刑直後の白判定が読める');
  check(await overflow(friends) <= 0, label + '：個人結果が横にはみ出さない');
  await tab(friends, 'stage');
  const journal = friends.locator('#journalEvents');
  const rows = await journal.locator('li').allTextContents();
  check(rows.findIndex(t => t.includes('占い師 CO')) >= 0 &&
    rows.findIndex(t => t.includes('霊能者 CO')) > rows.findIndex(t => t.includes('占い師 CO')) &&
    rows.some(t => t.includes('処刑') && t.includes(citizen.name)) &&
    rows.some(t => t.includes('自分だけ') && t.includes('霊能結果')), '同日のCO変更・処刑・本人だけの霊能結果が進行記録に残る');
  check(await friends.locator('#playJournal[open] #historyCard').isVisible() && await friends.locator('#playAction #actionCard').isVisible() &&
    await overflow(friends) <= 0, label + '：進行は記録を先頭に表示し、横にはみ出さない');
  await friends.screenshot({path:OUT + label + '-進行記録.png'});
  await friends.selectOption('#journalDay','0');
  check(!(await journal.innerText()).includes('霊能結果'), '初夜に切り替えると翌日の記録は混ざらない');
  await tab(friends,'all');
  await room(friends, () => {
    const sim = window.__sim;
    sim.player.role = '偽占い師';
    sim.player.fx.subs = ['酔っぱらい'];
    sim.push();
  });
  await friends.waitForFunction(() => document.querySelector('#myRoleName').textContent === '市民');
  check(await friends.locator('#myRoleSubs').isHidden(), '酔っている間は市民と表示し、サブ役職を伏せる');
  await room(friends, () => { window.__sim.player.fx.sober = true; window.__sim.push(); });
  await friends.waitForFunction(() => document.querySelector('#myRoleName').textContent === '占い師');
  check(await friends.locator('#myRoleSubs').isVisible() && (await text(friends, '#myRoleSubs')).includes('酔っぱらい'), '酔いが覚めると本人に見える本役職とサブ役職に切り替わる');
  await room(friends, () => {
    const sim=window.__sim;
    sim.player.role='蘇る人狼';sim.player.alive=false;sim.player.fx.cause='仮死';sim.push();
  });
  await tab(friends,'chat');
  const wolfChat=friends.locator('#chatPicker [data-room="pack"]');
  await wolfChat.click();
  check(await friends.locator('#privateText').isEnabled() && (await text(friends,'#privateHeading')).includes('人狼'),label+'：仮死の蘇る人狼は人狼チャットを開ける');
  await room(friends, () => {
    const sim=window.__sim;sim.player.role='赤ずきん';sim.push();
  });
  await friends.waitForFunction(()=>!document.querySelector('#chatPicker [data-room="pack"]'));
  check(await friends.locator('#privateText').isDisabled() && !await friends.locator('#privateChatCard').isVisible(),label+'：仮死の赤ずきんには人狼チャットの入力欄が残らない');
  await room(friends, () => {
    const sim=window.__sim;sim.player.alive=true;sim.player.role='偽占い師';delete sim.player.fx.cause;sim.push();
  });
  await room(friends, () => {
    const sim = window.__sim;
    sim.game.leave(sim.room, sim.room.players.find(p => p.role === 'wolf'), Date.now());
    sim.push();
  });
  await friends.waitForSelector('#recapCard:not([hidden])', { state: 'attached' });
  check(await friends.locator('#reveal').isHidden(), '感想戦に入ると対戦中の役職欄を閉じる');
  await room(friends, () => window.__sim.asHost({type:'again'}));
  await friends.waitForFunction(() => window.__sim.room.phase === 'lobby');
  check(await friends.locator('#reveal').isHidden() && !(await friends.locator('#myRoleName').textContent()), '再戦の待合室に前の役職名を残さない');
  await friends.context().close();

  // 友達だけの村から、あとで募集に切り替える
  const later = await open(viewport);
  await later.click('#createTab');
  await later.fill('#name', '村主');
  await later.click('#enter');
  await later.waitForSelector('#room:not([hidden])');
  await later.waitForFunction(() => window.__sim.room?.players.length === 1);
  await room(later, () => window.__sim.ws.send(JSON.stringify({ type: 'preset', preset: 'custom', counts: window.__sim.rules.recommended('standard', 5), turn: window.__sim.room.turn })));
  await later.waitForFunction(() => window.__sim.room.customCounts.wolf === 1);
  await tab(later, 'stage');
  await later.getByRole('button', { name: '参加者を募集する' }).click();
  await later.click('#confirmRecruit');
  await later.waitForFunction(() => window.__sim.room.open === true);
  check(await room(later, () => /^[\w-]{43}$/.test(window.__sim.sent.at(-1).key) && window.__sim.room.moderation.appeals === 'first'), '「募集する」を押すと鍵を預けて募集が始まる');
  await later.waitForFunction(() => document.querySelector('#actionTitle').textContent === '参加者を集める');
  check(await room(later, async () => {
    const numbers = document.getElementById('verifyPeople').onclick();
    await window.__sim.ws.onmessage({data:JSON.stringify({type:'expired',message:'村との接続が終了しました。'})});
    await numbers;
    return !document.getElementById('homeScreen').hidden && !document.getElementById('verifyDialog').open
      && !document.getElementById('fingerprints').childElementCount;
  }), label+'：番号の計算中に村を離れても、前の村の確認画面が開き直さない');
  await later.context().close();
}

// ═════════ 招待リンクは今までどおり ═════════
{
  console.log('\n── 招待リンク');
  const page = await open({ width: 390, height: 844 }, '/?v=ABC234#k=' + KEY);
  check(await pressed(page, 'joinTab') === 'true' && await page.locator('#entryForm').isVisible() && await page.locator('#villageBrowser').isHidden() && (await text(page, '#enter')) === '入村を申請する', '招待リンクで開くと、今までどおり「入村を申請する」画面になる');
  check((await page.inputValue('#code')).includes('ABC234'), '招待リンクが欄に入っている');
  await page.fill('#name','ユズ');
  await page.click('#enter');
  await page.waitForFunction(() => !document.querySelector('#copyNumber').disabled);
  await page.evaluate(() => Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{window.__copied=value;}}}));
  await page.click('#copyNumber');
  check((await text(page,'#waitingTitle')).includes('村主に送って') && (await text(page,'#waitingDeadline')).includes('承認期限は') &&
    await page.evaluate(() => !!window.__copied && window.__copied === document.querySelector('#waitingNumber').textContent),
    '友達の村では申請期限を表示し、ボタンは自分の確認番号だけをコピーする');
  await page.click('#cancelRequest');
  await page.click('#findTab');
  check(await page.locator('#villageBrowser').isVisible() && await page.locator('#entryForm').isHidden(), '「村を探す」に切り替えられる');
  await page.context().close();
}

// Open the same standalone file that participants use from their desktop.
{
  const context = await browser.newContext({viewport:{width:1440,height:1000}, offline:true});
  const page = await context.newPage();
  page.on('pageerror', e => { problems.push('プレイデモ：' + e.message); });
  await page.goto(new URL('../mockups/月待ち村のプレイデモ.html',import.meta.url).href);
  const game = page.frameLocator('#client');
  const preview = page.frameLocator('#notice-frame'), bubble = preview.locator('#chatNotice');
  const tryNotices = page.getByRole('button',{name:'チャット通知を試す'});
  for(const width of [390,1440]){
    await page.setViewportSize({width,height:width===390?844:1000});
    const entry = await tryNotices.boundingBox();
    check(entry && entry.y>=0 && entry.y+entry.height<=page.viewportSize().height, width+'pxの最初の画面から通知を試せる');
    await tryNotices.click();
    for(const [name,tone,side,sender] of [['村全体','village','right','アオ'],['人狼','wolf','left','ナギ'],['恋人','private','center','ハル']]){
      if(name!=='村全体')await page.locator('#notice-choices').getByRole('button',{name,exact:true}).click();
      await bubble.waitFor();
      await bubble.evaluate(b=>Promise.all(b.getAnimations().map(a=>a.finished)));
      const b=await bubble.boundingBox(), frame=await page.locator('#notice-frame').boundingBox();
      const left=b.x-frame.x, right=frame.x+frame.width-b.x-b.width;
      check(await bubble.getAttribute('data-tone')===tone && (await preview.locator('#chatNoticeRoom').innerText()).includes(name)
        && await preview.locator('#chatNoticeSender').innerText()===sender
        && (side==='right'?left>right:side==='left'?right>left:Math.abs(right-left)<2)
        && b.y>=0 && b.y+b.height<=page.viewportSize().height, width+'pxの通知見本で'+name+'の吹き出しと送信者が画面内の所定の位置に出る');
      if(width===390 && name==='村全体'){
        await page.screenshot({path:join(OUT,'デモのチャット通知.png')});
        await bubble.focus();
        await preview.locator('#playBoard').focus();
        await page.waitForTimeout(5200);
        check(await bubble.isVisible(), '通知の見本はキーボードのフォーカスが移っても5秒で消えない');
        if(await bubble.isHidden())await page.locator('#notice-choices button[value="typed"]').click();
      }
      const message=await preview.locator('#chatNoticeText').innerText();
      await bubble.click();
      check(await preview.locator('#playLog #view-chat').isVisible()
        && (await preview.locator(name==='村全体'?'#chatFeed':'#privateFeed').innerText()).includes(message),
        width+'pxの'+name+'の通知を押すと、その発言のある会話が開く');
    }
    if(width===390){
      await preview.locator('#mobileHelpBtn').click();
      await preview.locator('#help[open]').waitFor();
      await page.locator('#notice-choices button[value="pack"]').click();
      check(await preview.locator('#help').isHidden() && await bubble.isVisible() && await bubble.getAttribute('data-tone')==='wolf',
        '見本の遊び方を開いたまま人狼を選んでも、選んだ通知が表示される');
      await page.click('#close-notices');
    }else await page.keyboard.press('Escape');
    await page.locator('#notice-demo').waitFor({state:'hidden'});
    check(await game.locator('#tab-all').getAttribute('aria-selected')==='true' && await page.locator('#jump').inputValue()==='0'
      && await game.locator('#chatNotice').isHidden(), width+'pxの通知見本を閉じると元の待合室に戻る');
  }
  await page.click('#phone');
  await page.click('#route button[value="2"]');
  await tab(game,'all');
  check(await game.getByRole('button',{name:'発言を終える',exact:true}).count() === 1,
    'デモの朝、全体に発言を終えるボタンが一つだけある');
  const claimButton = game.locator('#overviewClaimButton'), editor = game.locator('#overviewClaimPanel');
  await claimButton.click();
  check(await editor.locator('#claimRole').inputValue() === '' && await editor.locator('#claimSubmit').isDisabled() && await game.locator('#reportButton').isHidden(), '最初のCOは名乗る役職を自分で選ぶ');
  await editor.locator('#claimRole').selectOption('seer');
  check(await game.locator('#miniClaimsEmpty').evaluate(el=>!el.hidden), '役職を選ぶだけでは村に公開されない');
  await editor.getByRole('button',{name:'占い師でCOする',exact:true}).click();
  check((await game.locator('.declaration-card').first().innerText()).includes('占い師 CO'),'名乗りが村に公開された直後に役職のカードが出る');
  await game.locator('#reportButton').click();
  check(await editor.locator('#claimForm').isHidden(), '報告するボタンは報告欄だけを開く');
  await editor.locator('#reportTarget').selectOption('2');
  await editor.locator('#reportSubmit').click();
  const freshReport = game.locator('.declaration-card[data-type=seer]').first();
  check((await freshReport.innerText()).includes('アオが占い結果を報告') && (await freshReport.locator('strong').innerText()).includes('ユキ → 白'),
    '公開報告のカードには投稿者・相手・申告した白黒を表示する');
  check((await claimButton.innerText()).includes('占い師でCO中') && (await editor.locator('#overviewLastReport').innerText()).includes('ユキさんは白'), '全体で占い師COと白報告が完結し、公開した内容が読める');
  await claimButton.click();
  await editor.locator('#claimRole').selectOption('wolf');
  await editor.getByRole('button',{name:'人狼でCOする',exact:true}).click();
  check((await claimButton.innerText()).includes('人狼でCO中') && await game.locator('#reportButton').isHidden(), '報告のない役職に名乗り直すと報告ボタンが消える');
  check(await game.locator('#myRoleName').innerText()==='占い師' && !await game.locator('#reveal.wolf-role').count(),
    '人狼でCOしても自分の役職帯には占い師と表示される');
  await claimButton.click();
  await editor.locator('#retractClaim').click();
  await tab(game,'stage');
  check((await game.locator('#journalEvents').innerText()).includes('アオ：CO撤回'), '全体からのCO撤回も進行記録に載る');
  await game.locator('#composerHistory').click();
  const declarations = await game.locator('#chatFeed .chat-declaration .msg-body > p').allTextContents();
  check(declarations.at(-1)==='COを撤回' && declarations.some(line=>line.includes('占い結果を報告　ユキ → 白')) &&
    await game.locator('#chatHeading').innerText()==='村内チャット','公開したCO・結果・撤回を入力欄の履歴から読み返せる');
  await tab(game,'all');
  await claimButton.click();
  await game.locator('#finishMySpeech').click();
  check(await claimButton.isDisabled() && !await editor.isVisible(), '次の発言者に交代すると開いていたCO欄が閉じる');
  await page.click('#route button[value="8"]');
  await tab(game,'all');
  check(await game.locator('#chatNotice').isHidden(), 'デモを2日目から開いても、それまでの履歴で通知は出ない');
  await tab(game,'voice');
  check(await game.locator('#voiceSeats [data-seat="2"] .loss-stamp').innerText() === '噛まれ' &&
    await game.locator('#voiceSeats [data-seat="6"] .loss-stamp').innerText() === '吊られ', 'デモでもユキの噛まれとナギの吊られが席に出る');
  await tab(game,'stage');
  await game.locator('#journalDay').selectOption('1');
  check(await game.locator('#lossNotice').isVisible() && (await game.locator('#lossNotice').innerText()).includes('ユキさんが人狼に噛まれました。'),
    '過去の進行表を見ていても、いま公表された夜明けの結果はその場で読める');
  const entries = game.locator('#journalEvents');
  const diary = await entries.innerText();
  check(diary.includes('ナギ が処刑') && diary.includes('レン は人狼です（黒）') && diary.includes('アオ：占い師 CO'),
    'デスクトップ用デモの進行で、1日目の処刑・本人の占い・COが一緒に読める');
  await game.locator('#journalDay').selectOption('');
  check((await entries.innerText()).includes('人狼の襲撃で死亡：ユキ'), 'デモの最新日には夜明けに公表された犠牲者が出る');
  await tab(game,'co');
  await game.locator('#coDay').selectOption('1');
  await tab(game,'all');
  await claimButton.click();
  check(await editor.locator('#claimRole').isEnabled(), '過去のCO表を読んだ後も全体で今日のCOができる');
  await tab(game,'co');
  check(await game.locator('#coDay').inputValue() === '1' && await game.locator('#playCoBody #claimForm').count()===0, 'CO表に戻ると開いていた日が保たれ、過去の日は閲覧のみ');
  await tab(game,'stage');
  await page.selectOption('#seat','7');
  await game.locator('#journalDay').selectOption('1');
  check((await entries.innerText()).includes('ナギ が処刑') && !await entries.locator('.personal').count(),
    'デモで市民の席に切り替えると占い師の判定は出ない');
  await page.click('#route button[value="4"]');
  await game.locator('#confirmBallot').waitFor();
  check(await game.locator('#sayText').isVisible() && await game.locator('#sayText').isDisabled() &&
    (await game.locator('#composerStatus').innerText()).includes('投票中'),'投票中も入力欄と送れない理由が見える');
  check(await game.locator('#view-all #ballotChoices').isVisible(), 'デモの夕方は全体で投票する');
  check(!await claimButton.isVisible(), '投票の時間は全体のCOボタンを閉じる');
  await page.click('#nav-catalog');
  for (const [role, line] of [['パン屋','パンが焼けました。'],['チキン','チキンの鳴き声が響きました。'],['新聞配達','新聞：'],['新種の人狼','新種の人狼の気配があります。']]) {
    await page.fill('#search',role);
    await page.click('#catalog-try');
    await game.locator('#playBoard').waitFor();
    check(await game.locator('#morningNotice').isHidden(),role+'の初夜には翌朝の知らせを先に出さない');
    await page.getByRole('button',{name:'夜を終えて朝へ →',exact:true}).click();
    await game.locator('#morningLines li').filter({hasText:line}).waitFor();
    check(await game.locator('#lossNotice').isVisible(),role+'の初日の知らせとCPUの犠牲を同時に確認できる');
    await tab(game,'chat');
    check(await game.locator('#morningNotice').isVisible(),role+'の朝の知らせをチャットの画面でも読める');
    const post=game.locator('#chatFeed .morning-message').filter({hasText:line});
    check(await post.count()===1 && await post.isVisible() && (await post.locator('.meta b').innerText())==='朝のお知らせ',
      role+'の朝の知らせが村内チャット履歴にシステム発言として一件残る');
    await tab(game,'stage');
    check((await entries.innerText()).includes(line),role+'の知らせは1日目の進行記録に残る');
    await page.click('#next');
  }
  await context.close();
}
for (const [device,width,height] of [['スマホ',320,640],['PC',1280,800]]) {
  const context=await browser.newContext({viewport:{width,height},offline:true});
  const page=await context.newPage();
  page.on('pageerror', e=>problems.push(device+'詳細見本 '+e.message));
  await page.goto(new URL('../mockups/月待ち村の'+device+'用詳細見本.html',import.meta.url).href);
  const field=page.locator('#message');
  const chapter=async (index,seat)=>{
    await page.click('#openDemo');
    await page.selectOption('#chapter',String(index));
    await page.selectOption('#seat',String(seat));
    await page.getByRole('button',{name:'この設定で見る',exact:true}).click();
  };
  for (const [index,seat,reason] of [[0,1,''],[2,2,'自分の発言順'],[3,1,''],[4,1,'投票中'],[7,1,'夜の間'],[10,1,'']]) {
    await chapter(index,seat);
    const fits=await field.evaluate(el=>{
      const r=el.getBoundingClientRect();
      return r.width>0 && r.top>=0 && r.bottom<=innerHeight && document.documentElement.scrollWidth<=innerWidth;
    });
    check(fits && await field.isDisabled()===!!reason && (await text(page,'#chatReadOnly')).includes(reason),
      device+'詳細見本の場面'+index+'で入力欄・送信可否・表示幅が正しい');
  }
  await chapter(2,1);
  check((await text(page,'#myRole .role-preview')).includes('ユキ') && (await text(page,'#myRole .role-detail-label')).includes('1件'),
    device+'詳細見本で、朝の役職帯に初夜の占い結果が残る');
  await field.fill('進行中のメッセージ'); await field.press('Enter');
  const button=name=>page.getByRole('button',{name,exact:true});
  const claim=button('COする'), report=button('報告する');
  check(await claim.isVisible() && await report.isHidden() && await button('文字で発言').isHidden(), device+'詳細見本の発言順ではCO前は「COする」だけが出る');
  await claim.click(); await page.selectOption('#claimRole','seer'); await button('この役職でCOする').click();
  const left=await claim.boundingBox(), right=await report.boundingBox();
  check(left && right && left.y===right.y && left.x+left.width<=right.x, device+'詳細見本でCO後に「報告する」が右隣に出る');
  check(left?.height>=44 && right?.height>=44, device+'詳細見本のCOと報告は両方とも44px以上で押せる');
  await page.waitForFunction(()=>!document.querySelector('.declaration-card'));
  await page.screenshot({path:OUT+device+'-詳細見本の発言.png'});
  await report.click(); await page.selectOption('#reportTarget','2'); await page.selectOption('#reportResult','black'); await button('村に結果を報告する').click();
  await claim.click(); await button('COを撤回する').click();
  check(await report.isHidden(), device+'詳細見本はCO撤回で報告ボタンを閉じる');
  await page.click('#openChat');
  const tail=(await page.locator('#feed .message p').allTextContents()).slice(-4);
  check(JSON.stringify(tail)===JSON.stringify(['進行中のメッセージ','占い師 CO','占い結果を報告　ユキ → 黒','COを撤回']),
    device+'詳細見本の村内チャットに手入力・CO・黒報告・撤回が一度ずつ順番に載る');
  await chapter(3,5);
  check(await page.locator('#myRole.wolf-role').isVisible() && await text(page,'#myRoleName')==='人狼',device+'詳細見本の人狼の席は役職名が最初から見える');
  await page.evaluate(()=>window.scrollTo(0,document.body.scrollHeight));
  check(await page.locator('#myRoleName').evaluate(el=>{
    const b=el.getBoundingClientRect();
    return b.top>=0 && b.top<80 && document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)===el;
  }),device+'詳細見本はスクロールしても役職が上部に見える');
  await page.click('#myRole');
  check(await text(page,'#detailTitle')==='あなたは人狼',device+'詳細見本の役職帯から人狼の説明が開く');
  await page.click('#detail [data-close]');
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.screenshot({path:OUT+device+'-人狼の役職.png'});
  const wolfRoom=page.locator('#destination [data-room="pack"]'), villageRoom=page.locator('#destination [data-room="main"]');
  await field.fill('村への下書き'); await wolfRoom.click(); await field.fill('仲間への下書き');
  await villageRoom.click();
  check(await field.inputValue()==='村への下書き' && await villageRoom.getAttribute('aria-pressed')==='true', device+'詳細見本で村にワンタップで戻ると村宛の下書きが戻る');
  await wolfRoom.click();
  check(await field.inputValue()==='仲間への下書き', device+'詳細見本で人狼を押すと仲間宛の下書きが戻る');
  const wolfBox=await wolfRoom.boundingBox(), villageBox=await villageRoom.boundingBox();
  check(wolfBox?.height>=44 && villageBox?.height>=44 && wolfBox.y===villageBox.y, device+'詳細見本の送信先が横並びで各44px以上ある');
  await chapter(7,5); await field.fill('人狼だけの相談'); await field.press('Enter'); await villageRoom.click();
  check(await field.isDisabled() && !(await text(page,'#feed')).includes('人狼だけの相談') && (await text(page,'#feed')).includes('占い結果を報告'),
    device+'詳細見本の夜は仲間に書けて、村内チャットには公開履歴だけが残る');
  await page.click('#openDemo'); await button('護衛成功の夜明けを見る').click();
  const shield=page.locator('#lossNotice[data-tone=guard]');
  check(await shield.isVisible() && (await shield.innerText()).includes('狩人の護衛が人狼の襲撃を防ぎました。') &&
    !(await shield.innerText()).includes('ユキ'),device+'詳細見本に名前を伏せた護衛成功の盾が出る');
  await shield.evaluate(el=>Promise.all(el.getAnimations({subtree:true}).map(animation=>animation.finished)));
  await page.screenshot({path:OUT+device+'-護衛成功.png'});
  await page.click('#myRole');
  check((await text(page,'#detail .role-result-history')).includes('護衛先：ユキ。'),device+'詳細見本の狩人は朝も自分の護衛先を確認できる');
  await context.close();
}
await browser.close();
console.log('画像の出力先: ' + OUT);
console.log(problems.length ? '\n問題 ' + problems.length + ' 件:\n' + problems.join('\n') : '\nすべて確認できました');
process.exit(problems.length ? 1 : 0);
