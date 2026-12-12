/* Configuration du service LooStream → MetalFlix.
 * Toutes les valeurs viennent de l'environnement : rien de secret ici.
 */

function list(name) {
  return (process.env[name] ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

export const CONFIG = {
  port: Number(process.env.PORT ?? 7000),
  /** Addon Stremio LooStream, jamais exposé publiquement (127.0.0.1:7002). */
  addonUrl: (process.env.LOOSTREAM_URL ?? "http://127.0.0.1:7002").replace(/\/+$/, ""),
  /** ACCESS_KEY de l'addon : envoyée seulement par ce service, jamais au client. */
  accessKey: process.env.LOOSTREAM_ACCESS_KEY ?? "",
  /**
   * LooStream encode la configuration dans le chemin : /<base64>/stream/...
   * On accepte le segment prêt (LOOSTREAM_CONFIG) ou la clé + le pseudo.
   */
  configSegment: (() => {
    if (process.env.LOOSTREAM_CONFIG) return process.env.LOOSTREAM_CONFIG.replace(/^\/+|\/+$/g, "");
    const key = process.env.LOOSTREAM_TMDB_KEY;
    const pseudo = process.env.LOOSTREAM_PSEUDO;
    if (!key || !pseudo) return "";
    const json = JSON.stringify({ tmdbKey: key, pseudo, proxy: "local" });
    return Buffer.from(json, "utf8").toString("base64");
  })(),
  /** Carte persistée tuple → numéro (voir README). */
  mapPath: process.env.MAP_PATH ?? "config/metalflix-map.json",
  /** Numéros retirés, pour que les trous ne soient jamais réutilisés. */
  retiredPath: process.env.RETIRED_PATH ?? "config/metalflix-retired.json",
  /** TTL du cache de résolution, aligné sur celui de l'addon (15 min). */
  cacheTtlMs: Number(process.env.CACHE_TTL_MS ?? 15 * 60 * 1000),
  /** Durée de vie d'un jeton de flux. */
  tokenTtlMs: Number(process.env.TOKEN_TTL_MS ?? 6 * 60 * 60 * 1000),
  /** Origines autorisées à encadrer /player/*. */
  frameOrigins: list("ALLOWED_FRAME_ORIGINS").length
    ? list("ALLOWED_FRAME_ORIGINS")
    : ["http://localhost:5173", "http://127.0.0.1:5173"],
  /** User-Agent laissé à l'addon : certains hébergeurs refusent un client vide. */
  userAgent:
    process.env.UPSTREAM_USER_AGENT ??
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
};
