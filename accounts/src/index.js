/**
 * MetalFlix — API des comptes (Cloudflare Worker + D1, offre gratuite).
 *
 * Connexion par pseudo + mot de passe (pas d'e-mail : sans nom de domaine,
 * Cloudflare ne peut pas en envoyer gratuitement). Le mot de passe est
 * d'abord étiré sur l'appareil (PBKDF2, 150 000 tours) ; le serveur reçoit
 * cette clé et la re-hache avec un sel aléatoire. Résultat : une base volée
 * reste aussi coûteuse à casser qu'avec un hachage lent côté serveur, sans
 * dépasser la limite de calcul gratuite des Workers (10 ms).
 *
 * Sessions : jeton aléatoire envoyé en « Authorization: Bearer » (un cookie
 * ne passerait pas de github.io à workers.dev dans Safari). Seul son SHA-256
 * est stocké.
 */

const WATCHLIST_MAX = 20;
const SESSION_DAYS = 180;
const TOUCH_EVERY = 60 * 60 * 1000; // last_seen_at mis à jour au plus une fois par heure
const RATE_WINDOW = 15 * 60 * 1000;
const RATE_MAX = 10;
const MAX_OPS = 60;
const KINDS = new Set(["continue", "watched", "watchlist"]);
const TYPES = new Set(["movie", "tv"]);
const USERNAME = /^[\p{L}\p{N}_.-]{3,24}$/u;
const HEX64 = /^[0-9a-f]{64}$/;

/* ----------------------------------------------------------------- outils */

const enc = new TextEncoder();
const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
const randomHex = (bytes) => hex(crypto.getRandomValues(new Uint8Array(bytes)));
const sha256 = async (text) => hex(await crypto.subtle.digest("SHA-256", enc.encode(text)));

async function pbkdf2(secret, salt, iterations = 1000) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode(salt), iterations }, key, 256));
}

/** Comparaison en temps constant (évite de deviner un hachage par le chronomètre). */
function same(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Code de secours lisible : 4 groupes de 4 (sans 0/O/1/I pour éviter les confusions). */
function recoveryCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const chars = [...bytes].map((b) => alphabet[b % alphabet.length]);
  return [0, 4, 8, 12].map((i) => chars.slice(i, i + 4).join("")).join("-");
}
const normalizeCode = (code) => String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

class HttpError extends Error {
  constructor(status, code, extra = {}) {
    super(code);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

/* ------------------------------------------------------------------- CORS */

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = String(env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const ok = allowed.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return {
    "Access-Control-Allow-Origin": ok ? origin : allowed[0] || "*",
    "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Authorization,Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

const json = (request, env, body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...corsHeaders(request, env) },
  });

async function readJson(request) {
  const text = await request.text();
  if (text.length > 64 * 1024) throw new HttpError(413, "TOO_LARGE");
  if (!text) return {};
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== "object") throw new Error();
    return value;
  } catch {
    throw new HttpError(400, "BAD_JSON");
  }
}

/* ------------------------------------------------------------- limitation */

/**
 * Limitation par adresse IP. Seuls les ÉCHECS comptent (mauvais mot de passe,
 * mauvais code, inscription refusée) : une famille derrière la même box peut se
 * connecter autant qu'elle veut, mais on ne peut pas deviner un mot de passe.
 */
const rateKey = (request, action) => `${action}:${request.headers.get("CF-Connecting-IP") || "local"}`;

async function checkRate(env, request, action) {
  const row = await env.DB.prepare("SELECT window_start, count FROM rate_limits WHERE key = ?")
    .bind(rateKey(request, action))
    .first();
  const now = Date.now();
  if (row && now - row.window_start <= RATE_WINDOW && row.count >= RATE_MAX) {
    throw new HttpError(429, "TOO_MANY_ATTEMPTS", { retryIn: Math.ceil((row.window_start + RATE_WINDOW - now) / 1000) });
  }
}

