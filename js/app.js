
const VERSION = "1.3.0";
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const main = $("#main");
const S = db.settings;

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const ICON = {
  speak: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4zM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/></svg>',
  bulb: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/></svg>',
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  chev: '<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>',
  fire: '<svg viewBox="0 0 24 24" aria-hidden="true" style="width:15px;height:15px"><path d="M12 22c4 0 7-3 7-7 0-5-5-7-5-12-3 2-5 5-5 8-1-1-2-2-2-4-2 2-2 5-2 8 0 4 3 7 7 7z"/></svg>',
};
const MODES = { spell: "拼写", flip: "翻卡", choice: "选择" };
const groupName = (id) => (id === "all" ? "全部" : id === "hard" ? "错词本" : GROUPS.find((g) => g.id === id)?.name || id);

/* ============ 主题 ============ */
const mq = matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  const t = S.theme === "system" ? (mq.matches ? "dark" : "light") : S.theme;
  document.documentElement.dataset.theme = t;
  $('meta[name="theme-color"]').content = t === "dark" ? "#0b0d14" : "#f5f6fa";
}
mq.addEventListener?.("change", () => S.theme === "system" && applyTheme());
$("#themeBtn").addEventListener("click", () => {
  S.theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  save();
  applyTheme();
  if (view === "settings") renderSettings();
});
applyTheme();

/* ============ Toast ============ */
let toastTimer;
function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2200);
}

/* ============ 发音（Web Speech API）============ */
let voices = [];
const loadVoices = () => (voices = window.speechSynthesis?.getVoices() || []);
if ("speechSynthesis" in window) {
  loadVoices();
  speechSynthesis.addEventListener?.("voiceschanged", loadVoices);
}
function speak(text, btn) {
  if (!("speechSynthesis" in window)) return toast("当前浏览器不支持发音");
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = S.voice;
  u.rate = 0.9;
  const v =
    voices.find((x) => x.lang.replace("_", "-") === S.voice && /natural|online|enhanced|premium/i.test(x.name)) ||
    voices.find((x) => x.lang.replace("_", "-") === S.voice) ||
    voices.find((x) => x.lang.startsWith("en"));
  if (v) u.voice = v;
  if (btn) {
    btn.classList.add("playing");
    u.onend = u.onerror = () => btn.classList.remove("playing");
  }
  speechSynthesis.speak(u);
}

/* ============ 路由 ============ */
let view = "home";
function go(v) {
  if (location.hash !== "#" + v) location.hash = v;
  else route();
}
function route() {
  const v = location.hash.slice(1) || "home";
  if (v === "study" && !session) return go("home");
  view = v;
  if (v !== "study") {
    session = null;
    document.body.classList.remove("studying");
  }
  $$(".tab").forEach((t) => (t.dataset.view === v ? t.setAttribute("aria-current", "page") : t.removeAttribute("aria-current")));
  ({ home: renderHome, words: renderWords, settings: renderSettings, study: renderStudy }[v] || renderHome)();
  window.scrollTo({ top: 0 });
}
$$(".tab").forEach((t) => t.addEventListener("click", () => go(t.dataset.view)));
addEventListener("hashchange", route);

/* ============ 首页 ============ */
function heatmap() {
  const weeks = innerWidth < 480 ? 15 : 20;
  const end = new Date();
  const start = new Date(end);
  start.setDate(end.getDate() - end.getDay() - (weeks - 1) * 7);
  const lv = (n) => (n === 0 ? 0 : n < 10 ? 1 : n < 30 ? 2 : n < 60 ? 3 : 4);
  let html = "";
  const today = dayKey();
  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    const k = dayKey(d);
    const n = dayLog(k).n;
    html += `<i data-l="${lv(n)}" class="${k === today ? "today" : ""}" title="${k}：${n} 次"></i>`;
  }
  return html;
}

