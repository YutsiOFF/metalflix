/*
 * Synchronisation des comptes MetalFlix (Worker Cloudflare, voir accounts/).
 *
 * Le site garde ses listes dans localStorage comme avant ; ce module observe
 * chaque enregistrement, calcule ce qui a changé (ajout, avancement, retrait)
 * et l'envoie au serveur, regroupé toutes les quelques secondes. Le serveur
 * fait foi : sa réponse remplace les listes locales. Hors ligne, les
 * changements attendent dans une file (localStorage) et repartent dès que la
 * connexion revient, chacun avec un identifiant unique pour ne jamais
 * compter deux fois.
 *
 * Seuls l'identifiant TMDB, le titre et les chemins d'images TMDB sont
 * envoyés : jamais d'image.
 */
import { CLOUD_API } from "./cloud-config.js";

const TOKEN_KEY = "metalflix:cloud:token";
const USER_KEY = "metalflix:cloud:user";
const QUEUE_KEY = "metalflix:cloud:queue";
const SNAP_KEY = "metalflix:cloud:snapshot";
const WATCHLIST_MAX = 20;
const PUSH_DELAY = 5000; // progression : un envoi groupé toutes les 5 s au plus
const QUICK_DELAY = 700; // ajout / retrait : presque tout de suite
const PULL_EVERY = 30000; // retour sur l'onglet : on relit le serveur au plus toutes les 30 s

const enabled = Boolean(CLOUD_API);
const read = (key, fallback) => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
};
const write = (key, value) => {
  try {
    if (value === null || value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Stockage plein ou bloqué : la synchro continue en mémoire.
  }
};

let token = read(TOKEN_KEY, null);
let username = read(USER_KEY, null);
let queue = read(QUEUE_KEY, []);
let snapshot = read(SNAP_KEY, {});
let status = token ? "syncing" : "off";
let timer = null;
let lastPull = 0;
let busy = false;

const site = () => window.__mfSite;
const toast = (msg) => site()?.toast?.(msg);
const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);

/* ------------------------------------------------------------ mot de passe */

/** Le mot de passe est étiré ici (150 000 tours) : il ne part jamais en clair. */
async function deriveKey(password, user) {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey("raw", enc.encode(password.normalize("NFC")), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: enc.encode(`metalflix-v1:${user.trim().toLowerCase().normalize("NFC")}`), iterations: 150000 },
    base,
    256,
  );
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/* ------------------------------------------------------------------ réseau */