async function failed(env, request, action) {
  const key = rateKey(request, action);
  const now = Date.now();
  const row = await env.DB.prepare("SELECT window_start, count FROM rate_limits WHERE key = ?").bind(key).first();
  if (!row || now - row.window_start > RATE_WINDOW) {
    await env.DB.prepare(
      "INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1) ON CONFLICT(key) DO UPDATE SET window_start = excluded.window_start, count = 1",
    )
      .bind(key, now)
      .run();
    return;
  }
  await env.DB.prepare("UPDATE rate_limits SET count = count + 1 WHERE key = ?").bind(key).run();
}

/* ---------------------------------------------------------------- sessions */

async function createSession(env, request, userId) {
  const token = randomHex(32);
  const now = Date.now();
  await env.DB.prepare(
    "INSERT INTO sessions (id, user_id, user_agent, ip, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)",
  )
    .bind(
      await sha256(token),
      userId,
      (request.headers.get("User-Agent") || "").slice(0, 300),
      request.headers.get("CF-Connecting-IP") || "",
      now,
      now,
    )
    .run();
  return token;
}

async function requireUser(env, request) {
  const header = request.headers.get("Authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!/^[0-9a-f]{64}$/.test(token)) throw new HttpError(401, "UNAUTHORIZED");
  const sessionId = await sha256(token);
  const row = await env.DB.prepare(
    "SELECT s.id, s.user_id, s.last_seen_at, u.username FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?",
  )
    .bind(sessionId)
    .first();
  if (!row) throw new HttpError(401, "UNAUTHORIZED");
  const now = Date.now();
  if (now - row.last_seen_at > SESSION_DAYS * 86400000) {
    await env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(sessionId).run();
    throw new HttpError(401, "SESSION_EXPIRED");
  }
  if (now - row.last_seen_at > TOUCH_EVERY) {
    await env.DB.prepare("UPDATE sessions SET last_seen_at = ? WHERE id = ?").bind(now, sessionId).run();
  }
  return { userId: row.user_id, username: row.username, sessionId };
}

/* ------------------------------------------------------------ comptes */

function checkCredentials(body) {
  const username = String(body.username || "").trim();
  const key = String(body.key || "").toLowerCase();
  if (!USERNAME.test(username)) throw new HttpError(400, "BAD_USERNAME");
  if (!HEX64.test(key)) throw new HttpError(400, "BAD_KEY");
  return { username, key };
}

async function register(request, env) {
  await checkRate(env, request, "register");
  const { username, key } = checkCredentials(await readJson(request));
  const exists = await env.DB.prepare("SELECT 1 FROM users WHERE username = ?").bind(username).first();
  if (exists) {
    await failed(env, request, "register");
    throw new HttpError(409, "USERNAME_TAKEN");
  }
  const id = crypto.randomUUID();
  const salt = randomHex(16);
  const code = recoveryCode();
  await env.DB.prepare(
    "INSERT INTO users (id, username, pass_hash, pass_salt, recovery_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  )
    .bind(id, username, await pbkdf2(key, salt), salt, await sha256(normalizeCode(code)), Date.now())
    .run();
  const token = await createSession(env, request, id);
  return json(request, env, { token, username, recoveryCode: code }, 201);
}

async function login(request, env) {
  await checkRate(env, request, "login");
  const { username, key } = checkCredentials(await readJson(request));
  const user = await env.DB.prepare("SELECT id, username, pass_hash, pass_salt FROM users WHERE username = ?")
    .bind(username)
    .first();
  // Même calcul qu'il existe ou non : on ne révèle pas quels pseudos existent.
  const hash = await pbkdf2(key, user ? user.pass_salt : "absent");
  if (!user || !same(hash, user.pass_hash)) {
    await failed(env, request, "login");
    throw new HttpError(401, "BAD_CREDENTIALS");
  }
  const token = await createSession(env, request, user.id);
  return json(request, env, { token, username: user.username });
}

async function recover(request, env) {
  await checkRate(env, request, "recover");
  const body = await readJson(request);
  const username = String(body.username || "").trim();
  const key = String(body.newKey || "").toLowerCase();
  if (!USERNAME.test(username) || !HEX64.test(key)) throw new HttpError(400, "BAD_REQUEST");
  const user = await env.DB.prepare("SELECT id, recovery_hash FROM users WHERE username = ?").bind(username).first();
  const given = await sha256(normalizeCode(body.recoveryCode));
  if (!user || !same(given, user.recovery_hash)) {
    await failed(env, request, "recover");
    throw new HttpError(401, "BAD_RECOVERY");
  }
  const salt = randomHex(16);
  const code = recoveryCode();
  await env.DB.batch([
    env.DB.prepare("UPDATE users SET pass_hash = ?, pass_salt = ?, recovery_hash = ? WHERE id = ?").bind(
      await pbkdf2(key, salt),
      salt,
      await sha256(normalizeCode(code)),
      user.id,
    ),
    // Nouveau mot de passe : tous les appareils sont déconnectés.
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id),
  ]);
  const token = await createSession(env, request, user.id);
  return json(request, env, { token, username, recoveryCode: code });
}

async function logout(request, env) {
  const me = await requireUser(env, request);
  await env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(me.sessionId).run();
  return json(request, env, { ok: true });
}

async function listSessions(request, env) {
  const me = await requireUser(env, request);
  const { results } = await env.DB.prepare(
    "SELECT id, user_agent, created_at, last_seen_at FROM sessions WHERE user_id = ? ORDER BY last_seen_at DESC",
  )
    .bind(me.userId)
    .all();
  return json(request, env, {
    sessions: results.map((row) => ({
      id: row.id.slice(0, 16),
      device: row.user_agent,
      createdAt: row.created_at,
      lastSeenAt: row.last_seen_at,
      current: row.id === me.sessionId,
    })),
  });
}

async function revokeSession(request, env, shortId) {
  const me = await requireUser(env, request);
  if (!/^[0-9a-f]{16}$/.test(shortId)) throw new HttpError(400, "BAD_REQUEST");
  await env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND substr(id, 1, 16) = ?").bind(me.userId, shortId).run();
  return json(request, env, { ok: true });
}

async function deleteAccount(request, env) {
  const me = await requireUser(env, request);
  const body = await readJson(request);
  const key = String(body.key || "").toLowerCase();
  const user = await env.DB.prepare("SELECT pass_hash, pass_salt FROM users WHERE id = ?").bind(me.userId).first();
  if (!HEX64.test(key) || !user || !same(await pbkdf2(key, user.pass_salt), user.pass_hash)) {
    throw new HttpError(401, "BAD_CREDENTIALS");
  }
  // Suppression réelle : tout le reste suit (ON DELETE CASCADE).
  await env.DB.batch([
    env.DB.prepare("DELETE FROM entries WHERE user_id = ?").bind(me.userId),
    env.DB.prepare("DELETE FROM applied_ops WHERE user_id = ?").bind(me.userId),
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(me.userId),
    env.DB.prepare("DELETE FROM users WHERE id = ?").bind(me.userId),
  ]);
  return json(request, env, { ok: true });
}

/* ------------------------------------------------------- synchronisation */

/** Champs gardés pour un titre : du texte court, aucune image. */
const NUM = (value, min, max) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : undefined;
};
const STR = (value, max) => (typeof value === "string" && value ? value.slice(0, max) : undefined);
const PATH = (value) => (typeof value === "string" && /^\/[\w.-]{1,120}$/.test(value) ? value : undefined);

