import {lineup, overlays, roleCounts, reportTitles, roles} from './rules.js';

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

export function speakingOrder(state) {
  if (!['appeal', 'defense'].includes(state.phase)) return [];
  const seats = state.appealQueue.map(id => state.players.find(p => p.id === id));
  if (!seats[0]?.alive || !seats[0].connected) return [];
  return seats.filter(p => p?.alive && p.connected);
}

// This is the entire payload sent to the capture window. Never forward a seat's view.
export function publicBoard(state) {
  const {phase, players} = state;
  const lastVote = state.moderation?.showVotes === false ? null : state.votes?.at(-1);
  const [speaker, next] = speakingOrder(state);
  const names = new Map(players.map(p => [p.id, p.name]));
  const declarations = players.flatMap(p => p.claims.map((event, i) => ({
    name: p.name, event, previous: p.claims[i - 1], index: i,
  })));
  declarations.sort((a, b) => b.event.day - a.event.day || b.event.time - a.event.time || b.index - a.index);
  const claimLabel = event => event.role ? roles[event.role][0] : '撤回';
  return {
    phase, title: phase === 'night' && state.day === 0 ? '初夜' : phase === 'vote' && state.runoff ? '決選投票' : phases[phase],
    day: state.day, deadline: state.deadline,
    speaker: speaker?.id ?? null, nextSpeaker: next?.id ?? null,
    capacity: state.capacity,
    result: phase === 'ended' ? (state.winner === '全滅' ? '村は全滅しました' : state.winner + 'の勝利') : '',
    news: (state.news || []).slice(-200).map(({day,text,kind}) => lossLabels.has(kind) ? {day,text,kind} : {day,text}).reverse(),
    // Only server-recorded village speech. Captions and private rooms live on the device.
    chat: (state.chat || []).slice(-5).filter(m => names.has(m.from))
      .map(({day, from, text}) => ({day, name: names.get(from), text})).reverse(),
    lastVote: lastVote ? lastVote.day + '日目・' + (lastVote.runoff ? '決選' : '開票') + '　' + lastVote.result : '',
    ballots: (lastVote?.rows || []).map(({voter, target, voided, weight}) => ({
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
    reports: (state.reports || []).map(({day, from, target, kind, result}) => ({
      day, from: names.get(from), target: names.get(target), kind, result,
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

function reportRow({day, from, target, result}) {
  const li = element('li', 'board-history-row');
  const text = element('span', 'board-history-text');
  const verdict = element('strong', 'board-verdict', result === 'white' ? '白' : '黒');
  verdict.dataset.result = result;
  text.append(element('b', '', from), ' → ', from === target ? '自分' : target, ' ', verdict);
  li.title = from + 'さんの報告「' + target + 'さんは' + verdict.textContent + '」';
  li.append(element('small', 'board-history-day', day + '日目'), text);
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
  caption.append(element('h2', '', '村全体のチャット'), element('span', '', '直近5件'));
  panel.append(caption);
  if (!chat.length) {
    panel.append(element('p', 'board-empty', '昼に村全体へ送った発言がここに表示されます。'));
    return panel;
  }
  const feed = element('ol', 'board-scroll');
  feed.id = 'board-chat-list';
  for (const {day, name, text} of chat) {
    const line = element('li', 'board-message');
    line.append(element('small', 'board-history-day', day + '日目'), element('b', '', name), element('p', '', text));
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
  const focused = document.activeElement?.closest('details')?.id;
  const scroll = new Map(Array.from(root.querySelectorAll('.board-scroll[id]'), el => [el.id, el.scrollTop]));
  root.dataset.phase = board.phase;
  const lobby = board.phase === 'lobby';
  const parts = [boardHeading(board), boardRoster(board)];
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
  root.replaceChildren(...parts, deck);
  if (focused) root.querySelector('#' + focused + ' summary')?.focus({preventScroll:true});
  for (const el of root.querySelectorAll('.board-scroll[id]')) el.scrollTop = scroll.get(el.id) || 0;
}