async function api(path, { method = "GET", body, auth = true, keepalive = false } = {}) {
  const res = await fetch(CLOUD_API.replace(/\/$/, "") + path, {
    method,
    keepalive,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(auth && token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    // Réponse vide.
  }
  if (!res.ok) {
    const error = new Error(data.error || `HTTP ${res.status}`);
    error.status = res.status;
    error.data = data;
    throw error;
  }
  return data;
}

const MESSAGES = {
  BAD_USERNAME: "Pseudo invalide : 3 à 24 caractères (lettres, chiffres, . _ -).",
  USERNAME_TAKEN: "Ce pseudo est déjà pris.",
  BAD_CREDENTIALS: "Pseudo ou mot de passe incorrect.",
  BAD_RECOVERY: "Pseudo ou code de secours incorrect.",
  TOO_MANY_ATTEMPTS: "Trop de tentatives. Réessaie dans quelques minutes.",
  SESSION_EXPIRED: "Ta session a expiré : reconnecte-toi.",
};
const explain = (error) =>
  MESSAGES[error?.message] || (error?.status ? "Le serveur n'a pas pu répondre. Réessaie." : "Pas de connexion à Internet.");

/* ------------------------------------------------- listes <-> entrées serveur */

const DATA_FIELDS = ["title", "poster_path", "backdrop_path", "release_date", "vote_average", "progress", "season", "episode", "seconds", "episodeLabel"];

function entriesOf(account) {
  const map = {};
  const add = (kind, item, at) => {
    if (!item || !item.id || !item.media_type) return;
    const data = {};
    for (const field of DATA_FIELDS) if (item[field] !== undefined && item[field] !== null && item[field] !== "") data[field] = item[field];
    map[`${kind}:${item.media_type}:${item.id}`] = { kind, media_type: item.media_type, tmdb_id: Number(item.id), data, at };
  };
  (account.continueWatching || []).forEach((item) => add("continue", item, item.updatedAt));
  (account.watched || []).forEach((item) => add("watched", item, item.watchedAt));
  (account.watchlist || []).forEach((item) => add("watchlist", item, item.addedAt));
  return map;
}
const signature = (entry) => JSON.stringify(entry.data);

function listsOf(entries) {
  const lists = { continueWatching: [], watched: [], watchlist: [] };
  for (const entry of entries) {
    const item = { id: entry.tmdb_id, media_type: entry.media_type, ...entry.data };
    if (entry.kind === "continue") lists.continueWatching.push({ ...item, updatedAt: entry.updated_at });
    else if (entry.kind === "watched") lists.watched.push({ ...item, watchedAt: entry.updated_at });
    else lists.watchlist.push({ ...item, addedAt: entry.updated_at });
  }
  return lists;
}

function remember(account) {
  const map = entriesOf(account);
  snapshot = Object.fromEntries(Object.entries(map).map(([key, entry]) => [key, signature(entry)]));
  write(SNAP_KEY, snapshot);
}

/** L'état du serveur remplace les listes de cet appareil. */
function applyServer(entries) {
  const lists = listsOf(entries);
  // Ce qui attend encore dans la file passe par-dessus (rien ne se perd).
  if (queue.length) {
    const pending = new Set(queue.map((op) => `${op.kind}:${op.media_type}:${op.tmdb_id}`));
    const local = site()?.lists?.();
    if (local) {
      const keep = (name, kind) => {
        const mine = (local[name] || []).filter((item) => pending.has(`${kind}:${item.media_type}:${item.id}`));
        const others = lists[name].filter((item) => !pending.has(`${kind}:${item.media_type}:${item.id}`));
        lists[name] = [...mine, ...others];
      };
      keep("continueWatching", "continue");
      keep("watched", "watched");
      keep("watchlist", "watchlist");
    }
  }
  site()?.applyCloud?.(lists, username);
  remember(site()?.lists?.() || lists);
}

/* --------------------------------------------------------------- envois */

function enqueue(op) {
  const key = `${op.kind}:${op.media_type}:${op.tmdb_id}`;
  // Un seul envoi par titre et par liste : le dernier état suffit.
  queue = queue.filter((other) => `${other.kind}:${other.media_type}:${other.tmdb_id}` !== key);
  queue.push(op);
  write(QUEUE_KEY, queue);
}

function schedule(delay) {
  if (!token) return;
  if (timer) window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    timer = null;
    void flush();
  }, delay);
}

/** Appelé par le site après chaque enregistrement de ses listes. */
function onLocalChange(account) {
  if (!enabled || !token) return;
  const map = entriesOf(account);
  let quick = false;
  const now = Date.now();
  for (const [key, entry] of Object.entries(map)) {
    if (snapshot[key] === signature(entry)) continue;
    if (!snapshot[key]) quick = true;
    enqueue({
      client_id: uid(),
      kind: entry.kind,
      media_type: entry.media_type,
      tmdb_id: entry.tmdb_id,
      data: entry.data,
      updated_at: Math.max(entry.at || 0, now),
    });
  }
  for (const key of Object.keys(snapshot)) {
    if (map[key]) continue;
    const [kind, media_type, id] = key.split(":");
    quick = true;
    enqueue({ client_id: uid(), kind, media_type, tmdb_id: Number(id), deleted: true, updated_at: now });
  }
  snapshot = Object.fromEntries(Object.entries(map).map(([key, entry]) => [key, signature(entry)]));
  write(SNAP_KEY, snapshot);
  if (queue.length) schedule(quick ? QUICK_DELAY : PUSH_DELAY);
}