function renderHome() {
  const scope = S.scope;
  const c = counts(scope);
  const st = stats();
  const hard = hardest(12);
  const now = new Date();
  const hr = now.getHours();
  const hi = hr < 6 ? "夜深了" : hr < 11 ? "早上好" : hr < 14 ? "中午好" : hr < 18 ? "下午好" : "晚上好";
  const cram = scope === "hard";
  const pending = c.due + c.learn;
  const total = cram ? WORDS.filter((w) => inScope(w, "hard")).length : pending + c.newToday;
  const title = cram
    ? total ? `错词本里有 ${total} 个词，再拼几遍就记住了` : "错词本是空的，继续保持"
    : total ? `今天有 ${total} 个词在等你` : "今天的任务全部完成 🎉";
  const dateStr = now.toLocaleDateString("zh-CN", { month: "long", day: "numeric", weekday: "long" });

  const groupCount = (id) => WORDS.filter((w) => inScope(w, id)).length;
  const chips = ["all", ...GROUPS.map((g) => g.id), "hard"]
    .map((id) => `<button class="chip" data-scope="${id}" aria-pressed="${id === scope}">${esc(groupName(id))}<span class="n">${groupCount(id)}</span></button>`)
    .join("");

  main.innerHTML = `
  <section class="view">
    <div class="hero">
      <div class="date">${esc(dateStr)} · ${hi}</div>
      <h1>${esc(title)}</h1>
      <div class="nums">
        ${cram
          ? `<div class="num"><b>${total}</b><span>错词</span></div>`
          : `<div class="num"><b>${pending}</b><span>待复习</span></div><div class="num"><b>${c.newToday}</b><span>新词</span></div>`}
        <div class="num"><b>${st.today}</b><span>今日已练</span></div>
      </div>
      <div class="row">
        <div class="seg" role="group" aria-label="练习模式">
          ${Object.entries(MODES).map(([k, v]) => `<button data-mode="${k}" aria-pressed="${S.mode === k}">${v}</button>`).join("")}
        </div>
        ${total
          ? `<button class="btn white" id="startBtn">${cram ? "开始强化" : "开始学习"} →</button>`
          : cram ? "" : `<button class="btn white" id="moreBtn">${c.fresh ? "再学 10 个新词" : "全部学完啦"}</button>`}
      </div>
    </div>

    <div class="panel">
      <h2>练习范围 <span class="sub">${esc(scopeDesc(scope))}</span></h2>
      <div class="chips" role="group" aria-label="练习范围">${chips}</div>
    </div>

    <div class="grid">
      <div class="stat"><div class="k">${ICON.fire} 连续打卡</div><div class="v">${st.streak}<small>天</small></div></div>
      <div class="stat"><div class="k">已学</div><div class="v">${st.seen}<small>/ ${st.total}</small></div><div class="bar"><i style="width:${(st.seen / st.total) * 100}%"></i></div></div>
      <div class="stat"><div class="k">已掌握（间隔≥21天）</div><div class="v">${st.mature}</div><div class="bar"><i style="width:${(st.mature / st.total) * 100}%"></i></div></div>
      <div class="stat"><div class="k">近 30 天正确率</div><div class="v">${st.acc ?? "–"}<small>${st.acc == null ? "" : "%"}</small></div></div>
    </div>

    <div class="panel">
      <h2>学习记录 <span class="sub">最近 ${innerWidth < 480 ? 15 : 20} 周</span></h2>
      <div class="heat" aria-label="每日练习热力图">${heatmap()}</div>
      <div class="legend">少 <i style="background:var(--heat-0)"></i><i style="background:var(--heat-1)"></i><i style="background:var(--heat-2)"></i><i style="background:var(--heat-3)"></i><i style="background:var(--heat-4)"></i> 多</div>
    </div>

    <div class="panel">
      <h2>我的高频错词 <span class="sub">${st.wrongWords} 个词拼错过</span></h2>
      ${hard.length
        ? `<div class="hard-list">${hard
            .map(({ w, c }) => {
              const mine = db.misses[w.id]?.[0];
              return `<div class="hard-item"><div><b>${esc(w.w)}</b><div class="x">${esc(mine || w.wrong[0] || "")}</div></div><span class="cnt">×${c.wrongs}</span></div>`;
            })
            .join("")}</div>
          <button class="btn ghost sm" id="cramBtn" style="margin-top:14px">强化这些错词</button>`
        : `<div class="empty"><span class="emo">✍️</span>还没有拼错记录。开始拼写练习后，你拼错的词会出现在这里。</div>`}
    </div>
  </section>`;

  $$("[data-mode]", main).forEach((b) =>
    b.addEventListener("click", () => {
      S.mode = b.dataset.mode;
      save();
      $$("[data-mode]", main).forEach((x) => x.setAttribute("aria-pressed", x === b));
    })
  );
  $$("[data-scope]", main).forEach((b) =>
    b.addEventListener("click", () => {
      S.scope = b.dataset.scope;
      save();
      renderHome();
    })
  );
  $("#startBtn")?.addEventListener("click", () => startSession());
  $("#moreBtn")?.addEventListener("click", () => {
    if (!c.fresh) return toast("这个范围的词已经全部学过了");
    // 再放宽 10 个新词额度：记在本设备当天的 bonus 里（多设备合计时扣除），不改已学数量
    const l = todayLog();
    const eff = dayLog(dayKey()).nw;
    l.bonus = (l.bonus || 0) + (eff - Math.max(0, Math.min(eff, S.newPerDay) - 10));
    save();
    startSession();
  });
  $("#cramBtn")?.addEventListener("click", () => {
    S.scope = "hard";
    save();
    startSession();
  });
}

function scopeDesc(id) {
  if (id === "all") return `${WORDS.length} 个高频易错词`;
  if (id === "hard") return "只练拼错过的词，不影响复习计划";
  return GROUPS.find((g) => g.id === id)?.desc || "";
}

/* ============ 学习 ============ */
let session = null;

function startSession() {
  const scope = S.scope;
  session = { scope, mode: S.mode, cram: scope === "hard", seen: new Set(), done: 0, lastId: null, w: null };
  document.body.classList.add("studying");
  go("study");
}

