// 拼写比对、挖空、干扰项生成

const norm = (s) => s.trim().toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ");

function isCorrect(input, word) {
  const a = norm(input);
  return a === norm(word.w) || word.alt.some((x) => norm(x) === a);
}

/**
 * 逐字母对齐（Levenshtein 回溯）。
 * 返回 [{t:'ok'|'sub'|'miss'|'extra', c: 正确字母, u: 用户字母}]
 */
function diff(input, target) {
  const a = [...norm(input)];
  const b = [...target];
  const bl = b.map((ch) => ch.toLowerCase());
  const n = a.length, m = b.length;
  const d = Array.from({ length: n + 1 }, (_, i) => {
    const row = new Array(m + 1).fill(0);
    row[0] = i;
    return row;
  });
  for (let j = 0; j <= m; j++) d[0][j] = j;
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === bl[j - 1] ? 0 : 1));

  const out = [];
  let i = n, j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + (a[i - 1] === bl[j - 1] ? 0 : 1)) {
      out.push(a[i - 1] === bl[j - 1] ? { t: "ok", c: b[j - 1] } : { t: "sub", c: b[j - 1], u: a[i - 1] });
      i--; j--;
    } else if (j > 0 && d[i][j] === d[i][j - 1] + 1) {
      out.push({ t: "miss", c: b[j - 1] });
      j--;
    } else {
      out.push({ t: "extra", u: a[i - 1] });
      i--;
    }
  }
  return { ops: out.reverse(), dist: d[n][m] };
}

const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 把例句中的目标词（含屈折变化）替换为占位符，返回片段数组 */
function cloze(example, word) {
  const re = new RegExp(`(^|[^A-Za-z])(${reEsc(word)}[a-z]*)`, "i");
  const m = example.match(re);
  if (!m) return [{ text: example }];
  const start = m.index + m[1].length;
  return [
    { text: example.slice(0, start) },
    { blank: m[2] },
    { text: example.slice(start + m[2].length) },
  ];
}

/** 生成形近错拼，用于在常见错拼不足时补齐选项 */
function mutate(w) {
  const s = w.toLowerCase();
  const out = new Set();
  // 双写 → 单写
  for (let i = 1; i < s.length; i++) if (s[i] === s[i - 1] && /[a-z]/.test(s[i])) out.add(s.slice(0, i) + s.slice(i + 1));
  // 单写 → 双写（只对常见可双写的辅音）
  for (let i = 1; i < s.length - 1; i++)
    if (/[bcdfglmnprst]/.test(s[i]) && s[i] !== s[i - 1] && s[i] !== s[i + 1]) out.add(s.slice(0, i) + s[i] + s.slice(i));
  // ie ↔ ei
  if (s.includes("ie")) out.add(s.replace("ie", "ei"));
  if (s.includes("ei")) out.add(s.replace("ei", "ie"));
  // 常见元音混淆
  const swaps = [["ant", "ent"], ["ent", "ant"], ["ance", "ence"], ["ence", "ance"], ["able", "ible"], ["ible", "able"], ["ary", "ery"], ["ery", "ary"], ["ar", "er"]];
  for (const [x, y] of swaps) if (s.endsWith(x)) out.add(s.slice(0, -x.length) + y);
  // 兜底：相邻字母互换、删一个元音、末尾加 e
  for (let i = 1; i < s.length - 1; i++) if (s[i] !== s[i + 1] && /[a-z]/.test(s[i] + s[i + 1])) out.add(s.slice(0, i) + s[i + 1] + s[i] + s.slice(i + 2));
  for (let i = 1; i < s.length; i++) if (/[aeiou]/.test(s[i])) out.add(s.slice(0, i) + s.slice(i + 1));
  if (!s.endsWith("e")) out.add(s + "e");
  out.delete(s);
  return [...out];
}

/** 四选一：正确拼写 + 3 个干扰项 */
function choices(word, rand = Math.random) {
  const bad = new Set([word.w.toLowerCase(), ...word.alt.map((x) => x.toLowerCase())]);
  const pool = [];
  const push = (x) => {
    const k = x.toLowerCase();
    if (!bad.has(k) && !pool.some((p) => p.toLowerCase() === k) && !x.includes(" ") === !word.w.includes(" ")) pool.push(x);
  };
  word.wrong.forEach(push);
  const fromList = pool.length;
  if (pool.length < 3) mutate(word.w).forEach(push);
  // 优先用真实常见错拼，不够再用自动生成的形近词
  const picks = [...shuffle(pool.slice(0, fromList), rand), ...shuffle(pool.slice(fromList, fromList + 8), rand)].slice(0, 3);
  // 保持首字母大小写一致
  const fixCase = (x) => (/^[A-Z]/.test(word.w) ? x[0].toUpperCase() + x.slice(1) : x);
  return shuffle([{ v: word.w, ok: true }, ...picks.map((x) => ({ v: fixCase(x), ok: false }))], rand);
}

function shuffle(arr, rand = Math.random) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
