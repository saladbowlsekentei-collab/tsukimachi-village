import {firstVictim, isChatDeclaration, lineup, overlays, roleCounts, reportMoment, reportTitles, roles} from './rules.js';
import {mountNotification, publicNoticeTitles, updateDeclarations} from './declarations.js';

export function plannedCounts(state) {
  if (state.preset === 'custom') return state.customCounts;
  const minimum = state.preset === 'fox' ? 7 : 5;
  return roleCounts(lineup(Math.max(minimum, state.players.length), state.preset));
}

const phases = {
  lobby: '村の待合室', opening: '初夜・相手決め', appeal: 'アピールタイム', day: '昼の議論',
  defense: '決選前の弁明', vote: '夕方の投票', night: '夜の行動', judgment: '結果待ち', ended: 'ゲーム終了',
};

const lossLabels = new Map([['execution','処刑結果'], ['nightLoss','夜明けの報告'], ['timeout','時間切れ']]);
export const isLossNews = event => lossLabels.has(event.kind);

function outcomeColumn(event) {
  if (event.kind === 'nightLoss' || event.kind === 'guardSave' || event.text === '昨夜の犠牲者はいませんでした。') return 'morning';
  if (event.kind === 'execution' || event.text === '今回は処刑を見送りました。' ||
      event.text === '村主が夜に進めました。処刑はありません。' || event.text.endsWith(' は処刑を生き延びました。')) return 'execution';
  return null;
}

function publicNews({day,text,kind,casualties,seq,declaration}) {
  const item = {day,text};
  if (declaration && Number.isInteger(seq) && (kind === 'claim' || kind === 'report')) {
    const {from,role,target,result,resultDay} = declaration;
    item.seq = seq;
    item.kind = kind;
    item.declaration = kind === 'claim' ? {from,role} :
      {from,target,kind:declaration.kind,result,...(resultDay!=null && {resultDay})};
  }
  if (Object.hasOwn(publicNoticeTitles,kind)) {
    item.kind = kind;
    if (Number.isInteger(seq)) item.seq = seq;
  }
  if (lossLabels.has(kind) || ['runoff','revival','departure','guardSave'].includes(kind)) item.kind = kind;
  if (kind === 'nightLoss' && casualties) {
    item.casualties = {bitten:casualties.bitten.filter(n=>typeof n==='string'), other:casualties.other.filter(n=>typeof n==='string')};
  }
  return item;
}

// Use the published result, even when the match ends before the day counter advances.
export function villageBulletin(board) {
  if (!board || board.phase === 'lobby') return null;
  const news = board.news || [];
  const index = news.findIndex(e => e.day >= board.day && (outcomeColumn(e) || e.kind === 'runoff' || e.kind === 'timeout'));
  const event = news[index];
  if (!event) return null;
  const {day,text,kind} = event;
  const column = outcomeColumn(event);
  let tone, title, lines = [];
  if (column === 'morning') {
    tone = kind === 'guardSave' ? 'guard' : kind === 'nightLoss' ? 'loss' : 'peace';
    title = kind === 'guardSave' ? '護衛成功' : '夜明け';
    if (event.casualties) {
      const names = list => list.map(n=>n===firstVictim.name?n:n+'さん').join('、');
      const {bitten,other} = event.casualties;
      if (bitten.length) lines.push(names(bitten)+'が人狼に噛まれました。');
      if (other.length) lines.push(names(other)+'が夜に脱落しました。');
    }
    if (!lines.length) lines.push(text.replace(/^人狼の襲撃で死亡：/u,'人狼に噛まれた人：'));
    for (const e of [...news].reverse()) if (e.day === day && ['revival','departure'].includes(e.kind)) lines.push(e.text);
  } else if (column === 'execution' || kind === 'runoff') {
    tone = 'vote';
    title = '開票結果';
    if (kind === 'runoff') lines = ['同票のため、決選投票に進みます。', '候補　'+text.slice('同票で決選へ：'.length)];
    else lines = [text.replace(/ (が処刑されました。|は処刑を生き延びました。)$/u,'さん$1')];
    for (let i=index+1; news[i]?.day===day && news[i].kind==='timeout'; i++) lines.push(news[i].text);
  } else {
    tone = 'loss';
    title = '時間切れ';
    lines = news.filter(e=>e.day===day && e.kind==='timeout').reverse().map(e=>e.text);
  }
  return {day,title,tone,lines};
}