function renderStudy() {
  if (!session) return go("home");
  const w = nextCard({ scope: session.scope, cram: session.cram, exclude: session.seen, lastId: session.lastId });
  if (!w) return renderDone();
  session.w = w;
  session.phase = "front";
  session.hint = 0;
  session.typed = "";
  session.correct = null;
  session.retyped = false;
  if (session.cram) session.seen.add(w.id);
  if (session.mode === "choice") session.opts = choices(w);

  const c = card(w.id);
  const cnt = counts(session.scope);
  const type = c.s === "new" ? "new" : isLearning(c) ? "learn" : "review";
  const badge = { new: ["new", "新词"], learn: ["learn", "学习中"], review: ["review", "复习"] }[type];

  main.innerHTML = `
  <section class="view study">
    <div class="study-top">
      <button class="icon-btn" id="quitBtn" aria-label="结束本轮">${ICON.close}</button>
      ${session.cram
        ? `<div class="counters"><span>错词强化 · 第 ${session.seen.size} / ${WORDS.filter((x) => inScope(x, "hard")).length} 个</span></div>`
        : `<div class="counters" aria-label="新词 / 学习中 / 待复习">
            <span class="c-new" data-cur="${+(type === "new")}" title="新词">${cnt.newToday}</span>
            <span class="c-learn" data-cur="${+(type === "learn")}" title="学习中">${cnt.learn}</span>
            <span class="c-due" data-cur="${+(type === "review")}" title="待复习">${cnt.due}</span>
          </div>`}
      <div class="grow"></div>
      <span class="mode-tag">${MODES[session.mode]} · 已完成 ${session.done}</span>
    </div>
    <div class="scene">
      <div class="flip card-enter" id="flip">
        <div class="face front" id="front">${frontHTML(w, badge)}</div>
        <div class="face back" id="back" inert></div>
      </div>
    </div>
    <div id="actions"></div>
    <div class="kbd-hint" id="kbdHint"></div>
  </section>`;

  $("#quitBtn").addEventListener("click", () => go("home"));
  bindFront(w);
}

function clozeHTML(w, reveal = false) {
  return cloze(w.ex, w.w)
    .map((p) => (p.blank ? (reveal ? `<mark>${esc(p.blank)}</mark>` : `<span class="blank" aria-label="空格">${"·".repeat(Math.min(p.blank.length, 14))}</span>`) : esc(p.text)))
    .join("");
}

function frontHTML(w, [cls, label]) {
  const grp = GROUPS.find((g) => g.id === w.g)?.name;
  const head = `
    <div class="badges"><span class="badge ${cls}">${label}</span><span class="badge">${esc(grp)}</span>${w.w.includes(" ") ? '<span class="badge">词组</span>' : ""}</div>
    <div class="prompt-zh"><span class="pos">${esc(w.pos)}</span>${esc(w.zh)}</div>
    <p class="example">${clozeHTML(w)}</p>`;

  if (session.mode === "spell") {
    return `${head}
      <div class="meta-line">
        <button class="speak" id="spk">${ICON.speak} 听发音</button>
        <span>${[...w.w].filter((ch) => /\p{L}/u.test(ch)).length} 个字母</span>
      </div>
      <div class="spacer"></div>
      <form class="spell-box" id="spellForm" autocomplete="off">
        <label class="sr-only" for="spellIn">输入拼写</label>
        <input class="spell-input" id="spellIn" type="text" inputmode="text" enterkeyhint="done"
          autocapitalize="off" autocorrect="off" autocomplete="off" spellcheck="false"
          placeholder="${"_".repeat(Math.min(w.w.length, 16))}" />
        <div class="hint-line" id="hintLine" aria-live="polite"></div>
        <div class="spell-actions">
          <button type="button" class="btn ghost" id="hintBtn">${ICON.bulb} 提示</button>
          <button type="button" class="btn ghost" id="giveUp">不会</button>
          <button type="submit" class="btn primary">检查</button>
        </div>
      </form>`;
  }
  if (session.mode === "choice") {
    return `${head}
      <div class="meta-line">哪个拼写是正确的？</div>
      <div class="spacer"></div>
      <div class="options">${session.opts.map((o, i) => `<button class="opt" data-i="${i}"><kbd>${i + 1}</kbd>${esc(o.v)}</button>`).join("")}</div>`;
  }
  return `${head}
    <div class="meta-line">在心里拼出这个词，或者拿笔写一遍，然后翻面核对。</div>
    <div class="spacer"></div>
    <button class="btn primary block reveal-btn" id="revealBtn">翻面看答案</button>`;
}

function bindFront(w) {
  const mode = session.mode;
  if (mode === "spell") {
    const input = $("#spellIn");
    const spk = $("#spk");
    spk.addEventListener("click", () => {
      speak(w.w, spk);
      input.focus();
    });
    if (S.autoSpeak) setTimeout(() => speak(w.w, spk), 250);
    // 移动端自动弹键盘会遮挡题目，只在有物理键盘的设备上自动聚焦
    if (matchMedia("(hover: hover)").matches) input.focus({ preventScroll: true });
    $("#hintBtn").addEventListener("click", () => {
      const letters = w.w;
      session.hint = Math.min(letters.length - 1, session.hint + 1);
      $("#hintLine").textContent = letters.slice(0, session.hint) + " " + "_".repeat(letters.length - session.hint).split("").join(" ");
      input.focus();
    });
    $("#giveUp").addEventListener("click", () => reveal(false, ""));
    $("#spellForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const v = input.value;
      if (!v.trim()) {
        input.classList.add("bad");
        $("#flip").classList.remove("shake");
        void $("#flip").offsetWidth;
        $("#flip").classList.add("shake");
        return;
      }
      reveal(isCorrect(v, w), v);
    });
    setHint("Enter 检查 · Esc 退出");
  } else if (mode === "choice") {
    $$(".opt", main).forEach((b) => b.addEventListener("click", () => pick(+b.dataset.i)));
    setHint("按 1–4 选择 · Esc 退出");
  } else {
    $("#revealBtn").addEventListener("click", () => reveal(null));
    setHint("空格 / Enter 翻面 · Esc 退出");
  }
}

