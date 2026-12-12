import hlsPlayerUrl from "hls.js/dist/hls.min.js?url";
import playerScript from "./metalflix4SeriesPlayer.js?raw";

export interface Metalflix4SeriesDocInput {
  src: string;
  startSeconds?: number;
  startRatio?: number;
}

/**
 * Document du cadre isolé pour une série purstream.
 *
 * L'origine opaque est indispensable : le CDN HLS refuse le référent et
 * l'origine de GitHub Pages. Le document charge hls.js depuis un asset Vite,
 * puis le lecteur qui rend la playlist absolue et retire les sous-titres.
 */
export function buildMetalflix4SeriesDoc({
  src,
  startSeconds = 0,
  startRatio = 0,
}: Metalflix4SeriesDocInput): string {
  const hlsAsset = new URL(hlsPlayerUrl, window.location.href).toString();
  const config = JSON.stringify({
    src,
    start: Math.max(0, Number(startSeconds) || 0),
    ratio: Math.max(0, Math.min(1, Number(startRatio) || 0)),
  }).replace(/</g, "\\u003c");

  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    '<meta name="referrer" content="no-referrer">',
    "<style>html,body{margin:0;width:100%;height:100%;background:#000;overflow:hidden}video{display:block;width:100%;height:100%;object-fit:contain;background:#000}</style>",
    "</head><body>",
    '<video id="mf4v" controls autoplay playsinline></video>',
    '<script>window.onerror=function(message,source,line){try{parent.postMessage({source:"metalflix4-series",type:"error",detail:"script "+message+" ligne "+line},"*")}catch(e){}};</script>',
    `<script>window.__MF4_CONFIG=${config};</script>`,
    `<script src="${hlsAsset}" onerror="parent.postMessage({source:'metalflix4-series',type:'error',detail:'hls.js non charge'},'*')"></script>`,
    `<script>${playerScript}</script>`,
    "</body></html>",
  ].join("");
}
