# LooStream → MetalFlix

Addon Stremio auto-hébergé (LooStream) branché sur le site. Le player complet et
toutes les sources vivent **dans une seule page**, `/player/:type/:id` ; la page
parente ne contient qu'une iframe.

## Ce qui tourne

| Service | Port | Visible de l'extérieur |
| --- | --- | --- |
| LooStream (addon) | 7002 | non, réseau Docker seulement |
| MediaFlow Proxy | 8888 | non, réseau Docker seulement |
| Service MetalFlix (`server.mjs`) | 7000 | via nginx : `/api`, `/player`, `/embed` |
| nginx | 80 | oui (`/ls/`, `/api/`, `/player/`, `/embed/`, site) |

`/ls/` renvoie vers l'addon en same-origin : plus aucun problème de CORS.

## Mise en route

```bash
cd loostream
cp .env.example .env
#   ACCESS_KEY  : openssl rand -hex 32
#   TMDB_API_KEY: clé TMDB
docker compose up -d --build
curl -s localhost:8080/health
```

Sans Docker (service seul, addon déjà lancé sur 127.0.0.1:7002) :

```bash
LOOSTREAM_URL=http://127.0.0.1:7002 node server.mjs
```

## Routes

- `GET /api/resolve/movie|series/:id` → sources normalisées, libellés
  `MetalFlix-3` … `MetalFlix-12`, chacune avec un jeton de flux. 404 quand
  aucune source proxifiée n'existe (`{ empty: true }`).
- `GET /api/stream/:token` → relais des octets (Range conservé, playlists HLS
  réécrites). Le client ne voit jamais l'URL de l'hébergeur.
- `GET /player/movie|series/:id?title=…` → page lecteur autonome, celle de
  l'iframe. Aucun `X-Frame-Options`, CSP `frame-ancestors` limitée au domaine.
- `GET /embed/movie|series/:id` → code iframe prêt à coller, avec aperçu.

Identifiants acceptés : `tt1234567` (IMDb), `tmdb:12345`, `tt1234567:1:2` ou
`tmdb:12345:1:2` pour une série.

## Numérotation des sources

`config/metalflix-map.json` garde la correspondance, clé `{type}:{id}` :

```json
{ "version": 1, "titles": { "movie:tt1234567": { "a1b2…": 3, "c3d4…": 5 } } }
```

- le numéro commence à 3 ; `MetalFlix-1` et `MetalFlix-2` sont écrits en dur
  dans l'iframe (fournisseurs existants) et ne sont jamais touchés ;
- 10 sources dynamiques au maximum : `MetalFlix-3` … `MetalFlix-12` ;
- un tuple (serveur + langue + qualité) garde son numéro pour toujours ;
- une source qui disparaît libère son numéro et le trou reste :
  `config/metalflix-retired.json` retient les numéros déjà donnés ;
- l'ordre d'affichage est la qualité décroissante, puis VF avant VOSTFR, puis le
  nom du serveur — l'ordre ne change pas les numéros.

## Filtre et cache

- seuls les flux marqués `🏠` (Proxy) ou `☁️` (MFP) sont gardés ; `🚀` (Direct)
  est écarté ;
- déduplication sur serveur + langue, la meilleure qualité gagne ;
- cache 15 min par `{type}:{id}` ; sur 429 de l'addon, trois réessais (300, 700,
  1 500 ms).

## Côté site (page parente)

Le site monte `https://<domaine>/player/<type>/<id>` dans son iframe :

```
VITE_LOOSTREAM=1                      # 0 retire le serveur du sélecteur
VITE_LOOSTREAM_ORIGIN=                # vide = même origine que le site
```

Le parent lit la liste une fois par titre (`GET /api/resolve`, cache 15 min) et
l'affiche dans son menu « Serveur » : `MetalFlix-3`, `MetalFlix-4`, …
L'entrée « LooStream » n'apparaît pas ; seules ses sources numérotées
apparaissent. Le player, lui, reste entièrement dans l'iframe : la source
choisie passe par `?src=MetalFlix-5`.

En dev, `vite.config.ts` relaie `/player`, `/embed`, `/api/resolve` et
`/api/stream` vers `http://127.0.0.1:7000` : l'iframe reste same-origin, comme
derrière nginx. Sans ce relais, Vite renvoie `index.html` et le site semble se
recharger dans l'iframe.

Un seul message est envoyé à l'iframe, pour changer d'épisode :

```js
iframe.contentWindow.postMessage({ type: "load", season: 2, episode: 5 }, "*");
```

L'iframe envoie elle-même `{ type: "switch-server", server: "moviez" }` quand on
clique sur `MetalFlix-1` / `MetalFlix-2` : le site bascule alors sur le
fournisseur déjà en place.

## Téléphone et autres appareils

Un téléphone qui ouvre `github.io` ne peut pas joindre `127.0.0.1` : c'est le
téléphone lui-même, pas la machine du service. Il faut donc une adresse HTTPS
publique vers le port 7000 :

```bat
tunnel.cmd            # cloudflared : affiche https://….trycloudflare.com
```

Ensuite, une seule fois par appareil :

```
https://yutsioff.github.io/metalflix/?ls=https://….trycloudflare.com
```

L'adresse est mémorisée par le navigateur (clé `metalflix:loostream-origin`).
On la change dans le menu « Serveur » avec « Adresse LooStream… » ; un champ
vide revient à la détection automatique. L'adresse `trycloudflare` change à
chaque démarrage du tunnel : un compte ngrok gratuit donne une adresse fixe.

## Contrôles

```bash
node test/check.mjs    # addon factice : 27 contrôles (numéros, trous, cache, vide…)
node test/demo.mjs     # démo navigateur sur http://127.0.0.1:17000/player/movie/tt1000001
```

## Limites connues

- L'addon doit accepter les identifiants TMDB (`tmdb:12345`). Le site envoie cet
  identifiant ; si votre build de LooStream ne le gère pas, passez l'id IMDb du
  titre au lieu du TMDB.
- Le master multi-audio est conservé tel quel : on ne démultiplexe pas l'audio.
- Les sous-titres sont pris dans le champ `subtitles` de l'addon ; sans `.vtt`
  publié, le menu reste vide.
