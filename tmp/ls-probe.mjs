// <define:import.meta.env>
var define_import_meta_env_default = {};

// src/lib/loostream.ts
var ENV = define_import_meta_env_default ?? {};
var LOOSTREAM_ENABLED = (ENV.VITE_LOOSTREAM ?? "1") !== "0";
var BASE = (ENV.VITE_LOOSTREAM_ORIGIN ?? "").replace(/\/+$/, "");
function loostreamId(film, season, episode) {
  const raw = String(film.id);
  const base = /^tt\d+$/i.test(raw) ? raw : raw.startsWith("tmdb:") ? raw : `tmdb:${raw}`;
  if (film.type !== "series" || !season || !episode) return base;
  return `${base}:${season}:${episode}`;
}
async function fetchSources(film) {
  const response = await fetch(`${BASE}/api/resolve/${film.type}/${encodeURIComponent(loostreamId(film))}`, {
    headers: { accept: "application/json" }
  });
  if (response.status === 404) return [];
  if (!response.ok) throw new Error(`resolve ${response.status}`);
  const payload = await response.json();
  return Array.isArray(payload.sources) ? payload.sources : [];
}
function playerUrl(film, season, episode, source) {
  const id = loostreamId(film, season, episode);
  const params = new URLSearchParams();
  if (film.title) params.set("title", film.title);
  if (source) params.set("src", source);
  const query = params.toString();
  return `${BASE}/player/${film.type}/${encodeURIComponent(id)}${query ? `?${query}` : ""}`;
}
function seasonMessage(season, episode) {
  return { type: "load", season, episode };
}
export {
  LOOSTREAM_ENABLED,
  fetchSources,
  loostreamId,
  playerUrl,
  seasonMessage
};
