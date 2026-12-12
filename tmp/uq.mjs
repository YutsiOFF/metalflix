// Comment uqload sert-il le vrai fichier ? On lit la page et le script emballé.
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

function unpack(source) {
  const match = /eval\(function\(p,a,c,k,e,d\)\{[\s\S]*?\}\('([\s\S]*?)',(\d+),(\d+),'([\s\S]*?)'\.split\('\|'\)/.exec(
    source,
  );
  if (!match) return "";
  const [, raw, base, count, words] = match;
  let payload = raw.replace(/\\'/g, "'").replace(/\\\\/g, "\\");
  const radix = Number(base);
  const table = words.split("|");
  for (let index = Number(count) - 1; index >= 0; index--) {
    if (!table[index]) continue;
    payload = payload.replace(new RegExp(`\\b${index.toString(radix)}\\b`, "g"), table[index]);
  }
  return payload;
}

const page = process.argv[2] || "https://uqload.vc/embed-gvu2rj3a7snr.html";
const res = await fetch(page, { headers: { "user-agent": UA, referer: "https://uqload.vc/" } });
const html = await res.text();
console.log("page", page, "→", res.status, html.length, "octets");
console.log("cookies:", res.headers.get("set-cookie")?.slice(0, 200) ?? "aucun");
console.log("scripts:", [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]));
const decoded = unpack(html);
console.log("--- déballé (", decoded.length, ") ---");
console.log(decoded.slice(0, 1500));
console.log("--- fin de page ---");
console.log(html.slice(-900));