function pick(i) {
  if (session.phase !== "front") return;
  const o = session.opts[i];
  $$(".opt", main).forEach((b, j) => {
    b.disabled = true;
    if (session.opts[j].ok) b.classList.add("ok");
    else if (j === i) b.classList.add("bad");
  });
  session.phase = "picked";
  setTimeout(() => reveal(o.ok, o.ok ? "" : o.v), o.ok ? 450 : 900);
}

function setHint(t) {
  const el = $("#kbdHint");
  if (el) el.textContent = t;
}

function reveal(correct, typed = "") {
  const w = session.w;
  session.phase = "back";
  session.correct = correct;
  session.typed = typed;
  const back = $("#back");
  back.innerHTML = backHTML(w, correct, typed);
  back.inert = false;
  $("#front").inert = true;
  $("#flip").classList.add("flipped");
  if (S.autoSpeak && session.mode !== "spell") setTimeout(() => speak(w.w, $("#spk2")), 350);
  else if (session.mode === "spell" && correct === false && S.autoSpeak) setTimeout(() => speak(w.w, $("#spk2")), 450);

  $("#spk2").addEventListener("click", () => speak(w.w, $("#spk2")));

  // 拼错了：要求照着再拼一遍，强化肌肉记忆
  const needRetype = session.mode === "spell" && correct === false;
  if (needRetype) {
    const ri = $("#retypeIn");
    setTimeout(() => ri.focus({ preventScroll: true }), 600);
    ri.addEventListener("input", () => {
      if (isCorrect(ri.value, w)) {
        ri.classList.add("ok");
        ri.disabled = true;
        session.retyped = true;
        $("#retypeMsg").textContent = "✓ 很好，记住这个手感。";
        renderActions();
      }
    });
    $("#skipRetype").addEventListener("click", () => {
      session.retyped = true;
      renderActions();
    });
  }
  renderActions();
  // 小屏翻面后把评分按钮带到视野里
  if (innerWidth < 720) setTimeout(() => $("#flip").scrollIntoView({ behavior: "smooth", block: "start" }), 650);
}

function backHTML(w, correct, typed) {
  const mine = (db.misses[w.id] || []).filter((x) => x !== typed.toLowerCase());
  const commons = w.wrong.filter((x) => !mine.includes(x.toLowerCase()));
  let diffBlock = "";
  if (session.mode === "spell" && typed) {
    const target = isCorrect(typed, w) && w.alt.some((a) => a.toLowerCase() === typed.trim().toLowerCase()) ? w.alt.find((a) => a.toLowerCase() === typed.trim().toLowerCase()) : w.w;
    const { ops } = diff(typed, target);
    diffBlock = `
      <div class="diff" aria-label="你的拼写对比">${ops
        .map((o) =>
          o.t === "ok" ? `<span class="ok">${esc(o.c)}</span>`
          : o.t === "sub" ? `<span class="sub" data-u="${esc(o.u)}">${esc(o.c)}</span>`
          : o.t === "miss" ? `<span class="miss" title="漏了这个字母">${esc(o.c)}</span>`
          : `<span class="extra" title="多写了这个字母">${esc(o.u)}</span>`
        )
        .join("")}</div>
      ${correct ? "" : `<div class="diff-legend"><span><i style="background:var(--bad)"></i>写错</span><span><i style="background:var(--warn)"></i>漏写</span><span><i style="background:var(--muted)"></i>多写（划线）</span></div>`}`;
  } else if (session.mode === "spell" && correct === false) {
    diffBlock = `<div class="diff-legend" style="margin-top:12px">没关系，下面照着拼一遍。</div>`;
  }

  const verdict =
    correct === true ? '<span class="badge review">✓ 拼对了</span>'
    : correct === false ? `<span class="badge learn">✗ ${typed ? "拼错了" : "需要加强"}</span>`
    : "";

  return `
    <div class="badges">${verdict}${session.hint ? `<span class="badge">用了 ${session.hint} 次提示</span>` : ""}</div>
    <div class="answer-word">
      <h2>${esc(w.w)}</h2>
      <button class="speak" id="spk2" aria-label="朗读 ${esc(w.w)}">${ICON.speak}</button>
      ${w.alt.length ? `<span class="alt">美式也写 <b>${esc(w.alt.join(" / "))}</b></span>` : ""}
    </div>
    <p class="answer-zh"><span class="pos">${esc(w.pos)}</span>${esc(w.zh)}</p>
    ${diffBlock}
    <div class="tip">${ICON.bulb}<div>${esc(w.tip)}</div></div>
    ${mine.length || commons.length || (typed && !correct)
      ? `<div class="wrongs">别写成：${typed && !correct ? `<s class="mine" title="你这次的拼写">${esc(typed.trim())}</s>` : ""}${mine.map((x) => `<s class="mine" title="你以前拼错过">${esc(x)}</s>`).join("")}${commons.map((x) => `<s>${esc(x)}</s>`).join("")}</div>`
      : ""}
    <p class="example">${clozeHTML(w, true)}</p>
    ${session.mode === "spell" && correct === false
      ? `<div class="retype">
          <p id="retypeMsg">照着正确拼写再打一遍 👇</p>
          <label class="sr-only" for="retypeIn">再拼一遍</label>
          <input class="spell-input" id="retypeIn" type="text" autocapitalize="off" autocorrect="off" autocomplete="off" spellcheck="false" placeholder="${esc(w.w)}" />
          <div style="text-align:right;margin-top:6px"><button class="btn sm ghost" id="skipRetype">跳过</button></div>
        </div>`
      : ""}
    <div class="spacer"></div>`;
}

