// Installe l'API des comptes sur ton Cloudflare (gratuit) et branche le site dessus.
// Lancé par comptes-installer.cmd — on peut le relancer sans risque (il réutilise
// la base existante et redéploie simplement le Worker).
import { spawnSync, spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(root, "accounts");
const DB = "metalflix-comptes";
const win = process.platform === "win32";

/** Commande visible dans la fenêtre (l'utilisateur peut répondre aux questions). */
function run(args, { allowFail = false } = {}) {
  const res = spawnSync("npx", ["wrangler", ...args], { cwd: dir, stdio: "inherit", shell: win });
  if (res.status !== 0 && !allowFail) throw new Error(`échec de : wrangler ${args.join(" ")}`);
  return res.status === 0;
}
/** Commande dont on lit la réponse. */
function capture(args) {
  const res = spawnSync("npx", ["wrangler", ...args], { cwd: dir, encoding: "utf8", shell: win });
  return { ok: res.status === 0, out: `${res.stdout || ""}\n${res.stderr || ""}` };
}
function step(text) {
  console.log(`\n-- ${text}`);
}

try {
  if (!existsSync(path.join(dir, "node_modules"))) {
    step("Installation de l'outil Cloudflare (wrangler)…");
    const res = spawnSync("npm", ["install", "--no-audit", "--no-fund"], { cwd: dir, stdio: "inherit", shell: win });
    if (res.status !== 0) throw new Error("npm install a échoué");
  }

  step("Connexion à ton compte Cloudflare…");
  if (!capture(["whoami"]).out.match(/You are logged in/i)) {
    console.log("   Une page va s'ouvrir dans ton navigateur : connecte-toi à Cloudflare puis clique sur « Allow ».");
    run(["login"]);
  } else {
    console.log("   Déjà connecté.");
  }

  step("Base de données des comptes (Cloudflare D1)…");
  const findDb = () => {
    const { out } = capture(["d1", "list", "--json"]);
    const start = out.indexOf("[");
    try {
      return JSON.parse(out.slice(start, out.lastIndexOf("]") + 1)).find((db) => db.name === DB);
    } catch {
      return null;
    }
  };
  let db = findDb();
  if (!db) {
    run(["d1", "create", DB]);
    db = findDb();
  } else {
    console.log("   La base existe déjà, on la garde (aucune donnée perdue).");
  }
  if (!db?.uuid) throw new Error("impossible de retrouver l'identifiant de la base D1");
  const tomlPath = path.join(dir, "wrangler.toml");
  const toml = await readFile(tomlPath, "utf8");
  await writeFile(tomlPath, toml.replace(/database_id = ".*"/, `database_id = "${db.uuid}"`));

  step("Création des tables (sans effacer l'existant)…");
  run(["d1", "execute", DB, "--remote", "--file=schema.sql", "--yes"], { allowFail: true }) ||
    run(["d1", "execute", DB, "--remote", "--file=schema.sql"]);

  step("Mise en ligne du Worker…");
  console.log("   Si Cloudflare te demande un sous-domaine « workers.dev », choisis un nom (ex. : metalflix).");
  run(["deploy"]);
  // Deuxième passage silencieux, juste pour lire l'adresse publique.
  const { out } = capture(["deploy"]);
  const url = (out.match(/https:\/\/[a-z0-9.-]+\.workers\.dev/i) || [])[0];
  if (!url) throw new Error("adresse du Worker introuvable dans la réponse de Cloudflare");

  step(`Vérification de ${url}…`);
  // Un sous-domaine workers.dev tout neuf met quelques minutes à répondre :
  // l'adresse est enregistrée tout de suite, puis on attend jusqu'à 3 minutes.
  const configPath = path.join(root, "src", "site", "cloud-config.js");
  await writeFile(
    configPath,
    `// Adresse de l'API des comptes (Worker Cloudflare, dossier accounts/).\n// Remplie automatiquement par comptes-installer.cmd. Vide = synchronisation désactivée.\nexport const CLOUD_API = "${url}";\n`,
  );
  let health = null;
  for (let attempt = 0; attempt < 18 && !health?.ok; attempt += 1) {
    health = await fetch(`${url}/api/health`).then((r) => r.json()).catch(() => null);
    if (!health?.ok) await new Promise((resolve) => setTimeout(resolve, 10000));
  }
  if (!health?.ok) console.log("   (Le Worker ne répond pas encore : c'est le délai de Cloudflare, ça vient tout seul.)");
  console.log(`\n=== Comptes en ligne : ${url}`);
  console.log("=== Lance maintenant publier.cmd pour activer la connexion sur le site.");
} catch (error) {
  console.error(`\n[ERREUR] ${error.message}`);
  process.exit(1);
}
