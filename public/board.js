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

// This is the entire payload sent to the capture window. Never forward a seat's view.
export function publicBoard(state) {
  const {phase, players} = state;
  const lastVote = state.votes?.at(-1);
  return {
    phase, title: phase === 'vote' && state.runoff ? '決選投票' : phases[phase],
    day: state.day, deadline: state.deadline,
    speaker: ['appeal', 'defense'].includes(phase) ? state.appealQueue[0] : null,
    result: phase === 'ended' ? (state.winner === '全滅' ? '村は全滅しました' : state.winner + 'の勝利') : '',
    lastVote: lastVote ? lastVote.day + '日目・' + (lastVote.runoff ? '決選' : '開票') + '　' + lastVote.result : '',
    ballots: (lastVote?.rows || []).map(({voter, target, voided}) => ({
      voter: players.find(p => p.id === voter)?.name,
      target: target === null ? '投票なし' : players.find(p => p.id === target)?.name,
      voided: !!voided,
    })),
    players: players.map(p => {
      const claim = p.claims.at(-1)?.role;
      return {id: p.id, name: p.name, alive: p.alive, claim: claim ? roles[claim][0] : ''};
    }),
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

export function drawBoard(root, board) {
  root.dataset.phase = board.phase;
  const lobby = board.phase === 'lobby';
  const heading = element('div', 'board-heading');
  const title = element('div', 'board-title');
  title.append(element('p', 'board-day', '月待ち村' + (board.day ? '　／　' + board.day + '日目' : '')),
    element('h1', '', board.title));
  heading.append(title);
  if (board.deadline) {
    const timer = element('div', 'board-timer');
    timer.append(element('span', '', '残り時間'), element('strong', 'board-clock', remainingTime(board.deadline)));
    heading.append(timer);
  }
  const tally = board.players.filter(p => p.alive).length;
  const roster = element('section', 'board-roster');
  const caption = element('div', 'board-caption');
  caption.append(element('h2', '', '参加者'), element('span', '', lobby ? board.players.length + '人' : '生存 ' + tally + '人 ／ 全' + board.players.length + '人'));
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
  parts.push(roster);
  if (board.lastVote) {
    const vote = element('details', 'board-vote');
    vote.open = !!root.querySelector('.board-vote[open]');
    vote.append(element('summary', '', board.lastVote));
    const list = element('ul', 'board-ballots');
    for (const ballot of board.ballots) list.append(element('li', '', ballot.voter + ' → ' + ballot.target + (ballot.voided ? '（無効）' : '')));
    vote.append(list);
    parts.push(vote);
  }
  const deck = element('div', 'board-deck');
  deck.append(element('b', '', '開始配役'));
  for (const role of board.lineup) deck.append(element('span', '', role));
  parts.push(deck);
  root.replaceChildren(...parts);
}