function suggested() {
  if (session.correct === false) return 1;
  if (session.correct === true) return session.hint ? 2 : 3;
  return 0;
}

function renderActions() {
  const el = $("#actions");
  if (session.phase !== "back") return (el.innerHTML = "");
  const waitRetype = session.mode === "spell" && session.correct === false && !session.retyped;
  if (waitRetype) {
    el.innerHTML = "";
    return setHint("先照着拼一遍，或点「跳过」");
  }
  if (session.cram) {
    el.innerHTML = `<button class="btn primary block" id="nextBtn" style="margin-top:16px">下一个 →</button>`;
    $("#nextBtn").addEventListener("click", () => rate(0));
    $("#nextBtn").focus({ preventScroll: true });
    return setHint("Enter 下一个 · Esc 退出");
  }
  const iv = preview(card(session.w.id));
  const sug = suggested();
  const names = ["重来", "困难", "良好", "简单"];
  el.innerHTML = `<div class="rate" role="group" aria-label="记忆评分">${names
    .map((n, i) => `<button class="r${i + 1}${sug === i + 1 ? " suggest" : ""}" data-r="${i + 1}">${n}<small>${fmtInterval(iv[i])}</small></button>`)
    .join("")}</div>`;
  $$(".rate button", el).forEach((b) => b.addEventListener("click", () => rate(+b.dataset.r)));
  setHint(`按 1–4 评分${sug ? ` · Enter = ${names[sug - 1]}` : ""} · Esc 退出`);
}

function rate(r) {
  if (!session || session.phase !== "back") return;
  session.phase = "rated";
  const w = session.w;
  const correct = session.correct ?? (session.cram ? undefined : r > 1);
  answer(w.id, session.cram ? 1 : r, { correct, typed: session.typed, updateSchedule: !session.cram });
  session.done++;
  session.lastId = w.id;
  window.scrollTo({ top: 0 });
  renderStudy();
}

function renderDone() {
  const st = stats();
  main.innerHTML = `
  <section class="view study">
    <div class="panel done">
      <div class="emo">${session.done ? "🎉" : "☕"}</div>
      <h2>${session.done ? `本轮完成 ${session.done} 个` : "现在没有需要学习的词"}</h2>
      <p>${session.cram ? "错词都过了一遍。隔一段时间再来，效果更好。" : `已连续打卡 ${st.streak} 天。学习中的词会在几分钟后再次出现，复习词按间隔自动安排。`}</p>
      <div class="row">
        <button class="btn primary" id="homeBtn">回到首页</button>
        ${session.mode !== "spell" ? `<button class="btn ghost" id="spellAgain">换拼写模式</button>` : ""}
      </div>
    </div>
  </section>`;
  $("#homeBtn").addEventListener("click", () => go("home"));
  $("#spellAgain")?.addEventListener("click", () => {
    S.mode = "spell";
    save();
    go("home");
  });
  setHint("");
}

/* 键盘快捷键 */
addEventListener("keydown", (e) => {
  if (view !== "study" || !session) return;
  const inInput = e.target instanceof HTMLInputElement && !e.target.disabled;
  if (e.key === "Escape") return go("home");
  if (session.phase === "front") {
    if (session.mode === "flip" && (e.key === " " || e.key === "Enter")) {
      e.preventDefault();
      reveal(null);
    } else if (session.mode === "choice" && /^[1-4]$/.test(e.key)) pick(+e.key - 1);
    return;
  }
  if (session.phase !== "back" || inInput) return;
  if (session.mode === "spell" && session.correct === false && !session.retyped) return;
  if (session.cram) {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); rate(0); }
    return;
  }
  if (/^[1-4]$/.test(e.key)) rate(+e.key);
  else if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    rate(suggested() || 3);
  }
});

/* ============ 词库 ============ */
let wf = { q: "", g: "all", open: null, limit: 120 };

function statusOf(c) {
  if (c.s === "new") return ["", "未学"];
  if (isLearning(c)) return ["learn", "学习中"];
  if (isMature(c)) return ["mature", "已掌握"];
  return ["review", "复习中"];
}

function dueText(c) {
  if (c.s === "new") return "还没学过";
  const ms = c.due - Date.now();
  return ms <= 0 ? "现在到期" : `${fmtInterval(ms)}后复习`;
}

