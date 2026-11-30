// 间隔重复调度（SM-2 变体，与 Anki 默认行为接近）
// 评分：1 重来 Again · 2 困难 Hard · 3 良好 Good · 4 简单 Easy

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;

const LEARN_STEPS = [1 * MIN, 10 * MIN]; // 新词学习步长
const RELEARN_STEPS = [10 * MIN]; // 遗忘后重学步长
const LEARN_AHEAD = 20 * MIN; // 没有别的卡时，可提前学习 20 分钟内到期的卡
const START_EASE = 2.5;
const MIN_EASE = 1.3;
const EASY_GRAD_DAYS = 4;
const MAX_IVL = 365 * 3;

function newCard() {
  return { s: "new", due: 0, ivl: 0, ease: START_EASE, step: 0, reps: 0, lapses: 0, wrongs: 0, last: 0 };
}

// 学习阶段的随机扰动，避免同一天学的词永远挤在同一天复习
function fuzz(days) {
  if (days < 3) return days;
  const r = Math.max(1, Math.round(days * 0.05));
  return days + Math.round((Math.random() * 2 - 1) * r);
}

/** 返回评分后的新状态（不修改入参）。now 可注入便于测试。 */
function schedule(card, rating, now = Date.now(), { random = true } = {}) {
  const c = { ...card, reps: card.reps + 1, last: now };
  const f = random ? fuzz : (d) => d;

  if (c.s === "new" || c.s === "learn" || c.s === "relearn") {
    const steps = c.s === "relearn" ? RELEARN_STEPS : LEARN_STEPS;
    if (c.s === "new") c.s = "learn";
    if (rating === 1) {
      c.step = 0;
      c.due = now + steps[0];
    } else if (rating === 2) {
      // 困难：停在当前步，间隔取当前步与下一步的平均
      const cur = steps[c.step] ?? steps[steps.length - 1];
      const nxt = steps[c.step + 1] ?? cur * 1.5;
      c.due = now + Math.round((cur + nxt) / 2);
    } else if (rating === 3) {
      if (c.step + 1 < steps.length) {
        c.step += 1;
        c.due = now + steps[c.step];
      } else {
        c.ivl = c.s === "relearn" ? Math.max(1, c.ivl) : 1;
        c.s = "review";
        c.step = 0;
        c.due = now + c.ivl * DAY;
      }
    } else {
      c.ivl = c.s === "relearn" ? Math.max(1, c.ivl + 1) : EASY_GRAD_DAYS;
      c.s = "review";
      c.step = 0;
      c.due = now + c.ivl * DAY;
    }
    return c;
  }

  // review 阶段
  const elapsed = Math.max(0, (now - card.last) / DAY);
  const overdueBonus = Math.max(0, elapsed - card.ivl);
  if (rating === 1) {
    c.lapses += 1;
    c.ease = Math.max(MIN_EASE, c.ease - 0.2);
    c.ivl = Math.max(1, Math.round(c.ivl * 0.5));
    c.s = "relearn";
    c.step = 0;
    c.due = now + RELEARN_STEPS[0];
    return c;
  }
  let ivl;
  // 保证 困难 < 良好 < 简单，且都至少比当前间隔多 1 天
  const hardIvl = Math.max(c.ivl + 1, Math.round(c.ivl * 1.2));
  const goodIvl = Math.max(hardIvl + 1, Math.round((c.ivl + overdueBonus / 2) * c.ease));
  const easyIvl = Math.max(goodIvl + 1, Math.round((c.ivl + overdueBonus) * c.ease * 1.3));
  if (rating === 2) {
    ivl = hardIvl;
    c.ease = Math.max(MIN_EASE, c.ease - 0.15);
  } else if (rating === 3) {
    ivl = f(goodIvl);
  } else {
    ivl = f(easyIvl);
    c.ease += 0.15;
  }
  ivl = Math.min(MAX_IVL, Math.max(c.ivl + 1, Math.round(ivl)));
  c.ivl = ivl;
  c.due = now + ivl * DAY;
  return c;
}

/** 预览四个按钮各自对应的下次间隔（毫秒） */
function preview(card, now = Date.now()) {
  return [1, 2, 3, 4].map((r) => schedule(card, r, now, { random: false }).due - now);
}

function fmtInterval(ms) {
  if (ms < 60 * MIN) return `${Math.max(1, Math.round(ms / MIN))} 分钟`;
  if (ms < DAY) return `${Math.round(ms / (60 * MIN))} 小时`;
  const d = ms / DAY;
  if (d < 30) return `${Math.round(d)} 天`;
  if (d < 365) return `${(d / 30).toFixed(1).replace(/\.0$/, "")} 个月`;
  return `${(d / 365).toFixed(1).replace(/\.0$/, "")} 年`;
}

const isLearning = (c) => c.s === "learn" || c.s === "relearn";
const isMature = (c) => c.s === "review" && c.ivl >= 21;