export function speakingOrder(state) {
  if (!['appeal', 'defense'].includes(state.phase)) return [];
  const seats = state.appealQueue.map(id => state.players.find(p => p.id === id));
  if (!seats[0]?.alive || !seats[0].connected) return [];
  return seats.filter(p => p?.alive && p.connected);
}

// This is the entire payload sent to the capture window. Never forward a seat's view.
export function publicBoard(state) {
  const {phase, players} = state;
  const anonymous = state.moderation?.showVotes === false;
  const lastVote = (anonymous ? state.voteTotals : state.votes)?.at(-1);
  const [speaker, next] = speakingOrder(state);
  const names = new Map(players.map(p => [p.id, p.name]));
  const declarations = players.flatMap(p => p.claims.map((event, i) => ({
    name: p.name, event, previous: p.claims[i - 1], index: i,
  })));
  declarations.sort((a, b) => b.event.day - a.event.day || b.event.time - a.event.time || b.index - a.index);
  const claimLabel = event => event.role ? roles[event.role][0] : '撤回';
  return {
    phase, title: phase === 'night' && state.day === 0 ? '初夜' : phase === 'vote' && state.runoff ? '決選投票' : phases[phase],
    day: state.day, round: state.round, deadline: state.deadline,
    speaker: speaker?.id ?? null, nextSpeaker: next?.id ?? null,
    capacity: state.capacity,
    result: phase === 'ended' ? (state.winner === '全滅' ? '村は全滅しました' : state.winner + 'の勝利') : '',
    news: (state.news || []).filter((event,i,all) => i >= all.length-200 || outcomeColumn(event) ||
      ['runoff','timeout','revival','departure','secondaryLoss'].includes(event.kind)).map(publicNews).reverse(),
    // Only server-recorded public posts. Captions and private rooms live on the device.
    chat: (state.chat || []).slice(-5).filter(m => names.has(m.from) || m.kind === 'morning' && m.from === null)
      .map(m => ({day:m.day, name:m.from === null ? '朝のお知らせ' : names.get(m.from), text:m.text, ...((isChatDeclaration(m) || m.from === null) && {kind:m.kind})})).reverse(),
    lastVote: lastVote ? lastVote.day + '日目・' + (lastVote.runoff ? '決選' : '開票') + '　' + lastVote.result : '',
    ...(anonymous && lastVote && {totals:(lastVote.totals || []).map(({target,count}) => ({name:names.get(target),count}))}),
    ballots: (anonymous ? [] : lastVote?.rows || []).map(({voter, target, voided, weight}) => ({
      voter: names.get(voter),
      target: target === null ? '投票なし' : names.get(target) + (weight === undefined ? '' : '（' + weight + '票）'),
      voided: !!voided,
    })),
    players: players.map(p => {
      const claim = p.claims.at(-1)?.role;
      return {id: p.id, name: p.name, alive: p.alive, connected: p.connected, claim: claim ? roles[claim][0] : '',
        ...(!p.alive ? {lossKind: lossStamps.has(p.lossKind) ? p.lossKind : 'other'} : {})};
    }),
    claims: declarations.map(({name, event, previous}) => ({
      day: event.day, name, previous: previous ? claimLabel(previous) : '', claim: claimLabel(event),
    })),
    reports: (state.reports || []).map(({day, resultDay, from, target, kind, result}) => ({
      day, ...(resultDay!=null && {resultDay}), from: names.get(from), target: names.get(target), kind, result,
    })).reverse(),
    lineup: Object.entries(plannedCounts(state)).filter(([, count]) => count > 0)
      .map(([id, count]) => (overlays.has(id) ? 'サブ・' : '') + roles[id][0] + ' ×' + count),
  };
}

