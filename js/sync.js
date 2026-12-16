// 通用 WebDAV 同步核心：本地优先（先用本地数据显示），后台拉取远端 JSON → 合并 → 上传 → 回读校验
// 与具体数据结构无关，业务相关的部分（取数据、校验、合并、比较、写回）由 adapter 提供。
// 账号只存在本机 localStorage（adapter.accountKey），不写进代码，也不进入导出的备份文件。
function createSync(adapter) {
  const {
    app,                       // 写进远端文件的 app 字段，读取时校验，防止覆盖别的应用的文件
    file,                      // 填的是文件夹地址时自动拼上这个文件名
    accountKey,                // 账号存放的 localStorage key
    changeEvent,               // 本地数据变化时 window 上派发的事件名
    payload,                   // () => 本地需要同步的数据
    parse,                     // (obj) => 校验并规范化远端数据；不认识时 throw
    merge,                     // (local, remote) => 合并结果
    canon,                     // (data) => 规范化字符串，用于判断两份数据是否相同
    adopt,                     // (merged) => 写回本地（不能再派发 changeEvent）
  } = adapter;
  const TIMEOUT = 10000;       // 单个请求超时
  const DEBOUNCE = 2000;       // 本地修改后 2 秒内没有新修改再上传
  const INTERVAL = 5 * 60e3;   // 应用在前台时每 5 分钟同步一次

  class SyncError extends Error {
    constructor(msg, kind = "other") { super(msg); this.kind = kind; }
  }

  let acc = loadAcc();
  let running = null, again = false, timer = 0, changeSeq = 0;
  let status = { state: acc ? (acc.lastError ? "error" : "idle") : "off", msg: acc?.lastError || "" };
  const subs = { status: new Set(), applied: new Set() };
  const emit = (k, v) => subs[k].forEach((fn) => { try { fn(v); } catch (e) { console.warn(e); } });

  function loadAcc() {
    try { const a = JSON.parse(localStorage.getItem(accountKey)); return a && a.url && a.auth ? a : null; }
    catch { return null; }
  }
  function saveAcc() {
    try { acc ? localStorage.setItem(accountKey, JSON.stringify(acc)) : localStorage.removeItem(accountKey); } catch {}
  }
  function setStatus(state, msg = "") { status = { state, msg }; emit("status", status); }

  /* ---------- 工具 ---------- */
  function fileURL(input) {
    let u;
    try { u = new URL(String(input).trim()); } catch { throw new SyncError(`地址格式不对，例如 https://dav.example.com/${app}/`); }
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new SyncError("地址要以 https:// 开头");
    if (u.protocol === "http:" && location.protocol === "https:") throw new SyncError("网页是 HTTPS，WebDAV 地址也必须是 https://，否则浏览器会拦截");
    u.username = ""; u.password = ""; u.hash = ""; u.search = "";
    if (!/\.json$/i.test(u.pathname)) u.pathname = u.pathname.replace(/\/*$/, "/") + file;
    return u.href;
  }
  function basicAuth(user, pass) {
    const bytes = new TextEncoder().encode(`${user}:${pass}`); // 支持中文用户名 / 密码
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    return "Basic " + btoa(bin);
  }
  async function req(method, url, auth, headers = {}, body) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TIMEOUT);
    try {
      return await fetch(url, {
        method, body, signal: ctrl.signal,
        headers: { Authorization: auth, ...headers },
        cache: "no-store",
        credentials: "omit",   // 不带 cookie，只用 Basic 认证
      });
    } catch (e) {
      throw new SyncError(e.name === "AbortError" ? "连接超时" : "连不上服务器（检查地址、HTTPS 证书和服务器的 CORS 设置）", "net");
    } finally {
      clearTimeout(t);
    }
  }
  const authFail = (s) => s === 401 || s === 403;
  function readRemote(text) {
    let d;
    try { d = JSON.parse(text); } catch { throw new SyncError(`服务器上的 ${file} 不是有效的 JSON，为避免覆盖已停止同步`); }
    if (!d || typeof d !== "object" || (d.app && d.app !== app)) throw new SyncError(`服务器上的 ${file} 不是本应用的同步文件，为避免覆盖已停止同步`);
    try { return parse(d); } catch (e) { throw new SyncError(`服务器上的 ${file} 格式不对（${e.message}），为避免覆盖已停止同步`); }
  }

  /* ---------- 一次同步 ---------- */
  async function run() {
    if (!acc) return;
    if (!navigator.onLine) { setStatus("offline", "离线，联网后自动同步"); return; }
    setStatus("syncing", "同步中…");
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        const seq = changeSeq;
        const wasDirty = !!acc.dirty;
        const local = payload();

        // 1. 拉取：带上次的 ETag，远端没变时服务器返回 304，不传内容
        const r = await req("GET", acc.url, acc.auth, acc.etag ? { "If-None-Match": acc.etag } : {});
        if (authFail(r.status)) throw new SyncError("用户名或密码错误，或没有这个文件夹的权限", "auth");
        let remote = null, merged = local;
        if (r.status === 304) {
          if (!wasDirty) return done(seq);          // 两边都没变
        } else if (r.ok) {
          remote = readRemote(await r.text());
          merged = merge(local, remote);
        } else if (r.status !== 404) {
          throw new SyncError(`读取失败：服务器返回 HTTP ${r.status}`);
        }
        const etag = r.status === 304 ? acc.etag : r.headers.get("ETag");

        // 拉取期间用户又改了数据：本轮作废，重新来
        if (seq !== changeSeq) continue;

        // 2. 远端有新内容：写回本地并刷新界面
        if (canon(merged) !== canon(local)) { adopt(merged); emit("applied"); }

        // 3. 远端缺少本地的内容时才上传
        const needPut = r.status === 304 ? wasDirty : !remote || canon(merged) !== canon(remote);
        if (!needPut) { acc.etag = etag; return done(seq); }

        const body = JSON.stringify({ app, v: 2, at: new Date().toISOString(), ...merged });
        const type = { "Content-Type": "application/json; charset=utf-8" };
        // If-Match：支持的服务器（Apache、Nextcloud 等）在别的设备抢先写入时返回 412；弱 ETag 不能用于 If-Match
        const cond = etag && !etag.startsWith("W/") && attempt < 3 ? { "If-Match": etag } : {};
        let p = await req("PUT", acc.url, acc.auth, { ...type, ...cond }, body);
        if (p.status === 409) {
          // 文件夹不存在：建一级文件夹后再试
          await req("MKCOL", new URL("./", acc.url).href, acc.auth).catch(() => {});
          p = await req("PUT", acc.url, acc.auth, type, body);
        }
        if (p.status === 412) { acc.etag = null; continue; }
        if (authFail(p.status)) throw new SyncError("没有写入权限（检查账号权限）", "auth");
        if (p.status === 409) throw new SyncError("文件夹不存在，请先在 WebDAV 上建好这个文件夹");
        if (!p.ok) throw new SyncError(`上传失败：服务器返回 HTTP ${p.status}`);

        // 4. 回读校验：nginx 等服务器 PUT 时不检查 If-Match，两台设备同时上传可能互相覆盖。
        //    读回来和刚传的不一致，说明被别的设备覆盖了，立即重新合并再传；一致的话顺便拿到新 ETag，下次可以 304
        const v = await req("GET", acc.url, acc.auth);
        if (v.ok) {
          const back = readRemote(await v.text());
          if (canon(back) !== canon(merged)) { acc.etag = null; continue; }
          acc.etag = v.headers.get("ETag");
        } else {
          acc.etag = null;
        }
        return done(seq);
      }
      throw new SyncError("多台设备同时在改，稍后会自动重试");
    } catch (e) {
      const msg = e instanceof SyncError ? e.message : "同步出错：" + (e.message || e);
      if (acc) { acc.lastError = msg; saveAcc(); }
      setStatus(e.kind === "net" && !navigator.onLine ? "offline" : "error", msg);
      throw e;
    }
  }
  function done(seq) {
    acc.lastSync = Date.now();
    acc.lastError = "";
    if (seq === changeSeq) acc.dirty = false; // 同步期间又有修改的话保持待同步
    saveAcc();
    setStatus("ok", "");
    if (acc.dirty) schedule();
  }

  /* ---------- 对外接口 ---------- */
  function syncNow() {
    if (!acc) return Promise.resolve();
    clearTimeout(timer); timer = 0;
    if (running) { again = true; return running; }
    running = run().finally(() => {
      running = null;
      if (again) { again = false; syncNow().catch(() => {}); }
    });
    return running;
  }
  function schedule(delay = DEBOUNCE) {
    if (!acc) return;
    clearTimeout(timer);
    timer = setTimeout(() => { timer = 0; syncNow().catch(() => {}); }, delay);
  }

  // 登录 = 校验账号 + 第一次同步（和服务器上已有的数据合并）。失败不保存账号
  async function login(url, user, pass) {
    if (!user || !pass) throw new SyncError("请填写用户名和密码");
    const href = fileURL(url);
    const auth = basicAuth(user, pass);
    const r = await req("GET", href, auth);
    if (authFail(r.status)) throw new SyncError("用户名或密码错误，或没有这个文件夹的权限");
    if (!r.ok && r.status !== 404) throw new SyncError(`服务器返回 HTTP ${r.status}，请检查地址`);
    if (r.ok) readRemote(await r.text());
    acc = { url: href, user, auth, etag: null, dirty: true, lastSync: 0, lastError: "" };
    saveAcc();
    try {
      await syncNow();
    } catch (e) {
      acc = null; saveAcc(); setStatus("off");
      throw e;
    }
    requestPersist();
  }
  function logout() {
    clearTimeout(timer);
    acc = null; saveAcc();
    setStatus("off");
  }

  // 申请持久化存储：浏览器空间紧张时不会自动清掉本应用的数据
  async function requestPersist() {
    if (!navigator.storage?.persist) return null;
    try { return (await navigator.storage.persisted()) || (await navigator.storage.persist()); }
    catch { return false; }
  }
  async function persisted() {
    if (!navigator.storage?.persisted) return null;
    try { return await navigator.storage.persisted(); } catch { return false; }
  }

  function init() {
    addEventListener(changeEvent, () => {
      changeSeq++;
      if (!acc) return;
      acc.dirty = true; saveAcc();
      schedule();
    });
    document.addEventListener("visibilitychange", () => {
      if (!acc) return;
      if (document.hidden) { if (timer) syncNow().catch(() => {}); } // 切到后台前把待上传的推上去
      else syncNow().catch(() => {});
    });
    addEventListener("online", () => syncNow().catch(() => {}));
    addEventListener("offline", () => acc && setStatus("offline", "离线，联网后自动同步"));
    setInterval(() => { if (acc && !document.hidden) syncNow().catch(() => {}); }, INTERVAL);
    if (acc) setTimeout(() => syncNow().catch(() => {}), 300); // 先让本地数据渲染出来
  }

  return {
    init, login, logout, syncNow, requestPersist, persisted,
    account: () => (acc ? { url: acc.url, user: acc.user, lastSync: acc.lastSync, dirty: !!acc.dirty } : null),
    status: () => status,
    on: (k, fn) => subs[k].add(fn),
  };
}
