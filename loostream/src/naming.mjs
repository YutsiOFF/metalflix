import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/* Numérotation des sources : MetalFlix-3 … MetalFlix-12.
 *
 * Règles tenues ici :
 *  - un tuple (serveur + langue + qualité) reçoit un numéro une seule fois ;
 *  - un numéro n'est jamais réattribué à un tuple différent ;
 *  - une source qui disparaît libère son numéro, le trou reste ;
 *  - 10 sources dynamiques au maximum ;
 *  - la correspondance est écrite sur disque : elle survit au redémarrage.
 */

export const FIRST_NUMBER = 3;
export const MAX_SOURCES = 10;
export const LAST_NUMBER = FIRST_NUMBER + MAX_SOURCES - 1;

export function normalize(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function tupleHash(server, lang, quality) {
  const key = `${normalize(server)}|${normalize(lang)}|${normalize(quality)}`;
  return createHash("sha1").update(key).digest("hex").slice(0, 16);
}

export function titleKey(type, id) {
  return `${type}:${id}`;
}

async function readJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return fallback;
  }
}

async function writeJson(path, value) {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await rename(tmp, path);
}

export class NumberMap {
  constructor({ mapPath, retiredPath }) {
    this.mapPath = mapPath;
    this.retiredPath = retiredPath;
    this.titles = {};
    this.retired = {};
    this.ready = false;
    this.writing = Promise.resolve();
  }

  async open() {
    const map = await readJson(this.mapPath, { version: 1, titles: {} });
    const retired = await readJson(this.retiredPath, { version: 1, titles: {} });
    this.titles = map && typeof map.titles === "object" && map.titles ? map.titles : {};
    this.retired = retired && typeof retired.titles === "object" && retired.titles ? retired.titles : {};
    this.ready = true;
    return this;
  }

  /** Numéros déjà attribués ou retirés pour un titre : jamais réutilisés. */
  usedNumbers(key) {
    const live = Object.values(this.titles[key] ?? {}).map(Number);
    const gone = (this.retired[key] ?? []).map(Number);
    return new Set([...live, ...gone].filter((n) => Number.isInteger(n)));
  }

  /**
   * Attribue un numéro stable à chaque tuple.
   * @param {string} key `{type}:{id}`
   * @param {Array<{server:string, lang:string, quality:string}>} tuples
   * @returns {Promise<Map<string, number>>} hash → numéro
   */
  async assign(key, tuples) {
    const table = { ...(this.titles[key] ?? {}) };
    const used = this.usedNumbers(key);
    const live = new Map();
    const hashes = new Set(tuples.map((tuple) => tupleHash(tuple.server, tuple.lang, tuple.quality)));
    let changed = false;

    for (const hash of hashes) {
      if (table[hash]) live.set(hash, Number(table[hash]));
    }

    for (const tuple of tuples) {
      const hash = tupleHash(tuple.server, tuple.lang, tuple.quality);
      if (table[hash] || live.has(hash)) continue;
      if (live.size >= MAX_SOURCES) continue; // plafond atteint : source ignorée
      let number = FIRST_NUMBER;
      while (used.has(number) || [...live.values()].includes(number)) number += 1;
      if (number > LAST_NUMBER) continue;
      table[hash] = number;
      live.set(hash, number);
      used.add(number);
      changed = true;
    }

    // Sources disparues : le numéro sort de la table et rejoint la liste des
    // numéros retirés. Il ne sera jamais donné à un autre tuple.
    for (const [hash, number] of Object.entries(table)) {
      if (live.has(hash)) continue;
      delete table[hash];
      const gone = new Set(this.retired[key] ?? []);
      gone.add(Number(number));
      this.retired[key] = [...gone].sort((a, b) => a - b);
      changed = true;
    }

    if (changed) {
      if (Object.keys(table).length) this.titles[key] = table;
      else delete this.titles[key];
      await this.save();
    }

    return live;
  }

  save() {
    // Écriture sérialisée : deux résolutions simultanées ne se marchent pas dessus.
    this.writing = this.writing.then(async () => {
      await writeJson(this.mapPath, { version: 1, titles: this.titles });
      await writeJson(this.retiredPath, { version: 1, titles: this.retired });
    });
    return this.writing;
  }
}