function cleanData(raw) {
  const d = raw && typeof raw === "object" ? raw : {};
  const out = {
    title: STR(d.title, 200),
    poster_path: PATH(d.poster_path),
    backdrop_path: PATH(d.backdrop_path),
    release_date: typeof d.release_date === "string" && /^\d{4}(-\d{2}-\d{2})?$/.test(d.release_date) ? d.release_date : undefined,
    vote_average: NUM(d.vote_average, 0, 10),
    progress: NUM(d.progress, 0, 100),
    season: NUM(d.season, 0, 200),
    episode: NUM(d.episode, 0, 5000),
    seconds: NUM(d.seconds, 0, 86400),
    episodeLabel: STR(d.episodeLabel, 60),
  };
  for (const key of Object.keys(out)) if (out[key] === undefined) delete out[key];
  return out;
}

function cleanOp(raw) {
  if (!raw || typeof raw !== "object") return null;
  const kind = String(raw.kind);
  const media = String(raw.media_type);
  const id = Number(raw.tmdb_id);
  const at = Number(raw.updated_at);
  if (!KINDS.has(kind) || !TYPES.has(media) || !Number.isInteger(id) || id <= 0 || id > 1e9) return null;
  if (!Number.isFinite(at) || at <= 0) return null;
  return {
    clientId: typeof raw.client_id === "string" && /^[\w-]{8,64}$/.test(raw.client_id) ? raw.client_id : null,
    kind,
    media,
    id,
    deleted: raw.deleted ? 1 : 0,
    // Une horloge d'appareil en avance ne doit pas gagner tous les conflits.
    at: Math.min(Math.round(at), Date.now() + 60000),
    data: raw.deleted ? "{}" : JSON.stringify(cleanData(raw.data)),
  };
}

