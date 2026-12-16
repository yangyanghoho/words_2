// 本地持久化 + 队列 + 统计 + 同步适配

const KEY = "pinxie.v1";

const DEFAULTS = {
  theme: "system", // light | dark | system
  newPerDay: 20,
  voice: "en-GB",
  autoSpeak: true,
  mode: "spell", // spell | flip | choice
  scope: "all",
};
// 多设备同步的设置项（主题、当前模式、练习范围跟着设备走）
const SYNC_KEYS = ["newPerDay", "voice", "autoSpeak"];

/*
 * 同步用的元数据（save() 会和上次的快照对比自动维护，不用在各处手动写）：
 *   card.u       这张卡最后修改的时间
 *   log[日].t    这一天的学习记录最后修改的时间
 *   db.peers     其他设备的每日学习记录 { 设备id: { 日期: {n, ok, nw, bonus, t} } }
 *                每台设备只写自己的那份，合并时就不会重复累加
 *   db.resetAt   最近一次「重置进度 / 导入备份」的时间，早于它的数据合并时丢弃
 */
function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY));
    if (raw && typeof raw === "object") {
      const cards = raw.cards || {};
      for (const c of Object.values(cards)) if (!c.u) c.u = c.last || 0; // 旧数据迁移
      return {
        cards, log: raw.log || {}, settings: { ...DEFAULTS, ...(raw.settings || {}) }, misses: raw.misses || {},
        peers: raw.peers || {}, settingsU: raw.settingsU || 0, resetAt: raw.resetAt || 0,
      };
    }
  } catch {}
  return { cards: {}, log: {}, settings: { ...DEFAULTS }, misses: {}, peers: {}, settingsU: 0, resetAt: 0 };
}

const db = load();

// 本设备 id：单独存放，导出 / 导入备份时不会被复制到别的设备
const DEVICE_ID = (() => {
  const k = "pinxie.device";
  let id;
  try { id = localStorage.getItem(k); } catch {}
  if (!id) {
    id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    try { localStorage.setItem(k, id); } catch {}
  }
  return id;
})();

/* ---------- 修改跟踪 ---------- */
const sigWithout = (o, f) => { const { [f]: _, ...rest } = o; return JSON.stringify(rest); };
const pickSync = (s) => Object.fromEntries(SYNC_KEYS.map((k) => [k, s[k]]));
let snap = { cards: new Map(), log: new Map(), misses: "", settings: "", resetAt: 0 };
function takeSnapshot() {
  snap = {
    cards: new Map(Object.entries(db.cards).map(([id, c]) => [id, sigWithout(c, "u")])),
    log: new Map(Object.entries(db.log).map(([d, l]) => [d, sigWithout(l, "t")])),
    misses: JSON.stringify(db.misses),
    settings: JSON.stringify(pickSync(db.settings)),
    resetAt: db.resetAt,
  };
}
takeSnapshot();

function trackChanges() {
  const now = Date.now();
  let changed = db.resetAt !== snap.resetAt;
  for (const [id, c] of Object.entries(db.cards)) {
    if (snap.cards.get(id) !== sigWithout(c, "u")) { c.u = now; changed = true; }
  }
  for (const [d, l] of Object.entries(db.log)) {
    if (snap.log.get(d) !== sigWithout(l, "t")) { l.t = now; changed = true; }
  }
  if (Object.keys(db.cards).length !== snap.cards.size || JSON.stringify(db.misses) !== snap.misses) changed = true;
  if (JSON.stringify(pickSync(db.settings)) !== snap.settings) { db.settingsU = now; changed = true; }
  if (changed) takeSnapshot();
  return changed;
}

function writeDB() {
  try {
    localStorage.setItem(KEY, JSON.stringify(db));
  } catch (e) {
    console.warn("保存失败", e);
  }
}
function save() {
  const changed = trackChanges();
  writeDB();
  if (changed) dispatchEvent(new Event("px:changed")); // 通知同步模块
}

