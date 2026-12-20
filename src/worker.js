// 班級時光相簿 - Cloudflare Worker 後端
// 資料：D1（相簿設定、家長代碼、照片資訊）、R2（照片檔案）
const J = (o, s = 200, h = {}) =>
  new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...h } });

const DEF = {
  cls: "四年乙班", site: "班級時光相簿", skin: "ocean",
  anim: true, pup: true, quota: 5, mb: 20, maxn: 50, px: 1600, cz: true, cq: 0.8,
  dv: "class", du: true, dd: true,
};
const DAY30 = 30 * 864e5;
const enc = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const ck = (v, age = 604800) => `sess=${v}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;

let ready = false;
const PHOTOS_SQL =
  "CREATE TABLE IF NOT EXISTS photos(id TEXT PRIMARY KEY, album TEXT, name TEXT, uploader TEXT, deleted INTEGER DEFAULT 0, size INTEGER, ts INTEGER)";
async function init(env) {
  if (ready) return;
  await env.DB.batch([
    env.DB.prepare("CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT)"),
    env.DB.prepare(PHOTOS_SQL),
  ]);
  // 若資料庫裡已有欄位不齊的舊 photos 資料表，自動修復
  const cols = (await env.DB.prepare("PRAGMA table_info(photos)").all()).results.map((r) => r.name);
  const need = { album: "TEXT", name: "TEXT", uploader: "TEXT", deleted: "INTEGER DEFAULT 0", size: "INTEGER", ts: "INTEGER" };
  const miss = Object.keys(need).filter((c) => !cols.includes(c));
  if (miss.length || !cols.includes("id")) {
    const n = (await env.DB.prepare("SELECT COUNT(*) c FROM photos").first())?.c || 0;
    if (n === 0) {
      await env.DB.prepare("DROP TABLE photos").run();
      await env.DB.prepare(PHOTOS_SQL).run();
    } else {
      for (const c of miss) await env.DB.prepare(`ALTER TABLE photos ADD COLUMN ${c} ${need[c]}`).run();
    }
  }
  ready = true;
}
async function get(env, k, d) {
  const r = await env.DB.prepare("SELECT v FROM kv WHERE k=?").bind(k).first();
  return r ? JSON.parse(r.v) : d;
}
const set = (env, k, v) =>
  env.DB.prepare("INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v")
    .bind(k, JSON.stringify(v)).run();

async function hmac(key, msg) {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, enc.encode(msg)));
}
// 管理員密碼雜湊（有登入次數限制，所以迭代次數取較小值以符合免費方案的 CPU 限制）
async function pbk(pw, salt, it = 10000) {
  const k = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode(salt), iterations: it }, k, 256));
}
async function mk(env, s) {
  const sec = await get(env, "secret", "");
  const p = btoa(JSON.stringify({ ...s, exp: Date.now() + 7 * 864e5 }));
  return p + "." + (await hmac(sec, p));
}
async function who(env, req) {
  const m = (req.headers.get("Cookie") || "").match(/sess=([^;]+)/);
  if (!m) return {};
  const [p, sig] = m[1].split(".");
  const sec = await get(env, "secret", "");
  if (!sec || !sig || (await hmac(sec, p)) !== sig) return {};
  try {
    const s = JSON.parse(atob(p));
    return s.exp > Date.now() ? s : {};
  } catch {
    return {};
  }
}

export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (!u.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    try {
      await init(env);
      const s = await who(env, req);
      return await route(req, env, u, u.pathname, s, s.role === "admin");
    } catch (e) {
      return J({ msg: "伺服器發生錯誤：" + (e && e.message ? e.message : String(e)) }, 500);
    }
  },
  async scheduled(_ev, env) {
    await init(env);
    await purge(env);
  },
};

async function route(req, env, u, p, s, adm) {
  const m = req.method;
  const body = () => req.json().catch(() => ({}));
  const setup = !!(await get(env, "pw", null));

  // ---- 開機資料 ----
  if (p === "/api/boot") {
    const cfg = { ...DEF, ...(await get(env, "cfg", {})) };
    const albums = await get(env, "albums", []);
    const pub = new Set(albums.filter((a) => a.vis === "public").map((a) => a.id));
    const rows = (await env.DB.prepare("SELECT id,album,name,uploader,deleted,size FROM photos ORDER BY ts").all()).results;
    const n = {};
    rows.forEach((r) => { if (!r.deleted) n[r.album] = (n[r.album] || 0) + 1; });
    const photos = rows
      .filter((r) => s.role || pub.has(r.album))
      .map((r) => ({ id: r.id, album: r.album, name: r.name, by: r.uploader, del: r.deleted, size: r.size }));
    return J({
      setup, role: s.role || null, me: s.me || null, cfg,
      albums: albums.map((a) => ({ ...a, n: n[a.id] || 0 })),
      photos, parents: adm ? await get(env, "parents", []) : [],
    });
  }

  // ---- 初次設定 ----
  if (p === "/api/setup" && m === "POST") {
    if (setup) return J({ msg: "已完成設定" }, 403);
    const b = await body();
    if (!b.pw || String(b.pw).length < 6) return J({ msg: "密碼至少 6 個字" }, 400);
    const salt = hex(crypto.getRandomValues(new Uint8Array(8)));
    await set(env, "secret", hex(crypto.getRandomValues(new Uint8Array(32))));
    await set(env, "pw", { salt, it: 2000, h: await pbk(String(b.pw), salt, 2000) });
    await set(env, "cfg", { ...DEF, cls: String(b.cls || DEF.cls).slice(0, 30), site: String(b.site || DEF.site).slice(0, 30) });
    await set(env, "albums", []);
    await set(env, "parents", []);
    return J({ ok: 1 }, 200, { "Set-Cookie": ck(await mk(env, { role: "admin" })) });
  }

  // ---- 登入 / 登出 ----
  if (p === "/api/login" && m === "POST") {
    const fk = "fail:" + (req.headers.get("CF-Connecting-IP") || "x");
    const f = await get(env, fk, { n: 0, t: 0 });
    if (f.t > Date.now()) return J({ msg: "嘗試次數過多，請稍候一分鐘再試。" }, 429);
    const b = await body();
    let ok = null;
    if (b.mode === "admin") {
      const pw = await get(env, "pw", null);
      if (pw && (await pbk(String(b.secret || ""), pw.salt, pw.it)) === pw.h) ok = { role: "admin" };
    } else {
      const ps = await get(env, "parents", []);
      const c = String(b.secret || "").trim().toUpperCase();
      const x = ps.find((q) => q.active && q.code === c);
      if (x) {
        x.last = new Date().toLocaleString("zh-TW", { timeZone: "Asia/Taipei" });
        await set(env, "parents", ps);
        ok = { role: "parent", me: x.id };
      }
    }
    if (!ok) {
      const n = f.n + 1;
      await set(env, fk, { n: n >= 5 ? 0 : n, t: n >= 5 ? Date.now() + 60000 : 0 });
      return J({}, 401);
    }
    await set(env, fk, { n: 0, t: 0 });
    return J({ ok: 1 }, 200, { "Set-Cookie": ck(await mk(env, ok)) });
  }
  if (p === "/api/logout" && m === "POST") return J({ ok: 1 }, 200, { "Set-Cookie": ck("", 0) });

  // ---- 修改管理員密碼 ----
  if (p === "/api/pw" && m === "POST") {
    if (!adm) return J({}, 403);
    const b = await body();
    const pw = await get(env, "pw", null);
    if (!pw || (await pbk(String(b.old || ""), pw.salt, pw.it)) !== pw.h) return J({}, 401);
    if (!b.pw || String(b.pw).length < 6) return J({ msg: "密碼至少 6 個字" }, 400);
    const salt = hex(crypto.getRandomValues(new Uint8Array(8)));
    await set(env, "pw", { salt, it: 2000, h: await pbk(String(b.pw), salt, 2000) });
    await set(env, "secret", hex(crypto.getRandomValues(new Uint8Array(32)))); // 讓舊的登入失效
    return J({ ok: 1 }, 200, { "Set-Cookie": ck(await mk(env, { role: "admin" })) });
  }

  // ---- 相簿 / 設定 / 家長代碼（僅管理員）----
  if (m === "PUT" && ["/api/albums", "/api/cfg", "/api/parents"].includes(p)) {
    if (!adm) return J({}, 403);
    const b = await body();
    if (p === "/api/cfg") {
      const o = {};
      for (const k in DEF) {
        if (!(k in b)) continue;
        o[k] = typeof DEF[k] === "number" ? Number(b[k]) : typeof DEF[k] === "boolean" ? !!b[k] : String(b[k]).slice(0, 60);
      }
      await set(env, "cfg", { ...DEF, ...(await get(env, "cfg", {})), ...o });
    } else {
      if (!Array.isArray(b)) return J({}, 400);
      const clean = p === "/api/albums"
        ? b.map((a) => ({
            id: String(a.id), name: String(a.name).slice(0, 60), date: String(a.date).slice(0, 20),
            icon: String(a.icon || "📷"), vis: a.vis === "public" ? "public" : "class",
            up: !!a.up, dl: !!a.dl, cover: String(a.cover || ""), del: Number(a.del) || 0,
          }))
        : b.map((x) => ({
            id: String(x.id), name: String(x.name).slice(0, 60), code: String(x.code).toUpperCase(),
            active: !!x.active, last: String(x.last || ""),
          }));
      await set(env, p.slice(5), clean);
    }
    return J({ ok: 1 });
  }

  // ---- 上傳 ----
  if (p === "/api/upload" && m === "POST") {
    if (!s.role) return J({ msg: "請先登入" }, 401);
    const cfg = { ...DEF, ...(await get(env, "cfg", {})) };
    const al = (await get(env, "albums", [])).find((a) => a.id === u.searchParams.get("album") && !a.del);
    if (!al) return J({ msg: "找不到相簿" }, 404);
    if (!adm && !(al.up && cfg.pup)) return J({ msg: "此相簿不開放上傳" }, 403);
    const type = req.headers.get("Content-Type") || "";
    if (!type.startsWith("image/")) return J({ msg: "只能上傳圖片" }, 400);
    const buf = await req.arrayBuffer();
    if (buf.byteLength > cfg.mb * 1048576) return J({ msg: "照片超過大小上限" }, 413);
    const used = (await env.DB.prepare("SELECT COALESCE(SUM(size),0) t FROM photos").first()).t;
    if (used + buf.byteLength > cfg.quota * 1073741824) return J({ msg: "容量已滿" }, 507);
    const id = crypto.randomUUID().replace(/-/g, "");
    const name = String(u.searchParams.get("name") || "photo").slice(0, 100);
    const by = adm ? "admin" : s.me;
    await env.PHOTOS.put(id, buf, { httpMetadata: { contentType: type } });
    await env.DB.prepare("INSERT INTO photos(id,album,name,uploader,deleted,size,ts) VALUES(?,?,?,?,0,?,?)")
      .bind(id, al.id, name, by, buf.byteLength, Date.now()).run();
    return J({ id, album: al.id, name, by, del: 0, size: buf.byteLength });
  }

  // ---- 單張照片：檢視 / 下載 / 移到回收站 / 永久刪除 ----
  const mt = p.match(/^\/api\/(img|photo)\/(\w+)$/);
  if (mt) {
    const id = mt[2];
    const ph = await env.DB.prepare("SELECT * FROM photos WHERE id=?").bind(id).first();
    if (!ph) return J({}, 404);
    if (mt[1] === "img") {
      const al = (await get(env, "albums", [])).find((a) => a.id === ph.album);
      if (!al || ((ph.deleted || al.del) && !adm)) return J({}, 404);
      if (al.vis !== "public" && !s.role) return J({}, 403);
      const dl = u.searchParams.has("dl");
      if (dl && !adm && !al.dl) return J({ msg: "此相簿不開放下載" }, 403);
      const o = await env.PHOTOS.get(id);
      if (!o) return J({}, 404);
      const h = { "Content-Type": o.httpMetadata?.contentType || "image/jpeg", "Cache-Control": "private, max-age=3600" };
      if (dl) h["Content-Disposition"] = "attachment; filename*=UTF-8''" + encodeURIComponent(ph.name);
      return new Response(o.body, { headers: h });
    }
    if (m === "PATCH") {
      if (!(adm || (s.role && ph.uploader === s.me))) return J({}, 403);
      const b = await body();
      await env.DB.prepare("UPDATE photos SET deleted=? WHERE id=?").bind(b.del ? Date.now() : 0, id).run();
      return J({ ok: 1 });
    }
    if (m === "DELETE") {
      if (!adm) return J({}, 403);
      await env.PHOTOS.delete(id);
      await env.DB.prepare("DELETE FROM photos WHERE id=?").bind(id).run();
      return J({ ok: 1 });
    }
  }
  return J({}, 404);
}

// 每天自動清理：回收站超過 30 天的照片與相簿，永久刪除
async function purge(env) {
  const t = Date.now() - DAY30;
  const old = (await env.DB.prepare("SELECT id FROM photos WHERE deleted>0 AND deleted<?").bind(t).all()).results;
  for (const x of old) {
    await env.PHOTOS.delete(x.id);
    await env.DB.prepare("DELETE FROM photos WHERE id=?").bind(x.id).run();
  }
  const albums = await get(env, "albums", []);
  const dead = albums.filter((a) => a.del && a.del < t);
  for (const a of dead) {
    const q = (await env.DB.prepare("SELECT id FROM photos WHERE album=?").bind(a.id).all()).results;
    for (const x of q) await env.PHOTOS.delete(x.id);
    await env.DB.prepare("DELETE FROM photos WHERE album=?").bind(a.id).run();
  }
  if (dead.length) await set(env, "albums", albums.filter((a) => !(a.del && a.del < t)));
}