async function flush({ keepalive = false } = {}) {
  if (!enabled || !token || busy) return;
  busy = true;
  setStatus("syncing");
  try {
    const sending = queue.slice(0, 60);
    const res = await api("/api/ops", { method: "POST", body: { ops: sending }, keepalive });
    const sent = new Set(sending.map((op) => op.client_id));
    queue = queue.filter((op) => !sent.has(op.client_id));
    write(QUEUE_KEY, queue);
    if ((res.results || []).some((r) => r.error === "WATCHLIST_FULL")) {
      toast(`Ma liste est pleine (${WATCHLIST_MAX} titres max) — retire un titre pour en ajouter un.`);
    }
    lastPull = Date.now();
    if (res.entries) applyServer(res.entries);
    setStatus("synced");
    if (queue.length) schedule(QUICK_DELAY);
  } catch (error) {
    if (error.status === 401) {
      forget();
      toast(MESSAGES[error.message] || "Tu as été déconnecté de ce compte.");
    } else {
      setStatus(navigator.onLine === false || !error.status ? "offline" : "error");
      schedule(30000);
    }
  } finally {
    busy = false;
  }
}

/** Relit le serveur (retour sur l'onglet, démarrage). */
function pull(force = false) {
  if (!enabled || !token) return;
  if (!force && Date.now() - lastPull < PULL_EVERY) return;
  void flush();
}

/* ------------------------------------------------------- connexion / sortie */

async function begin(data, mergeLocal) {
  token = data.token;
  username = data.username;
  write(TOKEN_KEY, token);
  write(USER_KEY, username);
  queue = [];
  snapshot = {};
  if (mergeLocal) {
    // Ce que cet appareil avait avant la connexion rejoint le compte (le plus récent gagne).
    const local = site()?.lists?.();
    if (local) {
      const map = entriesOf(local);
      const now = Date.now();
      Object.values(map).forEach((entry, index) =>
        enqueue({
          client_id: uid(),
          kind: entry.kind,
          media_type: entry.media_type,
          tmdb_id: entry.tmdb_id,
          data: entry.data,
          updated_at: entry.at || now - index,
        }),
      );
    }
  }
  write(QUEUE_KEY, queue);
  await flush();
  render();
}

function forget() {
  token = null;
  username = null;
  queue = [];
  snapshot = {};
  [TOKEN_KEY, USER_KEY, QUEUE_KEY, SNAP_KEY].forEach((key) => write(key, null));
  setStatus("off");
  // Les listes de ce compte ne restent pas sur l'appareil (télé partagée…).
  site()?.applyCloud?.({ continueWatching: [], watched: [], watchlist: [] }, null);
  render();
}

/* ----------------------------------------------------------------- statut */

function setStatus(next) {
  status = next;
  const dot = document.querySelector(".cloud-status");
  if (dot) {
    dot.dataset.state = status;
    const label = dot.querySelector(".cloud-status-text");
    if (label) label.textContent = statusText();
  }
}
function statusText() {
  if (status === "syncing") return "Synchronisation…";
  if (status === "offline") return `Hors ligne${queue.length ? ` • ${queue.length} en attente` : ""}`;
  if (status === "error") return "Serveur indisponible, nouvel essai bientôt";
  return "Synchronisé";
}

/* ------------------------------------------------------------- fenêtres */

const esc = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

let dialogEl = null;
function closeDialog() {
  dialogEl?.remove();
  dialogEl = null;
}
function openDialog(html, onReady) {
  closeDialog();
  dialogEl = document.createElement("div");
  dialogEl.className = "cloud-dialog";
  dialogEl.setAttribute("role", "dialog");
  dialogEl.setAttribute("aria-modal", "true");
  dialogEl.innerHTML = `<div class="cloud-dialog-card">${html}</div>`;
  dialogEl.addEventListener("click", (e) => {
    if (e.target === dialogEl) closeDialog();
  });
  dialogEl.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      closeDialog();
    }
  });
  document.body.appendChild(dialogEl);
  onReady?.(dialogEl);
  window.setTimeout(() => dialogEl?.querySelector("input, button.btn-crimson, button")?.focus(), 60);
}