function element(tag, className, text) {
  const el = document.createElement(tag);
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

const bulletinIcons = {
  guard:'M12 2 21 5.5v5.3c0 5.2-4 9-9 11.2-5-2.2-9-6-9-11.2V5.5L12 2Zm0 4-5.5 2v3c0 3 2.1 5.8 5.5 7.6 3.4-1.8 5.5-4.6 5.5-7.6V8L12 6Zm0 3 .9 2.3 2.3.8-2.3.9L12 15.5l-.9-2.5-2.3-.9 2.3-.8L12 9Z',
  dawn:'M2 17h20M5 20h14M7 14a5 5 0 0 1 10 0M12 2v4M3 8l3 2M21 8l-3 2',
  vote:'m7 8 4-4 6 6-4 4z M5 10l2-2m7 7 3-3m-5 2 6 6M3 20h8',
  bell:'M4 17h16l-2-3V9a6 6 0 0 0-12 0v5z M10 20a2.2 2.2 0 0 0 4 0',
};
const activeBulletins = new WeakMap();

function endBulletinHighlight(root) {
  const item = activeBulletins.get(root);
  if (!item) return;
  clearTimeout(item.timer);
  item.observer?.disconnect();
  item.card?.remove();
  root.classList.remove('bulletin-fresh');
  activeBulletins.delete(root);
}

// The in-page result stays readable. Only a newly received, offscreen result gets a floating copy.
export function drawVillageBulletin(root, board, notify = false) {
  const result = villageBulletin(board);
  const key = JSON.stringify(result);
  if (root.dataset.bulletin === key) return;
  const wasWatching = root.dataset.bulletin !== undefined;
  root.dataset.bulletin = key;
  endBulletinHighlight(root);
  root.hidden = !result;
  if (!result) { root.replaceChildren(); return; }
  root.dataset.tone = result.tone;
  const doc = root.ownerDocument;
  const icon = doc.createElementNS('http://www.w3.org/2000/svg','svg');
  icon.setAttribute('viewBox','0 0 24 24');
  icon.setAttribute('aria-hidden','true');
  const path = doc.createElementNS(icon.namespaceURI,'path');
  path.setAttribute('d',bulletinIcons[result.tone] || (result.title==='夜明け'?bulletinIcons.dawn:bulletinIcons.bell));
  icon.append(path);
  const copy = element('div','bulletin-copy');
  const guarded = result.tone === 'guard';
  copy.append(element('small','bulletin-date',(result.day?result.day+'日目':'初夜')+'　·　'+(guarded?'夜明け':result.title)));
  if (guarded) copy.append(element('strong','guard-heading',result.title));
  for (const line of result.lines) copy.append(element('p','bulletin-line',line));
  root.replaceChildren(icon,copy);
  if (!wasWatching) return;
  let visible = root, observer;
  if (notify) {
    const box = root.getBoundingClientRect();
    const dialog = [...doc.querySelectorAll('dialog[open]')].at(-1);
    if (dialog || box.top < 0 || box.bottom > doc.defaultView.innerHeight) {
      const card = element('div','village-bulletin bulletin-float');
      card.dataset.tone = result.tone;
      if (dialog) card.setAttribute('role','status');
      else card.setAttribute('aria-hidden','true');
      card.append(icon.cloneNode(true),copy.cloneNode(true));
      observer = mountNotification(card);
      visible = card;
    }
  }
  visible.classList.add('bulletin-fresh');
  activeBulletins.set(root,{card:visible===root?null:visible,observer,timer:setTimeout(()=>endBulletinHighlight(root),6500)});
  if (!doc.defaultView.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    visible.animate?.([{transform:'translateY(-6px)',opacity:.55},{transform:'translateY(0)',opacity:1}],{duration:450,easing:'ease-out'});
  }
}

// Rows use the day of public announcement. A late report also names the night/day of its reading.
export function progressDays(board) {
  const rows = new Map();
  function row(day) {
    if (!rows.has(day)) rows.set(day,{day,morning:[],execution:[],seer:[],medium:[]});
    return rows.get(day);
  }
  for (let day=1; day<=board.day; day++) row(day);
  for (const event of [...(board.news || [])].reverse()) {
    const key = outcomeColumn(event);
    if (key) row(event.day)[key].push(event.text);
  }
  for (const report of [...(board.reports || [])].reverse()) {
    if (report.kind !== 'seer' && report.kind !== 'medium') continue;
    const when = report.resultDay == null ? '' : '（'+reportMoment(report.kind,report.resultDay)+'）';
    row(report.day)[report.kind].push(report.from+' → '+report.target+' '+(report.result==='black'?'黒':'白')+when);
  }
  return [...rows.values()].sort((a,b)=>a.day-b.day);
}

export function drawProgressTable(board) {
  const wrap = element('div','day-progress');
  const rows = progressDays(board);
  if (!rows.length) {
    wrap.append(element('p','', '朝の犠牲者、処刑、占い・霊能の公開報告が日ごとに並びます。'));
    return wrap;
  }
  const columns = [['morning','朝の犠牲者'],['execution','処刑'],['seer','占い報告'],['medium','霊能報告']];
  const table = element('table',''), head = table.createTHead().insertRow(), body = table.createTBody();
  table.setAttribute('aria-label','日別の進行表・村に公表された内容');
  for (const title of ['日',...columns.map(([,label])=>label)]) {
    const th=element('th','',title); th.scope='col'; head.append(th);
  }
  for (const day of rows) {
    const tr=body.insertRow(), th=element('th','',day.day ? day.day+'日目' : '初夜');
    th.scope='row'; tr.append(th);
    for (const [key,label] of columns) {
      const cell=tr.insertCell();
      const mobileLabel=element('span','day-field',label); mobileLabel.setAttribute('aria-hidden','true');
      cell.append(mobileLabel);
      const lines=element('div','');
      for (const line of day[key].length ? day[key] : ['—']) lines.append(element('p','',line));
      cell.append(lines);
    }
  }
  wrap.append(table,element('small','','占い・霊能は本人の申告です。— は公開記録なし。'));
  return wrap;
}

const exitMark = 'M3 3h10v4h-2V5H5v14h6v-2h2v4H3z M9 11h8l-3-3 1.6-1.6L21.2 12l-5.6 5.6L14 16l3-3H9z';
const lossStamps = new Map([
  ['execution', ['吊られ', 'M12 2C6.2 2 2.5 5.7 2.5 11c0 3.4 1.7 5.5 4.5 6.5V21h3v-2h1v2h2v-2h1v2h3v-3.5c2.8-1 4.5-3.1 4.5-6.5C21.5 5.7 17.8 2 12 2z M6 11a2.4 2.4 0 1 0 4.8 0A2.4 2.4 0 0 0 6 11z M13.2 11a2.4 2.4 0 1 0 4.8 0 2.4 2.4 0 0 0-4.8 0z M12 13l-1.6 3h3.2z']],
  ['bite', ['噛まれ', 'M10 2C5 6 2 12 1 17l3-2C5 10 7 6 10 2z M17 1C10 6 6 14 5 21l4-4c1-5 4-11 8-16z M23 4c-6 4-10 11-11 18l4-4c1-5 4-10 7-14z']],
  ['self', ['自死', 'M12 21C8.5 18.5 2 14 2 8.5 2 3 8 1.5 11.5 5l-2 5 3.5 2-2 4.8 5-6-3.7-2 2.2-4.7C18.3 1.7 22 4 22 8.5 22 14 15.5 18.5 12 21z']],
  ['collateral', ['道連れ', 'M10 5l2-2a6 6 0 0 1 9 8l-4 4a6 6 0 0 1-9 0l2-2a3 3 0 0 0 5 0l4-4a3 3 0 0 0-5-4l-2 2z M14 19l-2 2a6 6 0 0 1-9-8l4-4a6 6 0 0 1 9 0l-2 2a3 3 0 0 0-5 0l-4 4a3 3 0 0 0 5 4l2-2z']],
  ['sudden', ['突然死', 'M14.5 1 3 14h7l-1.3 9L21 9h-7.3z']],
  ['left', ['退出', exitMark]],
  ['departed', ['退去', exitMark]],
  ['other', ['脱落', 'M5 18V9a7 7 0 0 1 14 0v9z M8.5 9v2h7V9z M3 19h18v3H3z']],
]);

export function lossStamp(kind) {
  const stamp = element('span', 'loss-stamp');
  stamp.dataset.kind = lossStamps.has(kind) ? kind : 'other';
  const [label, shape] = lossStamps.get(stamp.dataset.kind);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', shape);
  path.setAttribute('fill-rule', 'evenodd');
  svg.append(path);
  stamp.append(svg, label);
  return stamp;
}

export function remainingTime(deadline) {
  if (!deadline) return '';
  const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

export function villageNewsRow(event) {
  const label = lossLabels.get(event.kind);
  const row = element('li', label ? 'news-row loss-row' : 'news-row');
  const day = event.day ? event.day + '日目' : '開始時';
  row.append(element('small', 'news-day', label ? day + ' · ' + label : day),
    element(label ? 'strong' : 'span', 'news-text', event.text));
  return row;
}

function claimRow({day, name, previous, claim}) {
  const li = element('li', 'board-history-row');
  const text = element('span', 'board-history-text');
  text.append(element('b', '', name), '　');
  if (previous) text.append(element('del', '', previous), ' → ');
  text.append(element('strong', '', claim));
  li.append(element('small', 'board-history-day', day + '日目'), text);
  return li;
}

function reportRow({day, resultDay, kind, from, target, result}) {
  const li = element('li', 'board-history-row');
  const text = element('span', 'board-history-text');
  const verdict = element('strong', 'board-verdict', result === 'white' ? '白' : '黒');
  verdict.dataset.result = result;
  text.append(element('b', '', from), ' → ', from === target ? '自分' : target, ' ', verdict);
  li.title = from + 'さんの報告「' + target + 'さんは' + verdict.textContent + '」';
  const when = resultDay == null ? '' : reportMoment(kind, resultDay) + (kind === 'seer' ? 'の占い' : 'の霊能') + ' · ';
  li.append(element('small', 'board-history-day', when + day + '日目報告'), text);
  return li;
}

function historyPanel(root, key, title, empty, entries, row, heading = 'h3', visibleCount = 3) {
  const panel = element('section', 'board-history-panel');
  panel.append(element(heading, '', title));
  const body = element('div', 'board-scroll');
  body.id = key + '-list';
  panel.append(body);
  if (!entries.length) {
    if (empty) body.append(element('p', 'board-empty', empty));
    return panel;
  }
  const list = element('ol', 'board-history-list');
  list.append(...entries.slice(0, visibleCount).map(row));
  body.append(list);
  if (entries.length > visibleCount) {
    const older = element('details', 'board-older');
    older.id = key;
    older.open = !!root.querySelector('#' + key + '[open]');
    const rest = element('ol', 'board-history-list');
    rest.append(...entries.slice(visibleCount).map(row));
    older.append(element('summary', '', '以前の' + title + '（' + (entries.length - visibleCount) + '件）'), rest);
    body.append(older);
  }
  return panel;
}

function boardHeading(board) {
  const heading = element('header', 'board-heading');
  const title = element('div', 'board-title');
  title.append(element('p', 'board-brand', '月待ち村'));
  const phase = element('h1', '', board.title);
  if (board.day) phase.prepend(element('span', 'board-day', board.day + '日目'));
  title.append(phase);
  heading.append(title);
  const current = board.players.find(p => p.id === board.speaker);
  if (current) {
    const turn = element('div', 'board-speaking');
    turn.append(element('strong', '', 'いま話す人　' + current.name));
    const next = board.players.find(p => p.id === board.nextSpeaker);
    turn.append(element('span', '', next ? '次に話す人　' + next.name : 'このあと　' + (board.phase === 'defense' ? '決選投票' : '自由討論')));
    heading.append(turn);
  }
  if (board.result) heading.append(element('strong', 'board-result', board.result));
  if (board.deadline) {
    const timer = element('div', 'board-timer');
    timer.append(element('span', '', '残り時間'), element('strong', 'board-clock', remainingTime(board.deadline)));
    heading.append(timer);
  }
  return heading;
}

function boardRoster(board) {
  const lobby = board.phase === 'lobby';
  const total = board.players.length, alive = board.players.filter(p => p.alive).length;
  const roster = element('section', 'board-roster');
  const caption = element('div', 'board-caption');
  const count = lobby ? total + '人' + (board.capacity ? ' ／ 定員 ' + board.capacity + '人' : '')
    : '全' + total + '人　／　生存 ' + alive + '人　脱落 ' + (total - alive) + '人';
  caption.append(element('h2', '', '参加者'), element('span', '', count));
  const seats = element('ul', 'board-seats');
  if (total <= 6) seats.classList.add('few-seats');
  for (const p of board.players) {
    const seat = element('li', 'board-seat');
    seat.dataset.status = !p.alive ? 'out' : p.id === board.speaker ? 'speaker' : 'in';
    const details = element('div', 'board-seat-details');
    const status = element('small', 'board-seat-status');
    if (!p.alive) status.append(lossStamp(p.lossKind));
    else status.textContent = p.id === board.speaker ? '発言の番'
      : p.connected === false ? (lobby ? '離席' : '生存・離席') : lobby ? '待機' : '生存';
    details.append(status);
    const name = element('b', 'board-name', p.name);
    name.title = p.name;
    seat.append(element('span', 'board-seat-id', String(p.id).padStart(2, '0')), name, details);
    if (p.claim) {
      const claim = element('span', 'board-seat-claim', 'CO ' + p.claim);
      claim.title = claim.textContent;
      details.append(claim);
    }
    seats.append(seat);
  }
  roster.append(caption, seats);
  return roster;
}

function boardChat(chat) {
  const panel = element('section', 'board-chat');
  const caption = element('div', 'board-caption');
  caption.append(element('h2', '', '村内チャット'), element('span', '', '直近5件'));
  panel.append(caption);
  if (!chat.length) {
    panel.append(element('p', 'board-empty', '村に公開したメッセージ・CO・結果報告が表示されます。'));
    return panel;
  }
  const feed = element('ol', 'board-scroll');
  feed.id = 'board-chat-list';
  for (const post of chat) {
    const {day,name,text} = post;
    const line = element('li', 'board-message');
    line.append(element('small', 'board-history-day', day + '日目'), element('b', '', post.kind === 'morning' ? '村からのお知らせ' : name), element('p', '', text + (isChatDeclaration(post) ? '〔本人の申告〕' : '')));
    feed.append(line);
  }
  panel.append(feed);
  return panel;
}

function boardProgress(root, board) {
  const news = board.news || [];
  const loss = news.find(isLossNews);
  const panel = historyPanel(root, 'older-news', '村の進行', news.length ? '' : 'まだお知らせはありません。',
    news.filter(event => event !== loss), villageNewsRow, 'h2', 8);
  panel.classList.add('board-progress');
  const body = panel.querySelector('.board-scroll');
  if (board.lastVote) {
    const vote = element('details', 'board-vote');
    vote.id = 'board-vote';
    vote.open = !!root.querySelector('#board-vote[open]');
    vote.append(element('summary', '', board.lastVote));
    const list = element('ul', 'board-ballots');
    for (const {name,count} of board.totals || []) list.append(element('li', '', name + '　' + count + '票'));
    for (const ballot of board.ballots) list.append(element('li', '', ballot.voter + ' → ' + ballot.target + (ballot.voided ? '（無効）' : '')));
    vote.append(list);
    body.prepend(vote);
  }
  if (loss) {
    const latest = element('ul', 'board-history-list board-latest-loss');
    latest.append(villageNewsRow(loss));
    body.prepend(latest);
  }
  return panel;
}

export function drawBoard(root, board) {
  const active = root.ownerDocument.activeElement;
  const focused = active?.closest('details')?.id;
  const scroll = new Map(Array.from(root.querySelectorAll('.board-scroll[id]'), el => [el.id, el.scrollTop]));
  root.dataset.phase = board.phase;
  const lobby = board.phase === 'lobby';
  const heading = boardHeading(board);
  const timeline = root.dataset.display === 'timeline';
  const switcher=element('button','board-view-switch',timeline?'盤面に戻る':'日別の進行表');
  switcher.id='board-view-switch';
  switcher.type='button';
  switcher.onclick=()=>{
    root.dataset.display=timeline?'board':'timeline';
    drawBoard(root,board);
  };
  heading.append(switcher);
  let mast = root.querySelector('.board-mast');
  if (!mast) {
    mast = element('div','board-mast');
    const bulletin = element('div','village-bulletin');
    bulletin.setAttribute('role','status');
    bulletin.setAttribute('aria-atomic','true');
    mast.append(heading,bulletin);
    root.prepend(mast);
  } else mast.firstElementChild.replaceWith(heading);
  drawVillageBulletin(mast.lastElementChild,board);
  updateDeclarations(root,board);
  // Keep the live region mounted across chat, timer and view updates.
  function replacePanels(...panels) {
    while (mast.nextElementSibling) mast.nextElementSibling.remove();
    root.append(...panels);
  }
  if (timeline) {
    const section=element('section','cast-timeline board-scroll');
    section.id='cast-timeline';
    section.append(element('h2','','日別の進行表'),drawProgressTable(board));
    replacePanels(section);
    section.scrollTop=scroll.get(section.id) || 0;
    if (active?.id==='board-view-switch') root.querySelector('#board-view-switch').focus({preventScroll:true});
    return;
  }
  const parts = [boardRoster(board)];
  if (!lobby) {
    const history = element('section', 'board-history');
    history.append(element('h2', '', 'CO表'), element('span', 'board-history-label', '自己申告'));
    const columns = element('div', 'board-history-columns');
    columns.append(
      historyPanel(root, 'older-claims', 'COの履歴', 'まだCOはありません。', board.claims || [], claimRow),
      ...Object.entries(reportTitles).map(([kind,title]) =>
        historyPanel(root, 'older-' + kind + '-reports', title + 'の報告', 'まだ報告はありません。',
          (board.reports || []).filter(report => report.kind === kind), reportRow))
    );
    history.append(columns);
    parts.push(boardChat(board.chat || []), history, boardProgress(root, board));
  }
  const deck = element('footer', 'board-deck');
  deck.append(element('b', '', lobby ? '予定の配役' : '開始配役'));
  const roles = element('div', 'board-scroll');
  roles.id = 'board-lineup';
  for (const role of board.lineup) roles.append(element('span', '', role));
  if (!board.lineup.length) roles.append(element('span', '', '全役職 0人'));
  deck.append(roles);
  replacePanels(...parts, deck);
  if (active?.id==='board-view-switch') root.querySelector('#board-view-switch')?.focus({preventScroll:true});
  if (focused) root.querySelector('#' + focused + ' summary')?.focus({preventScroll:true});
  for (const el of root.querySelectorAll('.board-scroll[id]')) el.scrollTop = scroll.get(el.id) || 0;
}