/* ---------- 每日记录：所有设备合计 ---------- */
/** 某一天所有设备的合计；nw 已扣除「再学 10 个」放宽的额度 */
function dayLog(k) {
  const out = { n: 0, ok: 0, nw: 0 };
  for (const log of [db.log, ...Object.values(db.peers)]) {
    const l = log[k];
    if (l) { out.n += l.n || 0; out.ok += l.ok || 0; out.nw += (l.nw || 0) - (l.bonus || 0); }
  }
  return out;
}
/** 所有设备合计后的全部日期 */
function allDays() {
  const days = new Set(Object.keys(db.log));
  for (const log of Object.values(db.peers)) for (const k of Object.keys(log)) days.add(k);
  return [...days];
}

const dayKey = (t = Date.now()) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const card = (id) => db.cards[id] || newCard();

function todayLog() {
  const k = dayKey();
  return (db.log[k] ||= { n: 0, ok: 0, nw: 0 });
}

/** 记录一次作答。updateSchedule=false 用于错词强化（不打乱复习计划） */
function answer(id, rating, { correct, typed, updateSchedule = true } = {}) {
  const prev = card(id);
  const wasNew = prev.s === "new";
  let next = updateSchedule ? schedule(prev, rating) : { ...prev };
  if (correct === false) {
    next.wrongs = (next.wrongs || 0) + 1;
    if (typed) {
      const m = (db.misses[id] ||= []);
      const t = typed.trim().toLowerCase();
      if (t && !m.includes(t)) m.unshift(t);
      m.length = Math.min(m.length, 5);
    }
  }
  db.cards[id] = next;
  const l = todayLog();
  l.n += 1;
  if (correct ?? rating > 1) l.ok += 1;
  if (wasNew && updateSchedule) l.nw += 1;
  save();
  return next;
}

function inScope(w, scope) {
  if (scope === "all") return true;
  if (scope === "hard") return (card(w.id).wrongs || 0) > 0;
  return w.g === scope;
}

function counts(scope = db.settings.scope, now = Date.now()) {
  let due = 0, learn = 0, fresh = 0;
  for (const w of WORDS) {
    if (!inScope(w, scope)) continue;
    const c = card(w.id);
    if (c.s === "new") fresh++;
    else if (isLearning(c)) { if (c.due <= now + LEARN_AHEAD) learn++; }
    else if (c.due <= now) due++;
  }
  const newLeft = Math.max(0, db.settings.newPerDay - dayLog(dayKey()).nw);
  return { due, learn, fresh, newToday: Math.min(fresh, newLeft) };
}

/**
 * 取下一张卡。
 * 普通模式：到期学习卡 → 到期复习卡 → 新卡（受每日上限）→ 20 分钟内到期的学习卡
 * 强化模式(cram)：在 scope 内按错误次数排序循环，exclude 防止连续重复
 */
function nextCard({ scope, cram = false, exclude = new Set(), lastId = null }, now = Date.now()) {
  const pool = WORDS.filter((w) => inScope(w, scope));
  if (cram) {
    const rest = pool.filter((w) => !exclude.has(w.id));
    if (!rest.length) return null;
    rest.sort((a, b) => (card(b.id).wrongs || 0) - (card(a.id).wrongs || 0));
    return rest[0];
  }
  const notLast = (w) => w.id !== lastId;
  const learnDue = pool.filter((w) => isLearning(card(w.id)) && card(w.id).due <= now).sort((a, b) => card(a.id).due - card(b.id).due);
  const pick = learnDue.find(notLast);
  if (pick) return pick;
  const revDue = pool.filter((w) => card(w.id).s === "review" && card(w.id).due <= now).sort((a, b) => card(a.id).due - card(b.id).due);
  if (revDue.length) return revDue[0];
  const { newToday } = counts(scope, now);
  if (newToday > 0) {
    const fresh = pool.find((w) => card(w.id).s === "new");
    if (fresh) return fresh;
  }
  const ahead = pool
    .filter((w) => isLearning(card(w.id)) && card(w.id).due <= now + LEARN_AHEAD)
    .sort((a, b) => card(a.id).due - card(b.id).due);
  return ahead.find(notLast) || learnDue[0] || ahead[0] || null;
}

