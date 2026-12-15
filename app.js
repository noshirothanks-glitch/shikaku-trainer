'use strict';
/* DX資格トレーナー — 忘却曲線(FSRS)にもとづく復習アプリ。データはこの端末内だけに保存する。 */

const APP_VERSION = '1.5.0';
const LS_KEY = 'shikaku-trainer-v1';
const DAY = 86400000;
const ROLLOVER_H = 4; // 朝4時で日付を切り替える
const AUDIO_CACHE = 'audio-v2';

/* ========== FSRS(v4.5 既定パラメータ) ========== */
const W = [0.4872, 1.4003, 3.7145, 13.8206, 5.1618, 1.2298, 0.8975, 0.031, 1.6474, 0.1367, 1.0461, 2.1072, 0.0793, 0.3246, 1.587, 0.2272, 2.8755];
const DECAY = -0.5, FACTOR = 19 / 81;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const retrievability = (t, s) => Math.pow(1 + FACTOR * t / s, DECAY);
const intervalFor = (s, r) => s / FACTOR * (Math.pow(r, 1 / DECAY) - 1);
const initD = g => clamp(W[4] - (g - 3) * W[5], 1, 10);
const nextD = (d, g) => clamp(W[7] * initD(3) + (1 - W[7]) * (d - W[6] * (g - 3)), 1, 10);
const recallS = (d, s, r, g) => s * (1 + Math.exp(W[8]) * (11 - d) * Math.pow(s, -W[9]) *
  (Math.exp(W[10] * (1 - r)) - 1) * (g === 2 ? W[15] : 1) * (g === 4 ? W[16] : 1));
const forgetS = (d, s, r) => Math.min(s, W[11] * Math.pow(d, -W[12]) * (Math.pow(s + 1, W[13]) - 1) * Math.exp(W[14] * (1 - r)));

function schedule(st, g, now) {
  const n = Object.assign({ reps: 0, lapses: 0, a: 0, c: 0 }, st || {});
  if (!st || !st.s) {
    n.s = W[g - 1]; n.d = initD(g);
  } else {
    const t = Math.max(0, (now - st.last) / DAY);
    const r = retrievability(t, st.s);
    n.d = nextD(st.d, g);
    n.s = g === 1 ? forgetS(st.d, st.s, r) : recallS(st.d, st.s, r, g);
    if (g === 1) n.lapses += 1;
  }
  n.s = Math.max(0.1, n.s);
  n.reps += 1; n.last = now;
  if (g === 1) {
    n.due = now + 10 * 60 * 1000; // 10分後に再登場
    n.ivl = 0;
  } else {
    let ivl = clamp(Math.round(intervalFor(n.s, S.settings.retention)), 1, 365);
    // 試験日より後に飛ばさない(残り日数の6割を上限にして、試験前に必ずもう一度出す)
    const left = daysUntil(S.settings.examDate);
    if (left != null && left > 2) ivl = Math.min(ivl, Math.max(1, Math.round(left * 0.6)));
    n.ivl = ivl;
    n.due = dayStart(now) + ivl * DAY;
  }
  return n;
}
function previewIvl(st, g) {
  const n = schedule(st, g, Date.now());
  return g === 1 ? '10分' : fmtDays(n.ivl);
}
function fmtDays(d) {
  if (d < 1) return '今日';
  if (d < 30) return d + '日';
  if (d < 365) return (Math.round(d / 3) / 10) + 'か月';
  return '1年';
}

/* ========== 日付 ========== */
function dayStart(ts) { const d = new Date(ts - ROLLOVER_H * 3600e3); d.setHours(0, 0, 0, 0); return d.getTime() + ROLLOVER_H * 3600e3; }
function dayKey(ts) { const d = new Date(dayStart(ts)); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
const today = () => dayKey(Date.now());
const endOfDay = () => dayStart(Date.now()) + DAY;
function daysUntil(dateStr) {
  if (!dateStr) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  const t = new Date(y, m - 1, d).getTime();
  const n = new Date(); n.setHours(0, 0, 0, 0);
  return Math.round((t - n.getTime()) / DAY);
}

/* ========== 状態 ========== */
const DEFAULTS = {
  settings: { examName: '基本情報技術者試験', examDate: '2027-03-20', newPerDay: 15, retention: 0.9,
    rate: 1.0, pause: 3, voiceURI: '', includeMcqAudio: true, autoPace: true },
  cards: {}, custom: [], log: {}, diag: null, plan: null, unitDone: {}, urev: {}, created: Date.now(),
};
let S = load();
function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_KEY));
    if (raw) return Object.assign({}, DEFAULTS, raw, { settings: Object.assign({}, DEFAULTS.settings, raw.settings) });
  } catch (e) { console.warn(e); }
  return JSON.parse(JSON.stringify(DEFAULTS));
}
function save() {
  try { localStorage.setItem(LS_KEY, JSON.stringify(S)); }
  catch (e) { toast('保存に失敗しました。設定からバックアップを取ってください'); }
}
const CATS = (window.SEED_CATS || []).slice();
function allCards() { return (window.SEED_CARDS || []).concat(S.custom || []); }
let CARD_MAP = null;
function cardMap() { if (!CARD_MAP) { CARD_MAP = {}; allCards().forEach(c => CARD_MAP[c.id] = c); } return CARD_MAP; }
function catsInUse() { const set = new Set(allCards().map(c => c.cat)); return CATS.filter(c => set.has(c)).concat([...set].filter(c => !CATS.includes(c))); }
function logToday() { const k = today(); S.log[k] = S.log[k] || { n: 0, c: 0, new: 0, ms: 0 }; return S.log[k]; }

/* ========== ユーティリティ ========== */
const $ = sel => document.querySelector(sel);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
let toastTimer;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidden = true, 2600); }
function hashId(prefix, text) { let h = 2166136261; for (const ch of text) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); } return prefix + (h >>> 0).toString(36); }

/* ========== 集計 ========== */
function dueCards(cat) {
  const eod = endOfDay(), m = cardMap();
  return Object.entries(S.cards).filter(([id, st]) => m[id] && st.due && st.due < eod && (!cat || m[id].cat === cat))
    .sort((a, b) => a[1].due - b[1].due).map(([id]) => id);
}
function newCards(cat) {
  const byCat = {};
  allCards().forEach(c => { if (!S.cards[c.id] && (!cat || c.cat === cat)) (byCat[c.cat] = byCat[c.cat] || []).push(c.id); });
  // スケジュールで始まっている分野を順番に回して出し、まだ先の分野は計画の順に後ろへ並べる
  const po = typeof planCatOrder === 'function' && !cat ? planCatOrder() : { started: catsInUse(), later: [] };
  const rest = Object.keys(byCat).filter(c => !po.started.includes(c) && !po.later.includes(c));
  const rr = cats => { const order = cats.filter(c => byCat[c]); const o = []; let left = true;
    for (let i = 0; left; i++) { left = false; for (const c of order) { if (byCat[c][i]) { o.push(byCat[c][i]); left = true; } } } return o; };
  return rr(po.started).concat(...po.later.filter(c => byCat[c]).map(c => byCat[c]), rr(rest));
}
function newLeftToday() { return Math.max(0, newPerDayToday() - (S.log[today()] ? S.log[today()].new : 0)); }
function streak() {
  let n = 0; let t = Date.now();
  if (!(S.log[dayKey(t)] && S.log[dayKey(t)].n)) t -= DAY; // 今日まだなら昨日から数える
  while (S.log[dayKey(t)] && S.log[dayKey(t)].n) { n++; t -= DAY; }
  return n;
}
function catStats() {
  const m = cardMap(), now = Date.now(), res = {};
  catsInUse().forEach(c => res[c] = { total: 0, seen: 0, a: 0, c: 0, rSum: 0, mature: 0 });
  allCards().forEach(c => {
    const r = res[c.cat]; r.total++;
    const st = S.cards[c.id]; if (!st) return;
    r.seen++; r.a += st.a || 0; r.c += st.c || 0;
    r.rSum += st.s ? retrievability(Math.max(0, (now - st.last) / DAY), st.s) : 0;
    if (st.ivl >= 21) r.mature++;
  });
  return res;
}

