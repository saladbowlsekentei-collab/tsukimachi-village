import {roles} from './rules.js';

const periods = {night:'夜', dawn:'夜明け', vote:'投票', runoff:'決選投票', judgment:'結果待ち', day:'昼', appeal:'朝のアピール', defense:'弁明'};

export function readingTime(moment) {
  if (moment?.day == null) return '日付不明';
  if (moment.day === 0) return '初夜';
  return [moment.day+'日目', periods[moment.phase]].filter(Boolean).join('・');
}

// The seat's view already masks hidden roles and includes only information known to that seat.
export function otherRoleNotes(state) {
  const results = new Set((state.readings || []).map((text,i)=>state.readingTitles?.[i]+'　'+text));
  return [...(state.companions || []),
    ...state.players.filter(p=>p.id !== state.me && p.role).map(p=>p.name+' ― '+roles[p.role][0]),
    ...(state.notes || []).filter(line=>!results.has(line)).reverse()];
}

// Only compare consecutive views of this seat. The notes counter belongs to this player,
// so identical readings still arrive individually when the bounded history rolls over.
export function privateRoleNotices(previous, state) {
  if (!previous || previous.code !== state.code || previous.round !== state.round ||
      previous.me !== state.me || state.phase === 'lobby') return [];
  const notes = state.notes || [], before = previous.notes || [];
  const count = (state.noteSerial ?? notes.length) - (previous.noteSerial ?? before.length);
  const readings = new Map((state.readings || []).map((text,i) => {
    const title = state.readingTitles?.[i] || '役職の結果';
    return [title+'　'+text,{title,text,day:state.readingMoments?.[i]?.day ?? state.day}];
  }));
  const notices = notes.slice(Math.max(0,notes.length-Math.max(0,count))).map(text =>
    readings.get(text) || {title:'役職のお知らせ',text});
  const me = state.players.find(p=>p.id===state.me);
  const beforeMe = previous.players.find(p=>p.id===state.me);
  if (beforeMe && me && beforeMe.alive !== me.alive) {
    notices.push({title:'あなたの席',text:me.alive?'あなたは復活しました。':
      me.lossKind==='departed'?'仕事を終えて退去しました。':'あなたは脱落しました。'});
  }
  for (const text of state.companions || []) {
    if (!previous.companions?.includes(text) || state.day !== previous.day && text.startsWith('今日のお題：')) {
      notices.push({title:'役職のお知らせ',text});
    }
  }
  if (state.phase !== 'ended') {
    for (const p of state.players) {
      if (!p.role || p.id === state.me || previous.players.find(o=>o.id===p.id)?.role === p.role) continue;
      notices.push({title:'あなたが知っている役職',text:p.name+' ― '+roles[p.role][0]});
    }
  } else if (previous.phase !== 'ended') {
    if (typeof me?.won === 'boolean') notices.push({title:'あなたの勝敗',text:me.won?'あなたは勝利しました。':'あなたは敗北しました。',day:state.news.at(-1)?.day ?? state.day});
  }
  return notices.map(notice=>({...notice,kind:'private'}));
}

export function drawResultSummary(button, state) {
  const readings = state?.readings || [];
  const preview = button.querySelector('.role-preview'), link = button.querySelector('.role-detail-label');
  const note = state?.notes?.at(-1), lastReading = readings.at(-1);
  const latest = note && note !== state?.readingTitles?.at(-1)+'　'+lastReading ? note :
    lastReading || state?.companions?.[0];
  preview.hidden = !latest;
  preview.textContent = latest || '';
  link.textContent = readings.length ? '結果 '+readings.length+'件' : '詳細';
}

export function drawResultHistory(section, state) {
  const rows = (state?.readings || []).map((text,i)=>[
    readingTime(state.readingMoments?.[i]), state.readingTitles?.[i] || '役職の結果', text
  ]).reverse();
  section.hidden = !rows.length;
  const key = JSON.stringify(rows);
  if (section.dataset.results === key) return;
  section.dataset.results = key;
  const doc = section.ownerDocument;
  const heading = doc.createElement('h3');
  heading.textContent = '自分だけの結果';
  const list = doc.createElement('ol');
  for (const [when,title,text] of rows) {
    const row = doc.createElement('li'), label = doc.createElement('small'), line = doc.createElement('p');
    label.textContent = when+'　'+title;
    line.textContent = text;
    row.append(label,line); list.append(row);
  }
  section.replaceChildren(...(rows.length ? [heading,list] : []));
}
