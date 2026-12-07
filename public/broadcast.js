import {drawBoard, remainingTime} from './board.js';
import {resetDeclarations} from './declarations.js';

const board = document.getElementById('broadcastBoard');
const waiting = document.getElementById('broadcastWaiting');
const id = location.hash.slice(1);
let deadline = 0;
if (/^[0-9a-f-]{36}$/.test(id) && 'BroadcastChannel' in window) {
  const channel = new BroadcastChannel('tsukimachi-board-' + id);
  let lastUpdate = 0, lastSnapshot = '';
  function clearBoard() {
    resetDeclarations(board);
    lastSnapshot = ''; deadline = 0;
    board.hidden = true; waiting.hidden = false;
    board.replaceChildren();
    waiting.textContent = '参加画面との接続を待っています。';
  }
  channel.onmessage = ({data}) => {
    if (data?.type !== 'board') return;
    const snapshot = data.board;
    lastUpdate = Date.now();
    if (!snapshot) { clearBoard(); return; }
    const key = JSON.stringify(snapshot);
    if (key === lastSnapshot) return;
    lastSnapshot = key;
    deadline = snapshot.deadline;
    board.hidden = false; waiting.hidden = true;
    drawBoard(board, snapshot);
  };
  const request = () => channel.postMessage({type: 'ready'});
  addEventListener('pageshow', request);
  request();
  setInterval(() => {
    if (!board.hidden && Date.now() - lastUpdate > 90_000) clearBoard();
    request();
  }, 15_000);
  setInterval(() => {
    const clock = board.querySelector('.board-clock');
    if (clock) clock.textContent = remainingTime(deadline);
  }, 500);
}