function renderWords() {
  main.innerHTML = `
  <section class="view">
    <label class="search">${ICON.search}<span class="sr-only">搜索单词</span>
      <input id="q" type="search" placeholder="搜索单词、中文或错误拼写…" value="${esc(wf.q)}"
        autocapitalize="off" autocorrect="off" spellcheck="false" />
    </label>
    <div class="chips" role="group" aria-label="分组">${["all", ...GROUPS.map((g) => g.id), "hard"]
      .map((id) => `<button class="chip" data-g="${id}" aria-pressed="${wf.g === id}">${esc(groupName(id))}</button>`)
      .join("")}</div>
    <div class="legend-dots"><span><i class="dot"></i>未学</span><span><i class="dot learn"></i>学习中</span><span><i class="dot review"></i>复习中</span><span><i class="dot mature"></i>已掌握</span></div>
    <div class="list" id="list"></div>
  </section>`;
  const q = $("#q");
  q.addEventListener("input", () => {
    wf.q = q.value;
    wf.limit = 120;
    renderList();
  });
  $$("[data-g]", main).forEach((b) =>
    b.addEventListener("click", () => {
      wf.g = b.dataset.g;
      wf.limit = 120;
      $$("[data-g]", main).forEach((x) => x.setAttribute("aria-pressed", x === b));
      renderList();
    })
  );
  renderList();
}

function renderList() {
  const q = wf.q.trim().toLowerCase();
  const all = WORDS.filter((w) => inScope(w, wf.g)).filter(
    (w) => !q || w.w.toLowerCase().includes(q) || w.zh.includes(q) || w.wrong.some((x) => x.toLowerCase().includes(q)) || w.alt.some((x) => x.toLowerCase().includes(q))
  );
  const list = all.slice(0, wf.limit);
  const el = $("#list");
  if (!all.length) {
    el.innerHTML = `<div class="empty"><span class="emo">🔍</span>${wf.g === "hard" && !q ? "还没有拼错过的词" : "没有找到匹配的词"}</div>`;
    return;
  }
  el.innerHTML =
    list
      .map((w) => {
        const c = card(w.id);
        const [cls, label] = statusOf(c);
        const open = wf.open === w.id;
        const mine = db.misses[w.id] || [];
        return `<div class="item${open ? " open" : ""}" data-id="${esc(w.id)}">
          <button aria-expanded="${open}"><i class="dot ${cls}" title="${label}"></i><span class="w">${esc(w.w)}</span><span class="z">${esc(w.zh)}</span>${ICON.chev}</button>
          ${open ? `<div class="detail">
            <div class="tip">${ICON.bulb}<div>${esc(w.tip)}</div></div>
            ${w.wrong.length || mine.length ? `<div class="wrongs">别写成：${mine.map((x) => `<s class="mine" title="你拼错过">${esc(x)}</s>`).join("")}${w.wrong.filter((x) => !mine.includes(x.toLowerCase())).map((x) => `<s>${esc(x)}</s>`).join("")}</div>` : ""}
            <p class="example">${clozeHTML(w, true)}</p>
            <div class="row">
              <button class="speak" data-say="${esc(w.w)}">${ICON.speak} 发音</button>
              <span>${esc(w.pos)}</span>·<span>${label}</span>·<span>${dueText(c)}</span>${c.wrongs ? `·<span style="color:var(--bad)">拼错 ${c.wrongs} 次</span>` : ""}
              ${w.alt.length ? `·<span>美式 ${esc(w.alt.join(" / "))}</span>` : ""}
            </div>
          </div>` : ""}
        </div>`;
      })
      .join("") +
    `<div class="list-foot">${all.length > list.length ? `<button class="btn sm ghost" id="moreW">再显示 ${Math.min(120, all.length - list.length)} 个（共 ${all.length}）</button>` : `共 ${all.length} 个词`}</div>`;

  $$(".item > button", el).forEach((b) =>
    b.addEventListener("click", () => {
      const id = b.parentElement.dataset.id;
      wf.open = wf.open === id ? null : id;
      renderList();
    })
  );
  $$("[data-say]", el).forEach((b) => b.addEventListener("click", () => speak(b.dataset.say, b)));
  $("#moreW")?.addEventListener("click", () => {
    wf.limit += 120;
    renderList();
  });
}

/* ============ 设置 ============ */
let installEvt = null;
addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installEvt = e;
  if (view === "settings") renderSettings();
});

function seg(name, opts, cur) {
  return `<div class="seg" role="group">${opts.map(([v, l]) => `<button data-${name}="${v}" aria-pressed="${String(cur) === String(v)}">${l}</button>`).join("")}</div>`;
}