function stats() {
  let seen = 0, mature = 0, wrongWords = 0;
  for (const w of WORDS) {
    const c = card(w.id);
    if (c.s !== "new") seen++;
    if (isMature(c)) mature++;
    if ((c.wrongs || 0) > 0) wrongWords++;
  }
  // 连续打卡天数（今天没学则从昨天往前数）；所有设备合计
  let streak = 0;
  const t = new Date();
  if (!dayLog(dayKey(t)).n) t.setDate(t.getDate() - 1);
  while (dayLog(dayKey(t)).n) {
    streak++;
    t.setDate(t.getDate() - 1);
  }
  let n = 0, ok = 0;
  const since = Date.now() - 30 * 864e5;
  for (const k of allDays()) if (new Date(k).getTime() >= since) { const v = dayLog(k); n += v.n; ok += v.ok; }
  return { total: WORDS.length, seen, mature, wrongWords, streak, acc: n ? Math.round((ok / n) * 100) : null, today: dayLog(dayKey()).n };
}

function hardest(limit = 12) {
  return WORDS.map((w) => ({ w, c: card(w.id) }))
    .filter((x) => (x.c.wrongs || 0) > 0)
    .sort((a, b) => b.c.wrongs - a.c.wrongs || b.c.lapses - a.c.lapses)
    .slice(0, limit);
}

function exportData() {
  const { peers, ...own } = db;
  return JSON.stringify({ app: "pinxie", v: 2, at: new Date().toISOString(), ...own }, null, 2);
}

function importData(text) {
  const d = JSON.parse(text);
  if (!d || typeof d !== "object" || typeof d.cards !== "object") throw new Error("文件格式不正确");
  // 导入 = 用备份替换当前进度。开启同步时，其他设备上更早的进度也会被替换
  const now = Date.now();
  // 只保留词库里存在的词，防止脏数据
  const cards = {};
  for (const [id, c] of Object.entries(d.cards)) if (WORD_MAP.has(id) && c && typeof c === "object") cards[id] = { ...newCard(), ...c, u: now };
  const log = {};
  if (d.log && typeof d.log === "object") for (const [k, l] of Object.entries(d.log)) if (l && typeof l === "object") log[k] = { ...l, t: now };
  db.cards = cards;
  db.log = log;
  db.peers = {};
  db.misses = d.misses && typeof d.misses === "object" ? d.misses : {};
  // 原地更新，保持 app.js 里 S = db.settings 的引用有效
  Object.assign(db.settings, DEFAULTS, d.settings || {});
  db.resetAt = now;
  save();
}

function resetAll() {
  db.cards = {};
  db.log = {};
  db.peers = {};
  db.misses = {};
  db.resetAt = Date.now();
  save();
}

/* ---------- 同步适配（给 js/sync.js 的 createSync 用） ---------- */
const isObj = (o) => o && typeof o === "object" && !Array.isArray(o);

