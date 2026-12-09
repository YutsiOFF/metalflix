-- MetalFlix — comptes et synchronisation (Cloudflare D1, gratuit).
-- On ne stocke que des identifiants TMDB et des chemins d'images (texte),
-- jamais d'image : une ligne pèse quelques centaines d'octets.

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass_hash     TEXT NOT NULL,
  pass_salt     TEXT NOT NULL,
  recovery_hash TEXT NOT NULL,
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id           TEXT PRIMARY KEY,          -- SHA-256 du jeton (le jeton lui-même n'est jamais stocké)
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_agent   TEXT,
  ip           TEXT,
  created_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

-- Une ligne par titre et par liste : « continue » (en cours), « watched »
-- (déjà vus), « watchlist » (ma liste). Une suppression laisse une ligne
-- « deleted = 1 » datée, pour qu'un autre appareil hors ligne ne la ressuscite pas.
CREATE TABLE IF NOT EXISTS entries (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('continue', 'watched', 'watchlist')),
  media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv')),
  tmdb_id    INTEGER NOT NULL,
  data       TEXT NOT NULL DEFAULT '{}',
  deleted    INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, kind, media_type, tmdb_id)
);
CREATE INDEX IF NOT EXISTS entries_recent ON entries(user_id, updated_at DESC);

-- Opérations déjà appliquées (rejeu hors ligne sans doublon).
CREATE TABLE IF NOT EXISTS applied_ops (
  client_id  TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  applied_at INTEGER NOT NULL
);

-- Limitation des tentatives (connexion, inscription, récupération).
CREATE TABLE IF NOT EXISTS rate_limits (
  key          TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count        INTEGER NOT NULL
);