/**
 * Applique une opération si elle est plus récente que ce que le serveur a.
 * Ma liste : 20 titres maximum, vérifié ici et nulle part ailleurs, en une
 * seule requête SQL (deux ajouts simultanés au 20e titre : un seul passe).
 */
async function applyOp(env, userId, op) {
  if (op.clientId) {
    const seen = await env.DB.prepare("SELECT 1 FROM applied_ops WHERE client_id = ?").bind(op.clientId).first();
    if (seen) return { ok: true, duplicate: true };
  }
  const current = await env.DB.prepare(
    "SELECT deleted, updated_at FROM entries WHERE user_id = ? AND kind = ? AND media_type = ? AND tmdb_id = ?",
  )
    .bind(userId, op.kind, op.media, op.id)
    .first();
  if (current && current.updated_at >= op.at) {
    await markApplied(env, userId, op);
    return { ok: true, stale: true };
  }

  const becomesActive = op.kind === "watchlist" && !op.deleted && (!current || current.deleted);
  let result;
  if (becomesActive) {
    result = await env.DB.prepare(
      `INSERT INTO entries (user_id, kind, media_type, tmdb_id, data, deleted, updated_at)
       SELECT ?, 'watchlist', ?, ?, ?, 0, ?
       WHERE (SELECT COUNT(*) FROM entries WHERE user_id = ? AND kind = 'watchlist' AND deleted = 0) < ?
       ON CONFLICT (user_id, kind, media_type, tmdb_id) DO UPDATE SET data = excluded.data, deleted = 0, updated_at = excluded.updated_at`,
    )
      .bind(userId, op.media, op.id, op.data, op.at, userId, WATCHLIST_MAX)
      .run();
    if (!result.meta.changes) return { ok: false, error: "WATCHLIST_FULL", max: WATCHLIST_MAX };
  } else {
    await env.DB.prepare(
      `INSERT INTO entries (user_id, kind, media_type, tmdb_id, data, deleted, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, kind, media_type, tmdb_id) DO UPDATE SET data = excluded.data, deleted = excluded.deleted, updated_at = excluded.updated_at`,
    )
      .bind(userId, op.kind, op.media, op.id, op.data, op.deleted, op.at)
      .run();
  }
  await markApplied(env, userId, op);
  return { ok: true };
}

