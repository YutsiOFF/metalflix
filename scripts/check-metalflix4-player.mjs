// Contrôle statique du lecteur HLS de MetalFlix - 4.
//
// Le cadre isolé ne peut pas être rendu par Node : ce script vérifie que son
// script est syntaxiquement valide, qu'il garde le protocole attendu et que
// le parent contrôle l'origine et la source des messages. La lecture réelle
// reste vérifiée dans Chrome après publication.
//
// Run: node scripts/check-metalflix4-player.mjs
import { readFileSync } from "node:fs";

const player = readFileSync("src/components/metalflix4SeriesPlayer.js", "utf8");
const doc = readFileSync("src/components/metalflix4SeriesDoc.ts", "utf8");
const modal = readFileSync("src/components/PlayerModal.tsx", "utf8");

let failures = 0;
function check(ok, label) {
  if (!ok) failures += 1;
  console.log(`${ok ? "✓" : "✗"} ${label}`);
}

try {
  new Function(player);
  check(true, "script du cadre syntaxiquement valide");
} catch (error) {
  check(false, `script du cadre invalide : ${error instanceof Error ? error.message : error}`);
}

check(/TYPE=SUBTITLES/.test(player), "sous-titres retirés de la playlist");
check(/referrerPolicy: "no-referrer"/.test(player), "playlist lue sans référent");
check(/metalflix4-series/.test(player), "messages marqués MetalFlix - 4");
check(/window\.__MF4_CONFIG/.test(doc), "document alimenté par une config typée");
check(/hls\.min\.js\?url/.test(doc), "hls.js chargé depuis un asset Vite");
check(/sandbox="allow-scripts"/.test(modal), "cadre sans same-origin");
check(/srcDoc=\{mf4SeriesDoc\}/.test(modal), "document du cadre injecté");
check(/event\.origin !== "null"/.test(modal), "origine opaque vérifiée");
check(/event\.source !== mf4FrameRef\.current\?\.contentWindow/.test(modal), "source du message vérifiée");
check(!/mf3Fallback/.test(modal), "ancien garde de bascule supprimé");

if (failures) process.exit(1);
console.log("\ntous les contrôles du lecteur passent");