/* ========== 画面切替 ========== */
let tab = 'home';
document.getElementById('tabs').addEventListener('click', e => {
  const b = e.target.closest('button[data-tab]'); if (!b) return;
  if (session && !session.done && b.dataset.tab !== 'study' && !confirm('学習を中断しますか？（ここまでの記録は保存されています）')) return;
  if (b.dataset.tab !== 'audio') stopSpeech();
  go(b.dataset.tab);
});
function go(t) {
  tab = t;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === (t === 'book' ? 'study' : t === 'schedule' ? 'home' : t)));
  if (t !== 'study') session = null;
  if (t !== 'book') bookCat = null;
  render();
  window.scrollTo(0, 0);
}
function render() {
  updateBadge();
  const v = $('#view');
  if (tab === 'home') v.innerHTML = viewHome();
  else if (tab === 'guide') v.innerHTML = viewGuide();
  else if (tab === 'schedule') v.innerHTML = viewSchedule();
  else if (tab === 'book') v.innerHTML = bookCat ? viewBook(bookCat) : viewBookList();
  else if (tab === 'study') v.innerHTML = session ? viewSession() : viewStudyMenu();
  else if (tab === 'audio') v.innerHTML = viewAudio();
  else if (tab === 'stats') v.innerHTML = viewStats();
  else if (tab === 'settings') v.innerHTML = viewSettings();
  afterRender();
}
function updateBadge() {
  const d = daysUntil(S.settings.examDate);
  $('#examBadge').innerHTML = `${esc(S.settings.examName)}<br>${d == null ? '' : d >= 0 ? `試験まで <b>${d}</b> 日` : '試験日を設定してください'}`;
}

/* ========== ホーム ========== */
function phaseInfo() {
  const p = buildPlan();
  if (!p) return { name: '計画を立てる', tip: '設定で試験日を決めると、試験までのスケジュールと時期に合わせた学習のコツを表示します。' };
  const t = todayN(), ph = phaseOf(p, t);
  if (ph === 'study') {
    const cur = p.units.find(u => !u.skip && u.s <= t && t < u.e);
    const dr = dueUnitReviews(p, t);
    return { name: '単元学習', tip: `${dr.length ? `今日は単元復習が${dr.length}つ（${dr.map(r => r.cat).join('・')}）あります。` : ''}今の単元は「${cur ? cur.cat : '—'}」。夜にテキストか📚要点まとめで読み、その分野のカードで確かめましょう。${t >= p.B.s ? '科目Bは毎日1問、手でトレースを。' : ''}全単元を${md(p.studyEnd - 1)}までに終えるのが目標です。` };
  }
  if (ph === 'review') return { name: '総仕上げ', tip: '年度別の過去問を通しで解き、間違えた分野の要点を読み直します。「苦手を克服」と科目B（毎日2問）を中心に。' };
  if (ph === 'final') return { name: '過去問のみ', tip: '新しい単元・新しいカードは扱いません。過去問を解き、間違えたものだけ見直します。復習カードは通勤の音声で。' };
  if (ph === 'exam') return { name: '試験当日', tip: '新しいことはやらず、苦手カードを軽く見直すだけにしましょう。' };
  return { name: '試験後', tip: '試験おつかれさまでした。次の目標と試験日を設定すると、新しい計画を作ります。' };
}
function viewHome() {
  const due = dueCards().length, nw = Math.min(newLeftToday(), newCards().length);
  const lt = S.log[today()] || { n: 0, c: 0 };
  const total = allCards().length, seen = Object.keys(S.cards).filter(id => cardMap()[id]).length;
  const mature = Object.values(S.cards).filter(s => s.ivl >= 21).length;
  const ph = phaseInfo();
  const days = []; for (let i = 6; i >= 0; i--) { const k = dayKey(Date.now() - i * DAY); days.push({ k, n: (S.log[k] || {}).n || 0 }); }
  const maxN = Math.max(10, ...days.map(d => d.n));
  const wd = ['日', '月', '火', '水', '木', '金', '土'];
  return `
  ${!S.guideSeen ? `<div class="card" style="border-color:var(--pri)"><div class="spread"><div><h3>📖 はじめての方へ</h3><div class="muted small">アプリの使い方と、1日の勉強の進め方（5分で読めます）</div></div>
    <button class="btn sm pri" data-act="guide">読む</button></div></div>` : ''}
  ${!S.diag ? `<div class="card banner"><h3>まずは実力診断（24問・約15分）</h3>
    <div class="muted" style="color:inherit">分野ごとの得意・不得意を測ります。正答率が5割に届かない分野は、ITパスポートのレベルから補強するよう案内します。</div>
    <div style="margin-top:10px"><button class="btn pri block" data-act="diag">診断を始める</button></div></div>` : ''}
  <div class="card">
    <div class="spread"><h3>今日の学習</h3><span class="pill">${esc(ph.name)}</span></div>
    <div class="row" style="gap:18px;margin:6px 0 12px">
      <div><div class="big-num">${due}</div><div class="muted">復習（期限が来たもの）</div></div>
      <div><div class="big-num">${nw}</div><div class="muted">新しいカード</div></div>
    </div>
    <button class="btn pri block" data-act="daily" ${due + nw === 0 ? 'disabled' : ''}>${due + nw === 0 ? '今日の分は完了です 🎉' : '今日の学習を始める'}</button>
    <div class="muted small" style="margin-top:8px">${esc(ph.tip)}</div>
  </div>
  ${unitReviewCard()}
  ${scheduleCard()}
  <div class="card">
    <h3>1日の流れ</h3>
    <div class="plan-step"><div class="t">朝の通勤</div><div class="b"><b>音声で復習（20〜30分）</b><div class="muted">問題を聞いて3秒で答えを思い出す。思い出す練習が記憶を強くします。</div>
      <button class="btn sm" data-act="go-audio" style="margin-top:6px">🎧 音声を開く</button></div></div>
    <div class="plan-step"><div class="t">昼休み</div><div class="b"><b>4択を10問</b><div class="muted">期限が来た問題を優先して出題します。</div>
      <button class="btn sm" data-act="quick" style="margin-top:6px">⚡ 10問だけ解く</button></div></div>
    <div class="plan-step"><div class="t">夜</div><div class="b"><b>今日の学習（45〜60分）</b><div class="muted">テキストか📚要点まとめで新しい範囲を読む（30分）→ このアプリで復習と新しいカード（20分）→ 間違いの見直し（10分）。</div>
      <button class="btn sm" data-act="book-list" style="margin-top:6px">📚 要点まとめを開く</button></div></div>
    <div class="plan-step"><div class="t">帰りの通勤</div><div class="b"><b>今日覚えたカードを聞く</b><div class="muted">音声の「読み上げ」で「最近覚えたカード」を選びます。</div></div></div>
  </div>
  <div class="kpis">
    <div class="kpi"><b>${streak()}</b><span>連続日数</span></div>
    <div class="kpi"><b>${seen}<small class="muted">/${total}</small></b><span>学習済み</span></div>
    <div class="kpi"><b>${mature}</b><span>定着（間隔21日以上）</span></div>
  </div>
  <div class="card" style="margin-top:12px">
    <div class="spread"><h3>直近7日間の回答数</h3><span class="muted">今日 ${lt.n}問（正解率 ${lt.n ? Math.round(lt.c / lt.n * 100) : 0}%）</span></div>
    <div class="bars">${days.map(d => `<div style="height:${Math.round(d.n / maxN * 100)}%" title="${d.n}"></div>`).join('')}</div>
    <div class="bars-l">${days.map(d => `<span>${wd[new Date(d.k).getDay()]}</span>`).join('')}</div>
  </div>`;
}

