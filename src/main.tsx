import React from "react";
import ReactDOM from "react-dom/client";
// Les feuilles du lecteur d'abord, celle du site en dernier : le design du
// site gagne partout, le lecteur garde son habillage (classes .mf-*).
import "./styles.css";
import "./theme-clean.css";
import "./skin.css";
import "./site/site.css";
import "./site/player.css";
// Télécommande avant le site : il s'y enregistre au démarrage.
import { initTv } from "./lib/tv";
// Le lecteur doit être prêt à recevoir les demandes du site.
import PlayerHost from "./site/PlayerHost";
// Le site lui-même (logique de la maquette, TMDB en direct).
// Comptes et synchronisation (avant le site : il s'y branche au démarrage).
import "./site/cloud.js";
import "./site/site.js";

// Télé (appli MetalFlix TV, navigateur de télé ou ?tv=1) : mode télécommande.
initTv();

ReactDOM.createRoot(document.getElementById("mf-player-root")!).render(
  <React.StrictMode>
    <PlayerHost />
  </React.StrictMode>,
);

// A browser only offers "install on the home screen" once a service worker with
// a fetch handler is registered; the same worker keeps the shell reachable
// offline. Skipped in dev so a stale shell never hides a change.
const env = (import.meta as ImportMeta & { env?: { PROD?: boolean } }).env;
if (env?.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => undefined);
  });
}
