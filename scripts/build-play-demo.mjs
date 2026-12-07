// Refresh the embedded game data and production visuals in the standalone HTML.
import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import {act, addPlayer, newRoom, view} from '../game.mjs';
import {posix} from 'node:path';
import {roleGuide} from '../public/role-guide.js';
import {dependencies, overlays, roles, seatsIn, wolfKinds} from '../public/rules.js';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const output = new URL('../mockups/月待ち村のプレイデモ.html', import.meta.url);
const room = newRoom('DEMO77', false, {capacity:7});
const names = ['アオ','ユキ','スズ','ハル','レン','ナギ','ソラ'];
const deal = ['seer','citizen','medium','guard','wolf','wolf','citizen'];
const seats = names.map(name => addPlayer(room, name));
let now = 1000;
const send = (id, type, fields = {}) => act(room, seats[id-1], {type,turn:room.turn,...fields}, ++now);
const cut = () => send(1,'cut');
const speak = (id, text) => send(id, 'say', {text});
const report = (id, role, target, result) => {
  send(id, 'claim', {role});
  send(id, 'report', {kind:role,target,result,resultDay:seats[id-1].readings.at(-1)?.day});
};
const power = (id, ability, target) => send(id, 'power', {ability,ids:[target]});
const chapters = [];
function pack(r) {
  return JSON.stringify(r,(_,v)=>v instanceof Map?{$map:[...v]}:v instanceof Set?{$set:[...v]}:v);
}
function chapter(phase,group,label,title,guide) {
  assert.equal(room.phase,phase);
  chapters.push({group,label,title,guide, checkpoint:pack(room),now});
}
send(1,'preset',{preset:'custom',counts:{seer:1,medium:1,guard:1,wolf:2,citizen:2}});
send(1,'moderation',{...room.moderation,appeals:'first',firstWhite:false});
chapter('lobby','準備','待合室','七人が村に集まる','まずは配役と人数を確認。村主が「ゲームを始める」を押すと、各参加者に自分の役職が届きます。');
send(1,'start');
// These five primary roles have no initial partners or transformations. Fix their seats for the walkthrough.
seats.forEach((p,i)=>{p.role=deal[i];});
chapter('night','準備','初夜','自分の役職を知る','夜の行動は役職ごとに違います。この村は「初日白出し」がオフ。占い師は初夜から相手を選べます。','初夜の行動を再生');
power(1,'scan',2); power(4,'guard',3); power(5,'attack',0);
cut();
speak(1,'おはようございます。今日は占いの結果を話します。');
chapter('appeal','1日目','朝のアピール','席順に、一人ずつ話す','この村の初日はアピールから。今はアオの番、次はユキです。全員が話し終えると自由討論に移ります。');
while(room.phase==='appeal') send(1,'nextSpeaker');
chapter('day','1日目','昼の議論・CO','占いの結果を村に伝える','COは「自分はこの役職です」と名乗ること。本人が見た判定は、村へ報告するとCO表にも載ります。','アオのCOと報告を再生');
report(1,'seer',2,'white'); speak(1,'占い師です。初夜に占ったユキさんは白でした。'); speak(7,'明日は投票の理由も聞きたいです。');
send(1,'vote');
chapter('vote','1日目','夕方の投票','一人に投票する','生存者が「全体」で候補を選び、投票を確定します。この村では開票後に、誰が誰に投票したかも公開されます。');
[6,6,5,5,6,5,2].forEach((target,i)=>send(i+1,'choose',{target}));
speak(5,'ナギさんに投票した理由を話します。');
chapter('defense','1日目','同票・弁明','同票の二人が弁明する','レンとナギが3票ずつで並びました。二人が順に30秒ずつ話す間、ほかの参加者は弁明を聞きます。');
while(room.phase==='defense') send(1,'nextSpeaker');
chapter('vote','1日目','決選投票','候補を二人に絞る','決選の候補はレンとナギ。自分以外の候補に投票し、開票後に処刑結果が村へ届きます。');
[6,6,6,5,6,5,6].forEach((target,i)=>send(i+1,'choose',{target}));
chapter('night','1日目','夜の行動','処刑のあと、夜が来る','ナギが処刑され、六人が生存。霊能者には処刑の判定が届き、生存中の占い師・狩人・人狼は夜の相手を選びます。','六人の夜を再生');
power(1,'scan',5);power(4,'guard',1);power(5,'attack',2);
cut();
chapter('day','2日目','夜明け・議論','前日の記録と照らし合わせる','ユキが夜に倒れ、五人で迎えた朝。「進行」で1日目を選ぶと、ナギの処刑、アオのCO、自分の占い結果を読み返せます。','二人の公開報告を再生');
report(3,'medium',6,'black');report(1,'seer',5,'black');
speak(3,'霊能者です。処刑されたナギさんは黒でした。');speak(1,'二日目の報告です。レンさんは黒でした。');
send(1,'vote');
chapter('vote','2日目','夕方の投票','残った五人で投票する','生存者がもう一度投票します。配信画面で見られる投票先は、すでに開票した回のものです。');
for(const [id,target] of [[1,5],[3,5],[4,5],[5,1],[7,5]])send(id,'choose',{target});
chapter('ended','決着','感想戦','役職を明かして振り返る','レンが処刑され、人狼が二人とも脱落。参加者は感想戦で実際の役職・占い・護衛・襲撃と、昼の発言を見比べられます。');
assert.equal(room.winner,'市民陣営');
function catalogEntry(id) {
  const r = newRoom('ROLE77');
  const counts = {citizen:4,wolf:1};
  counts[id] = ['恋人','双子','ささやく双子','チキン'].includes(id)?2:(counts[id] || 1);
  if(id!=='wolf' && wolfKinds.has(id)) counts.citizen=5;
  if(dependencies[id]) counts[dependencies[id][0]]=1;
  for(let i=0;i<seatsIn(counts);i++) addPlayer(r,names[i] || '席'+(i+1));
  const host = r.players[0];
  act(r,host,{type:'preset',turn:r.turn,preset:'custom',counts},100);
  act(r,host,{type:'start',turn:r.turn},200);
  const p=r.players.find(p=>overlays.has(id)?p.fx.subs.includes(id):p.role===id || p.fx.origin===id);
  const v=view(r,p);
  const known=v.players.filter(o=>o.id!==p.id && o.role).map(o=>o.name+'（'+roles[o.role][0]+'）');
  return {...roleGuide(id),checkpoint:pack(r),seat:p.id,visible:roles[v.role][0], subs:v.knownSubRoles, actions:v.powers.map(a=>a.label),
    auto:v.autoFirstScan, known, notes:[...v.companions,...v.notes], readings:v.readings};
}
const catalog = Object.fromEntries(Object.keys(roles).map(id=>[id,catalogEntry(id)]));
const boardSource = [await read('public/rules.js'),await read('public/declarations.js'),await read('public/board.js')].join('\n')
  .replace(/^import .*\n/gm, '').replace(/^export /gm, '');
