import {lineup, overlays, roleCounts, roles} from './rules.js';

export function plannedCounts(state) {
  if (state.preset === 'custom') return state.customCounts;
  const minimum = state.preset === 'fox' ? 7 : 5;
  return roleCounts(lineup(Math.max(minimum, state.players.length), state.preset));
}

const phases = {
  lobby: '村の待合室', opening: '最初の夜', appeal: 'アピールタイム', day: '昼の議論',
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
    phase, title: phase === 'vote' && state.runoff ? '決選投票' : phases[phase],
    day: state.day, deadline: state.deadline,
    speaker: speaker?.id ?? null, nextSpeaker: next?.id ?? null,
    capacity: state.capacity,
    result: phase === 'ended' ? (state.winner === '全滅' ? '村は全滅しました' : state.winner + 'の勝利') : '',
    news: (state.news || []).map(({day,text,kind}) => lossLabels.has(kind) ? {day,text,kind} : {day,text}).reverse(),
    lastVote: lastVote ? lastVote.day + '日目・' + (lastVote.runoff ? '決選' : '開票') + '　' + lastVote.result : '',
    ballots: (lastVote?.rows || []).map(({voter, target, voided}) => ({
      voter: names.get(voter),
      target: target === null ? '投票なし' : names.get(target),
      voided: !!voided,
    })),
    players: players.map(p => {
      const claim = p.claims.at(-1)?.role;
      return {id: p.id, name: p.name, alive: p.alive, claim: claim ? roles[claim][0] : ''};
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

function reportRow({day, from, target, kind, result}) {
  const li = element('li', 'board-history-row');
  const text = element('span', 'board-history-text');
  const verdict = element('strong', 'board-verdict', result === 'white' ? '白' : '黒');
  verdict.dataset.result = result;
  text.append(element('b', '', from), kind === 'seer' ? 'の占い報告　' : 'の霊能報告　', target, ' は ', verdict);
  li.append(element('small', 'board-history-day', day + '日目'), text);
  return li;
}

function historyPanel(root, key, title, empty, entries, row) {
  const panel = element('section', 'board-history-panel');
  panel.append(element('h3', '', title));
  if (!entries.length) {
    panel.append(element('p', 'board-history-empty', empty));
    return panel;
  }
  const list = element('ol', 'board-history-list');
  list.append(...entries.slice(0, 3).map(row));
  panel.append(list);
  if (entries.length > 3) {
    const older = element('details', 'board-older');
    older.id = key;
    older.open = !!root.querySelector('#' + key + '[open]');
    const rest = element('ol', 'board-history-list');
    rest.append(...entries.slice(3).map(row));
    older.append(element('summary', '', '以前の' + title + '（' + (entries.length - 3) + '件）'), rest);
    panel.append(older);
  }
  return panel;
}

export function drawBoard(root, board) {
  const focusedHistory = document.activeElement?.closest('.board-older')?.id;
  root.dataset.phase = board.phase;
  const lobby = board.phase === 'lobby';
  const heading = element('div', 'board-heading');
  const title = element('div', 'board-title');
  title.append(element('p', 'board-day', '月待ち村' + (board.day ? '　／　' + board.day + '日目' : '')),
    element('h1', '', board.title));
  const current = board.players.find(p => p.id === board.speaker);
  if (current) {
    const turn = element('div', 'board-speaking');
    turn.append(element('strong', '', 'いま話す人　' + current.name));
    if (board.nextSpeaker !== undefined) {
      const next = board.players.find(p => p.id === board.nextSpeaker);
      turn.append(element('span', '', next ? '次に話す人　' + next.name : 'このあと　' + (board.phase === 'defense' ? '決選投票' : '自由討論')));
    }
    title.append(turn);
  }
  heading.append(title);
  if (board.deadline) {
    const timer = element('div', 'board-timer');
    timer.append(element('span', '', '残り時間'), element('strong', 'board-clock', remainingTime(board.deadline)));
    heading.append(timer);
  }
  const tally = board.players.filter(p => p.alive).length;
  const roster = element('section', 'board-roster');
  const caption = element('div', 'board-caption');
  caption.append(element('h2', '', '参加者'), element('span', '', lobby ? board.players.length + '人' + (board.capacity ? ' ／ 定員 ' + board.capacity + '人' : '') : '生存 ' + tally + '人 ／ 全' + board.players.length + '人'));
  const seats = element('ul', 'board-seats');
  for (const p of board.players) {
    const seat = element('li', 'board-seat');
    seat.dataset.status = !p.alive ? 'out' : p.id === board.speaker ? 'speaker' : 'in';
    seat.append(element('span', 'board-seat-id', String(p.id).padStart(2, '0')), element('b', 'board-name', p.name));
    const status = [!p.alive ? '脱落' : p.id === board.speaker ? '発言の番' : '', p.claim ? 'CO：' + p.claim : ''].filter(Boolean);
    if (status.length) seat.append(element('small', 'board-seat-status', status.join(' ／ ')));
    seats.append(seat);
  }
  roster.append(caption, seats);
  const parts = [heading];
  if (board.result) parts.push(element('p', 'board-result', board.result));
  if (!lobby && board.news?.length) {
    parts.push(historyPanel(root, 'older-news', '村の進行', '', board.news, villageNewsRow));
  }
  if (!lobby && board.claims && board.reports) {
    const history = element('section', 'board-history');
    history.append(element('h2', '', 'COと結果報告（自己申告）'));
    const columns = element('div', 'board-history-columns');
    columns.append(
      historyPanel(root, 'older-claims', 'COの履歴', 'まだ役職の宣言はありません。', board.claims, claimRow),
      historyPanel(root, 'older-reports', '占い・霊能の報告', 'まだ結果報告はありません。', board.reports, reportRow)
    );
    history.append(columns);
    parts.push(history);
  }
  if (board.lastVote) {
    const vote = element('details', 'board-vote');
    vote.open = !!root.querySelector('.board-vote[open]');
    vote.append(element('summary', '', board.lastVote));
    const list = element('ul', 'board-ballots');
    for (const ballot of board.ballots) list.append(element('li', '', ballot.voter + ' → ' + ballot.target + (ballot.voided ? '（無効）' : '')));
    vote.append(list);
    parts.push(vote);
  }
  parts.push(roster);
  const deck = element('div', 'board-deck');
  deck.append(element('b', '', lobby ? '予定の配役' : '開始配役'));
  if (!board.lineup.length) deck.append(element('span', '', '全役職 0人'));
  for (const role of board.lineup) deck.append(element('span', '', role));
  parts.push(deck);
  root.replaceChildren(...parts);
  if (focusedHistory) root.querySelector('#' + focusedHistory + ' summary')?.focus({preventScroll:true});
}