/* ========== 学習メニュー ========== */
let selCat = null;
function viewStudyMenu() {
  const cats = catsInUse();
  const weakN = weakCards().length;
  return `
  <button class="card book-entry" data-act="book-list"><span class="ic">📚</span><span><b>要点まとめ（教科書）</b><br><span class="muted small">図解で分野ごとの要点を読む・${(window.TEXTBOOK || []).filter(c => (S.read || {})[c.cat]).length}/${(window.TEXTBOOK || []).length}分野 読了</span></span><span class="muted">›</span></button>
  <h2>学習モード</h2>
  <div class="mode-grid">
    <button class="mode" data-act="daily"><b>📅 今日の学習</b><span>復習 ${dueCards().length}・新しいカード ${Math.min(newLeftToday(), newCards().length)}</span></button>
    ${(() => { const p = buildPlan(), d = p ? dueUnitReviews(p, todayN()) : [];
      return `<button class="mode" data-act="urev-next" ${d.length ? '' : 'disabled'}><b>🔁 単元復習</b><span>${d.length ? '今日 ' + d.map(r => esc(r.cat)).join('・') : '今日はなし'}</span></button>`; })()}
    <button class="mode" data-act="quick"><b>⚡ 10問だけ</b><span>昼休み用の4択</span></button>
    <button class="mode" data-act="mock"><b>📝 模試（30問）</b><span>全分野からランダム</span></button>
    <button class="mode" data-act="weak" ${weakN ? '' : 'disabled'}><b>💪 苦手を克服</b><span>${weakN ? weakN + '枚' : 'まだありません'}</span></button>
    <button class="mode" data-act="kamokuB"><b>🧮 科目B特訓</b><span>疑似言語の読み取り</span></button>
    <button class="mode" data-act="diag"><b>🔍 実力診断</b><span>${S.diag ? '前回 ' + S.diag.score + '%・再診断' : '24問'}</span></button>
  </div>
  <h2>分野を選んで学習</h2>
  <div class="card">
    <div class="chips">${cats.map(c => `<button class="chip ${selCat === c ? 'on' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}</div>
    ${selCat ? (() => {
      const d = dueCards(selCat).length, n = newCards(selCat).length;
      return `<div class="muted" style="margin:10px 0">「${esc(selCat)}」復習 ${d}・未学習 ${n}</div>
      <div class="row"><button class="btn pri" style="flex:1" data-act="cat">この分野を学習する</button>${bookFor(selCat) ? `<button class="btn" data-book="${esc(selCat)}">📚 要点</button>` : ''}</div>`;
    })() : '<div class="muted" style="margin-top:8px">分野をタップしてください。期限が来た復習と、未学習のカードを出します。</div>'}
  </div>`;
}
function weakCards() {
  const m = cardMap();
  return Object.entries(S.cards).filter(([id, st]) => m[id] && st.a >= 1 && ((st.lapses || 0) >= 1 || st.c / st.a < 0.6))
    .sort((a, b) => (a[1].c / a[1].a) - (b[1].c / b[1].a)).map(([id]) => id);
}

/* ========== セッション ========== */
let session = null;
function startSession(kind) {
  let ids = [], title = '';
  const m = cardMap();
  if (kind === 'daily' || kind === 'cat') {
    const cat = kind === 'cat' ? selCat : null;
    const due = dueCards(cat).slice(0, 200);
    const nw = newCards(cat).slice(0, kind === 'cat' ? 20 : newLeftToday());
    // 復習2枚ごとに新しいカード1枚を混ぜる
    let i = 0, j = 0;
    while (i < due.length || j < nw.length) {
      if (i < due.length) ids.push(due[i++]);
      if (i < due.length) ids.push(due[i++]);
      if (j < nw.length) ids.push(nw[j++]);
    }
    if (kind === 'cat' && !ids.length) ids = shuffle(allCards().filter(c => c.cat === cat).map(c => c.id)).slice(0, 15);
    title = cat ? cat : '今日の学習';
  } else if (kind === 'unitrev') {
    // 単元復習：その単元で学習済みのカードのうち、記憶が弱っているものから出す
    const now = Date.now();
    const rs = allCards().filter(c => c.cat === selCat && S.cards[c.id]).map(c => {
      const st = S.cards[c.id]; return [c.id, st.s ? retrievability(Math.max(0, (now - st.last) / DAY), st.s) : 0];
    }).sort((a, b) => a[1] - b[1]);
    ids = shuffle(rs.slice(0, UREV_N).map(x => x[0])); title = `${selCat}・単元復習`;
  } else if (kind === 'quick') {
    const dueM = dueCards().filter(id => m[id].type === 'mcq');
    const rest = shuffle(allCards().filter(c => c.type === 'mcq' && !dueM.includes(c.id)).map(c => c.id));
    ids = dueM.concat(rest).slice(0, 10); title = '10問だけ';
  } else if (kind === 'mock') {
    ids = shuffle(allCards().filter(c => c.type === 'mcq').map(c => c.id)).slice(0, 30); title = '模試';
  } else if (kind === 'weak') {
    ids = weakCards().slice(0, 30); title = '苦手を克服';
  } else if (kind === 'kamokuB') {
    ids = shuffle(allCards().filter(c => c.cat === '科目B').map(c => c.id)); title = '科目B特訓';
  } else if (kind === 'diag') {
    const byCat = {};
    shuffle(allCards().filter(c => c.type === 'mcq')).forEach(c => (byCat[c.cat] = byCat[c.cat] || []).push(c.id));
    ids = shuffle(Object.values(byCat).flatMap(a => a.slice(0, 2))); title = '実力診断';
  }
  if (!ids.length) { toast('出題できるカードがありません'); return; }
  session = { kind, cat: selCat, title, queue: ids, idx: 0, results: [], requeued: {}, t0: Date.now(), shown: Date.now(), revealed: false, picked: null, order: null };
  tab = 'study';
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === 'study'));
  prepCurrent(); render(); window.scrollTo(0, 0);
}
function curCard() { return cardMap()[session.queue[session.idx]]; }
function prepCurrent() {
  session.revealed = false; session.picked = null; session.shown = Date.now();
  const c = curCard();
  session.order = c && c.type === 'mcq' ? shuffle([0, 1, 2, 3]) : null;
}
function viewSession() {
  if (session.done) return viewSummary();
  const c = curCard(); const st = S.cards[c.id];
  const n = session.queue.length, pos = session.idx + 1;
  const isNew = !st;
  let body = '';
  if (c.type === 'term') {
    body = `<div class="q-text term">${esc(c.q)}</div>
      ${session.revealed ? `<div class="answer">${esc(c.a)}</div>
        <div class="rate">${[1, 2, 3, 4].map(g => `<button class="r${g}" data-g="${g}">${['もう一度', '難しい', '覚えた', '簡単'][g - 1]}<small>${previewIvl(st, g)}</small></button>`).join('')}</div>`
      : `<button class="btn pri block" data-act="reveal" style="margin-top:8px">答えを見る</button>
         <div class="muted small center" style="margin-top:8px">頭の中で答えを言ってから、タップしましょう</div>`}`;
  } else {
    const picked = session.picked;
    const correct = picked != null && picked === c.ans;
    body = `<div class="q-text">${esc(c.q)}</div>
      ${c.code ? `<pre class="code">${esc(c.code)}</pre>` : ''}
      <div class="choices">${session.order.map((ci, k) => {
        let cls = '';
        if (picked != null) { if (ci === c.ans) cls = 'correct'; else if (ci === picked) cls = 'wrong'; }
        return `<button class="choice ${cls}" data-pick="${ci}" ${picked != null ? 'disabled' : ''}><span class="k">${'アイウエ'[k]}</span><span>${esc(c.choices[ci])}</span></button>`;
      }).join('')}</div>
      ${picked != null ? `<div class="answer"><div class="verdict ${correct ? 'ok' : 'ng'}">${correct ? '⭕ 正解' : '❌ 不正解'}</div>${esc(c.exp || '')}</div>
        ${correct ? `<div class="rate three">${[2, 3, 4].map(g => `<button class="r${g}" data-g="${g}">${['', 'まぐれ', '正解', '簡単'][g - 1]}<small>${previewIvl(st, g)}</small></button>`).join('')}</div>`
          : `<div style="margin-top:12px"><button class="btn pri block" data-g="1">次へ（10分後にもう一度出ます）</button></div>`}` : ''}`;
  }
  return `
  <div class="q-head"><span>${esc(session.title)}${session.title === c.cat ? '' : '・' + esc(c.cat)} ${isNew ? '<span class="pill">NEW</span>' : ''}</span><span>${pos} / ${n}</span></div>
  <div class="progress"><i style="width:${(session.idx) / n * 100}%"></i></div>
  <div class="card">${body}</div>
  <div class="spread"><button class="btn sm" data-act="quit">終了する</button>
  ${c.type === 'term' || session.picked != null ? `<button class="btn sm" data-act="speak-card">🔊 読み上げ</button>` : ''}</div>`;
}
function answer(g) {
  const c = curCard(); const now = Date.now();
  const prev = S.cards[c.id];
  const st = schedule(prev, g, now);
  const ok = g >= 2;
  st.a = (prev ? prev.a || 0 : 0) + 1; st.c = (prev ? prev.c || 0 : 0) + (ok ? 1 : 0);
  S.cards[c.id] = st;
  const L = logToday();
  L.n++; if (ok) L.c++; if (!prev) L.new++;
  L.ms += Math.min(120000, now - session.shown);
  session.results.push({ id: c.id, ok, cat: c.cat });
  // 間違えたカードは少しあとにもう一度出す(最大2回)
  if (!ok && session.kind !== 'diag' && session.kind !== 'mock' && (session.requeued[c.id] || 0) < 2) {
    session.requeued[c.id] = (session.requeued[c.id] || 0) + 1;
    session.queue.splice(Math.min(session.queue.length, session.idx + 4), 0, c.id);
  }
  save();
  session.idx++;
  if (session.idx >= session.queue.length) finishSession(); else prepCurrent();
  render(); window.scrollTo(0, 0);
}
function finishSession() {
  session.done = true;
  markUnitDone();
  if (session.kind === 'unitrev') session.urev = markUnitReviewed(session.cat);
  if (session.kind === 'diag') {
    const by = {};
    session.results.forEach(r => { by[r.cat] = by[r.cat] || { n: 0, c: 0 }; by[r.cat].n++; if (r.ok) by[r.cat].c++; });
    const tot = session.results.length, cor = session.results.filter(r => r.ok).length;
    S.diag = { date: today(), score: Math.round(cor / tot * 100), byCat: by };
    save();
  }
}
function viewSummary() {
  const first = {}; session.results.forEach(r => { if (!(r.id in first)) first[r.id] = r; });
  const rs = Object.values(first);
  const cor = rs.filter(r => r.ok).length;
  const pct = rs.length ? Math.round(cor / rs.length * 100) : 0;
  const min = Math.max(1, Math.round((Date.now() - session.t0) / 60000));
  const by = {}; rs.forEach(r => { by[r.cat] = by[r.cat] || { n: 0, c: 0 }; by[r.cat].n++; if (r.ok) by[r.cat].c++; });
  let extra = '';
  if (session.kind === 'diag') {
    const weak = Object.entries(by).filter(([, v]) => v.c / v.n < 0.5).map(([k]) => k);
    extra = `<div class="card"><h3>診断結果からの提案</h3>
      ${pct >= 60 ? '<p>基礎はできています。<b>基本情報技術者試験に直接向かいましょう。</b></p>' : '<p>基礎の用語から固めると近道です。最初の2〜3週間は、新しいカードを1日20枚に増やすのもおすすめです。</p>'}
      ${weak.length ? `<p>正答率が5割未満の分野：<b>${weak.map(esc).join('、')}</b><br><span class="muted">これらの分野は、テキストのITパスポートレベルの章（入門の解説）から読み始めてください。</span></p>` : '<p class="muted">5割を下回る分野はありませんでした。</p>'}
    </div>`;
  }
  if (session.kind === 'unitrev' && session.urev) {
    const nx = session.urev.next;
    extra += `<div class="card"><h3>🔁 単元復習を記録しました</h3><div class="muted small">${nx ? `次の「${esc(session.cat)}」の単元復習は ${mdw(nx.n)}（修了の${UREV_LABEL[nx.off]}）です。間隔が少しずつ空いていきます。` : 'この単元の単元復習は、試験までの予定分がすべて終わりました。'}</div>
      ${bookFor(session.cat) ? `<button class="btn sm" data-book="${esc(session.cat)}" style="margin-top:8px">📌 要点（ここだけは覚える）を読む</button>` : ''}</div>`;
  }
  return `
  <div class="card center">
    <div class="muted">${esc(session.title)} 完了</div>
    <div class="score">${pct}%</div>
    <div class="muted">${rs.length}枚中 ${cor}枚正解・約${min}分</div>
  </div>
  ${extra}
  <div class="card"><h3>分野別</h3>
    ${Object.entries(by).map(([k, v]) => meterRow(k, v.c / v.n, `${v.c}/${v.n}`)).join('')}
    ${(() => { const weak = Object.entries(by).filter(([k, v]) => v.c / v.n < 0.8 && bookFor(k)).map(([k]) => k);
      return weak.length ? `<div class="muted small" style="margin-top:10px">間違えた分野の要点を読み直しましょう</div><div class="chips" style="margin-top:6px">${weak.map(k => `<button class="chip" data-book="${esc(k)}">📚 ${esc(k)}</button>`).join('')}</div>` : ''; })()}
  </div>
  <button class="btn pri block" data-act="home">ホームへ戻る</button>`;
}
function meterRow(label, ratio, right) {
  const cls = ratio >= 0.8 ? 'ok' : ratio >= 0.5 ? 'warn' : 'ng';
  return `<div class="cat-row"><div class="spread small"><span>${esc(label)}</span><span class="muted">${right}</span></div>
    <div class="meter ${cls}" style="margin-top:4px"><i style="width:${Math.round(ratio * 100)}%"></i></div></div>`;
}

/* ========== 要点まとめ(教科書) ========== */
let bookCat = null;
function bookFor(cat) { return (window.TEXTBOOK || []).find(c => c.cat === cat); }
function openBook(cat) {
  if (session && !session.done && !confirm('学習を中断しますか？（ここまでの記録は保存されています）')) return;
  stopSpeech(); bookCat = cat || null;
  if (cat) { S.read = S.read || {}; if (!S.read[cat]) { S.read[cat] = today(); save(); } }
  go('book');
}
function viewBookList() {
  const tb = window.TEXTBOOK || [];
  const cs = catStats();
  return `
  <h2>📚 要点まとめ（教科書）</h2>
  <div class="muted small" style="margin:0 4px 12px">分野ごとに、図解と「ここだけは覚える」「試験で狙われるところ」「DXの現場では」をまとめています。読んだらその分野のカードで確認しましょう。</div>
  <div class="book-grid">${tb.map(c => {
    const st = cs[c.cat] || { seen: 0, total: 0 };
    const read = (S.read || {})[c.cat];
    return `<button class="book-item" data-book="${esc(c.cat)}"><span class="ic">${c.icon}</span><b>${esc(c.cat)}</b>
      <span class="muted small">${read ? '✓ 読了' : '未読'}・カード ${st.seen}/${st.total}</span></button>`;
  }).join('')}</div>`;
}
function viewBook(cat) {
  const tb = window.TEXTBOOK || [];
  const i = tb.findIndex(c => c.cat === cat); const c = tb[i];
  if (!c) return viewBookList();
  const prev = tb[i - 1], next = tb[i + 1];
  return `
  <button class="btn sm" data-act="book-list">‹ 一覧</button>
  <div class="tb-head"><span class="ic">${c.icon}</span><div><h2 style="margin:0">${esc(c.cat)}</h2><div class="muted small">${esc(c.lead)}</div></div></div>
  <div class="card tb-toc"><b class="small">目次</b><ol>${c.sections.map((s, k) => `<li><a href="#tb-${k}" data-jump="tb-${k}">${esc(s[0])}</a></li>`).join('')}</ol></div>
  ${c.sections.map((s, k) => `<section class="card tb" id="tb-${k}"><h3>${k + 1}. ${esc(s[0])}</h3>${s[1]}</section>`).join('')}
  <section class="card tb">${c.tail}</section>
  <button class="btn pri block" data-act="book-study">この分野のカードで確認する</button>
  <div class="spread" style="margin-top:10px">
    ${prev ? `<button class="btn sm" data-book="${esc(prev.cat)}">‹ ${esc(prev.cat)}</button>` : '<span></span>'}
    ${next ? `<button class="btn sm" data-book="${esc(next.cat)}">${esc(next.cat)} ›</button>` : '<span></span>'}
  </div>`;
}

/* ========== 分析 ========== */
function viewStats() {
  const cs = catStats();
  const forecast = []; const m = cardMap();
  for (let i = 0; i < 7; i++) {
    const s0 = dayStart(Date.now()) + i * DAY, s1 = s0 + DAY;
    forecast.push(Object.entries(S.cards).filter(([id, st]) => m[id] && st.due && (i === 0 ? st.due < s1 : st.due >= s0 && st.due < s1)).length);
  }
  const maxF = Math.max(5, ...forecast);
  const totalMs = Object.values(S.log).reduce((a, l) => a + (l.ms || 0), 0);
  const totalN = Object.values(S.log).reduce((a, l) => a + (l.n || 0), 0);
  return `
  ${scheduleCard()}
  <h2>分野別の状況</h2>
  <div class="card">
    <div class="muted small" style="margin-bottom:6px">バー＝推定記憶率（今テストしたら思い出せる確率の平均）。右＝正答率・学習済み枚数</div>
    ${Object.entries(cs).map(([k, v]) => v.seen ? meterRow(k, v.rSum / v.seen, `${Math.round(v.c / Math.max(1, v.a) * 100)}%・${v.seen}/${v.total}`)
      : `<div class="cat-row"><div class="spread small"><span>${esc(k)}</span><span class="muted">未学習 0/${v.total}</span></div><div class="meter" style="margin-top:4px"><i style="width:0"></i></div></div>`).join('')}
  </div>
  <h2>これから7日間の復習予定</h2>
  <div class="card">
    <div class="bars">${forecast.map(n => `<div style="height:${Math.round(n / maxF * 100)}%"></div>`).join('')}</div>
    <div class="bars-l">${forecast.map((n, i) => `<span>${i === 0 ? '今日' : '+' + i}<br>${n}</span>`).join('')}</div>
  </div>
  <h2>累計</h2>
  <div class="kpis">
    <div class="kpi"><b>${totalN}</b><span>回答数</span></div>
    <div class="kpi"><b>${Math.round(totalMs / 3600000 * 10) / 10}</b><span>アプリでの学習時間(h)</span></div>
    <div class="kpi"><b>${S.diag ? S.diag.score + '%' : '—'}</b><span>実力診断</span></div>
  </div>
  <div class="card" style="margin-top:12px">
    <h3>忘却曲線とこのアプリの仕組み</h3>
    <div class="muted">人は覚えたことを数日で大きく忘れますが、忘れかけたところで思い出すと、次に忘れるまでの期間が長くなります。このアプリはFSRSという方式で、カードごとに「記憶の安定度」を計算し、思い出せる確率が目標（設定で変更可。初期値90%）まで下がるタイミングで再出題します。「簡単」と答えたカードは間隔が大きく延び、「もう一度」を押したカードは10分後に再登場します。</div>
  </div>`;
}

/* ========== 音声 ========== */
let speech = { on: false, list: [], i: 0, phase: '', src: 'due', wake: null, timer: null };
function speechSources() {
  const m = cardMap(), now = Date.now();
  const withMcq = S.settings.includeMcqAudio;
  const ok = id => m[id] && (withMcq ? !m[id].code : m[id].type === 'term');
  return {
    due: { label: '今日の復習', ids: () => dueCards().filter(ok) },
    recent: { label: '最近覚えたカード（3日以内）', ids: () => Object.entries(S.cards).filter(([id, st]) => ok(id) && st.reps <= 3 && now - st.last < 3 * DAY).map(([id]) => id) },
    weak: { label: '苦手カード', ids: () => weakCards().filter(ok) },
    next: { label: 'まだ学習していないカード（予習）', ids: () => newCards().filter(ok).slice(0, 40) },
    ...Object.fromEntries(catsInUse().map(c => ['cat:' + c, { label: '分野：' + c, ids: () => allCards().filter(x => x.cat === c && ok(x.id)).map(x => x.id) }])),
  };
}
function viewAudio() {
  const tracks = window.AUDIO_TRACKS || [];
  const srcs = speechSources();
  const cur = speech.on && speech.list.length ? cardMap()[speech.list[speech.i]] : null;
  const voices = jaVoices();
  return `
  <h2>🔒 画面を消しても聞ける音声講座</h2>
  <div class="card">
    <div class="muted small" style="margin-bottom:6px">分野ごとに、問題 → 考える時間（3秒）→ 答え の順に流れます。iPhoneをポケットに入れたまま使えます。</div>
    ${tracks.length ? tracks.map((t, i) => `<div class="track ${playingTrack === i ? 'playing' : ''}">
      <div class="n"><b>${esc(t.cat)}</b><div class="muted small">${t.count}項目・${Math.round(t.sec / 60)}分</div></div>
      <button class="btn sm ${playingTrack === i ? 'pri' : ''}" data-track="${i}">${playingTrack === i && !$('#player').paused ? '⏸ 一時停止' : '▶ 再生'}</button></div>`).join('')
      : '<div class="muted">音声ファイルがありません。</div>'}
    <div class="row wrap" style="margin-top:10px">
      <span class="muted small">速度</span>
      ${[1, 1.25, 1.5].map(r => `<button class="chip ${playerRate === r ? 'on' : ''}" data-prate="${r}">${r}倍</button>`).join('')}
      <button class="btn sm" data-act="cache-audio" style="margin-left:auto">⬇ オフライン保存</button>
    </div>
    ${window.AUDIO_CREDIT ? `<div class="muted small" style="margin-top:8px">音声：${esc(window.AUDIO_CREDIT)}</div>` : ''}
  </div>
  <h2>🗣 自分の復習カードを読み上げ</h2>
  <div class="card">
    <div class="muted small">期限が来た復習や、苦手なカードだけを読み上げます。<b>画面をつけたまま</b>使ってください（読み上げ中は画面が消えないよう設定します）。聞くだけでは復習の記録は進まないので、夜にアプリで答え合わせをしましょう。</div>
    <label class="f">読み上げる内容</label>
    <select id="spSrc">${Object.entries(srcs).map(([k, v]) => `<option value="${esc(k)}" ${speech.src === k ? 'selected' : ''}>${esc(v.label)}（${v.ids().length}）</option>`).join('')}</select>
    <label class="f">考える時間：${S.settings.pause}秒</label>
    <input type="range" id="spPause" min="1" max="8" step="1" value="${S.settings.pause}">
    <label class="f">読み上げ速度：${S.settings.rate}倍</label>
    <input type="range" id="spRate" min="0.7" max="1.6" step="0.1" value="${S.settings.rate}">
    ${voices.length > 1 ? `<label class="f">声</label><select id="spVoice">${voices.map(v => `<option value="${esc(v.voiceURI)}" ${S.settings.voiceURI === v.voiceURI ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select>` : ''}
    <label class="row small" style="margin-top:10px"><input type="checkbox" id="spMcq" ${S.settings.includeMcqAudio ? 'checked' : ''}> 4択問題も含める（問題文と正解・解説を読み上げ）</label>
    <div class="card speak-box" style="margin:12px 0 10px;background:var(--soft);border:0">
      ${cur ? `<div>${esc(cur.q)}</div><div class="a">${speech.phase === 'answer' ? esc(cur.type === 'term' ? cur.a : cur.choices[cur.ans] + '。' + (cur.exp || '')) : '…考え中…'}</div><div class="muted small" style="margin-top:8px">${speech.i + 1} / ${speech.list.length}</div>`
      : '<div class="muted">▶ を押すと始まります</div>'}
    </div>
    <div class="row">
      <button class="btn" data-act="sp-prev" ${speech.on ? '' : 'disabled'}>⏮</button>
      <button class="btn pri" style="flex:1" data-act="sp-toggle">${speech.on ? '⏹ 停止' : '▶ 読み上げ開始'}</button>
      <button class="btn" data-act="sp-next" ${speech.on ? '' : 'disabled'}>⏭</button>
    </div>
  </div>`;
}
function jaVoices() {
  if (!('speechSynthesis' in window)) return [];
  return speechSynthesis.getVoices().filter(v => /^ja/i.test(v.lang));
}
function speakText(text) {
  return new Promise(resolve => {
    if (!('speechSynthesis' in window)) return resolve();
    const u = new SpeechSynthesisUtterance(text.replace(/[（）]/g, '、'));
    u.lang = 'ja-JP'; u.rate = S.settings.rate;
    const v = jaVoices().find(v => v.voiceURI === S.settings.voiceURI) || jaVoices()[0];
    if (v) u.voice = v;
    let done = false; const fin = () => { if (!done) { done = true; resolve(); } };
    u.onend = fin; u.onerror = fin;
    // iOSで onend が来ないことがあるための保険
    setTimeout(fin, 2000 + text.length * 260 / S.settings.rate);
    speechSynthesis.speak(u);
  });
}
const wait = ms => new Promise(r => { speech.timer = setTimeout(r, ms); });
async function speechLoop(token) {
  while (speech.on && speech.token === token && speech.i < speech.list.length) {
    const c = cardMap()[speech.list[speech.i]];
    speech.phase = 'q'; if (tab === 'audio') render();
    await speakText(c.q + (c.type === 'mcq' ? '。選択肢。' + c.choices.map((x, k) => 'アイウエ'[k] + '、' + x).join('。') : ''));
    if (!speech.on || speech.token !== token) return;
    await wait(S.settings.pause * 1000);
    if (!speech.on || speech.token !== token) return;
    speech.phase = 'answer'; if (tab === 'audio') render();
    await speakText(c.type === 'term' ? c.a : '正解は、' + c.choices[c.ans] + '。' + (c.exp || ''));
    if (!speech.on || speech.token !== token) return;
    await wait(1200);
    speech.i++;
  }
  if (speech.token === token && speech.on) { await speakText('以上です。おつかれさまでした。'); stopSpeech(); if (tab === 'audio') render(); }
}
async function startSpeech() {
  const src = speechSources()[speech.src];
  const ids = src ? src.ids() : [];
  if (!ids.length) { toast('読み上げるカードがありません'); return; }
  pausePlayer();
  speech.list = shuffle(ids); speech.i = 0; speech.on = true; speech.token = Date.now();
  try { if ('wakeLock' in navigator) speech.wake = await navigator.wakeLock.request('screen'); } catch (e) { /* 失敗しても続ける */ }
  speechLoop(speech.token);
  render();
}
function stopSpeech() {
  speech.on = false; speech.token = 0; clearTimeout(speech.timer);
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  if (speech.wake) { speech.wake.release().catch(() => { }); speech.wake = null; }
}
function skipSpeech(d) {
  if (!speech.on) return;
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  clearTimeout(speech.timer);
  speech.i = clamp(speech.i + d, 0, speech.list.length - 1);
  speech.token = Date.now(); speechLoop(speech.token);
}

/* MP3プレーヤー(画面ロック中も再生できる) */
let playingTrack = null, playerRate = 1;
const player = $('#player');
player.addEventListener('play', () => tab === 'audio' && render());
player.addEventListener('pause', () => tab === 'audio' && render());
player.addEventListener('ended', () => {
  const tr = window.AUDIO_TRACKS || [];
  if (playingTrack != null && playingTrack + 1 < tr.length) playTrack(playingTrack + 1); else { playingTrack = null; tab === 'audio' && render(); }
});
function playTrack(i) {
  const t = (window.AUDIO_TRACKS || [])[i]; if (!t) return;
  stopSpeech();
  if (playingTrack === i && !player.paused) { player.pause(); return; }
  if (playingTrack !== i) { player.src = t.file; playingTrack = i; }
  player.playbackRate = playerRate; player.defaultPlaybackRate = playerRate;
  player.play().catch(() => toast('再生できませんでした'));
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: t.cat + '（用語の確認）', artist: window.AUDIO_CREDIT || 'DX資格トレーナー', album: S.settings.examName,
      artwork: [{ src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' }] });
    navigator.mediaSession.setActionHandler('nexttrack', () => playTrack(Math.min(i + 1, window.AUDIO_TRACKS.length - 1)));
    navigator.mediaSession.setActionHandler('previoustrack', () => playTrack(Math.max(i - 1, 0)));
  }
  render();
}
function pausePlayer() { if (!player.paused) player.pause(); }
async function cacheAudio() {
  if (!('caches' in window)) { toast('この環境では保存できません'); return; }
  try {
    const c = await caches.open(AUDIO_CACHE);
    const files = (window.AUDIO_TRACKS || []).map(t => t.file);
    let n = 0;
    for (const f of files) { toast(`保存中… ${++n}/${files.length}`); if (!(await c.match(f))) await c.add(f); }
    toast('音声をオフライン保存しました');
  } catch (e) { toast('保存に失敗しました。通信環境を確認してください'); }
}

/* ========== 設定 ========== */
const PROMPT_TEMPLATE = `あなたは基本情報技術者試験の講師です。次のテーマについて、暗記カードと4択問題を作ってください。
テーマ：【ここに分野やテキストの範囲、間違えた論点などを書く】

出力はJSON配列だけにしてください（説明文は不要）。形式：
[
 {"type":"term","cat":"ネットワーク","q":"用語や問い","a":"答え（1〜2文、耳で聞いて分かる文）"},
 {"type":"mcq","cat":"ネットワーク","q":"問題文","choices":["選択肢1","選択肢2","選択肢3","選択肢4"],"ans":0,"exp":"解説（なぜ正解か・他がなぜ違うか）"}
]
・catは次のいずれか：${'${CATS}'}
・ansは正解の選択肢の番号（0始まり）
・実在の過去問の丸写しはせず、オリジナルの問題にする
・用語カード10枚、4択問題5問`;
function viewSettings() {
  const st = S.settings;
  return `
  <h2>試験と学習量</h2>
  <div class="card">
    <label class="f">目標の試験</label>
    <input type="text" id="setExamName" value="${esc(st.examName)}">
    <label class="f">試験日（予定）</label>
    <input type="date" id="setExamDate" value="${esc(st.examDate)}">
    <label class="row small" style="margin-top:12px;gap:8px;align-items:flex-start"><input type="checkbox" id="setAuto" ${st.autoPace !== false ? 'checked' : ''} style="margin-top:3px">
      <span><b>新しいカードの枚数をスケジュールに合わせて自動で決める</b>（おすすめ）<br><span class="muted">今日は ${typeof autoNewTarget === 'function' ? autoNewTarget() : st.newPerDay}枚。今の単元を予定どおり終えられる枚数にします。最後の1週間は0枚です。</span></span></label>
    <div ${st.autoPace !== false ? 'hidden' : ''}>
    <label class="f">1日に増やす新しいカード：${st.newPerDay}枚</label>
    <input type="range" id="setNew" min="5" max="40" step="1" value="${st.newPerDay}">
    <div class="muted small">新しいカードを増やすと、数日後の復習も増えます。1日1時間なら10〜20枚が目安です。</div></div>
    <label class="f">目標の記憶率</label>
    <select id="setRet">${[[0.85, '85%（復習少なめ）'], [0.9, '90%（おすすめ）'], [0.95, '95%（試験直前向け・復習多め）']].map(([v, l]) => `<option value="${v}" ${st.retention === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
  </div>
  <h2>問題を増やす（Claudeで作る）</h2>
  <div class="card">
    <div class="muted small">下のプロンプトをコピーしてClaudeに送ると、追加用の問題（JSON）が返ってきます。それを下の欄に貼り付けて「追加」を押してください。</div>
    <button class="btn sm" data-act="copy-prompt" style="margin:8px 0">📋 プロンプトをコピー</button>
    <textarea id="importCards" placeholder='[{"type":"term","cat":"ネットワーク","q":"...","a":"..."}]'></textarea>
    <div class="row" style="margin-top:8px"><button class="btn pri" data-act="add-cards">追加</button>
      <span class="muted small">追加した問題：${S.custom.length}件</span>
      ${S.custom.length ? '<button class="btn sm" data-act="clear-custom" style="margin-left:auto">追加分を削除</button>' : ''}</div>
  </div>
  <h2>データ</h2>
  <div class="card">
    <div class="muted small">学習記録はこのiPhoneの中だけに保存されます。機種変更や万一に備えて、ときどきバックアップを書き出してください。</div>
    <div class="row wrap" style="margin-top:10px">
      <button class="btn sm" data-act="export">⬆ バックアップを書き出す</button>
      <label class="btn sm">⬇ バックアップから復元<input type="file" id="importFile" accept="application/json,.json" hidden></label>
    </div>
    <hr>
    <button class="btn sm" data-act="reset" style="color:var(--ng)">学習記録をすべて消す</button>
  </div>
  <div class="card">
    <button class="btn block" data-act="guide" style="margin-bottom:12px">📖 使い方・学習ガイドを開く</button>
    <h3>使い方のヒント</h3>
    <div class="muted small">・Safariで開き、共有ボタン →「ホーム画面に追加」でアプリとして使えます。<br>
    ・ホーム画面のアプリから開くと、学習記録が消えにくくなります。<br>
    ・音声講座は「オフライン保存」しておくと、地下鉄でも聞けます。</div>
    <div class="muted small" style="margin-top:8px">バージョン ${APP_VERSION}・収録 ${allCards().length}枚</div>
  </div>`;
}
function addCustom(text) {
  let arr;
  try {
    const m = text.match(/\[[\s\S]*\]/); arr = JSON.parse(m ? m[0] : text);
    if (!Array.isArray(arr)) throw 0;
  } catch (e) { toast('JSONとして読み取れませんでした'); return; }
  const existing = new Set(allCards().map(c => c.id));
  let added = 0, bad = 0;
  for (const x of arr) {
    const cat = String(x.cat || 'その他');
    if (x.type === 'term' && x.q && x.a) {
      const id = hashId('c', 't' + x.q);
      if (!existing.has(id)) { S.custom.push({ id, type: 'term', cat, q: String(x.q), a: String(x.a) }); existing.add(id); added++; }
    } else if (x.type === 'mcq' && x.q && Array.isArray(x.choices) && x.choices.length === 4 && Number.isInteger(x.ans) && x.ans >= 0 && x.ans < 4) {
      const id = hashId('c', 'm' + x.q);
      if (!existing.has(id)) { S.custom.push({ id, type: 'mcq', cat, q: String(x.q), choices: x.choices.map(String), ans: x.ans, exp: String(x.exp || ''), ...(x.code ? { code: String(x.code) } : {}) }); existing.add(id); added++; }
    } else bad++;
  }
  CARD_MAP = null; save();
  toast(`${added}件追加しました${bad ? `（形式エラー ${bad}件）` : ''}`);
  render();
}
function exportData() {
  const blob = new Blob([JSON.stringify({ app: 'shikaku-trainer', version: APP_VERSION, exported: new Date().toISOString(), data: S })], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `shikaku-backup-${today()}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function importData(file) {
  const r = new FileReader();
  r.onload = () => {
    try {
      const j = JSON.parse(r.result); const d = j.data || j;
      if (!d.cards || !d.settings) throw 0;
      if (!confirm('今の学習記録を、このバックアップで置き換えます。よろしいですか？')) return;
      S = Object.assign(JSON.parse(JSON.stringify(DEFAULTS)), d, { settings: Object.assign({}, DEFAULTS.settings, d.settings) });
      CARD_MAP = null; save(); toast('復元しました'); render();
    } catch (e) { toast('バックアップファイルを読み取れませんでした'); }
  };
  r.readAsText(file);
}

/* ========== イベント ========== */
document.addEventListener('click', e => {
  const t = e.target.closest('[data-act],[data-g],[data-pick],[data-cat],[data-track],[data-prate],[data-book],[data-jump]');
  if (!t || t.disabled) return;
  if (t.dataset.jump) { e.preventDefault(); const el = document.getElementById(t.dataset.jump); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
  if (t.dataset.book != null) return openBook(t.dataset.book);
  if (t.dataset.g) return answer(Number(t.dataset.g));
  if (t.dataset.pick != null) { session.picked = Number(t.dataset.pick); render(); return; }
  if (t.dataset.cat != null) { selCat = selCat === t.dataset.cat ? null : t.dataset.cat; render(); return; }
  if (t.dataset.track != null) return playTrack(Number(t.dataset.track));
  if (t.dataset.prate) { playerRate = Number(t.dataset.prate); player.playbackRate = playerRate; player.defaultPlaybackRate = playerRate; render(); return; }
  const a = t.dataset.act;
  if (['daily', 'quick', 'mock', 'weak', 'kamokuB', 'diag', 'cat'].includes(a)) return startSession(a);
  if (a === 'reveal') { session.revealed = true; render(); }
  else if (a === 'quit') { if (session.results.length) { finishSession(); render(); } else go('home'); }
  else if (a === 'home') go('home');
  else if (a === 'go-audio') go('audio');
  else if (a === 'go-settings') go('settings');
  else if (a === 'schedule') go('schedule');
  else if (a === 'urev' || a === 'urev-next') {
    const p = buildPlan(), d = p ? dueUnitReviews(p, todayN()) : [];
    const c = a === 'urev' ? t.dataset.c : d.length ? d[0].cat : null; if (!c) return;
    selCat = c;
    if (!allCards().some(x => x.cat === c && S.cards[x.id])) { toast('まだこの単元のカードを学習していません。先に単元を学習します'); startSession('cat'); }
    else startSession('unitrev');
  }
  else if (a === 'plan-cat') { selCat = t.dataset.c; startSession('cat'); }
  else if (a === 'replan') { if (confirm('今日を開始日にして、まだ終わっていない単元を割り振り直します。よろしいですか？')) { S.plan = null; buildPlan(); render(); toast('計画を引き直しました'); } }
  else if (a === 'book-list') openBook(null);
  else if (a === 'book-study') { selCat = bookCat; startSession('cat'); }
  else if (a === 'guide') { if (session && !session.done && !confirm('学習を中断しますか？（ここまでの記録は保存されています）')) return; stopSpeech(); S.guideSeen = true; save(); go('guide'); }
  else if (a === 'speak-card') { const c = curCard(); speakText(c.q + '。' + (c.type === 'term' ? c.a : '正解は、' + c.choices[c.ans] + '。' + (c.exp || ''))); }
  else if (a === 'sp-toggle') { speech.on ? (stopSpeech(), render()) : startSpeech(); }
  else if (a === 'sp-next') skipSpeech(1);
  else if (a === 'sp-prev') skipSpeech(-1);
  else if (a === 'cache-audio') cacheAudio();
  else if (a === 'copy-prompt') {
    const txt = PROMPT_TEMPLATE.replace('${CATS}', CATS.join('、'));
    (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(() => toast('コピーしました'), () => { $('#importCards').value = txt; toast('欄に表示しました。手動でコピーしてください'); });
  }
  else if (a === 'add-cards') addCustom($('#importCards').value);
  else if (a === 'clear-custom') { if (confirm('追加した問題を削除しますか？')) { S.custom = []; CARD_MAP = null; save(); render(); } }
  else if (a === 'export') exportData();
  else if (a === 'reset') { if (confirm('学習記録をすべて消します。元に戻せません。よろしいですか？')) { S = JSON.parse(JSON.stringify(DEFAULTS)); CARD_MAP = null; save(); go('home'); } }
});
document.addEventListener('change', e => {
  const id = e.target.id, v = e.target.value, st = S.settings;
  if (id === 'setExamName') st.examName = v || DEFAULTS.settings.examName;
  else if (id === 'setExamDate') st.examDate = v;
  else if (id === 'setRet') st.retention = Number(v);
  else if (id === 'setAuto') st.autoPace = e.target.checked;
  else if (id === 'spSrc') { speech.src = v; if (speech.on) { stopSpeech(); } }
  else if (id === 'spVoice') st.voiceURI = v;
  else if (id === 'spMcq') st.includeMcqAudio = e.target.checked;
  else if (id === 'importFile') { if (e.target.files[0]) importData(e.target.files[0]); return; }
  else return;
  save(); render();
});
document.addEventListener('input', e => {
  const id = e.target.id, st = S.settings;
  if (id === 'setNew') st.newPerDay = Number(e.target.value);
  else if (id === 'spPause') st.pause = Number(e.target.value);
  else if (id === 'spRate') st.rate = Number(e.target.value);
  else return;
  save();
  const lab = e.target.previousElementSibling;
  if (lab && lab.tagName === 'LABEL') lab.textContent = lab.textContent.replace(/：.*$/, '：' + (id === 'setNew' ? st.newPerDay + '枚' : id === 'spPause' ? st.pause + '秒' : st.rate + '倍'));
});
function afterRender() { /* 予備 */ }
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'visible') {
    if (speech.on && 'wakeLock' in navigator && !speech.wake) { try { speech.wake = await navigator.wakeLock.request('screen'); } catch (e) { } }
    if (tab === 'home') render();
  }
});
if ('speechSynthesis' in window) speechSynthesis.addEventListener && speechSynthesis.addEventListener('voiceschanged', () => tab === 'audio' && render());

/* ========== 起動 ========== */
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW', e));
  // 新しい版が届いたら、学習中でなければ自動で切り替える
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return;
    if (session && !session.done) { toast('新しい版があります。学習が終わったらアプリを開き直してください'); return; }
    location.reload();
  });
}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => { });
render();
