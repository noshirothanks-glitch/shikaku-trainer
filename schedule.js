'use strict';
/* 試験日から逆算した学習スケジュール。app.js の S / save / catStats / today / esc などを使う。
   3つの期間：① 単元学習（試験21日前まで）② 総仕上げ（〜試験7日前）③ 過去問のみ（最後の1週間） */

// 学ぶ順番と重み（重いほど日数を多く取る）
const PLAN_UNITS = [
  ['基礎理論', 1.0, '2進数・計算問題'],
  ['アルゴリズム', 1.3, '科目Bの土台'],
  ['コンピュータ構成', 1.0, '稼働率・CPU'],
  ['ソフトウェア', 0.6, 'OS・バックアップ'],
  ['ネットワーク', 1.2, 'IP・プロトコル'],
  ['セキュリティ', 1.3, '暗号・攻撃と対策'],
  ['データベース', 1.0, 'SQL・正規化'],
  ['開発技術', 0.7, 'テスト・開発モデル'],
  ['マネジメント', 0.9, 'PM・サービス管理'],
  ['ストラテジ', 1.2, '経営・会計・法務'],
  ['AI・データ', 0.8, '生成AI・統計'],
];
const PLAN_B = '科目B';
const REVIEW_DAYS = 21, FINAL_DAYS = 7;

/* ---- 日付（日単位の通し番号で扱う） ---- */
const pad2 = n => String(n).padStart(2, '0');
function dnum(str) { const [y, m, d] = str.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / DAY); }
function dstr(n) { const d = new Date(n * DAY); return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`; }
function md(n) { const d = new Date(n * DAY); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`; }
function mdw(n) { const d = new Date(n * DAY); return `${md(n)}(${'日月火水木金土'[d.getUTCDay()]})`; }
const todayN = () => dnum(today());

/* ---- 計画の作成 ---- */
function unitProgress(cs, cat) {
  const v = cs[cat]; if (!v || !v.total) return { ratio: 0, total: 0, seen: 0 };
  return { ratio: v.seen / v.total, total: v.total, seen: v.seen };
}
// 計画の開始日を固定しておく（毎日ずれると予定と実績を比べられないため）
function ensurePlan() {
  const ex = S.settings.examDate;
  if (!ex) return false;
  if (!S.plan || S.plan.exam !== ex) {
    const cs = catStats();
    const skip = PLAN_UNITS.map(u => u[0]).filter(c => unitProgress(cs, c).ratio >= 0.9);
    S.plan = { start: today(), exam: ex, skip };
    save();
  }
  return true;
}
function buildPlan() {
  if (!ensurePlan()) return null;
  const exam = dnum(S.plan.exam), start = dnum(S.plan.start);
  if (exam <= start) return null;
  let finalStart = exam - FINAL_DAYS;
  const skip = new Set(S.plan.skip || []);
  const act = PLAN_UNITS.filter(u => !skip.has(u[0]));
  // 単元学習は試験21日前まで。日数が足りなければ「過去問のみ」の前日まで延ばす
  let studyEnd = exam - REVIEW_DAYS;
  if (studyEnd - start < act.length) studyEnd = Math.max(start + 1, finalStart);
  studyEnd = Math.min(studyEnd, exam);
  finalStart = Math.max(finalStart, studyEnd); // 試験が近すぎるときは「過去問のみ」の期間を短くする
  const D = studyEnd - start, tw = act.reduce((a, u) => a + u[1], 0) || 1;
  let cum = 0;
  const units = PLAN_UNITS.map(([cat, w, hint]) => {
    if (skip.has(cat)) return { cat, w, hint, skip: true };
    const s = start + Math.round(cum / tw * D); cum += w;
    let e = start + Math.round(cum / tw * D); if (e <= s) e = s + 1;
    return { cat, w, hint, s, e };
  });
  const algo = units.find(u => u.cat === 'アルゴリズム');
  const B = { s: algo && !algo.skip ? algo.e : start, e: exam };
  return { start, exam, studyEnd, finalStart, units, B };
}
function phaseOf(p, n) {
  if (n < p.studyEnd) return 'study';
  if (n < p.finalStart) return 'review';
  if (n < p.exam) return 'final';
  if (n === p.exam) return 'exam';
  return 'after';
}
const PHASE_NAME = { study: '① 単元学習', review: '② 総仕上げ', final: '③ 過去問のみ', exam: '試験当日', after: '試験後' };

