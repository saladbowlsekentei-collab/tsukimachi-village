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
    p.peer = (await sim.secure.newEndpoint(roomKey, name, await sim.secure.newIdentity())).peer;
    return p;
  };
  sim.push = () => {
    if (!sim.player || sim.player.left || !sim.room.players.includes(sim.player)) return;
    const state = sim.game.view(sim.room, sim.player);
    if (sim.room.phase === 'lobby' && sim.player.id === sim.room.host) state.joinRequests = [];
    deliver(sim.ws, { type: 'state', state: JSON.parse(JSON.stringify(state)) });
  };
  sim.add = async names => { for (const name of names) await seatPlayer(name, secret()); sim.push(); };
  sim.host = () => sim.room.players.find(p => p.id === sim.room.host);
  sim.asHost = msg => { sim.game.act(sim.room, sim.host(), { ...msg, turn: sim.room.turn }, Date.now()); sim.push(); };
  sim.finish = () => { sim.game.advance(sim.room, sim.room.deadline); sim.push(); };
  sim.expire = message => deliver(sim.ws, { type: 'expired', message });
  class FakeSocket {
    static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
    constructor() {
      this.readyState = 1; sim.ws = this; sim.player = null; sim.room = null;
      ready.then(([game, secure, rules]) => { sim.game = game; sim.secure = secure; sim.rules = rules; deliver(this, { type: 'challenge', nonce: 'A'.repeat(43) }); });
    }
    async send(data) {
      const msg = JSON.parse(data);
      sim.sent.push(msg);
      if (!sim.player) {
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
    let file = url.pathname === '/' ? 'public/index.html' : url.pathname.startsWith('/__sim/') ? url.pathname.slice(7) : 'public' + url.pathname;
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
const tab = (page, id) => page.click('#tab-' + id);
const room = (page, fn, arg) => page.evaluate(fn, arg);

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
  check((await text(page, '#roleStartTip')).includes('はじめは聞くだけでも大丈夫'), 'はじめての人向けの一言が添えてある');
  await page.locator('#roleGuideDialog').screenshot({ path: OUT + label + '-5-役職.png' });
  await page.click('#closeRoleGuide');
  await page.locator('[data-my-role]').first().evaluate(b => b.click());
  await page.waitForSelector('#roleGuideDialog[open]');
  check(await page.locator('#roleStartTip').isHidden(), 'あとで自分で開いた時は、開始時の一言は出ない');
  await page.click('#closeRoleGuide');

  // 最初の朝：席順で一人ずつ、自分の順番が分かる
  check(await room(page, () => window.__sim.room.phase) === 'appeal', '募集した村の最初の朝は、席順の発言から始まる');
  const next = (await text(page, '#speakerNext')).replace(/\s+/g, ' ');
  check(next === '次に話す人 ミドリさん' && (await text(page, '#speakerOrder')) === 'あなたは5番目', '5人目に入った人には「あなたは5番目」と出る', next + ' ／ ' + await text(page, '#speakerOrder'));
  const orderBox = await page.locator('#speakerOrder').boundingBox();
  check(orderBox.height < 34, label + '：「あなたは5番目」が途中で折り返さない', '高さ ' + Math.round(orderBox.height) + 'px');
  check((await text(page, '#starterTip')).includes('まだ何も分からなくて大丈夫です。自分の番が来たら'), '最初の朝に、はじめての人向けの一言が出る', await text(page, '#starterTip'));
  check(await page.locator('#miniCoPlain').isVisible() && (await text(page, '#miniCoPlain')).includes('役職を名乗った人の一覧'), 'CO表に、やさしい説明が添えてある');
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
  check(true, '自分の番には「あなたの番です。一言だけでも大丈夫」と出る', await text(page, '#starterTip'));
  await room(page, () => window.__sim.finish());
  await page.waitForFunction(() => window.__sim.room.phase === 'day');
  await page.waitForFunction(() => document.querySelector('#starterTip').textContent.includes('気になったことを一言どうぞ'));
  check(true, '話し合いに入ると「気になったことを一言どうぞ。声でも文字でも」と出る');
  await page.context().close();

  // 開始前に村主に席を外された時
  const out = await open(viewport);
  await out.locator('.village-card').first().getByRole('button', { name: 'この村を見る' }).click();
  await out.fill('#villageNick', 'ユズ');
  await out.click('#enterVillage');
  await out.waitForSelector('#room:not([hidden])');
  await room(out, () => window.__sim.expire('村主がこの席を外しました。'));
  await out.waitForSelector('#homeScreen:not([hidden])');
  await out.waitForSelector('.village-card');
  check((await text(out, '#message')) === '村主がこの席を外しました。' && await pressed(out, 'findTab') === 'true', '席を外された人には理由が出て、「村を探す」に戻る');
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
  // 友達だけのまま始める：役職はひとりでに開かない・順番や一言は出ない
  await friends.getByRole('button', { name: 'ゲームを始める' }).first().click();
  await friends.waitForFunction(() => window.__sim.room.phase !== 'lobby');
  await friends.waitForTimeout(400);
  check(await room(friends, () => window.__sim.room.phase) === 'day' && await friends.locator('#roleGuideDialog').evaluate(d => !d.open), '友達だけの村は今までどおり、自由討論から始まり、役職はひとりでに開かない');
  check(await friends.locator('#starterTip').isHidden() && await friends.locator('#miniCoPlain').isHidden() && await friends.locator('#coPlain').isHidden(), '友達だけの村には、はじめての人向けの一言を出さない');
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
  await later.context().close();
}

// ═════════ 招待リンクは今までどおり ═════════
{
  console.log('\n── 招待リンク');
  const page = await open({ width: 390, height: 844 }, '/?v=ABC234#k=' + KEY);
  check(await pressed(page, 'joinTab') === 'true' && await page.locator('#entryForm').isVisible() && await page.locator('#villageBrowser').isHidden() && (await text(page, '#enter')) === '入村を申請する', '招待リンクで開くと、今までどおり「入村を申請する」画面になる');
  check((await page.inputValue('#code')).includes('ABC234'), '招待リンクが欄に入っている');
  await page.click('#findTab');
  check(await page.locator('#villageBrowser').isVisible() && await page.locator('#entryForm').isHidden(), '「村を探す」に切り替えられる');
  await page.context().close();
}

await browser.close();
console.log('画像の出力先: ' + OUT);
console.log(problems.length ? '\n問題 ' + problems.length + ' 件:\n' + problems.join('\n') : '\nすべて確認できました');
process.exit(problems.length ? 1 : 0);
