/* Page lecteur autonome : tout le player vit ici.
 *
 * Elle reçoit le type, l'id, le titre et la source voulue (?src=MetalFlix-5) :
 *  - appelle /api/resolve puis démarre la source demandée ;
 *  - bascule de source sans recharger la page, en gardant la position ;
 *  - injecte les sous-titres .vtt en <track> ;
 *  - affiche ses propres états : chargement, erreur, liste vide.
 * Le choix des sources se fait sur le site, dans le menu « Serveur » : cette
 * page n'a donc pas de panneau de sources.
 */

const esc = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

export function renderPlayerPage({ type, id, title, apiBase = "", frameAncestors = [] }) {
  const ancestors = frameAncestors.length ? frameAncestors.join(" ") : "'self'";
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<title>${esc(title || "Lecteur")}</title>
<style>
  :root { color-scheme: dark; --bg:#08080b; --text:#f2f2f5; --muted:#9a9aa8; --accent:#e50914; --line:#26262f; }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; background: var(--bg); color: var(--text);
    font: 14px/1.45 "Inter", "Segoe UI", system-ui, -apple-system, sans-serif; overflow: hidden; }
  #app { position: relative; height: 100%; width: 100%; background: #000; }
  video { width: 100%; height: 100%; display: block; background: #000; outline: none; }
  .overlay { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center;
    justify-content: center; gap: 12px; padding: 24px; text-align: center; background: rgba(5,5,8,.86); }
  .overlay[hidden] { display: none; }
  .overlay h3 { margin: 0; font-size: 17px; }
  .overlay p { margin: 0; color: var(--muted); max-width: 46ch; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; }
  .btn { border: 1px solid var(--line); background: #1c1c24; color: var(--text); border-radius: 8px;
    padding: 9px 14px; font: inherit; cursor: pointer; }
  .btn:hover { background: #26262f; }
  .btn.primary { background: var(--accent); border-color: var(--accent); font-weight: 600; }
  .spin { width: 26px; height: 26px; border-radius: 50%; border: 2px solid #33333d;
    border-top-color: var(--accent); animation: spin .8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
</head>
<body>
<div id="app" data-type="${esc(type)}" data-id="${esc(id)}" data-api="${esc(apiBase)}"
     data-title="${esc(title || "")}">
  <video id="video" controls playsinline preload="metadata" crossorigin="anonymous"></video>
  <div class="overlay" id="loading">
    <div class="spin" aria-hidden="true"></div>
    <p>Recherche des sources…</p>
  </div>
  <div class="overlay" id="empty" hidden>
    <h3>Aucune source disponible</h3>
    <p>Ce titre n'a pas de flux lisible pour le moment.</p>
    <div class="row"><button class="btn" id="retry">Réessayer</button></div>
  </div>
  <div class="overlay" id="failed" hidden>
    <h3>La source n'a pas pu être lue</h3>
    <p id="failed-text">Le flux a refusé la lecture.</p>
    <div class="row">
      <button class="btn primary" id="next">Source suivante</button>
      <button class="btn" id="reload">Recharger</button>
    </div>
  </div>
</div>
<script src="https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js"></script>
<script>
(function () {
  "use strict";
  var root = document.getElementById("app");
  var API = root.dataset.api || "";
  var TYPE = root.dataset.type;
  var BASE_ID = root.dataset.id;
  var ID = BASE_ID;
  // Source demandée par le site (?src=MetalFlix-5) : elle démarre en premier.
  var WANT = new URLSearchParams(location.search).get("src") || "";
  var video = document.getElementById("video");
  var loading = document.getElementById("loading");
  var empty = document.getElementById("empty");
  var failed = document.getElementById("failed");
  var failedText = document.getElementById("failed-text");
  var position = 0;
  var sources = [];
  var current = -1;
  var hls = null;

  function store() { try { return window.localStorage; } catch (e) { return null; } }
  function posKey() { return "mf:pos:" + TYPE + ":" + ID; }
  function readPosition() {
    var saved = Number(store() && store().getItem(posKey()));
    return Number.isFinite(saved) && saved > 0 ? saved : position;
  }
  function savePosition() {
    if (video.currentTime > 5 && store()) store().setItem(posKey(), String(Math.floor(video.currentTime)));
  }

  function show(el) { el.hidden = false; }
  function hide(el) { el.hidden = true; }
  function hideAll() { hide(loading); hide(empty); hide(failed); }

  function teardown() {
    if (hls) { hls.destroy(); hls = null; }
    video.removeAttribute("src");
    video.load();
  }

  function subtitles(entry) {
    [].forEach.call(video.querySelectorAll("track"), function (track) { track.remove(); });
    (entry.subtitles || []).forEach(function (sub, index) {
      var track = document.createElement("track");
      track.kind = "subtitles";
      track.label = sub.lang || sub.label || ("Sous-titres " + (index + 1));
      track.srclang = (sub.lang || "fr").slice(0, 2).toLowerCase();
      track.src = sub.url;
      if (index === 0) track.default = true;
      video.appendChild(track);
    });
  }

  function fail(message, offerNext) {
    failedText.textContent = message || "Le flux a refusé la lecture.";
    document.getElementById("next").hidden = offerNext === false;
    show(failed);
  }

  function play(index, userAction) {
    if (index < 0 || index >= sources.length) return;
    if (index === current && !userAction) return;
    position = video.currentTime > 5 ? video.currentTime : readPosition();
    current = index;
    var entry = sources[index];
    hideAll();
    teardown();
    subtitles(entry);

    // La position ne se pose qu'une fois les métadonnées lues : la poser plus tôt
    // sur un flux HLS est perdu au premier rattachement du tampon.
    var seekTo = function () {
      if (position > 5 && Number.isFinite(video.duration) && position < video.duration - 10) {
        try { video.currentTime = position; } catch (e) { /* flux sans seek */ }
      }
    };
    video.addEventListener("loadedmetadata", seekTo, { once: true });

    var startAt = function () {
      var playing = video.play();
      if (playing && playing.catch) playing.catch(function () {});
    };

    if (entry.kind !== "file" && window.Hls && window.Hls.isSupported()) {
      hls = new window.Hls({ enableWorker: true, lowLatencyMode: false, backBufferLength: 90 });
      hls.loadSource(entry.stream);
      hls.attachMedia(video);
      hls.on(window.Hls.Events.MANIFEST_PARSED, startAt);
      hls.on(window.Hls.Events.ERROR, function (_event, data) {
        if (!data || !data.fatal) return;
        hls.destroy(); hls = null;
        // Un hébergeur mort ne doit pas arrêter la séance : on passe seul à la
        // source suivante, une fois par source, puis on affiche l'erreur.
        if (index + 1 < sources.length) {
          play(index + 1, true);
          return;
        }
        hideAll();
        fail("Erreur de lecture HLS (" + (data.details || data.type) + ").", false);
      });
    } else {
      video.src = entry.stream;
      video.addEventListener("canplay", startAt, { once: true });
      video.addEventListener("error", function () {
        hideAll();
        fail("Le navigateur n'a pas pu lire ce flux.", index + 1 < sources.length);
      }, { once: true });
    }
  }

  function resolve() {
    hideAll();
    show(loading);
    var path = API + "/api/resolve/" + encodeURIComponent(TYPE) + "/" + encodeURIComponent(ID);
    return fetch(path, { headers: { accept: "application/json" } })
      .then(function (response) {
        if (response.status === 404) return { sources: [], empty: true };
        if (!response.ok) throw new Error("resolve " + response.status);
        return response.json();
      })
      .then(function (payload) {
        sources = Array.isArray(payload.sources) ? payload.sources : [];
        current = -1;
        if (!sources.length) { hideAll(); show(empty); return; }
        var start = sources.findIndex(function (entry) { return entry.label === WANT; });
        if (start < 0) start = 0;
        play(start, true);
      })
      .catch(function () {
        hideAll();
        show(empty);
      });
  }

  video.addEventListener("timeupdate", savePosition);
  video.addEventListener("pause", savePosition);
  document.getElementById("retry").addEventListener("click", function () { resolve(); });
  document.getElementById("reload").addEventListener("click", function () {
    if (current >= 0) play(current, true); else resolve();
  });
  document.getElementById("next").addEventListener("click", function () {
    if (current + 1 < sources.length) play(current + 1, true);
    else fail("Aucune autre source pour ce titre.", false);
  });

  /* Changement d'épisode depuis la fiche : seul message accepté du parent. */
  window.addEventListener("message", function (event) {
    var data = event.data;
    if (!data || data.type !== "load") return;
    var season = Number(data.season) || 1;
    var episode = Number(data.episode) || 1;
    ID = BASE_ID + ":" + season + ":" + episode;
    resolve();
  });

  resolve();
})();
</script>
</body>
</html>`;
}