// 単元の状態：done（9割以上のカードを学習済み）/ late（予定より遅れ）/ now / future
function unitStatus(p, u, cs, t) {
  const pr = unitProgress(cs, u.cat);
  if (u.skip || (pr.total && pr.ratio >= 0.9)) return { st: 'done', pr, exp: 1 };
  if (u.s > t) return { st: 'future', pr, exp: 0 };
  const exp = clamp((t + 1 - u.s) / (u.e - u.s), 0, 1);
  const late = exp - pr.ratio > 0.3 || (u.e <= t && pr.ratio < 0.9);
  return { st: late ? 'late' : u.e > t ? 'now' : 'done', pr, exp };
}

/* ---- 新しいカードの順番と枚数 ---- */
// 始まっている単元（＋始まっていれば科目B）を先に、まだ先の単元は計画の順に
function planCatOrder() {
  const p = buildPlan();
  if (!p) return { started: catsInUse(), later: [] };
  const t = todayN(), ph = phaseOf(p, t);
  const started = [], later = [];
  p.units.forEach(u => (u.skip || ph !== 'study' || u.s <= t ? started : later).push(u.cat));
  (ph !== 'study' || t >= p.B.s ? started : later).push(PLAN_B);
  return { started, later };
}
// 今日の新しいカードの目標枚数（その日の最初に計算して固定する）
function autoNewTarget() {
  const k = today();
  if (S.plan && S.plan.target && S.plan.target.day === k) return S.plan.target.n;
  const p = buildPlan();
  if (!p) return S.settings.newPerDay;
  const t = todayN(), ph = phaseOf(p, t), cs = catStats();
  const unseen = c => { const v = cs[c]; return v ? v.total - v.seen : 0; };
  let n;
  if (ph === 'final' || ph === 'exam' || ph === 'after') n = 0;
  else if (ph === 'review') {
    const U = Object.keys(cs).reduce((a, c) => a + unseen(c), 0);
    n = U ? clamp(Math.ceil(U / Math.max(1, p.finalStart - t)), 5, 40) : 0;
  } else {
    let need = 0;
    p.units.forEach(u => { if (!u.skip && u.s <= t) need += unseen(u.cat) / (u.e > t ? u.e - t : 3); });
    if (t >= p.B.s) need += unseen(PLAN_B) / Math.max(1, p.studyEnd - t);
    n = clamp(Math.ceil(need), 5, 40);
  }
  S.plan.target = { day: k, n };
  save();
  return n;
}
function newPerDayToday() { return S.settings.autoPace !== false ? autoNewTarget() : S.settings.newPerDay; }

/* ---- マイルストーン ---- */
function milestones(p) {
  const ms = [];
  const add = (n, ic, t) => { if (n >= p.start && n <= p.exam) ms.push({ n, ic, t }); };
  add(p.start, '🏁', '計画スタート');
  add(Math.max(p.start, p.exam - 56), '📝', '受験申込・会場予約（CBTの申込が始まったらすぐ）');
  add(p.B.s, '🧮', '科目B特訓を開始（毎日1問以上）');
  add(p.studyEnd, '✅', '全単元の学習完了 → 年度別の過去問を通しで1回（科目A 6割が目標）');
  add(p.exam - 14, '📊', '過去問2回目・苦手分野の要点を読み直す');
  add(p.finalStart, '🔁', 'ここから過去問のみ（新しい単元・新しいカードは扱わない）');
  add(p.exam - 1, '🌙', '前日：苦手カードを軽く見直して早めに寝る');
  add(p.exam, '🎯', '試験当日');
  return ms.sort((a, b) => a.n - b.n);
}