function authDialog(mode = "login") {
  const titles = { login: "Se connecter", register: "Créer un compte", recover: "Mot de passe oublié" };
  openDialog(
    `<button class="cloud-x" type="button" aria-label="Fermer">✕</button>
     <div class="cloud-eyebrow">METALFLIX • COMPTE</div>
     <h2>${titles[mode]}</h2>
     <p class="cloud-lead">${
       mode === "recover"
         ? "Entre ton pseudo, le code de secours reçu à l'inscription et un nouveau mot de passe."
         : "Ton historique, tes progressions et ta liste te suivent sur PC, téléphone et télé."
     }</p>
     <form class="cloud-form" autocomplete="on">
       <label>Pseudo<input name="username" autocomplete="username" required minlength="3" maxlength="24" spellcheck="false" autocapitalize="off" /></label>
       ${mode === "recover" ? `<label>Code de secours<input name="code" required placeholder="XXXX-XXXX-XXXX-XXXX" autocapitalize="characters" spellcheck="false" /></label>` : ""}
       <label>${mode === "recover" ? "Nouveau mot de passe" : "Mot de passe"}<input name="password" type="password" required minlength="${mode === "login" ? 1 : 8}" autocomplete="${mode === "login" ? "current-password" : "new-password"}" /></label>
       ${mode !== "login" ? `<label>Confirmer le mot de passe<input name="confirm" type="password" required minlength="8" autocomplete="new-password" /></label>` : ""}
       <p class="cloud-error" role="alert"></p>
       <button class="btn-crimson cloud-submit" type="submit">${titles[mode]}</button>
     </form>
     <div class="cloud-links">
       ${mode !== "login" ? `<button type="button" data-mode="login">J'ai déjà un compte</button>` : `<button type="button" data-mode="register">Créer un compte</button>`}
       ${mode !== "recover" ? `<button type="button" data-mode="recover">Mot de passe oublié ?</button>` : ""}
     </div>`,
    (root) => {
      root.querySelector(".cloud-x").onclick = closeDialog;
      root.querySelectorAll("[data-mode]").forEach((btn) => (btn.onclick = () => authDialog(btn.dataset.mode)));
      const form = root.querySelector("form");
      const errorEl = root.querySelector(".cloud-error");
      form.onsubmit = async (event) => {
        event.preventDefault();
        const fields = Object.fromEntries(new FormData(form).entries());
        const user = String(fields.username || "").trim();
        errorEl.textContent = "";
        if (mode !== "login" && fields.password !== fields.confirm) {
          errorEl.textContent = "Les deux mots de passe ne sont pas identiques.";
          return;
        }
        const submit = form.querySelector(".cloud-submit");
        submit.disabled = true;
        submit.textContent = "Un instant…";
        try {
          const key = await deriveKey(String(fields.password), user);
          if (mode === "login") {
            await begin(await api("/api/login", { method: "POST", body: { username: user, key }, auth: false }), true);
            closeDialog();
            toast(`Connecté : ${username}`);
          } else if (mode === "register") {
            const data = await api("/api/register", { method: "POST", body: { username: user, key }, auth: false });
            await begin(data, true);
            recoveryDialog(data.recoveryCode, true);
          } else {
            const data = await api("/api/recover", {
              method: "POST",
              body: { username: user, recoveryCode: fields.code, newKey: key },
              auth: false,
            });
            await begin(data, true);
            recoveryDialog(data.recoveryCode, false);
          }
        } catch (error) {
          errorEl.textContent = explain(error);
          submit.disabled = false;
          submit.textContent = titles[mode];
        }
      };
    },
  );
}

function recoveryDialog(code, isNew) {
  openDialog(
    `<div class="cloud-eyebrow">À GARDER PRÉCIEUSEMENT</div>
     <h2>${isNew ? "Compte créé !" : "Mot de passe changé"}</h2>
     <p class="cloud-lead">Voici ton code de secours. Il est le seul moyen de récupérer ton compte si tu oublies ton mot de passe (pas d'e-mail). Note-le ou prends-le en photo : il ne sera plus jamais affiché.</p>
     <div class="cloud-code">${esc(code)}</div>
     <button class="btn-crimson cloud-submit" type="button">J'ai noté mon code</button>`,
    (root) => {
      root.querySelector(".cloud-submit").onclick = () => {
        closeDialog();
        toast(`Bienvenue ${username} : ta synchronisation est active.`);
      };
    },
  );
}

function deviceName(ua = "") {
  if (/MetalFlixTV/.test(ua)) return "Appli TV MetalFlix";
  if (/AFT[A-Z0-9]/.test(ua)) return "Fire TV";
  if (/Android TV|GoogleTV|BRAVIA|SMART-TV|Tizen|Web0S/i.test(ua)) return "Télévision";
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? "Téléphone Android" : "Tablette Android";
  if (/Windows/.test(ua)) return "PC Windows";
  if (/Macintosh/.test(ua)) return "Mac";
  if (/Linux/.test(ua)) return "Ordinateur Linux";
  return "Appareil";
}
const when = (ms) =>
  new Date(ms).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

async function devicesDialog() {
  openDialog(`<div class="cloud-eyebrow">SÉCURITÉ</div><h2>Appareils connectés</h2><p class="cloud-lead">Chargement…</p>`);
  try {
    const { sessions } = await api("/api/sessions");
    openDialog(
      `<button class="cloud-x" type="button" aria-label="Fermer">✕</button>
       <div class="cloud-eyebrow">SÉCURITÉ</div>
       <h2>Appareils connectés</h2>
       <p class="cloud-lead">Un appareil que tu ne reconnais pas ? Déconnecte-le.</p>
       <div class="cloud-devices">${sessions
         .map(
           (s) => `<div class="cloud-device">
             <div><strong>${esc(deviceName(s.device))}</strong>${s.current ? ' <span class="cloud-tag">Cet appareil</span>' : ""}
             <small>Vu le ${when(s.lastSeenAt)} • connecté le ${when(s.createdAt)}</small></div>
             ${s.current ? "" : `<button class="btn-glass" type="button" data-revoke="${esc(s.id)}">Déconnecter</button>`}
           </div>`,
         )
         .join("")}</div>`,
      (root) => {
        root.querySelector(".cloud-x").onclick = closeDialog;
        root.querySelectorAll("[data-revoke]").forEach((btn) => {
          btn.onclick = async () => {
            btn.disabled = true;
            try {
              await api(`/api/sessions/${btn.dataset.revoke}`, { method: "DELETE" });
              toast("Appareil déconnecté.");
              void devicesDialog();
            } catch (error) {
              toast(explain(error));
              btn.disabled = false;
            }
          };
        });
      },
    );
  } catch (error) {
    closeDialog();
    toast(explain(error));
  }
}

async function exportData() {
  try {
    const data = await api("/api/account/export");
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `metalflix-${username}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
  } catch (error) {
    toast(explain(error));
  }
}

function deleteDialog() {
  openDialog(
    `<button class="cloud-x" type="button" aria-label="Fermer">✕</button>
     <div class="cloud-eyebrow">ATTENTION</div>
     <h2>Supprimer mon compte</h2>
     <p class="cloud-lead">Ton compte, ton historique, tes progressions et ta liste seront effacés pour de bon, sur tous les appareils. Ce n'est pas réversible.</p>
     <form class="cloud-form">
       <label>Mot de passe (pour confirmer)<input name="password" type="password" required autocomplete="current-password" /></label>
       <p class="cloud-error" role="alert"></p>
       <button class="btn-crimson cloud-submit" type="submit">Supprimer définitivement</button>
     </form>`,
    (root) => {
      root.querySelector(".cloud-x").onclick = closeDialog;
      const form = root.querySelector("form");
      form.onsubmit = async (event) => {
        event.preventDefault();
        const errorEl = root.querySelector(".cloud-error");
        const submit = form.querySelector(".cloud-submit");
        submit.disabled = true;
        try {
          const key = await deriveKey(String(new FormData(form).get("password")), username);
          await api("/api/account", { method: "DELETE", body: { key } });
          closeDialog();
          forget();
          toast("Compte supprimé.");
        } catch (error) {
          errorEl.textContent = explain(error);
          submit.disabled = false;
        }
      };
    },
  );
}

function logoutDialog() {
  openDialog(
    `<div class="cloud-eyebrow">COMPTE</div>
     <h2>Se déconnecter ?</h2>
     <p class="cloud-lead">Tes listes restent sauvegardées dans ton compte. Elles disparaissent seulement de cet appareil jusqu'à ta prochaine connexion.</p>
     <div class="cloud-row"><button class="btn-crimson" type="button" data-yes>Se déconnecter</button><button class="btn-glass" type="button" data-no>Annuler</button></div>`,
    (root) => {
      root.querySelector("[data-no]").onclick = closeDialog;
      root.querySelector("[data-yes]").onclick = async () => {
        if (queue.length) await flush();
        try {
          await api("/api/logout", { method: "POST" });
        } catch {
          // Déjà hors ligne : la session expirera d'elle-même.
        }
        closeDialog();
        forget();
        toast("Déconnecté.");
      };
    },
  );
}

/* ------------------------------------------------------- panneau du compte */

function render() {
  const panel = document.getElementById("cloud-panel");
  if (!panel) return;
  const edit = document.getElementById("edit-profile-btn");
  if (edit) edit.style.display = token ? "none" : "";
  if (!enabled) {
    panel.innerHTML = `<div class="cloud-card"><div class="cloud-title">☁ Synchronisation</div><p>Bientôt disponible : la synchronisation des comptes n'est pas encore activée sur ce site.</p></div>`;
    return;
  }
  if (!token) {
    panel.innerHTML = `<div class="cloud-card">
      <div class="cloud-title">☁ Synchronisation</div>
      <p>Connecte-toi pour retrouver ton historique, tes progressions et ta liste sur PC, téléphone et télé.</p>
      <button class="btn-crimson" type="button" data-cloud="login" data-tv-start>Se connecter</button>
      <button class="btn-glass" type="button" data-cloud="register">Créer un compte</button>
    </div>`;
  } else {
    panel.innerHTML = `<div class="cloud-card">
      <div class="cloud-status" data-state="${status}"><span class="cloud-dot"></span><span class="cloud-status-text">${statusText()}</span></div>
      <div class="cloud-user">Connecté : <strong>${esc(username)}</strong></div>
      <button class="cloud-link-btn" type="button" data-cloud="devices">Appareils connectés</button>
      <button class="cloud-link-btn" type="button" data-cloud="export">Exporter mes données</button>
      <button class="cloud-link-btn" type="button" data-cloud="logout">Se déconnecter</button>
      <button class="cloud-link-btn danger" type="button" data-cloud="delete">Supprimer mon compte</button>
    </div>`;
  }
  panel.querySelectorAll("[data-cloud]").forEach((btn) => {
    btn.onclick = () => {
      const action = btn.dataset.cloud;
      if (action === "login" || action === "register") authDialog(action);
      else if (action === "devices") void devicesDialog();
      else if (action === "export") void exportData();
      else if (action === "logout") logoutDialog();
      else if (action === "delete") deleteDialog();
    };
  });
}

/* ----------------------------------------------------------------- départ */

window.MetalFlixCloud = {
  enabled,
  onLocalChange,
  isLoggedIn: () => Boolean(token),
  username: () => username,
  watchlistMax: WATCHLIST_MAX,
  render,
  openLogin: () => authDialog("login"),
};

if (enabled) {
  window.addEventListener("online", () => void flush());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") pull();
    // Onglet fermé ou appli en arrière-plan : on envoie ce qui attend.
    else if (queue.length) void flush({ keepalive: true });
  });
  window.addEventListener("pagehide", () => {
    if (queue.length) void flush({ keepalive: true });
  });
  // Démarrage : une fois le site prêt, on se recale sur le serveur.
  window.addEventListener("load", () => {
    render();
    if (token) pull(true);
  });
}
