import {reportMoment, reportTitles} from './rules.js';

const displays = new WeakMap();
export const publicNoticeTitles = {roleEvent:'役職の発動', secondaryLoss:'脱落のお知らせ', lottery:'決選投票の抽選', morning:'朝のお知らせ', left:'村からの退出', ended:'決着'};
const marks = {
  private:'M6 10h12v11H6z M8 10V7a4 4 0 0 1 8 0v3',
  bell:'M4 17h16l-2-3V9a6 6 0 0 0-12 0v5z M10 20a2 2 0 0 0 4 0',
  claim:'M6 21V4m0 1c4-3 7 3 13 0v9c-6 3-9-3-13 0',
  seer:'M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  medium:'M18.8 15.6A8.3 8.3 0 0 1 8.4 5.2a8.2 8.2 0 1 0 10.4 10.4ZM18 2v5m-2.5-2.5h5',
};

function declarationCard(doc, event) {
  const {from,role,kind,target,result,resultDay} = event.declaration || {};
  const report = event.kind === 'report';
  const card = doc.createElement('article');
  card.className = 'declaration-card';
  card.dataset.type = event.declaration ? (report ? kind : 'claim') : event.kind;
  const svg = doc.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  const path = doc.createElementNS(svg.namespaceURI,'path');
  path.setAttribute('d',marks[card.dataset.type] || marks.bell);
  svg.append(path);
  const copy = doc.createElement('div');
  const date = doc.createElement('small');
  if (!event.declaration) {
    const privateNotice = event.kind === 'private' || event.kind === 'action';
    date.textContent = (event.day ? event.day+'日目' : '初夜')+'　·　'+(privateNotice?'自分だけ':'村全体');
    const title = doc.createElement('p');
    title.textContent = event.title || publicNoticeTitles[event.kind];
    copy.append(date,title);
    for (const text of event.lines || [event.text]) {
      const line = doc.createElement('div');
      line.textContent = text;
      copy.append(line);
    }
    if (event.open) {
      const button = doc.createElement('button');
      button.type = 'button';
      button.textContent = '行動を選ぶ';
      button.onclick = event.open;
      copy.append(button);
    }
    card.append(svg,copy);
    return card;
  }
  const when = report && resultDay!=null ? reportMoment(kind,resultDay)+(kind==='seer'?'の占い':'の霊能') : event.day+'日目';
  date.textContent = when+'　·　本人の申告';
  const title = doc.createElement('p');
  title.textContent = from+(report?'が'+reportTitles[kind]+'を報告':role?'がカミングアウト':'がCOを撤回');
  copy.append(date,title);
  if (report || role) {
    const line = doc.createElement('strong');
    if (report) {
      const verdict = doc.createElement('b');
      verdict.className = 'declaration-verdict';
      verdict.dataset.result = result;
      verdict.textContent = result === 'black' ? '黒' : '白';
      line.append(target+' → ',verdict);
    } else line.textContent = role+' CO';
    copy.append(line);
  }
  card.append(svg,copy);
  return card;
}

// A modal makes the rest of the document inert, including notifications attached to the body.
export function mountNotification(layer) {
  const doc = layer.ownerDocument;
  if (typeof layer.showPopover === 'function') layer.setAttribute('popover','manual');
  const place = () => {
    const dialog = doc.activeElement?.closest('dialog[open]') || [...doc.querySelectorAll('dialog[open]')].at(-1);
    const parent = dialog || doc.body;
    if (parent !== layer.parentNode) parent.append(layer);
    if (layer.hasAttribute('popover') && !layer.matches(':popover-open')) layer.showPopover();
  };
  place();
  const observer = new MutationObserver(place);
  observer.observe(doc.body,{subtree:true,attributes:true,attributeFilter:['open']});
  return observer;
}

export function resetDeclarations(root) {
  const display = displays.get(root);
  if (!display) return;
  for (const timer of display.timers) clearTimeout(timer);
  display.observer?.disconnect();
  display.layer?.remove();
  displays.delete(root);
}

function showNotices(root, display) {
  const doc = root.ownerDocument;
  if (!display.layer) {
    const layer = doc.createElement('div');
    layer.className = 'declaration-layer';
    layer.setAttribute('role','log');
    layer.setAttribute('aria-label','ゲームのお知らせ');
    layer.setAttribute('aria-live','polite');
    display.layer = layer;
    display.observer = mountNotification(layer);
  }
  const layer = display.layer;
  // Give each new card a full display interval, including the third and later cards in a burst.
  while (display.queue.length && display.timers.size < 2) {
    const event = display.queue.shift(), card = declarationCard(doc,event);
    if (display.actionCard) display.actionCard.after(card);
    else layer.prepend(card);
    const timer = setTimeout(() => {
      display.timers.delete(timer);
      card.remove();
      showNotices(root,display);
    }, 4400);
    display.timers.add(timer);
  }
  if (display.action && !display.actionCard) {
    const action = display.action;
    display.actionCard = declarationCard(doc,{...action,open() {
      action.open();
      display.action = null;
      display.actionCard?.remove();
      display.actionCard = null;
      showNotices(root,display);
    }});
    layer.prepend(display.actionCard);
  }
  if (!layer.childElementCount) {
    display.observer.disconnect();
    layer.remove();
    display.layer = null;
  }
}

// Combine simultaneous lines with the same heading, keeping long batches readable on a phone.
function enqueue(display, events) {
  let group;
  for (const event of events) {
    if (event.declaration) {
      group = null;
      display.queue.push(event);
    } else if (group && group.kind === event.kind && group.title === event.title &&
        group.day === event.day && group.lines.length < 3) {
      group.lines.push(event.text);
    } else {
      group = {...event,lines:[event.text]};
      display.queue.push(group);
    }
  }
}

// board is always the public projection. Only the participant supplies personal events or an action.
export function updateDeclarations(root, board, chime, personal = [], action = null) {
  if (!board || board.phase === 'lobby') {
    resetDeclarations(root);
    if (!board) return;
  }
  const events = (board.news || []).filter(e=>Number.isInteger(e.seq) &&
    (e.declaration || Object.hasOwn(publicNoticeTitles,e.kind)));
  const latest = events[0]?.seq ?? 0;
  let display = displays.get(root);
  if (!display || display.round !== board.round) {
    resetDeclarations(root);
    display = {round:board.round,seq:latest,timers:new Set(),queue:[],action:null};
    displays.set(root,display);
  }
  const incoming = events.filter(e=>e.seq>display.seq).reverse();
  display.seq = Math.max(display.seq,latest);
  enqueue(display,[...incoming,...personal.map(e=>({day:board.day,...e}))]);
  if (action?.key !== display.actionKey) {
    display.actionCard?.remove();
    display.actionCard = null;
    display.action = action;
    display.actionKey = action?.key;
  }
  if (display.queue.length || display.action || display.layer) showNotices(root,display);
  if (incoming.some(e=>e.declaration)) chime?.();
}