/* ---- ガントチャート（SVG） ---- */
function ganttSVG(p, cs, t) {
  const W = 340, X0 = 76, X1 = 326, RH = 17, TOP = 22;
  const span = p.exam + 1 - p.start;
  const x = n => X0 + (clamp(n, p.start, p.exam + 1) - p.start) / span * (X1 - X0);
  const rows = p.units.length + 2;
  const H = TOP + rows * RH + 18;
  let g = '';
  // 期間の帯
  g += `<rect class="gt-rv" x="${x(p.studyEnd)}" y="${TOP - 4}" width="${Math.max(0, x(p.finalStart) - x(p.studyEnd))}" height="${rows * RH + 4}"/>`;
  g += `<rect class="gt-fn" x="${x(p.finalStart)}" y="${TOP - 4}" width="${Math.max(0, x(p.exam) - x(p.finalStart))}" height="${rows * RH + 4}"/>`;
  // 月の目盛り
  for (let n = p.start; n <= p.exam; n++) {
    const d = new Date(n * DAY);
    // 開始日の目盛りは、次の月初と近すぎるときは省く（ラベルが重なるため）
    const dim = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    const startTick = n === p.start && d.getUTCDate() !== 1 && dim - d.getUTCDate() >= 12;
    if (d.getUTCDate() === 1 || startTick) {
      g += `<line class="gt-grid" x1="${x(n)}" y1="12" x2="${x(n)}" y2="${TOP + rows * RH}"/>`;
      g += `<text class="gt-m" x="${x(n) + 2}" y="8">${startTick ? md(n) : d.getUTCMonth() + 1 + '月'}</text>`;
    }
  }
  // 単元の行
  p.units.forEach((u, i) => {
    const y = TOP + i * RH, us = unitStatus(p, u, cs, t);
    g += `<text class="gt-l ${us.st}" x="2" y="${y + 9}">${esc(u.cat)}</text>`;
    if (u.skip) { g += `<text class="gt-skip" x="${X0 + 2}" y="${y + 9}">✓ 計画前に学習済み</text>`; return; }
    const w = x(u.e) - x(u.s);
    g += `<rect class="gt-bar ${us.st}" x="${x(u.s)}" y="${y + 3}" width="${w}" height="11" rx="3"/>`;
    if (us.pr.ratio > 0) g += `<rect class="gt-fill ${us.st}" x="${x(u.s)}" y="${y + 3}" width="${w * Math.min(1, us.pr.ratio)}" height="11" rx="3"/>`;
  });
  // 科目B
  let y = TOP + p.units.length * RH;
  const bp = unitProgress(cs, PLAN_B);
  g += `<text class="gt-l" x="2" y="${y + 9}">科目B</text>`;
  g += `<rect class="gt-bar b" x="${x(p.B.s)}" y="${y + 3}" width="${Math.max(0, x(p.B.e) - x(p.B.s))}" height="11" rx="3"/>`;
  if (bp.ratio > 0) g += `<rect class="gt-fill b" x="${x(p.B.s)}" y="${y + 3}" width="${(x(p.B.e) - x(p.B.s)) * bp.ratio}" height="11" rx="3"/>`;
  g += `<text class="gt-in" x="${(x(p.B.s) + x(p.B.e)) / 2}" y="${y + 9}">毎日1問</text>`;
  // 仕上げの行
  y += RH;
  g += `<text class="gt-l" x="2" y="${y + 9}">仕上げ</text>`;
  g += `<rect class="gt-ph rv" x="${x(p.studyEnd)}" y="${y + 3}" width="${Math.max(0, x(p.finalStart) - x(p.studyEnd))}" height="11" rx="3"/>`;
  g += `<rect class="gt-ph fn" x="${x(p.finalStart)}" y="${y + 3}" width="${Math.max(0, x(p.exam) - x(p.finalStart))}" height="11" rx="3"/>`;
  g += `<text class="gt-ex" x="${x(p.exam + 1) + 1}" y="${y + 9}">🎯</text>`;
  // 今日の線
  if (t >= p.start && t <= p.exam) {
    const tx = x(t) + (X1 - X0) / span / 2;
    g += `<line class="gt-today" x1="${tx}" y1="${TOP - 6}" x2="${tx}" y2="${TOP + rows * RH}"/>`;
  }
  // 凡例
  const ly = TOP + rows * RH + 10;
  g += `<rect class="gt-fill now" x="2" y="${ly - 5}" width="10" height="9" rx="2"/><text class="gt-lg" x="15" y="${ly}">学習済み</text>`;
  g += `<rect class="gt-bar late" x="62" y="${ly - 5}" width="10" height="9" rx="2"/><text class="gt-lg" x="75" y="${ly}">遅れ</text>`;
  g += `<rect class="gt-ph rv" x="106" y="${ly - 5}" width="10" height="9" rx="2"/><text class="gt-lg" x="119" y="${ly}">総仕上げ</text>`;
  g += `<rect class="gt-ph fn" x="166" y="${ly - 5}" width="10" height="9" rx="2"/><text class="gt-lg" x="179" y="${ly}">過去問のみ</text>`;
  g += `<line class="gt-today" x1="240" y1="${ly - 5}" x2="240" y2="${ly + 4}"/><text class="gt-lg" x="244" y="${ly}">今日</text>`;
  return `<svg class="gantt" viewBox="0 0 ${W} ${H}" role="img" aria-label="試験までの学習スケジュール">${g}</svg>`;
}