function syncPayload() {
  return {
    cards: db.cards, misses: db.misses,
    logs: { ...db.peers, [DEVICE_ID]: db.log },
    settings: pickSync(db.settings), settingsU: db.settingsU, resetAt: db.resetAt,
  };
}
function syncParse(d) {
  if (!isObj(d.cards)) throw new Error("缺少 cards");
  const cards = {};
  for (const [id, c] of Object.entries(d.cards)) if (WORD_MAP.has(id) && isObj(c) && typeof c.s === "string") cards[id] = c;
  const misses = {};
  if (isObj(d.misses)) for (const [id, m] of Object.entries(d.misses)) if (Array.isArray(m)) misses[id] = m.filter((x) => typeof x === "string").slice(0, 5);
  const logs = {};
  if (isObj(d.logs)) for (const [dev, log] of Object.entries(d.logs)) if (isObj(log)) {
    logs[dev] = {};
    for (const [k, l] of Object.entries(log)) if (/^\d{4}-\d{2}-\d{2}$/.test(k) && isObj(l)) logs[dev][k] = l;
  }
  return { cards, misses, logs, settings: isObj(d.settings) ? d.settings : {}, settingsU: +d.settingsU || 0, resetAt: +d.resetAt || 0 };
}
// 卡片：修改时间较新的为准；每日记录：每台设备每天取较新的一份；错拼：合并去重；
// 设置：整体以较新的为准；早于最近一次重置 / 导入的数据丢弃
function syncMerge(a, b) {
  const resetAt = Math.max(a.resetAt || 0, b.resetAt || 0);
  const cards = {};
  for (const src of [b.cards, a.cards]) for (const [id, c] of Object.entries(src)) {
    if ((c.u || 0) < resetAt) continue;
    const o = cards[id];
    if (!o || (c.u || 0) > (o.u || 0) || ((c.u || 0) === (o.u || 0) && JSON.stringify(c) > JSON.stringify(o))) cards[id] = c;
  }
  const misses = {};
  for (const id of new Set([...Object.keys(a.misses), ...Object.keys(b.misses)])) {
    if (!cards[id]) continue;
    const m = [...new Set([...(a.misses[id] || []), ...(b.misses[id] || [])])].slice(0, 5);
    if (m.length) misses[id] = m;
  }
  const logs = {};
  for (const dev of new Set([...Object.keys(a.logs), ...Object.keys(b.logs)])) {
    const out = {};
    for (const src of [b.logs[dev] || {}, a.logs[dev] || {}]) for (const [k, l] of Object.entries(src)) {
      if ((l.t || 0) < resetAt) continue;
      const o = out[k];
      if (!o || (l.t || 0) > (o.t || 0) || ((l.t || 0) === (o.t || 0) && (l.n || 0) > (o.n || 0))) out[k] = l;
    }
    if (Object.keys(out).length) logs[dev] = out;
  }
  const newer = (b.settingsU || 0) > (a.settingsU || 0) ? b : a;
  return { cards, misses, logs, settings: { ...a.settings, ...newer.settings }, settingsU: Math.max(a.settingsU || 0, b.settingsU || 0), resetAt };
}
function syncCanon(d) {
  const sortObj = (o) => Object.keys(o).sort().map((k) => [k, o[k]]);
  const logs = Object.keys(d.logs).sort().map((dev) => [dev, sortObj(d.logs[dev]).map(([k, l]) => [k, l.n || 0, l.ok || 0, l.nw || 0, l.bonus || 0, l.t || 0])]);
  return JSON.stringify([
    sortObj(d.cards).map(([id, c]) => [id, c.u || 0, sigWithout(c, "u")]),
    sortObj(d.misses), logs, SYNC_KEYS.map((k) => d.settings[k] ?? null), d.settingsU || 0, d.resetAt || 0,
  ]);
}
function syncAdopt(d) {
  db.cards = d.cards;
  db.misses = d.misses;
  db.log = d.logs[DEVICE_ID] || {};
  db.peers = Object.fromEntries(Object.entries(d.logs).filter(([dev]) => dev !== DEVICE_ID));
  for (const k of SYNC_KEYS) if (d.settings[k] !== undefined) db.settings[k] = d.settings[k];
  db.settingsU = d.settingsU;
  db.resetAt = d.resetAt;
  takeSnapshot();
  writeDB();
}

const Sync = createSync({
  app: "pinxie",
  file: "pinxie.json",
  accountKey: "pinxie.sync",
  changeEvent: "px:changed",
  payload: syncPayload,
  parse: syncParse,
  merge: syncMerge,
  canon: syncCanon,
  adopt: syncAdopt,
});
