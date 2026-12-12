/*
 * Lecteur HLS de MetalFlix - 4, exécuté dans le cadre isolé.
 *
 * Le CDN purstream refuse le référent GitHub Pages. Le cadre `sandbox` a une
 * origine opaque : la playlist et les segments sont lus sans référent. Ce
 * fichier est injecté tel quel dans le `srcdoc`, avec `window.__MF4_CONFIG`.
 */
(function () {
  "use strict";

  var config = window.__MF4_CONFIG || {};
  var src = String(config.src || "");
  var start = Math.max(0, Number(config.start) || 0);
  var ratio = Math.max(0, Math.min(1, Number(config.ratio) || 0));
  var video = document.getElementById("mf4v");
  var last = 0;
  var failed = false;

  function send(data) {
    try {
      parent.postMessage(
        Object.assign({ source: "metalflix4-series" }, data),
        "*",
      );
    } catch (error) {
      /* Le cadre a été retiré : plus personne à prévenir. */
    }
  }

  function fail(detail) {
    if (failed) return;
    failed = true;
    send({ type: "error", detail: String(detail || "flux HLS indisponible") });
  }

  function play() {
    var result = video.play();
    if (result && result.catch) {
      result.catch(function (error) {
        send({
          type: "blocked",
          detail: error && error.message ? error.message : String(error),
        });
      });
    }
  }

  function seek() {
    var duration = video.duration;
    if (!isFinite(duration) || duration <= 0) return;
    var target = start > 0 ? start : ratio > 0 ? ratio * duration : 0;
    if (target > 1 && Math.abs(video.currentTime - target) > 2) {
      try {
        video.currentTime = target;
      } catch (error) {
        /* La position n'est pas encore accessible : la lecture démarre au début. */
      }
    }
  }

  function report() {
    var now = Date.now();
    if (now - last < 4000 && !video.paused) return;
    last = now;
    send({
      type: "time",
      current: video.currentTime,
      duration: video.duration,
      paused: video.paused,
    });
  }

  video.addEventListener("loadedmetadata", function () {
    seek();
    send({ type: "meta", duration: video.duration });
    play();
  });
  video.addEventListener("timeupdate", report);
  video.addEventListener("pause", report);
  video.addEventListener("play", report);
  video.addEventListener("ended", function () {
    send({ type: "ended", duration: video.duration });
  });
  video.addEventListener("error", function () {
    fail(video.error && video.error.message ? video.error.message : "erreur vidéo");
  });

  // Un flux qui n'a toujours pas de métadonnées après 15 s ne viendra pas.
  window.setTimeout(function () {
    if (!(video.duration > 0)) {
      send({ type: "stalled", ready: video.readyState });
    }
  }, 15000);

  if (!src) {
    fail("adresse HLS absente");
    return;
  }

  fetch(src, { referrerPolicy: "no-referrer" })
    .then(function (response) {
      if (!response.ok) throw new Error("HTTP " + response.status);
      var base = response.url || src;
      return response.text().then(function (text) {
        return { base: base, text: text };
      });
    })
    .then(function (data) {
      // hls.js confond la piste WebVTT avec un niveau vidéo : on retire les
      // lignes de sous-titres avant de rendre la playlist absolue.
      var lines = data.text
        .split("\n")
        .filter(function (line) {
          return !/TYPE=SUBTITLES/i.test(line);
        })
        .map(function (line) {
          if (/^#EXT-X-MEDIA:/i.test(line)) {
            return line.replace(/URI="([^"]+)"/, function (_match, uri) {
              return 'URI="' + new URL(uri, data.base).toString() + '"';
            });
          }
          if (line && line.charAt(0) !== "#") {
            return new URL(line, data.base).toString();
          }
          return line;
        });
      var blob = URL.createObjectURL(
        new Blob([lines.join("\n")], {
          type: "application/vnd.apple.mpegurl",
        }),
      );

      if (window.Hls && Hls.isSupported()) {
        var hls = new Hls({ enableWorker: false });
        hls.loadSource(blob);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, function () {
          seek();
          play();
        });
        hls.on(Hls.Events.ERROR, function (_event, data) {
          if (data.fatal) fail(data.details);
        });
      } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
        video.src = src;
        play();
      } else {
        fail("HLS non pris en charge");
      }
    })
    .catch(function (error) {
      fail(error && error.message ? error.message : error);
    });
})();