const css=(await Promise.all([read('public/style.css'),read('public/bulletin.css')])).join('\n');
const captureDoc = '<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>配信用画面</title><style>'
  + css + '</style><body class="broadcast-page"><main><section id="board" class="game-board"></section></main><script>'
  +boardSource+'\nfunction resetCapture(){resetDeclarations(document.getElementById("board"));}\nfunction showBoard(b){drawBoard(document.getElementById("board"),{...b,deadline:b.deadline?Date.now()+b.deadline*1000:0});}</script></body></html>';
const scene = (await read('public/village.js')).split('const STAGE_PALETTES')[1];
// Bare module names resolve to embedded data URLs, including from a file:// document.
async function offlineModules(entries, extras = {}) {
  const imports = {};
  async function visit(file) {
    const name = 'village-demo/' + file;
    if (name in imports) return;
    imports[name] = '';
    let source = await read(file);
    const dependencies = [];
    source = source.replace(/\bfrom (['"])([^'"]+)\1/g,(line,_,spec) => {
      if (spec === 'node:crypto') return 'from "village-demo/random"';
      if (!spec.startsWith('.')) throw Error('Unknown demo import '+spec);
      const child = posix.normalize(posix.join(posix.dirname(file),spec));
      dependencies.push(child);
      return 'from "village-demo/' + child + '"';
    });
    imports[name] = jsURL(source + (extras[file] || ''));
    for (const child of dependencies) await visit(child);
  }
  for (const entry of entries) await visit(entry);
  return {imports};
}
function jsURL(s) {return 'data:text/javascript;base64,'+Buffer.from(s).toString('base64');}
const engineMap=await offlineModules(['scripts/play-demo-session.mjs','public/board.js','public/role-results.js','public/mic-toggle.js','public/sfx.js']);
engineMap.imports['village-demo/random']=jsURL('export const randomInt = max => Math.floor(Math.random()*max);');
const client=await read('scripts/play-demo-client.js');
const clientMap=await offlineModules(['public/app.js'],{'public/app.js':'\n'+client});
const bootstrap = `<script>
Object.defineProperty(navigator,"wakeLock",{value:undefined});
window.fetch=async path=>{if(path==='/villages')return new Response('{"villages":[]}');throw Error('デモはオフラインです');};
window.WebSocket=class {static OPEN=1;readyState=1;send(raw){const m=JSON.parse(raw);if(m.type!=='ping'&&m.type!=='refresh')parent.demoInput(window,m);}close(){this.readyState=3;}};
<\/script>`;
const controlsCSS=await read('public/play-controls.css');
const clientDoc=(await read('public/index.html'))
  .replace('<link href="/play-controls.css" rel="stylesheet">',()=>'<style>'+controlsCSS+'</style>')
  .replace('<link href="/bulletin.css" rel="stylesheet">','')
  .replace('<link href="/style.css" rel="stylesheet">',()=>'<style>'+css+'</style>')
  .replace('<script type="module" src="/app.js"></script>',()=>bootstrap+'<script type="importmap">'+JSON.stringify(clientMap)+'</script><script type="module">import "village-demo/public/app.js";</script>');
const data = JSON.stringify({chapters,catalog,deal,captureDoc,clientDoc}).replaceAll('<','\\u003c');
let html = await readFile(output,'utf8');
for(const [id,content] of [['demo-modules',JSON.stringify(engineMap)],['demo-data',data],['village-art','const STAGE_PALETTES'+scene.replaceAll('export ','')]]) {
  const pattern=new RegExp('(<script id="'+id+'"[^>]*>)[\\s\\S]*?(</script>)');
  assert.ok(pattern.test(html),'Missing embedded section '+id);
  html=html.replace(pattern,(_,open,close)=>open+content+close);
}
await writeFile(output,html);
console.log(chapters.length+'場面 / '+Object.keys(catalog).length+'役職');