function renderSettings() {
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  main.innerHTML = `
  <section class="view">
    <div class="panel">
      <h2>外观</h2>
      <div class="set-row"><div class="lbl"><b>主题</b><span>右上角按钮也可以快速切换</span></div>
        ${seg("th", [["light", "浅色"], ["dark", "深色"], ["system", "跟随系统"]], S.theme)}</div>
    </div>
    <div class="panel">
      <h2>学习</h2>
      <div class="set-row"><div class="lbl"><b>每日新词</b><span>复习词不限量，按间隔自动安排</span></div>
        ${seg("np", [[10, "10"], [20, "20"], [30, "30"], [50, "50"]], S.newPerDay)}</div>
      <div class="set-row"><div class="lbl"><b>发音</b><span>使用系统自带的语音引擎</span></div>
        ${seg("voice", [["en-GB", "英音"], ["en-US", "美音"]], S.voice)}</div>
      <div class="set-row"><div class="lbl"><b>自动朗读</b><span>拼写模式出题时、其他模式翻面时自动发音</span></div>
        <button class="switch" role="switch" id="autoSpeak" aria-checked="${S.autoSpeak}" aria-label="自动朗读"></button></div>
    </div>
    ${syncPanelHTML()}
    <div class="panel">
      <h2>数据</h2>
      <div class="set-row"><div class="lbl"><b>备份与恢复</b><span>${Sync.account() ? "已开启同步，WebDAV 上也有一份；导入会替换所有设备上的进度" : "进度保存在本机浏览器里，换设备前先导出"}</span></div>
        <div class="btn-row">
          <button class="btn sm ghost" id="exp">导出</button>
          <label class="btn sm ghost" for="impFile" tabindex="0">导入</label>
          <input type="file" id="impFile" accept="application/json,.json" hidden />
        </div></div>
      <div class="set-row"><div class="lbl"><b>持久化存储</b><span id="persistState">检查中…</span></div>
        <button class="btn sm ghost" id="persistBtn" hidden>申请</button></div>
      <div class="set-row"><div class="lbl"><b>重置进度</b><span>清空所有学习记录，词库不受影响${Sync.account() ? "；已开启同步，其他设备的进度也会清空" : ""}</span></div>
        <button class="btn sm danger" id="reset">重置</button></div>
    </div>
    <div class="panel">
      <h2>安装到桌面</h2>
      <div class="about">
        ${standalone ? "<p>✓ 已经以应用模式运行，断网也能用。</p>"
          : installEvt ? `<p>安装后可以从桌面直接打开，离线也能用。</p><button class="btn primary sm" id="install">安装应用</button>`
          : "<p>iPhone / iPad：Safari 里点「分享」→「添加到主屏幕」。<br>Android / 电脑：Chrome、Edge 地址栏右侧的安装图标，或菜单里的「安装应用」。</p>"}
      </div>
    </div>
    <div class="panel">
      <h2>关于</h2>
      <div class="about">
        <p>拼对 v${VERSION} · 收录 ${WORDS.length} 个高频易错词，分 ${GROUPS.length} 组。</p>
        <p>调度算法是 SM-2 的变体（和 Anki 的默认算法基本一致）：新词按 1 分钟、10 分钟两步学习，毕业后按「间隔 × 难度系数」拉长；拼错会降低系数并重新进入学习。</p>
        <p>拼写模式：拼错后要照着再打一遍，比只看一眼记得牢。</p>
      </div>
    </div>
  </section>`;

  $$("[data-th]", main).forEach((b) => b.addEventListener("click", () => { S.theme = b.dataset.th; save(); applyTheme(); renderSettings(); }));
  $$("[data-np]", main).forEach((b) => b.addEventListener("click", () => { S.newPerDay = +b.dataset.np; save(); renderSettings(); }));
  $$("[data-voice]", main).forEach((b) => b.addEventListener("click", () => { S.voice = b.dataset.voice; save(); renderSettings(); speak("Practice makes perfect."); }));
  $("#autoSpeak").addEventListener("click", () => { S.autoSpeak = !S.autoSpeak; save(); renderSettings(); });
  $("#exp").addEventListener("click", () => {
    const blob = new Blob([exportData()], { type: "application/json" });
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `pinxie-backup-${dayKey()}.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast("已导出备份文件");
  });
  $('label[for="impFile"]').addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), $("#impFile").click()));
  $("#impFile").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      if (f.size > 5 * 1024 * 1024) throw new Error("文件太大");
      importData(await f.text());
      Object.assign(S, db.settings);
      db.settings = S;
      save();
      applyTheme();
      toast("导入成功");
      renderSettings();
    } catch (err) {
      toast("导入失败：" + err.message);
    }
  });
  $("#reset").addEventListener("click", () => {
    const syncWarn = Sync.account() ? "\n已开启同步，其他设备上的进度也会被清空。" : "";
    if (confirm(`确定清空所有学习进度吗？此操作无法撤销，建议先导出备份。${syncWarn}`)) {
      resetAll();
      toast("已重置");
    }
  });
  $("#install")?.addEventListener("click", async () => {
    installEvt.prompt();
    await installEvt.userChoice;
    installEvt = null;
    renderSettings();
  });

  // 持久化存储状态
  const drawPersist = (on) => {
    const el = $("#persistState"), btn = $("#persistBtn");
    if (!el) return;
    if (on === null) { el.textContent = "这个浏览器不支持"; btn.hidden = true; return; }
    el.textContent = on ? "✓ 已开启，浏览器空间不足时也不会自动清除学习进度" : "未开启，浏览器空间紧张时可能清掉进度";
    btn.hidden = !!on;
  };
  Sync.persisted().then(drawPersist);
  $("#persistBtn").addEventListener("click", async () => {
    const ok = await Sync.requestPersist();
    drawPersist(ok);
    if (!ok) toast("浏览器暂未批准，常用一段时间或装到桌面后更容易获批");
  });

  // 同步
  $("#syncForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("#dLogin");
    btn.disabled = true; btn.textContent = "连接中…";
    try {
      await Sync.login($("#dUrl").value, $("#dUser").value.trim(), $("#dPass").value);
      toast("已连接，同步完成");
      renderSettings();
    } catch (err) {
      toast(err.message || "连接失败");
      btn.disabled = false; btn.textContent = "连接并同步";
    }
  });
  $("#dNow")?.addEventListener("click", () => Sync.syncNow().then(() => toast("同步完成")).catch((err) => toast(err.message)));
  $("#dOut")?.addEventListener("click", () => {
    if (!confirm("退出后这台设备不再同步，本机的学习进度会保留。确定退出？")) return;
    Sync.logout(); toast("已退出同步"); renderSettings();
  });
  drawSyncState();
}

/* ============ 同步 ============ */
function syncPanelHTML() {
  const a = Sync.account();
  if (!a) {
    return `<div class="panel">
      <h2>多设备同步 <span class="sub">WebDAV</span></h2>
      <p class="about" style="margin-top:0">填上你自己的 WebDAV，手机和电脑之间自动同步学习进度。每台设备填一次，账号只保存在这台设备上。</p>
      <form id="syncForm" class="sync-form">
        <label class="field wide"><span>WebDAV 文件夹地址</span><input class="input" id="dUrl" type="url" inputmode="url" autocomplete="url" autocapitalize="off" spellcheck="false" placeholder="https://dav.example.com/pinxie/" required /></label>
        <label class="field"><span>用户名</span><input class="input" id="dUser" autocomplete="username" autocapitalize="off" spellcheck="false" required /></label>
        <label class="field"><span>密码</span><input class="input" id="dPass" type="password" autocomplete="current-password" required /></label>
        <div class="wide btn-row"><button class="btn primary sm" id="dLogin">连接并同步</button></div>
      </form>
      <p class="about" style="margin:10px 0 0;color:var(--muted)">需要 HTTPS，并且服务器允许本网站跨域访问（CORS），配置方法见 README。建议用专门的同步账号。</p>
    </div>`;
  }
  return `<div class="panel">
    <h2>多设备同步 <span class="sub">WebDAV</span></h2>
    <div class="set-row"><div class="lbl"><b>${esc(a.user)}</b><span class="sync-info">${esc(a.url)}</span></div></div>
    <div class="set-row"><div class="lbl"><b>状态</b><span class="sync-state" id="syncState"></span></div>
      <div class="btn-row"><button class="btn sm primary" id="dNow">立即同步</button><button class="btn sm ghost" id="dOut">退出登录</button></div></div>
  </div>`;
}

function fmtTime(t) {
  const d = new Date(t);
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return dayKey(t) === dayKey() ? hm : `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}
function syncStateText() {
  const st = Sync.status(), a = Sync.account();
  if (st.state === "syncing") return ["", "同步中…"];
  if (st.state === "error") return ["error", st.msg || "同步失败"];
  if (st.state === "offline") return ["offline", st.msg || "离线"];
  if (!a || !a.lastSync) return ["", "还没有同步过"];
  return ["ok", `上次同步 ${fmtTime(a.lastSync)}${a.dirty ? "，有修改等待上传" : ""}`];
}
const syncBtn = $("#syncBtn");
function drawSyncState() {
  const st = Sync.status();
  const [cls, txt] = syncStateText();
  syncBtn.hidden = st.state === "off";
  syncBtn.dataset.state = st.state;
  syncBtn.title = txt;
  syncBtn.setAttribute("aria-label", `立即同步（${txt}）`);
  const el = $("#syncState");
  if (el) { el.className = `sync-state ${cls}`; el.textContent = txt; }
}
syncBtn.addEventListener("click", () => {
  if (Sync.status().state === "error" && view !== "study") go("settings");
  Sync.syncNow().then(() => toast("同步完成")).catch((err) => toast(err.message));
});
Sync.on("status", drawSyncState);
// 其他设备的进度合并进来后刷新界面。学习中不刷新（下一张卡会自动用新数据），设置页也不刷新（避免清空正在填的表单）；
// 正在输入时等离开输入框再刷新
Sync.on("applied", () => {
  if (view === "study" || view === "settings") return;
  const a = document.activeElement;
  const redraw = () => (view === "words" ? renderList() : renderHome());
  if (view === "words") return redraw(); // 只刷新列表，不影响搜索框
  if (a && main.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) {
    a.addEventListener("blur", redraw, { once: true });
    return;
  }
  redraw();
});

/* ============ 启动 ============ */
route();
drawSyncState();
Sync.init();                 // 已登录时在后台同步，不阻塞首屏
Sync.requestPersist();       // 申请持久化存储，减少学习进度被浏览器自动清理的可能

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").then((reg) => {
      reg.addEventListener("updatefound", () => {
        const nw = reg.installing;
        nw?.addEventListener("statechange", () => {
          if (nw.state === "installed" && navigator.serviceWorker.controller) toast("新版本已就绪，重新打开即可更新");
        });
      });
    });
  });
}

// 暴露给测试页
window.__pinxie = { WORDS, WORD_MAP, db };