/* ---- 画面 ---- */
function planSummary(p, cs, t) {
  const ph = phaseOf(p, t);
  const cur = p.units.find(u => !u.skip && u.s <= t && t < u.e);
  let expected = 0, actual = 0, total = 0;
  p.units.forEach(u => {
    const us = unitStatus(p, u, cs, t);
    total += us.pr.total; actual += us.pr.seen;
    // 「遅れ」は今日の始まり時点の予定と比べる（今日の分はまだこれからなので）
    expected += us.pr.total * (u.skip ? us.pr.ratio : u.s >= t ? 0 : clamp((t - u.s) / (u.e - u.s), 0, 1));
  });
  return { ph, cur, diff: Math.round(actual - expected), actual, total };
}
// ホームに出す小さなカード
function scheduleCard() {
  const p = buildPlan();
  if (!p) return `<button class="card book-entry" data-act="schedule"><span class="ic">🗓️</span><span><b>学習スケジュール</b><br><span class="muted small">設定で試験日を入れると、試験までの計画を作ります</span></span><span class="muted">›</span></button>`;
  const cs = catStats(), t = todayN(), s = planSummary(p, cs, t);
  let line;
  if (s.ph === 'study' && s.cur) {
    const us = unitStatus(p, s.cur, cs, t);
    line = `今の単元：<b>${esc(s.cur.cat)}</b>（〜${md(s.cur.e - 1)}）進み ${Math.round(us.pr.ratio * 100)}%・予定 ${Math.round(us.exp * 100)}%`;
  } else if (s.ph === 'review') line = '<b>総仕上げ</b>：年度別の過去問と苦手の補強';
  else if (s.ph === 'final') line = '<b>過去問のみ</b>の期間です。新しい単元には手を出さない';
  else line = PHASE_NAME[s.ph];
  const pace = s.ph === 'study' ? (s.diff >= 0 ? `<span class="ok-t">予定より ${s.diff}枚 先行</span>` : `<span class="ng-t">予定より ${-s.diff}枚 遅れ</span>`) : '';
  return `<button class="card book-entry" data-act="schedule"><span class="ic">🗓️</span><span><b>学習スケジュール</b> <span class="pill">${PHASE_NAME[s.ph]}</span><br>
    <span class="small">${line}</span><br><span class="muted small">全単元の完了目標 ${md(p.studyEnd - 1)}・${pace}</span></span><span class="muted">›</span></button>`;
}
function viewSchedule() {
  const p = buildPlan();
  if (!p) return `<h2>🗓️ 学習スケジュール</h2><div class="card"><div class="muted">設定で今日より後の試験日を入れると、試験までの計画を自動で作ります。</div>
    <button class="btn pri block" data-act="go-settings" style="margin-top:10px">設定を開く</button></div>`;
  const cs = catStats(), t = todayN(), s = planSummary(p, cs, t);
  const left = p.exam - t;
  const cur = s.cur, curSt = cur && unitStatus(p, cur, cs, t);
  const target = newPerDayToday();
  // 週ごとの予定（月曜はじまり）
  const ms = milestones(p);
  const wk0 = p.start - ((new Date(p.start * DAY).getUTCDay() + 6) % 7);
  const weeks = [];
  for (let w = wk0; w <= p.exam; w += 7) {
    const we = w + 6;
    const us = p.units.filter(u => !u.skip && u.s <= we && u.e > w && u.s < p.studyEnd);
    const phs = [...new Set([w, we].map(n => phaseOf(p, clamp(n, p.start, p.exam))))];
    const m = ms.filter(x => x.n >= w && x.n <= we);
    weeks.push({ w, we, us, phs, m, bOn: p.B.s <= we });
  }
  const weekRow = k => {
    const nowW = t >= k.w && t <= k.we, past = k.we < t;
    const body = k.us.length ? k.us.map(u => { const st = unitStatus(p, u, cs, t).st; return `<b class="wk-u ${st}">${esc(u.cat)}</b>`; }).join('・')
      : k.phs.includes('review') ? '<b>総仕上げ</b>：年度別の過去問・苦手の補強' : k.phs.includes('final') || k.phs.includes('exam') ? '<b>過去問のみ</b>' : '';
    const sub = k.us.length ? k.us.map(u => esc(u.hint)).join('／') : '';
    return `<div class="wk${nowW ? ' now' : ''}${past ? ' past' : ''}"><div class="wk-d">${md(Math.max(k.w, p.start))}〜${md(Math.min(k.we, p.exam))}${nowW ? '<br><span class="pill">今週</span>' : ''}</div>
      <div class="wk-b">${body}${k.bOn && k.phs.includes('study') ? ' <span class="pill">科目B</span>' : ''}${sub ? `<div class="muted small">${sub}</div>` : ''}
      ${k.m.map(x => `<div class="wk-m">${x.ic} ${mdw(x.n)} ${esc(x.t)}</div>`).join('')}</div></div>`;
  };
  return `
  <h2>🗓️ 学習スケジュール</h2>
  <div class="card">
    <div class="spread"><h3>${esc(S.settings.examName)}</h3><span class="pill">${PHASE_NAME[s.ph]}</span></div>
    <div class="row" style="gap:18px;margin:6px 0 10px">
      <div><div class="big-num">${Math.max(0, left)}</div><div class="muted">試験まで（日）</div></div>
      <div><div class="big-num">${Math.max(0, p.studyEnd - t)}</div><div class="muted">単元学習の残り（日）</div></div>
      <div><div class="big-num">${target}</div><div class="muted">今日の新しいカード</div></div>
    </div>
    ${s.ph === 'study' && cur ? `<div class="small">今の単元：<b>${esc(cur.cat)}</b>（${md(cur.s)}〜${md(cur.e - 1)}・あと${cur.e - t}日）</div>
      ${meterRow('この単元のカード', curSt.pr.ratio, `${curSt.pr.seen}/${curSt.pr.total}枚・予定 ${Math.round(curSt.exp * 100)}%`)}
      <div class="row" style="margin-top:8px"><button class="btn sm" data-book="${esc(cur.cat)}">📚 要点を読む${(S.read || {})[cur.cat] ? '（読了）' : ''}</button>
      <button class="btn sm pri" data-act="plan-cat" data-c="${esc(cur.cat)}">この単元を学習</button></div>` : ''}
    <div class="small" style="margin-top:10px">全体：${s.actual}/${s.total}枚 学習済み ${s.ph === 'study' ? `（${s.diff >= 0 ? `<span class="ok-t">予定より${s.diff}枚先行</span>` : `<span class="ng-t">予定より${-s.diff}枚遅れ</span>`}）` : ''}</div>
  </div>
  <div class="card">
    <h3>全体の計画</h3>
    ${ganttSVG(p, cs, t)}
    <div class="muted small" style="margin-top:6px">バーの濃い部分が学習済みのカードの割合です。カードの9割以上を学習すると「完了」になります。</div>
  </div>
  <div class="card">
    <h3>3つの期間</h3>
    <div class="g-phase"><b>① 単元学習</b><span>${md(p.start)}〜${md(p.studyEnd - 1)}</span>
      <p>上の順番で1単元ずつ。夜にテキストか📚要点まとめを読み（30分）、その単元のカードで確かめる（20分）。アルゴリズムが終わったら科目Bを毎日1問。</p></div>
    <div class="g-phase rv"><b>② 総仕上げ</b><span>${md(p.studyEnd)}〜${md(p.finalStart - 1)}</span>
      <p>過去問道場で年度別に通し演習（科目A 60問を90分で）。間違えた分野の要点を読み直し、「苦手を克服」で補強。科目Bは毎日2問。</p></div>
    <div class="g-phase fn"><b>③ 過去問のみ</b><span>${md(p.finalStart)}〜${md(p.exam - 1)}</span>
      <p>新しい単元・新しいカードは扱いません。過去問と科目Bの公開問題を解き、間違えたものだけ見直す。復習カードは通勤の音声で。</p></div>
  </div>
  <h2>週ごとの予定</h2>
  <div class="card wk-list">${weeks.map(weekRow).join('')}</div>
  <div class="card">
    <h3>計画の見直し</h3>
    <div class="muted small">遅れが大きくなったときや、試験日を変えたときは計画を引き直せます。学習済みの単元は除いて、今日から残りの単元を割り振り直します（試験日を変えると自動で引き直します）。</div>
    <button class="btn sm" data-act="replan" style="margin-top:8px">🔄 今日から計画を引き直す</button>
  </div>`;
}
