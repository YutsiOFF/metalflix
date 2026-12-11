// Tests de l'API des comptes : node test/api.test.mjs (avec « wrangler dev --local » lancé).
import assert from "node:assert/strict";
const API = process.env.API || "http://localhost:8787";
const key = () => [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
const call = async (path, { method = "GET", token, body, ip } = {}) => {
  const res = await fetch(API + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      Origin: "https://yutsioff.github.io",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(ip ? { "CF-Connecting-IP": ip } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json(), headers: res.headers };
};
let n = 0;
const test = async (name, fn) => {
  await fn();
  n += 1;
  console.log("✓", name);
};
const user = `test${Date.now() % 100000}`;
const k1 = key();
let token, code;

await test("accès refusé sans session", async () => {
  assert.equal((await call("/api/state")).status, 401);
  assert.equal((await call("/api/ops", { method: "POST", body: { ops: [] } })).status, 401);
});
await test("inscription + CORS", async () => {
  const r = await call("/api/register", { method: "POST", body: { username: user, key: k1 }, ip: "1.1.1.1" });
  assert.equal(r.status, 201);
  assert.match(r.body.recoveryCode, /^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/);
  assert.equal(r.headers.get("access-control-allow-origin"), "https://yutsioff.github.io");
  token = r.body.token;
  code = r.body.recoveryCode;
});
await test("pseudo déjà pris (insensible à la casse)", async () => {
  const r = await call("/api/register", { method: "POST", body: { username: user.toUpperCase(), key: key() }, ip: "1.1.1.2" });
  assert.equal(r.status, 409);
});
await test("mauvais mot de passe refusé, bon accepté", async () => {
  assert.equal((await call("/api/login", { method: "POST", body: { username: user, key: key() }, ip: "2.2.2.2" })).status, 401);
  const ok = await call("/api/login", { method: "POST", body: { username: user, key: k1 }, ip: "2.2.2.2" });
  assert.equal(ok.status, 200);
});
await test("une famille derrière la même box : 15 connexions réussies passent", async () => {
  for (let i = 0; i < 15; i += 1) {
    const r = await call("/api/login", { method: "POST", body: { username: user, key: k1 }, ip: "7.7.7.7" });
    assert.equal(r.status, 200);
  }
});
await test("limite de tentatives : 10 / 15 min / IP", async () => {
  let last;
  for (let i = 0; i < 11; i += 1) last = await call("/api/login", { method: "POST", body: { username: user, key: key() }, ip: "9.9.9.9" });
  assert.equal(last.status, 429);
});
const op = (extra) => ({ client_id: crypto.randomUUID(), kind: "continue", media_type: "movie", tmdb_id: 550, updated_at: Date.now(), data: { title: "Fight Club", poster_path: "/abc.jpg", progress: 30 }, ...extra });
await test("progression enregistrée et renvoyée (chemin d'affiche seulement)", async () => {
  const r = await call("/api/ops", { method: "POST", token, body: { ops: [op({})] } });
  assert.equal(r.status, 200);
  const e = r.body.entries.find((x) => x.tmdb_id === 550);
  assert.equal(e.data.poster_path, "/abc.jpg");
  assert.equal(e.data.progress, 30);
});
await test("fusion : le plus récent gagne, un ancien est ignoré", async () => {
  const now = Date.now();
  await call("/api/ops", { method: "POST", token, body: { ops: [op({ updated_at: now + 1000, data: { title: "Fight Club", progress: 70 } })] } });
  const r = await call("/api/ops", { method: "POST", token, body: { ops: [op({ updated_at: now - 50000, data: { title: "Fight Club", progress: 10 } })] } });
  assert.equal(r.body.results[0].stale, true);
  assert.equal(r.body.entries.find((x) => x.tmdb_id === 550).data.progress, 70);
});
await test("rejeu hors ligne sans doublon (même client_id)", async () => {
  const same = op({ tmdb_id: 603, data: { title: "Matrix", progress: 5 } });
  const a = await call("/api/ops", { method: "POST", token, body: { ops: [same] } });
  const b = await call("/api/ops", { method: "POST", token, body: { ops: [same, same] } });
  assert.equal(b.body.results[0].duplicate, true);
  assert.equal(a.body.entries.filter((x) => x.tmdb_id === 603).length, 1);
  assert.equal(b.body.entries.filter((x) => x.tmdb_id === 603).length, 1);
});
await test("suppression = pierre tombale : un vieil ajout ne la ressuscite pas", async () => {
  const t = Date.now() + 2000;
  await call("/api/ops", { method: "POST", token, body: { ops: [op({ tmdb_id: 603, deleted: true, updated_at: t })] } });
  const r = await call("/api/ops", { method: "POST", token, body: { ops: [op({ tmdb_id: 603, updated_at: t - 10000 })] } });
  assert.ok(!r.body.entries.some((x) => x.tmdb_id === 603));
});
await test("Ma liste : 20 maximum, le 21e est refusé (WATCHLIST_FULL)", async () => {
  const ops = Array.from({ length: 20 }, (_, i) => op({ kind: "watchlist", tmdb_id: 1000 + i, data: { title: `T${i}` } }));
  const r = await call("/api/ops", { method: "POST", token, body: { ops } });
  assert.ok(r.body.results.every((x) => x.ok));
  const full = await call("/api/ops", { method: "POST", token, body: { ops: [op({ kind: "watchlist", tmdb_id: 2000 })] } });
  assert.deepEqual([full.body.results[0].ok, full.body.results[0].error, full.body.results[0].max], [false, "WATCHLIST_FULL", 20]);
});
await test("re-ajouter un titre déjà présent ne prend pas de place", async () => {
  const r = await call("/api/ops", { method: "POST", token, body: { ops: [op({ kind: "watchlist", tmdb_id: 1005, updated_at: Date.now() + 5000 })] } });
  assert.equal(r.body.results[0].ok, true);
});
await test("deux ajouts simultanés au 20e titre : un seul passe", async () => {
  await call("/api/ops", { method: "POST", token, body: { ops: [op({ kind: "watchlist", tmdb_id: 1019, deleted: true, updated_at: Date.now() + 6000 })] } });
  const [a, b] = await Promise.all([
    call("/api/ops", { method: "POST", token, body: { ops: [op({ kind: "watchlist", tmdb_id: 3001, updated_at: Date.now() + 7000 })] } }),
    call("/api/ops", { method: "POST", token, body: { ops: [op({ kind: "watchlist", tmdb_id: 3002, updated_at: Date.now() + 7000 })] } }),
  ]);
  const passed = [a, b].filter((r) => r.body.results[0].ok).length;
  assert.equal(passed, 1);
  const state = await call("/api/state", { token });
  assert.equal(state.body.entries.filter((x) => x.kind === "watchlist").length, 20);
});
await test("données nettoyées : pas de champ inconnu, pas d'URL d'image complète", async () => {
  const r = await call("/api/ops", { method: "POST", token, body: { ops: [op({ tmdb_id: 4000, data: { title: "X", poster_path: "https://evil/x.jpg", hack: "<script>" } })] } });
  const e = r.body.entries.find((x) => x.tmdb_id === 4000);
  assert.equal(e.data.poster_path, undefined);
  assert.equal(e.data.hack, undefined);
});
await test("appareils connectés : liste + déconnexion à distance", async () => {
  const other = await call("/api/login", { method: "POST", body: { username: user, key: k1 }, ip: "3.3.3.3" });
  const list = await call("/api/sessions", { token });
  const target = list.body.sessions.find((s) => !s.current);
  assert.ok(target);
  await call(`/api/sessions/${target.id}`, { method: "DELETE", token });
  assert.ok((await call("/api/sessions", { token })).body.sessions.length < list.body.sessions.length);
  void other;
});
await test("export JSON", async () => {
  const r = await call("/api/account/export", { token });
  assert.equal(r.body.account.username, user);
  assert.ok(Array.isArray(r.body.entries));
});
await test("mot de passe oublié avec le code de secours", async () => {
  const k2 = key();
  assert.equal((await call("/api/recover", { method: "POST", body: { username: user, recoveryCode: "AAAA-BBBB-CCCC-DDDD", newKey: k2 }, ip: "4.4.4.4" })).status, 401);
  const r = await call("/api/recover", { method: "POST", body: { username: user, recoveryCode: code.toLowerCase(), newKey: k2 }, ip: "4.4.4.4" });
  assert.equal(r.status, 200);
  assert.notEqual(r.body.recoveryCode, code);
  assert.equal((await call("/api/state", { token })).status, 401, "ancienne session coupée");
  token = r.body.token;
  assert.equal((await call("/api/login", { method: "POST", body: { username: user, key: k1 }, ip: "4.4.4.5" })).status, 401);
  globalThis.k2 = k2;
});
await test("suppression du compte (confirmation par mot de passe) : tout disparaît", async () => {
  assert.equal((await call("/api/account", { method: "DELETE", token, body: { key: key() } })).status, 401);
  assert.equal((await call("/api/account", { method: "DELETE", token, body: { key: globalThis.k2 } })).status, 200);
  assert.equal((await call("/api/state", { token })).status, 401);
  assert.equal((await call("/api/login", { method: "POST", body: { username: user, key: globalThis.k2 }, ip: "5.5.5.5" })).status, 401);
});
console.log(`\n${n} tests OK`);
