import { randomBytes } from "node:crypto";

/* Registre de jetons : le client ne voit jamais une URL d'hébergeur, seulement
 * un jeton opaque. Le service le résout pour aller chercher les octets.
 */

const store = new Map();

function prune(now) {
  for (const [token, entry] of store) {
    if (entry.expiresAt <= now) store.delete(token);
  }
}

export function putToken({ url, headers = {}, kind = "media", ttlMs }) {
  const now = Date.now();
  prune(now);
  const token = randomBytes(18).toString("hex");
  store.set(token, { url, headers, kind, expiresAt: now + ttlMs });
  return token;
}

export function getToken(token) {
  const now = Date.now();
  const entry = store.get(token);
  if (!entry) return null;
  if (entry.expiresAt <= now) {
    store.delete(token);
    return null;
  }
  return entry;
}

export function tokenCount() {
  prune(Date.now());
  return store.size;
}