async function markApplied(env, userId, op) {
  if (!op.clientId) return;
  await env.DB.prepare("INSERT OR IGNORE INTO applied_ops (client_id, user_id, applied_at) VALUES (?, ?, ?)")
    .bind(op.clientId, userId, Date.now())
    .run();
}

async function stateOf(env, userId) {
  const { results } = await env.DB.prepare(
    "SELECT kind, media_type, tmdb_id, data, updated_at FROM entries WHERE user_id = ? AND deleted = 0 ORDER BY updated_at DESC LIMIT 1500",
  )
    .bind(userId)
    .all();
  return results.map((row) => ({
    kind: row.kind,
    media_type: row.media_type,
    tmdb_id: row.tmdb_id,
    updated_at: row.updated_at,
    data: JSON.parse(row.data || "{}"),
  }));
}

async function pushOps(request, env) {
  const me = await requireUser(env, request);
  const body = await readJson(request);
  const raw = Array.isArray(body.ops) ? body.ops.slice(0, MAX_OPS) : [];
  const results = [];
  for (const item of raw) {
    const op = cleanOp(item);
    if (!op) {
      results.push({ client_id: item?.client_id ?? null, ok: false, error: "INVALID" });
      continue;
    }
    results.push({ client_id: op.clientId, ...(await applyOp(env, me.userId, op)) });
  }
  // Ménage : les traces de rejeu de plus de 30 jours ne servent plus.
  if (Math.random() < 0.02) {
    await env.DB.prepare("DELETE FROM applied_ops WHERE applied_at < ?").bind(Date.now() - 30 * 86400000).run();
  }
  const withState = body.state !== false;
  return json(request, env, { results, ...(withState ? { entries: await stateOf(env, me.userId) } : {}) });
}

async function getState(request, env) {
  const me = await requireUser(env, request);
  return json(request, env, { username: me.username, entries: await stateOf(env, me.userId), watchlistMax: WATCHLIST_MAX });
}

async function exportData(request, env) {
  const me = await requireUser(env, request);
  const user = await env.DB.prepare("SELECT username, created_at FROM users WHERE id = ?").bind(me.userId).first();
  const { results: sessions } = await env.DB.prepare(
    "SELECT user_agent, created_at, last_seen_at FROM sessions WHERE user_id = ?",
  )
    .bind(me.userId)
    .all();
  return json(request, env, {
    exportedAt: new Date().toISOString(),
    account: { username: user.username, createdAt: new Date(user.created_at).toISOString() },
    sessions,
    entries: await stateOf(env, me.userId),
  });
}

/* ------------------------------------------------------------------ routes */

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    const { pathname } = new URL(request.url);
    try {
      if (pathname === "/api/health") return json(request, env, { ok: true });
      if (pathname === "/api/register" && request.method === "POST") return await register(request, env);
      if (pathname === "/api/login" && request.method === "POST") return await login(request, env);
      if (pathname === "/api/recover" && request.method === "POST") return await recover(request, env);
      if (pathname === "/api/logout" && request.method === "POST") return await logout(request, env);
      if (pathname === "/api/state" && request.method === "GET") return await getState(request, env);
      if (pathname === "/api/ops" && request.method === "POST") return await pushOps(request, env);
      if (pathname === "/api/sessions" && request.method === "GET") return await listSessions(request, env);
      const session = /^\/api\/sessions\/([0-9a-f]{16})$/.exec(pathname);
      if (session && request.method === "DELETE") return await revokeSession(request, env, session[1]);
      if (pathname === "/api/account/export" && request.method === "GET") return await exportData(request, env);
      if (pathname === "/api/account" && request.method === "DELETE") return await deleteAccount(request, env);
      return json(request, env, { error: "NOT_FOUND" }, 404);
    } catch (error) {
      if (error instanceof HttpError) return json(request, env, { error: error.code, ...error.extra }, error.status);
      console.error(error);
      return json(request, env, { error: "SERVER_ERROR" }, 500);
    }
  },
};
