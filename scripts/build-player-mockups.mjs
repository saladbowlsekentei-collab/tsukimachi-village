// Build two file:// previews from the same seven-seat tour as 月待ち村のプレイデモ.
import {readFile, writeFile} from 'node:fs/promises';
import {roleGuide} from '../public/role-guide.js';

const root = new URL('../', import.meta.url);
const read = file => readFile(new URL(file, root), 'utf8');
const [tour, index, playerCSS, client, boardCSS, bulletinCSS, controlsCSS] = await Promise.all([
  read('mockups/月待ち村のプレイデモ.html'), read('public/index.html'),
  read('mockups/player-layout/player.css'), read('mockups/player-layout/player.js'),read('public/style.css'),read('public/bulletin.css'),read('public/play-controls.css')
]);
const css = playerCSS+'\n'+bulletinCSS+'\n'+controlsCSS, captureCSS = boardCSS+'\n'+bulletinCSS;
function embedded(id) {
  const start = tour.indexOf('<script id="' + id + '"');
  if (start < 0) throw Error('Missing tour section: ' + id);
  return tour.slice(tour.indexOf('>',start) + 1, tour.indexOf('</script>',start));
}
const {chapters,deal} = JSON.parse(embedded('demo-data'));
const sample = {chapters,deal,captureCSS,guides:Object.fromEntries([...new Set(deal)].map(id => [id,roleGuide(id)]))};
const symbols = index.match(/<defs>[^]*?<\/defs>/)[0];
const icon = name => '<svg class="icon" aria-hidden="true"><use href="#i-' + name + '"/></svg>';
const brand = '<div class="brand"><span class="seal">' + icon('moon') + '</span>月待ち村</div>';
const button = (id,label,name) => '<button class="subtle-btn" id="'+id+'">'+(name?icon(name):'')+label+'</button>';
const hero = '<header class="hero"><canvas id="landscape" aria-hidden="true"></canvas><div class="hero-copy"><p id="date"></p><h1 id="place"></h1></div><div id="clock"></div></header>'+
  '<div id="lossNotice" class="village-bulletin" role="status" aria-atomic="true" hidden></div>';
const primary = '<div id="primary"></div>';
const action = mobile => '<section class="paper turn"><header class="turn-intro"><div class="kicker"><span class="dot"></span><span id="eyebrow"></span></div><h2 id="task" tabindex="-1"></h2><p id="hint"></p></header><div id="work"></div>'+(mobile?'':primary)+'</section>';
const journal = '<section id="conversation" class="paper conversation" aria-labelledby="feedTitle"><div class="section-head"><h2>'+icon('chat')+'<span id="feedTitle" tabindex="-1">村内チャット</span></h2><span id="feedScope"></span></div><div id="feed" role="log" aria-labelledby="feedTitle"></div></section>';
const references = '<div id="reference"><section class="ref-section"><h2>'+icon('co')+'COと結果報告</h2><div id="claims"></div></section><section class="ref-section"><div class="section-head"><h2>'+icon('people')+'参加者 <small id="count"></small></h2><span id="compareSlot"></span></div><ul id="players"></ul></section><section class="ref-section"><h2>'+icon('stage')+'村の記録</h2><div id="events"></div></section></div>';
const footer = '<div class="demo-footer"><span>見本の時間は手動で進みます</span>'+button('forward','見本を進める →')+'</div>';
const privateRole = '<button type="button" id="myRole" class="role-banner" aria-haspopup="dialog" aria-controls="detail" hidden>'+
  '<svg class="icon role-emblem" aria-hidden="true"><use id="myRoleIcon" href="#i-lock"/></svg>'+
  '<span class="role-banner-title"><small>自分の役職</small><strong id="myRoleName"></strong><span class="role-preview" hidden></span></span>'+
  '<span class="role-banner-detail"><span class="role-detail-label">詳細</span>'+icon('chevron')+'</span></button>';
const control = button('openDemo','見本設定','stage');
const broadcast = button('openCast','配信用画面','grid');
const timeline = button('openProgress','進行表','stage');
const composer = '<section id="composer" aria-label="チャット入力"><div class="composer-head"><strong id="writeTo">村内チャット</strong><span class="room-tabs" id="destination" role="group" aria-label="チャットの送信先" hidden></span><button type="button" class="chat-history" id="openChat" aria-controls="conversation">履歴を開く'+icon('chevron')+'</button></div>'+
  '<p class="mini" id="chatReadOnly" tabindex="-1" hidden></p><form class="composer chat-entry" id="sendMessage"><input type="text" id="message" maxlength="160" required autocomplete="off" aria-label="村内チャットへのメッセージ" placeholder="村内チャットに書く"><button class="chat-send" id="submitMessage">'+icon('send')+'送信</button></form></section>';
function layout(mobile) {
  if (mobile) return '<div class="phone"><div class="brand-row">'+brand+'<div class="tools">'+broadcast+control+'</div></div>'+privateRole+hero+
    '<main><div class="seat-bar"><span id="identity"></span></div>'+action(true)+journal+footer+'</main>'+
    '<div class="dock">'+primary+'<div class="book-tools">'+button('openBook','CO表・参加者','co')+timeline+'</div>'+composer+'</div></div>'+
    '<dialog id="book" aria-labelledby="bookTitle"><div class="dialog-head"><h2 id="bookTitle">村の手帳</h2><button class="close" data-close>閉じる</button></div>'+references+'</dialog>';
  return '<div class="desktop"><div class="top"><div class="frame brand-row">'+brand+'<div class="tools"><span id="identity"></span>'+broadcast+control+'</div></div></div>'+privateRole+
    '<div class="frame">'+hero+'<main class="desk-grid"><div class="play-column">'+action(false)+journal+footer+'</div><aside class="ledger" aria-label="村の手帳"><header class="ledger-title"><span>'+icon('co')+'</span><h2>村の手帳</h2>'+timeline+'</header>'+references+'</aside></main></div><div class="desktop-chat-dock">'+composer+'</div></div>';
}
for (const [device, name] of [['mobile','スマホ'],['desktop','PC']]) {
  const title = '月待ち村の' + name + '用詳細見本';
  const html = '<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,interactive-widget=resizes-content">'+
    '<meta name="theme-color" content="#173d37"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\' data:; style-src \'unsafe-inline\'; img-src data:; frame-src about:; form-action \'none\'; base-uri \'none\'"><link rel="icon" href="data:,">'+
    '<title>'+title+'</title><style>'+css+'</style></head><body data-device="'+device+'"><svg hidden aria-hidden="true">'+symbols+'</svg>'+
    layout(device==='mobile')+
    '<dialog id="castPreview" aria-label="配信用画面のプレビュー"><div class="dialog-head"><h2>配信用画面</h2><button class="close" data-close>閉じる</button></div><iframe id="castFrame" title="配信用の公開盤面"></iframe></dialog>'+
    '<dialog id="detail" aria-labelledby="detailTitle"><div class="dialog-head"><h2 id="detailTitle"></h2><button class="close" data-close>閉じる</button></div><div class="dialog-body" id="detailBody"></div></dialog>'+
    '<p id="notice" role="status" hidden></p><script type="importmap">'+embedded('demo-modules')+'</script><script type="application/json" id="sample">'+JSON.stringify(sample).replaceAll('<','\\u003c')+'</script>'+
    '<script>'+embedded('village-art')+'</script><script type="module">'+client+'</script></body></html>';
  await writeFile(new URL('mockups/'+title+'.html',root),html);
}
