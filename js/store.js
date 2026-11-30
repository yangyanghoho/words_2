// 本地持久化 + 队列 + 统计

const KEY = "pinxie.v1";

const DEFAULTS = {
  theme: "system", // light | dark | system
  newPerDay: 20,
  voice: "en-GB",
  autoSpeak: true,
  mode: "spell", // spell | flip | choice
  scope: "all",
};

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY));
    if (raw && typeof raw === "object") {
      return { cards: raw.cards || {}, log: raw.log || {}, settings: { ...DEFAULTS, ...(raw.settings || {}) }, misses: raw.misses || {} };
    }
  } catch {}
  return { cards: {}, log: {}, settings: { ...DEFAULTS }, misses: {} };
}

const db = load();

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(db));
  } catch (e) {
    console.warn("保存失败", e);
  }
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
  const newLeft = Math.max(0, db.settings.newPerDay - (db.log[dayKey()]?.nw || 0));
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
  // 连续打卡天数（今天没学则从昨天往前数）
  let streak = 0;
  const t = new Date();
  if (!db.log[dayKey(t)]?.n) t.setDate(t.getDate() - 1);
  while (db.log[dayKey(t)]?.n) {
    streak++;
    t.setDate(t.getDate() - 1);
  }
  let n = 0, ok = 0;
  const since = Date.now() - 30 * 864e5;
  for (const [k, v] of Object.entries(db.log)) if (new Date(k).getTime() >= since) { n += v.n; ok += v.ok; }
  return { total: WORDS.length, seen, mature, wrongWords, streak, acc: n ? Math.round((ok / n) * 100) : null, today: db.log[dayKey()]?.n || 0 };
}

function hardest(limit = 12) {
  return WORDS.map((w) => ({ w, c: card(w.id) }))
    .filter((x) => (x.c.wrongs || 0) > 0)
    .sort((a, b) => b.c.wrongs - a.c.wrongs || b.c.lapses - a.c.lapses)
    .slice(0, limit);
}

function exportData() {
  return JSON.stringify({ app: "pinxie", v: 1, at: new Date().toISOString(), ...db }, null, 2);
}

function importData(text) {
  const d = JSON.parse(text);
  if (!d || typeof d !== "object" || typeof d.cards !== "object") throw new Error("文件格式不正确");
  // 只保留词库里存在的词，防止脏数据
  const cards = {};
  for (const [id, c] of Object.entries(d.cards)) if (WORD_MAP.has(id) && c && typeof c === "object") cards[id] = { ...newCard(), ...c };
  db.cards = cards;
  db.log = d.log && typeof d.log === "object" ? d.log : {};
  db.misses = d.misses && typeof d.misses === "object" ? d.misses : {};
  db.settings = { ...DEFAULTS, ...(d.settings || {}) };
  save();
}

function resetAll() {
  db.cards = {};
  db.log = {};
  db.misses = {};
  save();
}
