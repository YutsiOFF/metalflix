/* Site MetalFlix : logique reprise telle quelle de la maquette (index.html fourni),
   branchée sur le vrai lecteur (PlayerHost) et le mode télécommande. */

    (() => {
      'use strict';

      /* ============================================================
         CONFIG & TMDB CLIENT
         ============================================================ */
      const TMDB_API_KEY = '96abd37471b06f5450f26f4d1a2ee7fa';
      const TMDB_BASE = 'https://api.themoviedb.org/3';
      // Sur télé, des affiches plus légères (w342) : défilement plus fluide sur les box.
      const IMG_POSTER = document.documentElement.classList.contains('is-tv') ? 'https://image.tmdb.org/t/p/w342' : 'https://image.tmdb.org/t/p/w500';
      const IMG_BACKDROP = 'https://image.tmdb.org/t/p/w1280';
      const IMG_STILL = 'https://image.tmdb.org/t/p/w400';
      const TODAY_ISO = new Date().toISOString().slice(0, 10);
      // Appli télé : images plus légères, pas d'intro (les décodeurs sont peu puissants).
      const IS_TV = document.documentElement.classList.contains('is-tv');

      function isReleased(item) {
        if (!item) return false;
        const d = item.release_date || item.first_air_date;
        if (!d) return false;
        return d <= TODAY_ISO;
      }

      function isAnimeItem(item) {
        if (!item) return false;
        const gids = item.genre_ids || (item.genres || []).map(g => g.id);
        return item.original_language === 'ja' && Array.isArray(gids) && gids.includes(16);
      }

      const cache = new Map();

      async function tmdb(path, params = {}) {
        const url = new URL(`${TMDB_BASE}${path}`);
        url.searchParams.set('api_key', TMDB_API_KEY);
        if (!params.language && !params.include_image_language) url.searchParams.set('language', 'fr-FR');
        for (const [k, v] of Object.entries(params)) {
          if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
        }
        const key = url.toString();
        if (cache.has(key)) return cache.get(key);
        const res = await fetch(key);
        if (!res.ok) throw new Error(`TMDB HTTP ${res.status}`);
        const data = await res.json();
        cache.set(key, data);
        return data;
      }

      const titleLogoCache = new Map();
      async function fetchTitleLogoUrl(id, type = 'movie') {
        const key = `${type}_${id}`;
        if (titleLogoCache.has(key)) return titleLogoCache.get(key);
        try {
          const res = await tmdb(`/${type}/${id}/images`, { include_image_language: 'fr,en,null' });
          const logos = (res.logos || []).filter(l => l && l.file_path);
          if (!logos.length) {
            titleLogoCache.set(key, null);
            return null;
          }
          logos.sort((a, b) => {
            const langScore = x => (x.iso_639_1 === 'fr' ? 10 : x.iso_639_1 === 'en' ? 6 : 2);
            const arScore = x => (x.aspect_ratio >= 1.2 && x.aspect_ratio <= 6 ? 3 : 0);
            const pngScore = x => (x.file_path.endsWith('.svg') ? 0 : 2);
            const sa = langScore(a) + arScore(a) + pngScore(a) + (a.vote_average || 0) * 0.2;
            const sb = langScore(b) + arScore(b) + pngScore(b) + (b.vote_average || 0) * 0.2;
            return sb - sa;
          });
          const url = `${IMG_POSTER}${logos[0].file_path}`;
          titleLogoCache.set(key, url);
          return url;
        } catch {
          titleLogoCache.set(key, null);
          return null;
        }
      }

      /* ============================================================
         STUDIO WATERMARK DEFINITIONS
         ============================================================ */
      const STUDIOS = {
        disney: {
          name: 'Disney & Disney+',
          desc: 'Les grands classiques Walt Disney Animation, Pixar et productions originales Disney+.',
          glow: '#2563eb',
          movieParams: { with_companies: '2', sort_by: 'popularity.desc' },
          tvParams: { with_networks: '2739', sort_by: 'popularity.desc' },
          badge: 'Disney+'
        },
        pixar: {
          name: 'Pixar Animation Studios',
          desc: 'Toy Story, Vice-Versa, Coco, Wall-E, Monstres & Cie — toute la magie Pixar.',
          glow: '#38bdf8',
          movieParams: { with_companies: '3', sort_by: 'popularity.desc' },
          tvParams: { with_companies: '3', sort_by: 'popularity.desc' },
          badge: 'Pixar'
        },
        marvel: {
          name: 'Marvel Studios',
          desc: 'Avengers, Spider-Man, Iron Man, Deadpool & les séries du Marvel Cinematic Universe.',
          glow: '#e50914',
          movieParams: { with_companies: '420', sort_by: 'popularity.desc' },
          tvParams: { with_companies: '420', sort_by: 'popularity.desc' },
          badge: 'Marvel'
        },
        dc: {
          name: 'DC Studios & Comics',
          desc: 'Batman, Superman, Joker, Justice League, Aquaman, The Penguin & l’univers DC.',
          glow: '#0376f2',
          movieParams: { with_companies: '9993|128064', sort_by: 'popularity.desc' },
          tvParams: { with_companies: '9993|128064', sort_by: 'popularity.desc' },
          badge: 'DC'
        },
        canal: {
          name: 'CANAL+ & StudioCanal',
          desc: 'Créations Originales CANAL+, cinéma français & grands thrillers StudioCanal.',
          glow: '#e2e8f0',
          movieParams: { with_companies: '694|285', sort_by: 'popularity.desc' },
          tvParams: { with_networks: '285', sort_by: 'popularity.desc' },
          badge: 'CANAL+'
        },
        netflix: {
          name: 'Netflix Originals',
          desc: 'Les plus grands succès originaux : Stranger Things, Squid Game, Arcane, Mercredi…',
          glow: '#e50914',
          movieParams: { with_watch_providers: '8', watch_region: 'FR', sort_by: 'popularity.desc' },
          tvParams: { with_networks: '213', sort_by: 'popularity.desc' },
          badge: 'Netflix'
        },
        starwars: {
          name: 'Star Wars & Lucasfilm',
          desc: 'Toute la galaxie Star Wars, The Mandalorian, Andor, Ahsoka & Indiana Jones.',
          glow: '#facc15',
          movieParams: { with_companies: '1', sort_by: 'popularity.desc' },
          tvParams: { with_companies: '1', sort_by: 'popularity.desc' },
          badge: 'Star Wars'
        },
        ghibli: {
          name: 'Animés & Japanime (Senpai Hub)',
          desc: 'Attaque des Titans, One Piece, Demon Slayer, Jujutsu Kaisen, Studio Ghibli…',
          glow: '#34d399',
          movieParams: { with_genres: '16', with_original_language: 'ja', sort_by: 'popularity.desc' },
          tvParams: { with_genres: '16', with_original_language: 'ja', sort_by: 'popularity.desc' },
          badge: 'Anime'
        }
      };

      /* ============================================================
         CURATED SAGAS CATALOG (40+ ICONIC SAGAS + LIVE TMDB SEARCH)
         ============================================================ */
      const CURATED_SAGAS = [
        { query: 'Harry Potter Collection', label: 'Harry Potter', cat: 'fantasy', studio: 'Warner' },
        { query: 'Fast & Furious Collection', label: 'Fast & Furious', cat: 'action', studio: 'Universal' },
        { query: 'The Avengers Collection', label: 'Avengers (MCU)', cat: 'superhero', studio: 'Marvel' },
        { query: 'Spider-Man Collection', label: 'Spider-Man', cat: 'superhero', studio: 'Marvel' },
        { query: 'Star Wars Collection', label: 'Star Wars', cat: 'scifi', studio: 'Lucasfilm' },
        { query: 'The Lord of the Rings Collection', label: 'Le Seigneur des Anneaux', cat: 'fantasy', studio: 'New Line' },
        { query: 'The Hobbit Collection', label: 'Le Hobbit', cat: 'fantasy', studio: 'Warner' },
        { query: 'Fantastic Beasts Collection', label: 'Les Animaux Fantastiques', cat: 'fantasy', studio: 'Warner' },
        { query: 'John Wick Collection', label: 'John Wick', cat: 'action', studio: 'Lionsgate' },
        { query: 'The Dark Knight Collection', label: 'The Dark Knight / Batman', cat: 'superhero', studio: 'DC' },
        { query: 'Pirates of the Caribbean Collection', label: 'Pirates des Caraïbes', cat: 'fantasy', studio: 'Disney' },
        { query: 'Mission: Impossible Collection', label: 'Mission: Impossible', cat: 'action', studio: 'Paramount' },
        { query: 'James Bond Collection', label: 'James Bond 007', cat: 'action', studio: 'MGM' },
        { query: 'Jurassic Park Collection', label: 'Jurassic Park / World', cat: 'scifi', studio: 'Universal' },
        { query: 'The Matrix Collection', label: 'Matrix', cat: 'scifi', studio: 'Warner' },
        { query: 'Toy Story Collection', label: 'Toy Story', cat: 'animation', studio: 'Pixar' },
        { query: 'Despicable Me Collection', label: 'Moi, Moche et Méchant', cat: 'animation', studio: 'Illumination' },
        { query: 'Shrek Collection', label: 'Shrek', cat: 'animation', studio: 'DreamWorks' },
        { query: 'Ice Age Collection', label: 'L’Âge de Glace', cat: 'animation', studio: 'Blue Sky' },
        { query: 'How to Train Your Dragon Collection', label: 'Dragons', cat: 'animation', studio: 'DreamWorks' },
        { query: 'Kung Fu Panda Collection', label: 'Kung Fu Panda', cat: 'animation', studio: 'DreamWorks' },
        { query: 'The Hunger Games Collection', label: 'Hunger Games', cat: 'scifi', studio: 'Lionsgate' },
        { query: 'The Twilight Collection', label: 'Twilight', cat: 'fantasy', studio: 'Summit' },
        { query: 'Transformers Collection', label: 'Transformers', cat: 'scifi', studio: 'Paramount' },
        { query: 'X-Men Collection', label: 'X-Men', cat: 'superhero', studio: 'Marvel' },
        { query: 'Deadpool Collection', label: 'Deadpool', cat: 'superhero', studio: 'Marvel' },
        { query: 'Guardians of the Galaxy Collection', label: 'Les Gardiens de la Galaxie', cat: 'superhero', studio: 'Marvel' },
        { query: 'Iron Man Collection', label: 'Iron Man', cat: 'superhero', studio: 'Marvel' },
        { query: 'Dune Collection', label: 'Dune', cat: 'scifi', studio: 'Legendary' },
        { query: 'Avatar Collection', label: 'Avatar', cat: 'scifi', studio: '20th Century' },
        { query: 'Back to the Future Collection', label: 'Retour vers le Futur', cat: 'scifi', studio: 'Universal' },
        { query: 'Indiana Jones Collection', label: 'Indiana Jones', cat: 'action', studio: 'Lucasfilm' },
        { query: 'Rocky Collection', label: 'Rocky & Creed', cat: 'action', studio: 'MGM' },
        { query: 'The Terminator Collection', label: 'Terminator', cat: 'scifi', studio: 'Canal+' },
        { query: 'Alien Collection', label: 'Alien', cat: 'horror', studio: '20th Century' },
        { query: 'The Conjuring Collection', label: 'Conjuring', cat: 'horror', studio: 'Warner' },
        { query: 'Scream Collection', label: 'Scream', cat: 'horror', studio: 'Paramount' },
        { query: 'Saw Collection', label: 'Saw', cat: 'horror', studio: 'Lionsgate' },
        { query: 'Planet of the Apes Reboot Collection', label: 'La Planète des Singes', cat: 'scifi', studio: '20th Century' },
        { query: 'Mad Max Collection', label: 'Mad Max', cat: 'action', studio: 'Warner' },
        { query: 'Ocean\'s Collection', label: 'Ocean’s Eleven', cat: 'action', studio: 'Warner' },
        { query: 'Bourne Collection', label: 'Jason Bourne', cat: 'action', studio: 'Universal' },
        { query: 'Cars Collection', label: 'Cars', cat: 'animation', studio: 'Pixar' },
        { query: 'The Incredibles Collection', label: 'Les Indestructibles', cat: 'animation', studio: 'Pixar' }
      ];

      /* ============================================================
         USER ACCOUNT STATE (LOCALSTORAGE PERSISTED)
         ============================================================ */
      const STORAGE_KEY = 'metalfix_account_v1';
      const AVATAR_GRADIENTS = [
        'linear-gradient(135deg, #e50914 0%, #5c0408 100%)',
        'linear-gradient(135deg, #272b36 0%, #111318 100%)',
        'linear-gradient(135deg, #b91c1c 0%, #1f2430 100%)',
        'linear-gradient(135deg, #52525b 0%, #18181b 100%)',
        'linear-gradient(135deg, #991b1b 0%, #090a0d 100%)'
      ];

      function loadAccount() {
        try {
          const raw = localStorage.getItem(STORAGE_KEY);
          if (raw) return JSON.parse(raw);
        } catch {}
        return {
          username: '',
          avatarIdx: 0,
          continueWatching: [],
          watchlist: [],
          watched: []
        };
      }

      let account = loadAccount();
      let activeAccountTab = 'continue';

      function saveAccount() {
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(account));
        } catch {}
        syncAccountUI();
        // Compte connecté : le changement part vers le serveur (src/site/cloud.js).
        if (window.MetalFlixCloud) window.MetalFlixCloud.onLocalChange(account);
      }

      /** État envoyé par le serveur : il remplace les listes de cet appareil, sans écho. */
      function applyCloudState(lists, cloudUser) {
        account.continueWatching = lists.continueWatching || [];
        account.watched = lists.watched || [];
        account.watchlist = lists.watchlist || [];
        if (cloudUser) account.username = cloudUser;
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(account));
        } catch {}
        syncAccountUI();
        refreshVisibleActionButtons();
      }

      function normalizeItem(raw, fallbackType = 'movie') {
        const media_type = raw.media_type || (raw.first_air_date ? 'tv' : fallbackType);
        return {
          id: raw.id,
          media_type,
          title: raw.title || raw.name || 'Sans titre',
          poster_path: raw.poster_path || null,
          backdrop_path: raw.backdrop_path || null,
          vote_average: raw.vote_average || 0,
          release_date: raw.release_date || raw.first_air_date || '',
          overview: raw.overview || '',
          studioTag: raw.studioTag || ''
        };
      }

      function isInWatchlist(id, type) {
        return account.watchlist.some(i => i.id === id && i.media_type === type);
      }

      function isWatched(id, type) {
        return account.watched.some(i => i.id === id && i.media_type === type);
      }

      function toggleWatchlist(item) {
        const norm = normalizeItem(item);
        const idx = account.watchlist.findIndex(i => i.id === norm.id && i.media_type === norm.media_type);
        if (idx >= 0) {
          account.watchlist.splice(idx, 1);
          showToast(`Retiré de Ma Liste : ${norm.title}`);
        } else {
          // Compte connecté : 20 titres maximum (le serveur le vérifie aussi).
          const cloud = window.MetalFlixCloud;
          if (cloud && cloud.isLoggedIn() && account.watchlist.length >= cloud.watchlistMax) {
            showToast(`Ma liste est pleine (${cloud.watchlistMax} titres max) — retire un titre pour en ajouter un.`);
            return;
          }
          norm.addedAt = Date.now();
          account.watchlist.unshift(norm);
          showToast(`Ajouté à Ma Liste : ${norm.title}`);
        }
        saveAccount();
        refreshVisibleActionButtons();
      }

      function upsertContinueWatching(item, progress = 25, episodeLabel = '') {
        const norm = normalizeItem(item);
        if (progress >= 92) {
          markAsWatched(norm);
          return;
        }
        account.continueWatching = account.continueWatching.filter(i => !(i.id === norm.id && i.media_type === norm.media_type));
        account.continueWatching.unshift({
          ...norm,
          progress,
          episodeLabel,
          updatedAt: Date.now()
        });
        saveAccount();
      }

      function markAsWatched(item) {
        const norm = normalizeItem(item);
        account.continueWatching = account.continueWatching.filter(i => !(i.id === norm.id && i.media_type === norm.media_type));
        account.watched = account.watched.filter(i => !(i.id === norm.id && i.media_type === norm.media_type));
        account.watched.unshift({
          ...norm,
          watchedAt: Date.now()
        });
        saveAccount();
        showToast(`Marqué comme vu : ${norm.title}`);
      }

      function removeFromAccountList(listName, id, type) {
        account[listName] = account[listName].filter(i => !(i.id === id && i.media_type === type));
        saveAccount();
        renderAccountTabContent();
      }

      function syncAccountUI() {
        const initial = (account.username || 'M').trim().charAt(0).toUpperCase();
        const grad = AVATAR_GRADIENTS[account.avatarIdx % AVATAR_GRADIENTS.length];
        const headerAv = document.getElementById('header-avatar');
        const xlAv = document.getElementById('account-avatar-xl');
        headerAv.textContent = initial;
        headerAv.style.background = grad;
        xlAv.textContent = initial;
        xlAv.style.background = grad;
        document.getElementById('header-username').textContent = account.username || 'Mon Compte';
        document.getElementById('account-name-display').textContent = account.username || 'Mon Compte';

        document.getElementById('tab-count-continue').textContent = account.continueWatching.length;
        document.getElementById('tab-count-watchlist').textContent = account.watchlist.length;
        document.getElementById('tab-count-watched').textContent = account.watched.length;

        renderContinueWatchingRow();
        if (document.getElementById('account-page').classList.contains('open')) {
          renderAccountTabContent();
        }
      }

      async function seedStarterAccountIfEmpty() {
        if (account.continueWatching.length || account.watchlist.length || account.watched.length) return;
        try {
          const trending = await tmdb('/trending/all/week');
          const items = (trending.results || []).filter(r => r.poster_path && isReleased(r) && (r.media_type === 'movie' || r.media_type === 'tv'));
          if (items.length >= 6) {
            account.continueWatching = [
              { ...normalizeItem(items[0]), progress: 42, updatedAt: Date.now() },
              { ...normalizeItem(items[1]), progress: 68, updatedAt: Date.now() - 10000 }
            ];
            account.watchlist = [normalizeItem(items[2]), normalizeItem(items[3])];
            account.watched = [
              { ...normalizeItem(items[4]), watchedAt: Date.now() - 86400000 },
              { ...normalizeItem(items[5]), watchedAt: Date.now() - 172800000 }
            ];
            saveAccount();
          }
        } catch {}
      }

      /* ============================================================
         UI HELPERS (TOASTS, SKELETONS, CARDS)
         ============================================================ */
      function showToast(msg) {
        const wrap = document.getElementById('toast-container');
        const el = document.createElement('div');
        el.className = 'toast';
        el.textContent = msg;
        wrap.appendChild(el);
        setTimeout(() => {
          el.style.opacity = '0';
          el.style.transform = 'translateY(10px)';
          el.style.transition = '0.25s ease';
          setTimeout(() => el.remove(), 260);
        }, 2600);
      }

      function fillSkeletons(container, count = 8) {
        container.innerHTML = Array.from({ length: count }, () => '<div class="skeleton-card"></div>').join('');
      }

      function inferWatermark(item) {
        if (item.studioTag) return item.studioTag;
        if (item.original_language === 'ja' && (item.genre_ids || []).includes(16)) return 'ANIME';
        if (item.media_type === 'tv') return 'SÉRIE';
        return '4K UHD';
      }

      function createMediaCard(raw, options = {}) {
        const item = normalizeItem(raw, options.defaultType || 'movie');
        const year = (item.release_date || '').slice(0, 4);
        const score = item.vote_average ? item.vote_average.toFixed(1) : '8.0';
        const saved = isInWatchlist(item.id, item.media_type);
        const watched = isWatched(item.id, item.media_type);
        const posterUrl = item.poster_path
          ? `${IMG_POSTER}${item.poster_path}`
          : `https://via.placeholder.com/400x600/111522/ffffff?text=${encodeURIComponent(item.title)}`;

        const card = document.createElement('article');
        card.className = `media-card${watched ? ' has-watched' : ''}`;
        card.tabIndex = 0;
        card.setAttribute('aria-label', item.title);

        const progressBar = options.progress
          ? `<div class="card-progress-track"><div class="card-progress-fill" style="width:${options.progress}%"></div></div>`
          : '';

        const removeBtn = options.removableList
          ? `<button class="card-circle-btn" data-action="remove" title="Retirer">✕</button>`
          : '';

        card.innerHTML = `
          <div class="card-poster-wrap">
            <img class="card-poster" src="${posterUrl}" alt="${escapeHtml(item.title)}" loading="lazy" />
            <div class="card-top-badges">
              ${watched ? '<span class="card-tag red">VU ✓</span>' : '<span></span>'}
              <span class="card-tag score">★ ${score}</span>
            </div>
            ${options.badge ? `<span class="card-watermark-mini">${escapeHtml(options.badge)}</span>` : ''}
            <div class="card-hover-overlay">
              <div class="card-quick-actions">
                <button class="card-circle-btn play" data-action="play" title="Lire">▶</button>
                <button class="card-circle-btn ${saved ? 'active' : ''}" data-action="watchlist" title="Ma Liste">${saved ? '✓' : '+'}</button>
                ${removeBtn}
              </div>
              <div class="card-title">${escapeHtml(item.title)}</div>
              <div class="card-sub">
                <span>${year || 'Disponible'}</span>
                ${options.episodeLabel ? `<span>•</span><span>${escapeHtml(options.episodeLabel)}</span>` : ''}
              </div>
            </div>
            ${progressBar}
          </div>
        `;

        card.addEventListener('click', (e) => {
          const btn = e.target.closest('[data-action]');
          if (btn) {
            e.stopPropagation();
            const act = btn.dataset.action;
            if (act === 'play') openDetailModal(item.id, item.media_type, true);
            else if (act === 'watchlist') toggleWatchlist(item);
            else if (act === 'remove') removeFromAccountList(options.removableList, item.id, item.media_type);
            return;
          }
          openDetailModal(item.id, item.media_type, false);
        });

        card.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') openDetailModal(item.id, item.media_type, false);
        });

        return card;
      }

      function createTop10Card(raw, rank) {
        const item = normalizeItem(raw);
        const posterUrl = item.poster_path ? `${IMG_POSTER}${item.poster_path}` : '';
        const card = document.createElement('article');
        card.className = `top10-card${rank === 10 ? ' rank-10' : ''}`;
        card.tabIndex = 0;
        const gradId = `rankGrad_${rank}`;
        const viewBoxW = rank === 10 ? 155 : 115;
        const fontSize = rank === 10 ? 132 : 162;
        card.innerHTML = `
          <svg class="top10-rank-svg" viewBox="0 0 ${viewBoxW} 165" aria-hidden="true">
            <defs>
              <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#3a3f4d"/>
                <stop offset="55%" stop-color="#14171f"/>
                <stop offset="100%" stop-color="#07080b"/>
              </linearGradient>
            </defs>
            <text x="6" y="152" font-family="'Bebas Neue', Impact, sans-serif" font-size="${fontSize}" font-weight="900" letter-spacing="-4" fill="url(#${gradId})" stroke="rgba(255,255,255,0.88)" stroke-width="3.5" paint-order="stroke">${rank}</text>
          </svg>
          <div class="top10-poster-box">
            <img src="${posterUrl}" alt="${escapeHtml(item.title)}" loading="lazy" />
          </div>
        `;
        card.addEventListener('click', () => openDetailModal(item.id, item.media_type, false));
        card.addEventListener('keydown', (e) => { if (e.key === 'Enter') openDetailModal(item.id, item.media_type, false); });
        return card;
      }

      // Une ligne cliquable devient sélectionnable (télécommande, clavier) et OK la lance.
      function makePressable(el, label) {
        el.tabIndex = 0;
        el.setAttribute('role', 'button');
        if (label) el.setAttribute('aria-label', label);
        el.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.click(); }
        });
      }

      function escapeHtml(str) {
        return String(str || '').replace(/[&<>"']/g, s => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s]));
      }

      /* ============================================================
         HERO CAROUSEL LOGIC
         ============================================================ */
      let heroItems = [];
      let heroIdx = 0;
      let heroTimer = null;

      async function loadHero() {
        const recentCutoff = new Date(Date.now() - 270 * 86400000).toISOString().slice(0, 10);
        const [mRes, tRes] = await Promise.all([
          tmdb('/discover/movie', {
            sort_by: 'popularity.desc',
            'primary_release_date.gte': recentCutoff,
            'primary_release_date.lte': TODAY_ISO,
            'vote_count.gte': 35
          }),
          tmdb('/discover/tv', {
            sort_by: 'popularity.desc',
            'first_air_date.gte': recentCutoff,
            'first_air_date.lte': TODAY_ISO,
            'vote_count.gte': 25
          })
        ]);

        const recMovies = (mRes.results || []).filter(i => i.backdrop_path && isReleased(i)).map(x => ({ ...x, media_type: 'movie' }));
        const recTv = (tRes.results || []).filter(i => i.backdrop_path && isReleased(i)).map(x => ({ ...x, media_type: 'tv' }));
        heroItems = interleaveLists(recMovies, recTv).slice(0, 6);

        // Fetch real official title logos in parallel for all Hero slides
        await Promise.all(heroItems.map(async (item) => {
          item._logoUrl = await fetchTitleLogoUrl(item.id, item.media_type);
        }));

        const bgWrap = document.getElementById('hero-backdrops');
        const dotsWrap = document.getElementById('hero-dots');
        bgWrap.innerHTML = '';
        dotsWrap.innerHTML = '';

        heroItems.forEach((item, idx) => {
          const img = document.createElement('img');
          img.className = `hero-backdrop ${idx === 0 ? 'active' : ''}`;
          img.src = `https://image.tmdb.org/t/p/${IS_TV ? 'w1280' : 'original'}${item.backdrop_path}`;
          img.alt = item.title || item.name;
          bgWrap.appendChild(img);

          const dot = document.createElement('button');
          dot.className = `hero-dot ${idx === 0 ? 'active' : ''}`;
          dot.setAttribute('aria-label', `Slide ${idx + 1}`);
          dot.addEventListener('click', () => setHeroSlide(idx));
          dotsWrap.appendChild(dot);
        });

        renderHeroContent();
        if (heroTimer) clearInterval(heroTimer);
        heroTimer = setInterval(() => {
          // Télé : la vedette ne change plus quand on est descendu dans les rangées (moins de travail pour la box).
          if (IS_TV && window.scrollY > 120) return;
          setHeroSlide((heroIdx + 1) % heroItems.length);
        }, 7500);
      }

      function setHeroSlide(idx) {
        if (!heroItems.length) return;
        heroIdx = idx;
        document.querySelectorAll('.hero-backdrop').forEach((el, i) => el.classList.toggle('active', i === idx));
        document.querySelectorAll('.hero-dot').forEach((el, i) => el.classList.toggle('active', i === idx));
        renderHeroContent();
      }

      function renderHeroContent() {
        const raw = heroItems[heroIdx];
        if (!raw) return;
        const item = normalizeItem(raw);
        const year = (item.release_date || '').slice(0, 4);
        const match = Math.min(99, Math.max(82, Math.round((item.vote_average || 7.8) * 10 + 11)));

        const titleSlot = document.getElementById('hero-title-slot');
        if (raw._logoUrl) {
          titleSlot.innerHTML = `<img class="hero-title-logo" src="${raw._logoUrl}" alt="${escapeHtml(item.title)}" />`;
        } else {
          titleSlot.innerHTML = `<h1 class="hero-title" id="hero-title">${escapeHtml(item.title)}</h1>`;
        }
        document.getElementById('hero-overview').textContent = item.overview || 'Découvrez ce titre incontournable en streaming haute définition sur METALFLIX.';
        document.getElementById('hero-meta').innerHTML = `
          <span class="hero-match">${match}% Recommandé</span>
          <span>${year || ''}</span>
          <span class="hero-rating">★ ${(item.vote_average || 8.0).toFixed(1)}</span>
        `;

        const wlBtn = document.getElementById('hero-watchlist-btn');
        const saved = isInWatchlist(item.id, item.media_type);
        wlBtn.classList.toggle('active-saved', saved);
        wlBtn.innerHTML = saved
          ? `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"><polyline points="20 6 9 17 4 12"/></svg> Dans Ma Liste`
          : `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M12 5v14M5 12h14"/></svg> Ma Liste`;

        document.getElementById('hero-play-btn').onclick = () => openDetailModal(item.id, item.media_type, true);
        wlBtn.onclick = () => toggleWatchlist(item);
        document.getElementById('hero-info-btn').onclick = () => openDetailModal(item.id, item.media_type, false);
      }

      /* ============================================================
         HOME ROWS & CONTINUE WATCHING
         ============================================================ */
      function renderContinueWatchingRow() {
        const sec = document.getElementById('continue-watching-section');
        const track = document.getElementById('track-continue');
        if (!account.continueWatching.length) {
          sec.style.display = 'none';
          return;
        }
        sec.style.display = 'block';
        track.innerHTML = '';
        account.continueWatching.forEach(item => {
          track.appendChild(createMediaCard(item, {
            progress: item.progress || 25,
            episodeLabel: item.episodeLabel || `${item.progress || 25}% vu`,
            removableList: 'continueWatching'
          }));
        });
      }

      async function loadHomeRows() {
        const tracks = {
          top10Movies: document.getElementById('track-top10-movies'),
          top10Tv: document.getElementById('track-top10-tv'),
          movies: document.getElementById('track-movies'),
          tv: document.getElementById('track-tv'),
          anime: document.getElementById('track-anime'),
          action: document.getElementById('track-action'),
          toprated: document.getElementById('track-toprated'),
          sagas: document.getElementById('track-sagas-home')
        };

        Object.values(tracks).forEach(t => fillSkeletons(t, 8));

        const [trendingMovies, trendingTv, movies, tv, anime, action, topRated] = await Promise.all([
          tmdb('/trending/movie/week'),
          tmdb('/trending/tv/week'),
          tmdb('/discover/movie', { sort_by: 'primary_release_date.desc', 'primary_release_date.lte': TODAY_ISO, 'vote_count.gte': 15 }),
          tmdb('/discover/tv', { sort_by: 'first_air_date.desc', 'first_air_date.lte': TODAY_ISO, 'vote_count.gte': 12, without_genres: '16' }),
          tmdb('/discover/tv', { with_genres: '16', with_original_language: 'ja', sort_by: 'first_air_date.desc', 'first_air_date.lte': TODAY_ISO, 'vote_count.gte': 10 }),
          tmdb('/discover/movie', { with_genres: '28,878', sort_by: 'popularity.desc', 'primary_release_date.lte': TODAY_ISO }),
          tmdb('/movie/top_rated')
        ]);

        const topUp10 = (primary, fallback, excludeAnime = false) => {
          const seen = new Set();
          const out = [];
          for (const item of [...(primary || []), ...(fallback || [])]) {
            if (item && item.poster_path && isReleased(item) && (!excludeAnime || !isAnimeItem(item)) && !seen.has(item.id)) {
              seen.add(item.id);
              out.push(item);
              if (out.length === 10) break;
            }
          }
          return out;
        };

        tracks.top10Movies.innerHTML = '';
        topUp10(trendingMovies.results, movies.results).forEach((item, i) => {
          tracks.top10Movies.appendChild(createTop10Card({ ...item, media_type: 'movie' }, i + 1));
        });

        tracks.top10Tv.innerHTML = '';
        topUp10(trendingTv.results, tv.results, true).forEach((item, i) => {
          tracks.top10Tv.appendChild(createTop10Card({ ...item, media_type: 'tv' }, i + 1));
        });

        const fillRow = (el, list, defaultType, badge) => {
          el.innerHTML = '';
          (list || []).filter(i => i.poster_path && isReleased(i)).slice(0, 18).forEach(item => {
            el.appendChild(createMediaCard(item, { defaultType, badge }));
          });
        };

        fillRow(tracks.movies, movies.results, 'movie');
        fillRow(tracks.tv, tv.results, 'tv');
        fillRow(tracks.anime, anime.results, 'tv', 'ANIME');
        fillRow(tracks.action, action.results, 'movie');
        fillRow(tracks.toprated, topRated.results, 'movie', 'TOP');

        // Load top 12 Sagas on Home
        loadHomeSagas();
      }

      /* ============================================================
         SAGAS ENGINE (TMDB COLLECTIONS + CURATED 44 SAGAS)
         ============================================================ */
      const resolvedCollections = new Map();

      async function resolveSagaCollection(sagaMeta) {
        if (resolvedCollections.has(sagaMeta.query)) return resolvedCollections.get(sagaMeta.query);
        try {
          let res = await tmdb('/search/collection', { query: sagaMeta.query, language: 'fr-FR' });
          let col = (res.results || [])[0];
          if (!col) {
            res = await tmdb('/search/collection', { query: sagaMeta.label, language: 'en-US' });
            col = (res.results || [])[0];
          }
          if (col) {
            const full = await tmdb(`/collection/${col.id}`, { language: 'fr-FR' });
            const merged = { ...full, label: sagaMeta.label || full.name, cat: sagaMeta.cat || 'all', studio: sagaMeta.studio || 'Saga' };
            resolvedCollections.set(sagaMeta.query, merged);
            return merged;
          }
        } catch {}
        return null;
      }

      function createSagaCard(col) {
        const releasedParts = (col.parts || []).filter(isReleased);
        const partsCount = releasedParts.length || (col.parts || []).length;
        const imgPath = col.backdrop_path || col.poster_path || (releasedParts[0] && releasedParts[0].backdrop_path);
        const imgUrl = imgPath ? `${IMG_BACKDROP}${imgPath}` : 'https://via.placeholder.com/640x360/121624/ffffff?text=SAGA';
        const card = document.createElement('article');
        card.className = 'saga-card';
        card.tabIndex = 0;
        card.innerHTML = `
          <img src="${imgUrl}" alt="${escapeHtml(col.name || col.label)}" loading="lazy" />
          <div class="saga-card-overlay">
            <span class="saga-badge">${escapeHtml(col.studio || 'SAGA')} • ${partsCount || 'Intégrale'} sortis</span>
            <div class="saga-name">${escapeHtml(col.name || col.label)}</div>
            <div class="saga-meta">Voir toute la saga dans l’ordre chronologique →</div>
          </div>
        `;
        card.addEventListener('click', () => openSagaModal(col));
        card.addEventListener('keydown', (e) => { if (e.key === 'Enter') openSagaModal(col); });
        return card;
      }

      async function loadHomeSagas() {
        const track = document.getElementById('track-sagas-home');
        const topSagas = CURATED_SAGAS.slice(0, 12);
        const results = await Promise.all(topSagas.map(resolveSagaCollection));
        track.innerHTML = '';
        results.filter(Boolean).forEach(col => track.appendChild(createSagaCard(col)));
      }

      let sagasLoadedCat = null;
      async function loadAllSagasView(cat = 'all') {
        sagasLoadedCat = cat;
        const grid = document.getElementById('sagas-full-grid');
        grid.innerHTML = Array.from({ length: 12 }, () => '<div class="saga-card" style="background:linear-gradient(110deg,#10131e 25%,#191f30 45%,#10131e 65%);background-size:200% 100%;animation:shimmer 1.4s infinite linear;"></div>').join('');
        const list = cat === 'all' ? CURATED_SAGAS : CURATED_SAGAS.filter(s => s.cat === cat);
        // Load in batches of 8 for snappiness
        grid.innerHTML = '';
        for (let i = 0; i < list.length; i += 8) {
          const batch = await Promise.all(list.slice(i, i + 8).map(resolveSagaCollection));
          if (sagasLoadedCat !== cat) return;
          batch.filter(Boolean).forEach(col => grid.appendChild(createSagaCard(col)));
        }
      }

      async function searchSagasDynamic(query) {
        if (!query.trim()) { loadAllSagasView('all'); return; }
        const grid = document.getElementById('sagas-full-grid');
        grid.innerHTML = '<p style="color:var(--text-secondary);">Recherche de sagas sur TMDB…</p>';
        const res = await tmdb('/search/collection', { query: query.trim(), language: 'fr-FR' });
        const cols = (res.results || []).slice(0, 20);
        if (!cols.length) {
          grid.innerHTML = `<p style="color:var(--text-secondary);">Aucune saga trouvée pour « ${escapeHtml(query)} ».</p>`;
          return;
        }
        const detailed = await Promise.all(cols.map(c => tmdb(`/collection/${c.id}`, { language: 'fr-FR' }).catch(() => c)));
        grid.innerHTML = '';
        detailed.forEach(c => grid.appendChild(createSagaCard({ ...c, studio: 'TMDB SAGA' })));
      }

      /* ============================================================
         SUBVIEWS & STUDIO WATERMARK FILTERING
         ============================================================ */
      let currentView = 'home';

      function switchView(viewName, studioKey = null) {
        if (typeof window.__clearDof === 'function') window.__clearDof();
        catalogState.token++;
        catalogState.loadMoreFn = null;
        currentView = viewName;
        document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.view === viewName));
        document.querySelectorAll('.mob-nav-btn').forEach(b => b.classList.toggle('active', b.dataset.view === viewName));
        document.querySelectorAll('.studio-tile').forEach(t => t.classList.toggle('active', t.dataset.studio === studioKey));

        document.getElementById('home-view').style.display = viewName === 'home' ? 'block' : 'none';
        document.getElementById('catalog-view').classList.toggle('active', ['movies', 'tv', 'anime', 'studio'].includes(viewName));
        document.getElementById('sagas-view').classList.toggle('active', viewName === 'sagas');
        window.scrollTo({ top: 0, behavior: 'smooth' });

        if (viewName === 'movies') loadCatalogView('Films & Blockbusters', 'Les plus grands films du catalogue TMDB en VF et VOSTFR.', 'movie');
        else if (viewName === 'tv') loadCatalogView('Séries TV', 'Séries cultes, nouveautés et créations originales.', 'tv');
        else if (viewName === 'anime') loadCatalogView('Animés & Japanime', 'Shonen, Seinen, films d’animation et classiques japonais.', 'anime');
        else if (viewName === 'studio' && studioKey) loadStudioView(studioKey);
        else if (viewName === 'sagas') loadAllSagasView('all');
      }

      function createYearDropdown(slotEl, initialVal = '', onChange = () => {}) {
        if (!slotEl) return;
        const currentYear = Number(TODAY_ISO.slice(0, 4)) || 2026;
        const options = [{ val: '', label: 'Toutes les années', full: true }];
        for (let y = currentYear; y >= 2015; y--) options.push({ val: String(y), label: String(y) });
        options.push(
          { val: '2010-2014', label: '2010–2014' },
          { val: '2000-2009', label: '2000–2009' },
          { val: '1990-1999', label: '1990–1999' },
          { val: '1900-1989', label: '< 1990', full: true }
        );

        let currentVal = initialVal;
        const wrap = document.createElement('div');
        wrap.className = 'year-dropdown';

        const trigger = document.createElement('button');
        trigger.type = 'button';
        trigger.className = `year-trigger${currentVal ? ' has-value' : ''}`;
        const labelSpan = document.createElement('span');
        const updateTriggerLabel = () => {
          const found = options.find(o => o.val === currentVal);
          labelSpan.textContent = currentVal && found ? found.label : 'Année';
          trigger.classList.toggle('has-value', Boolean(currentVal));
        };
        updateTriggerLabel();
        trigger.appendChild(labelSpan);
        trigger.insertAdjacentHTML('beforeend', '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>');

        const menu = document.createElement('div');
        menu.className = 'year-menu';
        options.forEach(opt => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `year-opt${opt.full ? ' full' : ''}${opt.val === currentVal ? ' active' : ''}`;
          btn.textContent = opt.label;
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            currentVal = opt.val;
            menu.querySelectorAll('.year-opt').forEach(b => b.classList.toggle('active', b === btn));
            updateTriggerLabel();
            wrap.classList.remove('open');
            onChange(currentVal);
          });
          menu.appendChild(btn);
        });

        trigger.addEventListener('click', (e) => {
          e.stopPropagation();
          const willOpen = !wrap.classList.contains('open');
          document.querySelectorAll('.year-dropdown.open').forEach(d => d.classList.remove('open'));
          if (willOpen) wrap.classList.add('open');
        });

        wrap.appendChild(trigger);
        wrap.appendChild(menu);
        slotEl.innerHTML = '';
        slotEl.appendChild(wrap);
      }

      function buildYearParams(yearVal, isTv) {
        const field = isTv ? 'first_air_date' : 'primary_release_date';
        if (!yearVal) return { [`${field}.lte`]: TODAY_ISO };
        let start, end;
        if (yearVal.includes('-')) {
          const [a, b] = yearVal.split('-');
          start = `${a}-01-01`;
          end = `${b}-12-31`;
        } else {
          start = `${yearVal}-01-01`;
          end = `${yearVal}-12-31`;
        }
        if (end > TODAY_ISO) end = TODAY_ISO;
        return { [`${field}.gte`]: start, [`${field}.lte`]: end };
      }

      function matchesYearFilter(item, yearVal) {
        if (!yearVal) return true;
        const d = item.release_date || item.first_air_date || '';
        const y = Number(d.slice(0, 4));
        if (!y) return false;
        if (yearVal.includes('-')) {
          const [a, b] = yearVal.split('-').map(Number);
          return y >= a && y <= b;
        }
        return y === Number(yearVal);
      }

      const catalogState = {
        loading: false,
        hasMore: false,
        page: 1,
        token: 0,
        loadMoreFn: null
      };

      async function loadCatalogView(title, subtitle, mode) {
        document.getElementById('catalog-title').textContent = title;
        document.getElementById('catalog-subtitle').textContent = subtitle;
        const filtersEl = document.getElementById('catalog-filters');
        const grid = document.getElementById('catalog-grid');
        const statusEl = document.getElementById('catalog-infinite-status');

        const genreList = mode === 'tv'
          ? [{ id: '', name: 'Tout' }, { id: '10759', name: 'Action & Aventure' }, { id: '18', name: 'Drame' }, { id: '10765', name: 'Sci-Fi & Fantastique' }, { id: '35', name: 'Comédie' }, { id: '80', name: 'Crime' }]
          : mode === 'anime'
            ? [{ id: '', name: 'Tous les Animés' }, { id: '10759', name: 'Action' }, { id: '10765', name: 'Fantastique' }, { id: '35', name: 'Comédie' }]
            : [{ id: '', name: 'Tous' }, { id: '28', name: 'Action' }, { id: '878', name: 'Science-Fiction' }, { id: '14', name: 'Fantastique' }, { id: '16', name: 'Animation' }, { id: '27', name: 'Horreur' }, { id: '35', name: 'Comédie' }];

        filtersEl.innerHTML = genreList.map((g, i) => `<button class="filter-pill ${i === 0 ? 'active' : ''}" data-gid="${g.id}">${g.name}</button>`).join('')
          + `<div id="catalog-year-slot"></div>`;

        let activeGid = '';
        let activeYear = '';
        let seen = new Set();

        createYearDropdown(document.getElementById('catalog-year-slot'), '', (val) => {
          activeYear = val;
          catalogState.token++;
          fetchPage(1, true);
        });

        const fetchPage = async (page, reset = false) => {
          const myToken = catalogState.token;
          if (reset) {
            seen = new Set();
            catalogState.page = 1;
            catalogState.hasMore = true;
            fillSkeletons(grid, 14);
            statusEl.textContent = '';
          } else {
            statusEl.textContent = 'Chargement de la suite…';
          }
          catalogState.loading = true;

          const usePopularity = Boolean(activeGid || activeYear);
          let items = [];
          let maxPages = 1;

          if (mode === 'anime') {
            const g = activeGid ? `16,${activeGid}` : '16';
            const tvSort = usePopularity ? 'popularity.desc' : 'first_air_date.desc';
            const mvSort = usePopularity ? 'popularity.desc' : 'primary_release_date.desc';
            const [rTv, rMv] = await Promise.all([
              tmdb('/discover/tv', { with_genres: g, with_original_language: 'ja', sort_by: tvSort, ...(usePopularity ? {} : { 'vote_count.gte': 8 }), ...buildYearParams(activeYear, true), page }),
              tmdb('/discover/movie', { with_genres: g, with_original_language: 'ja', sort_by: mvSort, ...(usePopularity ? {} : { 'vote_count.gte': 8 }), ...buildYearParams(activeYear, false), page })
            ]);
            maxPages = Math.max(rTv.total_pages || 1, rMv.total_pages || 1);
            items = [
              ...(rTv.results || []).map(x => ({ ...x, media_type: 'tv' })),
              ...(rMv.results || []).map(x => ({ ...x, media_type: 'movie' }))
            ];
            if (!usePopularity) {
              items.sort((a, b) => (b.first_air_date || b.release_date || '').localeCompare(a.first_air_date || a.release_date || ''));
            } else {
              items.sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
            }
          } else {
            const isTv = mode === 'tv';
            const ep = isTv ? '/discover/tv' : '/discover/movie';
            const sortKey = usePopularity ? 'popularity.desc' : (isTv ? 'first_air_date.desc' : 'primary_release_date.desc');
            const params = {
              sort_by: sortKey,
              ...(usePopularity ? {} : { 'vote_count.gte': isTv ? 10 : 12 }),
              ...buildYearParams(activeYear, isTv),
              ...(isTv ? { without_genres: '16' } : {}),
              ...(activeGid ? { with_genres: activeGid } : {})
            };
            const res = await tmdb(ep, { ...params, page });
            maxPages = res.total_pages || 1;
            items = (res.results || []).map(x => ({ ...x, media_type: isTv ? 'tv' : 'movie' }));
          }

          if (myToken !== catalogState.token) return;
          if (reset) grid.innerHTML = '';

          items.filter(r => r.poster_path && isReleased(r) && (mode !== 'tv' || !isAnimeItem(r))).forEach(item => {
            const key = `${item.media_type}_${item.id}`;
            if (seen.has(key)) return;
            seen.add(key);
            grid.appendChild(createMediaCard(item, {
              defaultType: item.media_type,
              badge: mode === 'anime' ? 'ANIME' : undefined
            }));
          });

          catalogState.loading = false;
          catalogState.page = page;
          catalogState.hasMore = page < Math.min(maxPages, 25);
          statusEl.textContent = catalogState.hasMore ? '' : (seen.size ? 'Fin du catalogue.' : 'Aucun titre trouvé.');

          if (reset && catalogState.hasMore) {
            await fetchPage(2, false);
          }
        };

        catalogState.loadMoreFn = () => {
          if (catalogState.loading || !catalogState.hasMore) return;
          fetchPage(catalogState.page + 1, false);
        };

        filtersEl.querySelectorAll('.filter-pill').forEach(btn => {
          btn.addEventListener('click', () => {
            filtersEl.querySelectorAll('.filter-pill').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            activeGid = btn.dataset.gid;
            catalogState.token++;
            fetchPage(1, true);
          });
        });

        catalogState.token++;
        fetchPage(1, true);
      }

      async function loadStudioView(studioKey) {
        const st = STUDIOS[studioKey];
        if (!st) return;
        document.getElementById('catalog-title').textContent = st.name;
        document.getElementById('catalog-subtitle').textContent = st.desc;
        document.getElementById('catalog-banner').style.background = 'linear-gradient(135deg, rgba(255, 255, 255, 0.06), rgba(16, 18, 24, 0.96) 65%)';

        const filtersEl = document.getElementById('catalog-filters');
        const grid = document.getElementById('catalog-grid');
        const statusEl = document.getElementById('catalog-infinite-status');
        filtersEl.innerHTML = `
          <button class="filter-pill active" data-sttab="all">Tout l'univers ${st.badge}</button>
          <button class="filter-pill" data-sttab="movie">Films</button>
          <button class="filter-pill" data-sttab="tv">Séries</button>
          <div id="catalog-year-slot"></div>
          <button class="filter-pill" id="back-to-home-pill">← Retour Accueil</button>
        `;

        let activeTab = 'all';
        let activeYear = '';
        let seen = new Set();

        createYearDropdown(document.getElementById('catalog-year-slot'), '', (val) => {
          activeYear = val;
          catalogState.token++;
          runStudioPage(1, true);
        });

        const runStudioPage = async (page, reset = false) => {
          const myToken = catalogState.token;
          if (reset) {
            seen = new Set();
            catalogState.page = 1;
            catalogState.hasMore = true;
            fillSkeletons(grid, 14);
            statusEl.textContent = '';
          } else {
            statusEl.textContent = 'Chargement de la suite…';
          }
          catalogState.loading = true;

          const usePopularity = Boolean(activeYear);
          const promises = [];
          if (activeTab === 'all' || activeTab === 'movie') {
            promises.push(tmdb('/discover/movie', {
              ...st.movieParams,
              sort_by: usePopularity ? 'popularity.desc' : 'primary_release_date.desc',
              ...(usePopularity ? {} : { 'vote_count.gte': 10 }),
              ...buildYearParams(activeYear, false),
              page
            }).then(r => ({ total: r.total_pages || 1, list: (r.results || []).map(x => ({ ...x, media_type: 'movie', studioTag: st.badge })) })));
          }
          if (activeTab === 'all' || activeTab === 'tv') {
            promises.push(tmdb('/discover/tv', {
              ...st.tvParams,
              sort_by: usePopularity ? 'popularity.desc' : 'first_air_date.desc',
              ...(usePopularity ? {} : { 'vote_count.gte': 8 }),
              ...buildYearParams(activeYear, true),
              page
            }).then(r => ({ total: r.total_pages || 1, list: (r.results || []).map(x => ({ ...x, media_type: 'tv', studioTag: st.badge })) })));
          }

          const results = await Promise.all(promises);
          if (myToken !== catalogState.token) return;
          if (reset) grid.innerHTML = '';

          const maxPages = Math.max(...results.map(r => r.total));
          const merged = results.flatMap(r => r.list).filter(i => i.poster_path && isReleased(i));
          merged.sort((a, b) => usePopularity
            ? (b.popularity || 0) - (a.popularity || 0)
            : (b.release_date || b.first_air_date || '').localeCompare(a.release_date || a.first_air_date || '')
          );

          merged.forEach(item => {
            const key = `${item.media_type}_${item.id}`;
            if (seen.has(key)) return;
            seen.add(key);
            grid.appendChild(createMediaCard(item, { badge: st.badge }));
          });

          catalogState.loading = false;
          catalogState.page = page;
          catalogState.hasMore = page < Math.min(maxPages, 25);
          statusEl.textContent = catalogState.hasMore ? '' : (seen.size ? 'Fin du catalogue.' : 'Aucun titre trouvé.');

          if (reset && catalogState.hasMore) {
            await runStudioPage(2, false);
          }
        };

        catalogState.loadMoreFn = () => {
          if (catalogState.loading || !catalogState.hasMore) return;
          runStudioPage(catalogState.page + 1, false);
        };

        filtersEl.querySelectorAll('[data-sttab]').forEach(btn => {
          btn.addEventListener('click', () => {
            filtersEl.querySelectorAll('[data-sttab]').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            activeTab = btn.dataset.sttab;
            catalogState.token++;
            runStudioPage(1, true);
          });
        });
        document.getElementById('back-to-home-pill').addEventListener('click', () => switchView('home'));
        catalogState.token++;
        runStudioPage(1, true);
      }

      /* ============================================================
         NETFLIX TV-STYLE SEARCH OVERLAY
         ============================================================ */
      const searchOverlay = document.getElementById('search-overlay');
      const tvSearchInput = document.getElementById('tv-search-input');
      let searchType = 'multi';
      let searchGenreId = '';
      let searchYear = '';
      let searchDebounce = null;
      const searchState = {
        page: 1,
        hasMore: false,
        loading: false,
        token: 0,
        seen: new Set(),
        sagaOffset: 0,
        sagaList: []
      };

      createYearDropdown(document.getElementById('search-year-slot'), '', (val) => {
        if (typeof window.__clearDof === 'function') window.__clearDof();
        searchYear = val;
        if (tvSearchInput.value.trim()) executeSearch(tvSearchInput.value.trim());
        else loadDefaultSearchSuggestions();
      });

      function updateBodyScrollLock() {
        const locked = modalBackdrop.classList.contains('open')
          || searchOverlay.classList.contains('open')
          || accountPage.classList.contains('open');
        document.body.classList.toggle('no-scroll', locked);
      }

      function openSearchOverlay() {
        if (typeof window.__clearDof === 'function') window.__clearDof();
        searchOverlay.classList.add('open');
        updateBodyScrollLock();
        setTimeout(() => tvSearchInput.focus(), 80);
        if (!tvSearchInput.value.trim()) loadDefaultSearchSuggestions();
      }

      function closeSearchOverlay() {
        if (typeof window.__clearDof === 'function') window.__clearDof();
        searchOverlay.classList.remove('open');
        updateBodyScrollLock();
      }

      let tvHorrorKeywordCache = null;
      async function getTvHorrorKeywords() {
        if (tvHorrorKeywordCache !== null) return tvHorrorKeywordCache;
        try {
          const [hRes, zRes, gRes] = await Promise.all([
            tmdb('/search/keyword', { query: 'horror' }),
            tmdb('/search/keyword', { query: 'zombie' }),
            tmdb('/search/keyword', { query: 'haunted' })
          ]);
          const ids = [...(hRes.results || []).slice(0, 4), ...(zRes.results || []).slice(0, 2), ...(gRes.results || []).slice(0, 2)]
            .map(k => k && k.id)
            .filter(Boolean);
          tvHorrorKeywordCache = [...new Set(ids)].join('|');
        } catch {
          tvHorrorKeywordCache = '';
        }
        return tvHorrorKeywordCache;
      }

      async function buildTvGenreParams(gid) {
        const s = String(gid || '');
        if (!s) return { without_genres: '16' };
        if (s === '28') return { with_genres: '10759', without_genres: '16,10765' }; // Action pure (sans sci-fi/fantastique)
        if (s === '12') return { with_genres: '10759', without_genres: '16,80' };    // Aventure (sans policier)
        if (s === '878') return { with_genres: '10765', without_genres: '16' };      // Sci-Fi
        if (s === '14') return { with_genres: '10765', without_genres: '16' };       // Fantastique
        if (s === '53') return { with_genres: '9648|80', without_genres: '16' };     // Thriller = Mystère ou Crime sur TMDB TV
        if (s === '27') {
          const kw = await getTvHorrorKeywords();
          if (kw) return { with_keywords: kw, without_genres: '16' };
          return { with_genres: '10765|9648', without_genres: '16' };
        }
        if (s === '16') return { with_genres: '16' };
        if (s === 'turc') return { with_original_language: 'tr', without_genres: '16' };
        return { with_genres: s, without_genres: '16' };
      }

      // Genre « Turc » : pas un genre TMDB, la langue originale turque.
      function movieGenreParams(gid) {
        if (!gid) return {};
        if (gid === 'turc') return { with_original_language: 'tr' };
        return { with_genres: gid };
      }

      function prioritizeTvGenreFlavor(list, gid) {
        const s = String(gid || '');
        if (!['12', '878', '14', '53', '27'].includes(s)) return list;
        const rxMap = {
          '12': /aventure|expédition|voyage|quête|monde|survie|île|trésor|empire|pirate|royaume|exploration|adventure|quest|journey/i,
          '878': /espace|futur|galaxie|planète|robot|alien|temporel|technolog|virus|cyber|dystopi|station|vaisseau|science|clone|ia|android|space|future|sci-fi|time/i,
          '14': /magie|dragon|sorcier|royaume|vampire|démon|monstre|légende|mytholog|malédiction|fantôme|surnaturel|dieu|elfe|magic|witch|wizard|dragon|curse|supernatural|demon|vampire|kingdom/i,
          '53': /thriller|suspense|meurtre|tueur|enquête|disparition|complot|espion|psycholog|fbi|cia|détective|killer|murder|conspiracy|crime|mystery/i,
          '27': /horreur|terreur|épouvante|zombie|fantôme|démon|hanté|malédiction|sang|cauchemar|vampire|apocalypse|infecté|horror|terror|ghost|haunted|demon|supernatural|curse|nightmare|dead/i
        };
        const antiMap = {
          '878': rxMap['14'],
          '14': rxMap['878']
        };
        const posRx = rxMap[s];
        const negRx = antiMap[s];
        return [...list].sort((a, b) => {
          const ta = `${a.name || a.title || ''} ${a.overview || ''}`;
          const tb = `${b.name || b.title || ''} ${b.overview || ''}`;
          const sa = (posRx.test(ta) ? 2 : 0) - (negRx && negRx.test(ta) ? 2 : 0);
          const sb = (posRx.test(tb) ? 2 : 0) - (negRx && negRx.test(tb) ? 2 : 0);
          if (sb !== sa) return sb - sa;
          return (b.popularity || 0) - (a.popularity || 0);
        });
      }

      function interleaveLists(aList, bList) {
        const out = [];
        const len = Math.max(aList.length, bList.length);
        for (let i = 0; i < len; i++) {
          if (i < aList.length) out.push(aList[i]);
          if (i < bList.length) out.push(bList[i]);
        }
        return out;
      }

      async function fetchSearchBrowsePage(page, reset = false) {
        const myToken = searchState.token;
        const grid = document.getElementById('search-results-grid');
        const headingEl = document.getElementById('search-results-heading');
        const countEl = document.getElementById('search-results-count');
        const statusEl = document.getElementById('search-infinite-status');
        const activeGenreBtn = searchGenreId
          ? document.querySelector(`#search-genre-filters [data-sgenre="${searchGenreId}"]`)
          : null;
        const gName = activeGenreBtn ? activeGenreBtn.textContent : '';
        const yearLabel = searchYear ? (searchYear.includes('-') ? searchYear.replace('-', '–') : searchYear) : '';

        if (searchType === 'collection') {
          grid.classList.add('is-collection-grid');
          if (reset) {
            searchState.seen = new Set();
            searchState.sagaOffset = 0;
            const genreToSagaCat = { '28': 'action', '12': 'fantasy', '878': 'scifi', '14': 'fantasy', '16': 'animation', '53': 'action', '27': 'horror' };
            const cat = searchGenreId ? (genreToSagaCat[searchGenreId] || 'all') : 'all';
            searchState.sagaList = cat === 'all' ? CURATED_SAGAS : CURATED_SAGAS.filter(s => s.cat === cat);
            const parts = ['Toutes les Sagas'];
            if (gName) parts.push(gName);
            if (yearLabel) parts.push(yearLabel);
            headingEl.textContent = parts.join(' • ');
            countEl.textContent = '';
            grid.innerHTML = Array.from({ length: 8 }, () => '<div class="saga-card" style="background:linear-gradient(110deg,#10131e 25%,#191f30 45%,#10131e 65%);background-size:200% 100%;animation:shimmer 1.4s infinite linear;"></div>').join('');
          } else {
            statusEl.textContent = 'Chargement de plus de sagas…';
          }

          searchState.loading = true;
          const batchSize = 14;
          const slice = searchState.sagaList.slice(searchState.sagaOffset, searchState.sagaOffset + batchSize);
          const cols = (await Promise.all(slice.map(resolveSagaCollection))).filter(Boolean);
          if (myToken !== searchState.token) return;
          if (reset) grid.innerHTML = '';

          cols.forEach(col => {
            if (searchYear && !(col.parts || []).some(p => isReleased(p) && matchesYearFilter(p, searchYear))) return;
            if (searchState.seen.has(col.id)) return;
            searchState.seen.add(col.id);
            grid.appendChild(createSagaCard(col));
          });

          searchState.sagaOffset += slice.length;
          searchState.hasMore = searchState.sagaOffset < searchState.sagaList.length;
          searchState.loading = false;
          countEl.textContent = `${searchState.seen.size} saga(s)`;
          statusEl.textContent = searchState.hasMore ? '' : (searchState.seen.size ? '' : 'Aucune saga pour ces critères.');
          if (searchState.hasMore && searchState.seen.size < 12) {
            await fetchSearchBrowsePage(page + 1, false);
          }
          return;
        }

        grid.classList.remove('is-collection-grid');
        if (reset) {
          searchState.seen = new Set();
          searchState.page = 1;
          searchState.hasMore = true;
          fillSkeletons(grid, 12);
          statusEl.textContent = '';
        } else {
          statusEl.textContent = 'Chargement de la suite…';
        }
        searchState.loading = true;

        // Sorting rule: most recent by default; most popular when a genre or year is selected
        const usePopularity = Boolean(searchGenreId || searchYear);
        let items = [];
        let maxPages = 1;

        if (searchType === 'movie') {
          const titleParts = [usePopularity ? 'Films populaires' : 'Films les plus récents'];
          if (gName) titleParts.push(gName);
          if (yearLabel) titleParts.push(yearLabel);
          headingEl.textContent = titleParts.join(' • ');
          const params = {
            sort_by: usePopularity ? 'popularity.desc' : 'primary_release_date.desc',
            ...(usePopularity ? {} : { 'vote_count.gte': 12 }),
            ...buildYearParams(searchYear, false),
            ...movieGenreParams(searchGenreId),
            page
          };
          const res = await tmdb('/discover/movie', params);
          maxPages = res.total_pages || 1;
          items = (res.results || []).map(x => ({ ...x, media_type: 'movie' }));
        } else if (searchType === 'tv') {
          const titleParts = [usePopularity ? 'Séries populaires' : 'Séries les plus récentes'];
          if (gName) titleParts.push(gName);
          if (yearLabel) titleParts.push(yearLabel);
          headingEl.textContent = titleParts.join(' • ');
          const tvParams = await buildTvGenreParams(searchGenreId);
          const params = {
            sort_by: usePopularity ? 'popularity.desc' : 'first_air_date.desc',
            ...(usePopularity ? {} : { 'vote_count.gte': 10 }),
            ...buildYearParams(searchYear, true),
            ...tvParams,
            page
          };
          let res = await tmdb('/discover/tv', params);
          if (searchGenreId === '27' && (!res.results || res.results.length < 4) && params.with_keywords) {
            res = await tmdb('/discover/tv', {
              sort_by: params.sort_by,
              ...buildYearParams(searchYear, true),
              with_genres: '10765|9648',
              without_genres: '16',
              page
            });
          }
          maxPages = res.total_pages || 1;
          items = (res.results || []).map(x => ({ ...x, media_type: 'tv' }));
          if (usePopularity && searchGenreId) items = prioritizeTvGenreFlavor(items, searchGenreId);
        } else if (searchType === 'anime') {
          const titleParts = [usePopularity ? 'Animés populaires' : 'Animés les plus récents'];
          if (gName) titleParts.push(gName);
          if (yearLabel) titleParts.push(yearLabel);
          headingEl.textContent = titleParts.join(' • ');
          const tvExtraObj = searchGenreId && searchGenreId !== '16' ? await buildTvGenreParams(searchGenreId) : {};
          const tvExtra = tvExtraObj.with_genres || '';
          const mvExtra = searchGenreId && searchGenreId !== '16' ? searchGenreId : '';
          const gTv = tvExtra ? `16,${tvExtra}` : '16';
          const gMv = mvExtra ? `16,${mvExtra}` : '16';
          const [tRes, mRes] = await Promise.all([
            tmdb('/discover/tv', {
              with_genres: gTv,
              with_original_language: 'ja',
              sort_by: usePopularity ? 'popularity.desc' : 'first_air_date.desc',
              ...(usePopularity ? {} : { 'vote_count.gte': 8 }),
              ...buildYearParams(searchYear, true),
              page
            }),
            tmdb('/discover/movie', {
              with_genres: gMv,
              with_original_language: 'ja',
              sort_by: usePopularity ? 'popularity.desc' : 'primary_release_date.desc',
              ...(usePopularity ? {} : { 'vote_count.gte': 8 }),
              ...buildYearParams(searchYear, false),
              page
            })
          ]);
          maxPages = Math.max(tRes.total_pages || 1, mRes.total_pages || 1);
          const tvList = (tRes.results || []).map(x => ({ ...x, media_type: 'tv' }));
          const mvList = (mRes.results || []).map(x => ({ ...x, media_type: 'movie' }));
          items = usePopularity
            ? interleaveLists(tvList, mvList)
            : [...tvList, ...mvList].sort((a, b) => (b.release_date || b.first_air_date || '').localeCompare(a.release_date || a.first_air_date || ''));
        } else {
          const titleParts = [usePopularity ? 'Sélection populaire' : 'Sorties récentes'];
          if (gName) titleParts.push(gName);
          if (yearLabel) titleParts.push(yearLabel);
          headingEl.textContent = titleParts.join(' • ');
          const tvParams = await buildTvGenreParams(searchGenreId);
          const [mRes, tRes] = await Promise.all([
            tmdb('/discover/movie', {
              sort_by: usePopularity ? 'popularity.desc' : 'primary_release_date.desc',
              ...(usePopularity ? {} : { 'vote_count.gte': 12 }),
              ...buildYearParams(searchYear, false),
              ...movieGenreParams(searchGenreId),
              page
            }),
            tmdb('/discover/tv', {
              sort_by: usePopularity ? 'popularity.desc' : 'first_air_date.desc',
              ...(usePopularity ? {} : { 'vote_count.gte': 10 }),
              ...buildYearParams(searchYear, true),
              ...tvParams,
              page
            })
          ]);
          maxPages = Math.max(mRes.total_pages || 1, tRes.total_pages || 1);
          const mvList = (mRes.results || []).map(x => ({ ...x, media_type: 'movie' }));
          let tvList = (tRes.results || []).map(x => ({ ...x, media_type: 'tv' }));
          if (usePopularity && searchGenreId) tvList = prioritizeTvGenreFlavor(tvList, searchGenreId);
          items = usePopularity
            ? interleaveLists(mvList, tvList)
            : [...mvList, ...tvList].sort((a, b) => (b.release_date || b.first_air_date || '').localeCompare(a.release_date || a.first_air_date || ''));
        }

        if (myToken !== searchState.token) return;
        if (reset) grid.innerHTML = '';

        items.filter(i => i.poster_path && isReleased(i) && (searchType !== 'tv' || !isAnimeItem(i))).forEach(item => {
          const key = `${item.media_type}_${item.id}`;
          if (searchState.seen.has(key)) return;
          searchState.seen.add(key);
          grid.appendChild(createMediaCard(item, { defaultType: item.media_type, badge: searchType === 'anime' ? 'ANIME' : undefined }));
        });

        searchState.page = page;
        searchState.hasMore = page < Math.min(maxPages, 25);
        searchState.loading = false;
        countEl.textContent = `${searchState.seen.size} titre(s)`;
        statusEl.textContent = searchState.hasMore ? '' : (searchState.seen.size ? '' : 'Aucun titre trouvé.');

        if (reset && searchState.hasMore) {
          await fetchSearchBrowsePage(2, false);
        }
      }

      function loadDefaultSearchSuggestions() {
        searchState.token++;
        fetchSearchBrowsePage(1, true);
      }

      function triggerSearch() {
        clearTimeout(searchDebounce);
        const q = tvSearchInput.value.trim();
        if (!q) {
          loadDefaultSearchSuggestions();
          return;
        }
        searchDebounce = setTimeout(() => executeSearch(q), 240);
      }

      async function fetchSearchQueryPage(q, page, reset = false) {
        const myToken = searchState.token;
        const grid = document.getElementById('search-results-grid');
        const statusEl = document.getElementById('search-infinite-status');
        document.getElementById('search-results-heading').textContent = `Résultats pour « ${q} »`;

        if (searchType === 'collection') {
          grid.classList.add('is-collection-grid');
          if (reset) {
            searchState.seen = new Set();
            searchState.page = 1;
            fillSkeletons(grid, 8);
            statusEl.textContent = '';
          }
          searchState.loading = true;
          const res = await tmdb('/search/collection', { query: q, page });
          if (myToken !== searchState.token) return;
          const cols = res.results || [];
          if (reset) grid.innerHTML = '';
          if (reset && !cols.length) {
            document.getElementById('search-results-count').textContent = '0 saga';
            grid.innerHTML = '<p style="color:var(--text-secondary);">Aucune saga trouvée.</p>';
            searchState.loading = false;
            searchState.hasMore = false;
            return;
          }
          for (const c of cols) {
            const full = await tmdb(`/collection/${c.id}`).catch(() => c);
            if (myToken !== searchState.token) return;
            if (searchYear && !(full.parts || []).some(p => isReleased(p) && matchesYearFilter(p, searchYear))) continue;
            if (searchState.seen.has(full.id)) continue;
            searchState.seen.add(full.id);
            grid.appendChild(createSagaCard({ ...full, studio: 'SAGA' }));
          }
          searchState.page = page;
          searchState.hasMore = page < Math.min(res.total_pages || 1, 10);
          searchState.loading = false;
          document.getElementById('search-results-count').textContent = `${searchState.seen.size} saga(s)`;
          statusEl.textContent = '';
          return;
        }

        grid.classList.remove('is-collection-grid');
        if (reset) {
          searchState.seen = new Set();
          searchState.page = 1;
          searchState.hasMore = true;
          fillSkeletons(grid, 10);
          statusEl.textContent = '';
        } else {
          statusEl.textContent = 'Chargement de la suite…';
        }
        searchState.loading = true;

        const endpoint = searchType === 'movie' ? '/search/movie' : searchType === 'tv' ? '/search/tv' : '/search/multi';
        const res = await tmdb(endpoint, { query: q, page });
        if (myToken !== searchState.token) return;

        let list = (res.results || []).filter(r => r.poster_path && r.media_type !== 'person' && isReleased(r));
        if (searchType === 'tv') {
          list = list.filter(r => !isAnimeItem(r));
        } else if (searchType === 'anime') {
          list = list.filter(r => isAnimeItem(r));
        }
        if (searchGenreId === 'turc') {
          list = list.filter(r => r.original_language === 'tr');
        } else if (searchGenreId) {
          const gid = Number(searchGenreId);
          list = list.filter(r => {
            if (!Array.isArray(r.genre_ids)) return false;
            const isTv = r.media_type === 'tv' || searchType === 'tv';
            if (!isTv) return r.genre_ids.includes(gid);
            if (gid === 28 || gid === 12) return r.genre_ids.includes(10759);
            if (gid === 878 || gid === 14) return r.genre_ids.includes(10765);
            if (gid === 53) return r.genre_ids.includes(9648) || r.genre_ids.includes(80);
            if (gid === 27) return r.genre_ids.includes(10765) || r.genre_ids.includes(9648);
            return r.genre_ids.includes(gid);
          });
        }
        if (searchYear) {
          list = list.filter(r => matchesYearFilter(r, searchYear));
        }

        if (reset) grid.innerHTML = '';
        list.forEach(item => {
          const type = item.media_type || (searchType === 'tv' ? 'tv' : 'movie');
          const key = `${type}_${item.id}`;
          if (searchState.seen.has(key)) return;
          searchState.seen.add(key);
          grid.appendChild(createMediaCard(item, { defaultType: type, badge: searchType === 'anime' ? 'ANIME' : undefined }));
        });

        searchState.page = page;
        searchState.hasMore = page < Math.min(res.total_pages || 1, 15);
        searchState.loading = false;
        document.getElementById('search-results-count').textContent = `${searchState.seen.size} résultat(s)`;
        statusEl.textContent = '';

        if (reset && !searchState.seen.size && !searchState.hasMore) {
          grid.innerHTML = '<p style="color:var(--text-secondary);">Aucun film ou série trouvé. Essayez un autre mot-clé ou modifiez les filtres.</p>';
        } else if ((reset || searchState.seen.size < 12) && searchState.hasMore) {
          await fetchSearchQueryPage(q, page + 1, false);
        }
      }

      function executeSearch(q) {
        searchState.token++;
        fetchSearchQueryPage(q, 1, true);
      }

      function loadMoreSearchResults() {
        if (searchState.loading || !searchState.hasMore) return;
        const q = tvSearchInput.value.trim();
        if (q) fetchSearchQueryPage(q, searchState.page + 1, false);
        else fetchSearchBrowsePage(searchState.page + 1, false);
      }

      /* ============================================================
         ACCOUNT PAGE LOGIC
         ============================================================ */
      const accountPage = document.getElementById('account-page');

      function openAccountPage(tab = 'continue') {
        activeAccountTab = tab;
        accountPage.classList.add('open');
        updateBodyScrollLock();
        document.querySelectorAll('.account-tab-btn').forEach(b => b.classList.toggle('active', b.dataset.atab === tab));
        syncAccountUI();
        if (window.MetalFlixCloud) window.MetalFlixCloud.render();
      }

      function closeAccountPage() {
        accountPage.classList.remove('open');
        updateBodyScrollLock();
      }

      function renderAccountTabContent() {
        const container = document.getElementById('account-tab-content');
        const headingEl = document.getElementById('account-section-heading');
        const countEl = document.getElementById('account-section-count');
        let items = [];
        let emptyMsg = '';
        let listKey = '';
        let headingText = '';

        if (activeAccountTab === 'continue') {
          items = account.continueWatching;
          listKey = 'continueWatching';
          headingText = 'En cours';
          emptyMsg = 'Vous n’avez aucun titre en cours. Lancez une lecture pour reprendre ici à tout moment.';
        } else if (activeAccountTab === 'watchlist') {
          items = account.watchlist;
          listKey = 'watchlist';
          headingText = 'Ma Watchlist';
          emptyMsg = 'Votre Watchlist est vide. Cliquez sur « + Ma Liste » sur n’importe quelle affiche pour la sauvegarder.';
        } else {
          items = account.watched;
          listKey = 'watched';
          headingText = 'Déjà vus';
          emptyMsg = 'Aucun titre marqué comme vu pour le moment.';
        }

        if (headingEl) headingEl.textContent = headingText;
        if (countEl) countEl.textContent = `${items.length} titre(s)`;

        if (!items.length) {
          container.innerHTML = `<div class="account-empty"><p style="font-size:1.05rem;margin-bottom:14px;">${emptyMsg}</p><button class="btn-crimson" id="empty-explore-btn" type="button">Découvrir le catalogue</button></div>`;
          document.getElementById('empty-explore-btn').onclick = closeAccountPage;
          return;
        }

        const grid = document.createElement('div');
        grid.className = 'responsive-grid';
        items.forEach(item => {
          grid.appendChild(createMediaCard(item, {
            progress: activeAccountTab === 'continue' ? (item.progress || 25) : null,
            episodeLabel: activeAccountTab === 'continue' ? (item.episodeLabel || `${item.progress || 25}% visionné`) : (activeAccountTab === 'watched' ? 'Terminé ✓' : 'Dans Ma Liste'),
            removableList: listKey
          }));
        });
        container.innerHTML = '';
        container.appendChild(grid);
      }

      /* ============================================================
         MIAW-STYLE FICHE MEDIA, SAGA EXPLORER & STREAMING PLAYER
         ============================================================ */
      const modalBackdrop = document.getElementById('detail-modal-backdrop');
      const detailModal = document.getElementById('detail-modal');
      let currentModalItem = null;
      let currentTrailerKey = null;
      let currentModalMeta = {
        logoUrl: '',
        backdropUrl: '',
        overview: '',
        year: '',
        rating: '',
        season: 1,
        episode: 1,
        epTitle: '',
        totalEpisodes: 6,
        totalSeasons: 1,
        duration: 2700,
        currentTime: 0,
        progress: 18,
        lang: 'vf',
        serverId: 'metalfix-4k',
        quality: '4K HDR',
        validSeasons: [],
        episodesBySeason: {},
        sagaParts: [],
        originalLanguage: 'en'
      };

      // Serveurs réels du lecteur (MetalFlix, MetalFlix-2, …), publiés par le
      // lecteur React (src/site/PlayerHost.tsx) via window.__mfSite.servers().
      let playerServers = { servers: [], languages: [], lang: 'vf' };
      let currentModalIsAnime = false;
      // Télé : lecteur plein écran (la télécommande y est réglée), pas de vue intégrée.
      const WATCH_INLINE = !IS_TV;

      /** Vide le cadre du lecteur sans toucher au lecteur React (il se retire seul). */
      function clearPlayerScreen() {
        const screen = document.getElementById('player-screen');
        [...screen.children].forEach(el => { if (!el.classList.contains('mfp')) el.remove(); });
      }

      function exitWatchMode() {
        if (window.MetalFlixPlayer && window.MetalFlixPlayer.close) window.MetalFlixPlayer.close();
        playerServers = { servers: [], languages: [], lang: 'vf' };
        detailModal.classList.remove('is-watching');
        clearPlayerScreen();
        document.getElementById('player-panel').classList.remove('active');
        if (currentModalItem) renderModalActionButtons();
      }

      function closeModal() {
        exitWatchMode();
        modalBackdrop.classList.remove('open');
        updateBodyScrollLock();
      }

      function updateWatchEndTimeDisplay() {
        const el = document.getElementById('watch-end-time-text');
        if (!el) return;
        const dur = Math.max(60, Number(currentModalMeta.duration) || 2700);
        const pct = Math.max(0, Math.min(99, Number(currentModalMeta.progress) || 0));
        const remainingSec = typeof currentModalMeta.remainingSec === 'number'
          ? Math.max(60, currentModalMeta.remainingSec)
          : Math.max(60, Math.round(dur * (1 - pct / 100)));
        const finishDate = new Date(Date.now() + remainingSec * 1000);
        const hh = String(finishDate.getHours()).padStart(2, '0');
        const mm = String(finishDate.getMinutes()).padStart(2, '0');
        const remMin = Math.max(1, Math.round(remainingSec / 60));
        el.textContent = `Se termine à ${hh}:${mm} · Encore ${remMin} min`;
      }

      function renderWatchTopbar() {
        if (!currentModalItem) return;
        document.getElementById('watch-top-title').textContent = currentModalItem.title || '';
        const subEl = document.getElementById('watch-top-sub');
        if (currentModalItem.media_type === 'tv') {
          const epT = currentModalMeta.epTitle ? ` — ${currentModalMeta.epTitle}` : '';
          subEl.textContent = `S${currentModalMeta.season}·É${currentModalMeta.episode}${epT}`;
        } else {
          const mins = Math.round((currentModalMeta.duration || 5400) / 60);
          subEl.textContent = `${currentModalMeta.year || 'HD'} · ${mins} min`;
        }

        const nextBtn = document.getElementById('watch-next-btn');
        const nextLbl = document.getElementById('watch-next-label');
        const next = getNextWatchTarget();
        if (next) {
          nextBtn.style.display = 'inline-flex';
          nextLbl.textContent = next.label;
        } else {
          nextBtn.style.display = 'none';
        }
      }

      function getNextWatchTarget() {
        if (!currentModalItem) return null;
        if (currentModalItem.media_type === 'tv') {
          const s = Number(currentModalMeta.season || 1);
          const e = Number(currentModalMeta.episode || 1);
          const eps = currentModalMeta.episodesBySeason[s] || [];
          const totalEp = eps.length || Number(currentModalMeta.totalEpisodes || 1);
          if (e < totalEp) {
            const ns = String(s).padStart(2, '0');
            const ne = String(e + 1).padStart(2, '0');
            return { type: 'tv', season: s, episode: e + 1, label: `Suivant S${ns}E${ne}` };
          }
          const valid = currentModalMeta.validSeasons || [];
          const idx = valid.findIndex(x => Number(x.season_number) === s);
          if (idx >= 0 && idx + 1 < valid.length) {
            const nextS = Number(valid[idx + 1].season_number);
            const ns = String(nextS).padStart(2, '0');
            return { type: 'tv', season: nextS, episode: 1, label: `Suivant S${ns}E01` };
          }
          return null;
        }
        if (currentModalMeta.sagaParts && currentModalMeta.sagaParts.length > 1) {
          const idx = currentModalMeta.sagaParts.findIndex(p => p.id === currentModalItem.id);
          if (idx >= 0 && idx + 1 < currentModalMeta.sagaParts.length) {
            const nextFilm = currentModalMeta.sagaParts[idx + 1];
            return { type: 'movie', movie: nextFilm, label: `Suivant : ${nextFilm.title}` };
          }
        }
        return null;
      }

      async function goToNextWatchItem() {
        const next = getNextWatchTarget();
        if (!next) return;
        if (next.type === 'tv') {
          const eps = await ensureSeasonLoaded(currentModalItem.id, next.season);
          const epObj = eps.find(x => x.episode_number === next.episode) || eps[0];
          const dur = epObj && epObj.runtime ? epObj.runtime * 60 : currentModalMeta.duration;
          startPlayer(`S${next.season} • Ép.${next.episode}`, {
            season: next.season,
            episode: next.episode,
            epTitle: epObj ? epObj.name : `Épisode ${next.episode}`,
            totalEpisodes: eps.length || currentModalMeta.totalEpisodes,
            duration: dur,
            overview: (epObj && epObj.overview) || currentModalMeta.overview,
            restart: true
          });
        } else if (next.type === 'movie' && next.movie) {
          openDetailModal(next.movie.id, 'movie', true);
        }
      }

      async function ensureSeasonLoaded(tvId, seasonNum) {
        const sKey = Number(seasonNum);
        if (currentModalMeta.episodesBySeason[sKey]) {
          return currentModalMeta.episodesBySeason[sKey];
        }
        try {
          const sData = await tmdb(`/tv/${tvId}/season/${sKey}`);
          const eps = (sData.episodes || []).filter(ep => !ep.air_date || ep.air_date <= TODAY_ISO);
          currentModalMeta.episodesBySeason[sKey] = eps;
          return eps;
        } catch {
          return [];
        }
      }

      function renderWatchSidebar(seasonNumToShow = null) {
        const grid = document.getElementById('watch-grid');
        const sidebarTitle = document.getElementById('watch-sidebar-title');
        const pillsEl = document.getElementById('watch-season-pills');
        const listEl = document.getElementById('watch-episodes-list');

        if (!currentModalItem) return;

        if (currentModalItem.media_type === 'tv' && currentModalMeta.validSeasons.length) {
          grid.classList.remove('no-sidebar');
          sidebarTitle.textContent = 'Épisodes';
          const activeSeason = Number(seasonNumToShow || currentModalMeta.season || currentModalMeta.validSeasons[0].season_number);

          pillsEl.style.display = 'flex';
          pillsEl.innerHTML = currentModalMeta.validSeasons.map(s =>
            `<button class="watch-season-tab ${Number(s.season_number) === activeSeason ? 'active' : ''}" data-wsnum="${s.season_number}" type="button">Saison ${s.season_number}</button>`
          ).join('');

          pillsEl.querySelectorAll('.watch-season-tab').forEach(btn => {
            btn.addEventListener('click', async () => {
              const num = Number(btn.dataset.wsnum);
              listEl.innerHTML = '<p style="color:var(--text-secondary);padding:12px;font-size:0.84rem;">Chargement…</p>';
              await ensureSeasonLoaded(currentModalItem.id, num);
              renderWatchSidebar(num);
            });
          });

          const eps = currentModalMeta.episodesBySeason[activeSeason] || [];
          if (!eps.length) {
            listEl.innerHTML = '<p style="color:var(--text-secondary);padding:12px;font-size:0.84rem;">Chargement des épisodes…</p>';
            ensureSeasonLoaded(currentModalItem.id, activeSeason).then(() => renderWatchSidebar(activeSeason));
            return;
          }

          listEl.innerHTML = '';
          eps.forEach(ep => {
            const isCurrent = activeSeason === Number(currentModalMeta.season) && ep.episode_number === Number(currentModalMeta.episode);
            const thumbSrc = ep.still_path ? IMG_STILL + ep.still_path : currentModalMeta.backdropUrl;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `watch-ep-card ${isCurrent ? 'active' : ''}`;
            btn.innerHTML = `
              <div class="watch-ep-thumb">
                <img src="${thumbSrc}" alt="" loading="lazy" />
                ${isCurrent ? '<span class="en-cours-badge">• EN COURS</span>' : ''}
              </div>
              <div style="min-width:0;">
                <div class="watch-ep-title">${ep.episode_number}. ${escapeHtml(ep.name || 'Épisode ' + ep.episode_number)}</div>
                <div class="watch-ep-dur">${ep.runtime ? ep.runtime + ' min' : Math.round(currentModalMeta.duration / 60) + ' min'}</div>
                <div class="watch-ep-desc">${escapeHtml(ep.overview || 'Disponible sur MetalFlix en VF, VOSTFR et VO.')}</div>
              </div>
            `;
            btn.addEventListener('click', () => {
              startPlayer(`S${activeSeason} • Ép.${ep.episode_number}`, {
                season: activeSeason,
                episode: ep.episode_number,
                epTitle: ep.name || `Épisode ${ep.episode_number}`,
                totalEpisodes: eps.length,
                duration: ep.runtime ? ep.runtime * 60 : currentModalMeta.duration,
                overview: ep.overview || currentModalMeta.overview,
                restart: true
              });
            });
            listEl.appendChild(btn);
            if (isCurrent) {
              requestAnimationFrame(() => btn.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
            }
          });
        } else if (currentModalMeta.sagaParts && currentModalMeta.sagaParts.length > 1) {
          grid.classList.remove('no-sidebar');
          sidebarTitle.textContent = 'Films de la saga';
          pillsEl.style.display = 'none';
          listEl.innerHTML = '';
          currentModalMeta.sagaParts.forEach((film, idx) => {
            const isCurrent = film.id === currentModalItem.id;
            const thumbSrc = film.backdrop_path ? IMG_STILL + film.backdrop_path : (film.poster_path ? IMG_POSTER + film.poster_path : '');
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `watch-ep-card ${isCurrent ? 'active' : ''}`;
            btn.innerHTML = `
              <div class="watch-ep-thumb">
                <img src="${thumbSrc}" alt="" loading="lazy" />
                ${isCurrent ? '<span class="en-cours-badge">• EN COURS</span>' : ''}
              </div>
              <div style="min-width:0;">
                <div class="watch-ep-title">${idx + 1}. ${escapeHtml(film.title)}</div>
                <div class="watch-ep-dur">${(film.release_date || '').slice(0, 4) || 'Film'}</div>
                <div class="watch-ep-desc">${escapeHtml(film.overview || 'Film de la saga disponible sur MetalFlix.')}</div>
              </div>
            `;
            btn.addEventListener('click', () => {
              if (!isCurrent) openDetailModal(film.id, 'movie', true);
            });
            listEl.appendChild(btn);
          });
        } else {
          grid.classList.add('no-sidebar');
          pillsEl.innerHTML = '';
          listEl.innerHTML = '';
        }
      }

      function renderWatchServerControls() {
        const serversRow = document.getElementById('watch-servers-row');
        if (!serversRow) return;
        serversRow.innerHTML = '';
        const trailerMode = currentModalMeta.lang === 'trailer';

        // Langue (seulement pour les lecteurs extérieurs qui la proposent).
        if (!trailerMode && playerServers.languages && playerServers.languages.length > 1) {
          const langRow = document.createElement('div');
          langRow.className = 'watch-lang-row';
          langRow.innerHTML = `<span class="watch-row-label">Langue</span><div class="lang-pill-group"></div>`;
          const group = langRow.querySelector('.lang-pill-group');
          playerServers.languages.forEach(opt => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = `lang-tab-btn ${opt.value === playerServers.lang ? 'active' : ''}`;
            b.textContent = opt.label;
            b.addEventListener('click', () => window.MetalFlixPlayer && window.MetalFlixPlayer.setLang && window.MetalFlixPlayer.setLang(opt.value));
            group.appendChild(b);
          });
          serversRow.appendChild(langRow);
        }

        const list = playerServers.servers || [];
        list.forEach(srv => {
          const isActive = !trailerMode && srv.active;
          const status = isActive ? srv.status : 'idle';
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `server-btn ${isActive ? 'active' : ''} ${(isActive && status === 'offline') || srv.disabled ? 'offline' : ''}`;
          btn.dataset.srvid = srv.id;
          if (srv.disabled) {
            btn.disabled = true;
            btn.title = `${srv.label} ne propose que des films`;
          }
          btn.innerHTML = `
            <span class="srv-radio">${isActive ? '✓' : ''}</span>
            <span class="srv-dot ${status}"></span>
            <span>${escapeHtml(srv.label)}</span>
            ${srv.tag ? `<span class="srv-tag">${escapeHtml(srv.tag)}</span>` : ''}
          `;
          if (!srv.disabled) btn.addEventListener('click', () => loadPlayerServer('vf', srv.id));
          serversRow.appendChild(btn);
        });

        if (trailerMode && currentTrailerKey) {
          const trBtn = document.createElement('button');
          trBtn.type = 'button';
          trBtn.className = 'server-btn active';
          trBtn.innerHTML = `
            <span class="srv-radio">✓</span>
            <span class="srv-dot online"></span>
            <span>MetalFlix</span>
            <span class="srv-tag">Bande-annonce HD</span>
          `;
          serversRow.appendChild(trBtn);
        }

        const active = trailerMode
          ? { status: currentTrailerKey ? 'online' : 'offline', label: 'Bande-annonce' }
          : (list.find(x => x.active) || { status: 'checking', label: 'MetalFlix' });
        const detectPill = document.createElement('div');
        detectPill.id = 'server-detect-pill';
        if (active.status === 'online') {
          detectPill.className = 'server-detect-pill ok';
          detectPill.innerHTML = `<span class="srv-dot online"></span><span>${escapeHtml(active.label)} • En ligne</span>`;
        } else if (active.status === 'offline') {
          detectPill.className = 'server-detect-pill err';
          detectPill.innerHTML = `<span class="srv-dot offline"></span><span>Serveur indisponible — essaie un autre serveur</span>`;
        } else {
          detectPill.className = 'server-detect-pill';
          detectPill.innerHTML = `<span class="srv-dot checking"></span><span>Recherche de la vidéo…</span>`;
        }
        serversRow.appendChild(detectPill);
      }

      async function openDetailModal(id, type = 'movie', autoPlay = false) {
        modalBackdrop.classList.add('open');
        modalBackdrop.scrollTop = 0;
        updateBodyScrollLock();
        exitWatchMode();
        document.getElementById('modal-extra-section').innerHTML = '<p style="color:var(--text-secondary);">Chargement de la fiche…</p>';
        document.getElementById('fiche-cast-section').innerHTML = '';
        document.getElementById('fiche-videos-section').innerHTML = '';
        document.getElementById('fiche-similar-section').innerHTML = '';

        const ratingPromise = type === 'tv'
          ? tmdb(`/tv/${id}/content_ratings`).catch(() => null)
          : tmdb(`/movie/${id}/release_dates`).catch(() => null);

        const [details, videos, credits, recs, similar, logoUrl, ratingData] = await Promise.all([
          tmdb(`/${type}/${id}`),
          tmdb(`/${type}/${id}/videos`, { language: 'fr-FR' }).then(async r => (r.results && r.results.length) ? r : tmdb(`/${type}/${id}/videos`, { language: 'en-US' })),
          tmdb(`/${type}/${id}/credits`),
          tmdb(`/${type}/${id}/recommendations`),
          tmdb(`/${type}/${id}/similar`),
          fetchTitleLogoUrl(id, type),
          ratingPromise
        ]);

        const item = normalizeItem({ ...details, media_type: type }, type);
        currentModalItem = item;
        currentModalIsAnime = isAnimeItem(details);
        const relYear = (item.release_date || '').slice(0, 4);
        const validSeasons = type === 'tv' && details.seasons
          ? details.seasons.filter(s => s.season_number > 0 && (!s.air_date || s.air_date <= TODAY_ISO))
          : [];
        const validSeasonsCount = validSeasons.length ? validSeasons.length : 1;
        const defaultDur = type === 'movie'
          ? Math.max(600, (details.runtime || 120) * 60)
          : Math.max(600, ((Array.isArray(details.episode_run_time) && details.episode_run_time[0]) || 45) * 60);

        const savedCw = account.continueWatching.find(i => i.id === item.id && i.media_type === item.media_type);
        let initSeason = validSeasons.length ? validSeasons[0].season_number : 1;
        let initEpisode = 1;
        if (savedCw && type === 'tv') {
          // Reprise : la saison et l'épisode enregistrés par le lecteur.
          if (savedCw.season) initSeason = Number(savedCw.season) || initSeason;
          if (savedCw.episode) initEpisode = Number(savedCw.episode) || 1;
          if (!savedCw.season && savedCw.episodeLabel) {
            const m = savedCw.episodeLabel.match(/S(\d+).*?(?:Ép\.|E)(\d+)/i);
            if (m) {
              initSeason = Number(m[1]) || initSeason;
              initEpisode = Number(m[2]) || 1;
            }
          }
        }

        const backdropFull = details.backdrop_path
          ? `${IMG_BACKDROP}${details.backdrop_path}`
          : (details.poster_path ? `${IMG_POSTER}${details.poster_path}` : '');

        currentModalMeta = {
          logoUrl: logoUrl || '',
          backdropUrl: details.backdrop_path ? `https://image.tmdb.org/t/p/original${details.backdrop_path}` : backdropFull,
          overview: details.overview || '',
          year: relYear,
          rating: item.vote_average ? Number(item.vote_average).toFixed(1) : '',
          season: initSeason,
          episode: initEpisode,
          epTitle: '',
          totalEpisodes: 6,
          totalSeasons: validSeasonsCount,
          duration: defaultDur,
          currentTime: 0,
          progress: savedCw ? savedCw.progress : 18,
          lang: 'vf',
          serverId: 'metalfix-4k',
          quality: '4K HDR',
          validSeasons,
          episodesBySeason: {},
          sagaParts: [],
          originalLanguage: details.original_language || 'en'
        };

        const ytVideos = (videos.results || []).filter(v => v.site === 'YouTube' && v.key);
        const yt = ytVideos.find(v => v.type === 'Trailer') || ytVideos.find(v => v.type === 'Teaser') || ytVideos[0];
        currentTrailerKey = yt ? yt.key : null;

        document.getElementById('modal-backdrop-img').src = backdropFull;
        document.getElementById('detail-ambient-img').src = backdropFull;
        document.getElementById('fiche-type-chip').textContent = isAnimeItem(details) ? 'ANIMÉ' : (type === 'tv' ? 'SÉRIE' : 'FILM');

        const modalTitleSlot = document.getElementById('modal-title-slot');
        if (logoUrl) {
          modalTitleSlot.innerHTML = `<img class="modal-title-logo" src="${logoUrl}" alt="${escapeHtml(item.title)}" />`;
        } else {
          modalTitleSlot.innerHTML = `<h2 class="modal-hero-title" id="modal-title">${escapeHtml(item.title)}</h2>`;
        }

        let ageCert = '';
        if (ratingData && Array.isArray(ratingData.results)) {
          if (type === 'tv') {
            const fr = ratingData.results.find(r => r.iso_3166_1 === 'FR') || ratingData.results.find(r => r.iso_3166_1 === 'US');
            if (fr && fr.rating) ageCert = fr.rating;
          } else {
            const fr = ratingData.results.find(r => r.iso_3166_1 === 'FR') || ratingData.results.find(r => r.iso_3166_1 === 'US');
            const rd = fr && (fr.release_dates || []).find(x => x.certification);
            if (rd) ageCert = rd.certification;
          }
        }

        const year = (item.release_date || '').slice(0, 4);
        const totalEpsSum = validSeasons.reduce((acc, s) => acc + (s.episode_count || 0), 0);
        const runtime = details.runtime
          ? `${Math.floor(details.runtime / 60)}h ${details.runtime % 60}min`
          : (validSeasons.length ? `${validSeasons.length} Saison${validSeasons.length > 1 ? 's' : ''}${totalEpsSum ? ' · ' + totalEpsSum + ' Ép.' : ''}` : 'HD');
        const genresList = (details.genres || []).map(g => g.name);
        const genres = genresList.join(' • ');
        const castList = (credits.cast || []).slice(0, 14);
        const creators = type === 'tv'
          ? (details.created_by || []).map(c => c.name).join(', ')
          : (credits.crew || []).filter(c => c.job === 'Director').map(c => c.name).join(', ');
        const prod = type === 'tv' && details.networks && details.networks.length
          ? details.networks.slice(0, 2).map(n => n.name).join(', ')
          : (details.production_companies || []).slice(0, 2).map(p => p.name).join(', ');
        const countries = (details.production_countries || []).map(c => c.name).slice(0, 2).join(', ');

        document.getElementById('modal-badges').innerHTML = `
          ${genresList.slice(0, 3).map(g => `<span class="badge-chip">${escapeHtml(g)}</span>`).join('')}
          <span class="badge-chip vf">VF • VOSTFR • VO</span>
          ${ageCert ? `<span class="badge-chip red">${escapeHtml(ageCert)}</span>` : ''}
        `;

        const statusLabel = details.status === 'Returning Series' ? 'En cours' : (details.status === 'Ended' ? 'Terminée' : (details.status || 'Disponible'));
        document.getElementById('modal-meta').innerHTML = `
          <span class="hero-match">${Math.min(99, Math.round((details.vote_average || 7.5) * 10 + 12))}% Recommandé</span>
          <span>${year || 'Récent'}${type === 'tv' && statusLabel === 'En cours' ? ' - En cours' : ''}</span>
          <span>${runtime}</span>
          <span class="hero-rating">★ ${(details.vote_average || 7.8).toFixed(1)} / 10</span>
        `;

        const fullOverview = details.overview || 'Aucun synopsis disponible en français pour ce titre.';
        document.getElementById('modal-overview').textContent = fullOverview;
        document.getElementById('modal-overview-full').textContent = fullOverview;
        document.getElementById('modal-specs').innerHTML = `
          ${creators ? `<div><strong>${type === 'tv' ? 'Création :' : 'Réalisation :'}</strong> ${escapeHtml(creators)}</div>` : ''}
          <div><strong>Genres :</strong> ${escapeHtml(genres || 'Cinéma')}</div>
          <div><strong>Statut :</strong> ${escapeHtml(statusLabel)}</div>
          ${prod ? `<div><strong>Réseau / Studio :</strong> ${escapeHtml(prod)}</div>` : ''}
          ${countries ? `<div><strong>Pays :</strong> ${escapeHtml(countries)}</div>` : ''}
          <div><strong>Serveur :</strong> MetalFlix (4K HDR / HD)</div>
        `;

        renderModalActionButtons();

        const extraEl = document.getElementById('modal-extra-section');
        extraEl.innerHTML = '';

        if (details.belongs_to_collection) {
          const sagaBanner = document.createElement('div');
          sagaBanner.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;padding:16px 20px;border-radius:14px;background:rgba(229,9,20,0.12);border:1px solid rgba(229,9,20,0.35);margin-bottom:28px;';
          sagaBanner.innerHTML = `
            <div>
              <div style="font-size:0.75rem;text-transform:uppercase;letter-spacing:0.08em;color:#ff7b82;font-weight:700;">Fait partie d'une Saga</div>
              <div style="font-size:1.1rem;font-weight:700;">${escapeHtml(details.belongs_to_collection.name)}</div>
            </div>
            <button class="btn-crimson" id="modal-open-saga-btn" type="button" style="padding:9px 18px;font-size:0.86rem;">Voir toute la saga →</button>
          `;
          extraEl.appendChild(sagaBanner);
          const colPromise = tmdb(`/collection/${details.belongs_to_collection.id}`).then(col => {
            currentModalMeta.sagaParts = [...(col.parts || [])].filter(isReleased).sort((a, b) => (a.release_date || '9999').localeCompare(b.release_date || '9999'));
            return col;
          }).catch(() => null);
          document.getElementById('modal-open-saga-btn').onclick = async () => {
            const col = await colPromise;
            if (col) openSagaModal(col);
          };
        }

        if (type === 'tv' && validSeasons.length) {
          const epWrap = document.createElement('div');
          epWrap.className = 'fiche-section';
          epWrap.innerHTML = `
            <div class="fiche-section-head">
              <h3 class="fiche-section-title">Saisons</h3>
            </div>
            <div class="season-pills-bar" id="modal-season-pills" style="margin-bottom:24px;">
              ${validSeasons.map(s => `
                <button class="fiche-season-card ${Number(s.season_number) === initSeason ? 'active' : ''}" data-snum="${s.season_number}" type="button">
                  <span class="s-name">Saison ${s.season_number}</span>
                  <span class="s-meta">${(s.air_date || '').slice(0, 4) || '—'} · ${s.episode_count || '?'} épisodes</span>
                </button>
              `).join('')}
            </div>
            <div class="fiche-section-head">
              <h3 class="fiche-section-title">Épisodes <span class="fiche-section-sub" id="fiche-ep-count"></span></h3>
              <input type="text" class="fiche-ep-search" id="fiche-ep-search" placeholder="Aller à un épisode (ex. 2, S1E4, mot…)" />
            </div>
            <div class="episodes-list" id="modal-episodes-list"></div>
          `;
          extraEl.appendChild(epWrap);

          let activeFicheSeasonEps = [];
          const renderFicheEpisodes = (filterText = '') => {
            const epListEl = document.getElementById('modal-episodes-list');
            const activeSeasonNum = Number(epWrap.querySelector('.fiche-season-card.active')?.dataset.snum || initSeason);
            const q = filterText.trim().toLowerCase();
            let filtered = activeFicheSeasonEps;
            if (q) {
              const sxe = q.match(/^s(\d+)\s*e(\d+)$/i);
              filtered = activeFicheSeasonEps.filter(ep => {
                if (sxe) return Number(sxe[1]) === activeSeasonNum && ep.episode_number === Number(sxe[2]);
                if (/^\d+$/.test(q)) return ep.episode_number === Number(q);
                return (ep.name || '').toLowerCase().includes(q) || (ep.overview || '').toLowerCase().includes(q);
              });
            }
            epListEl.innerHTML = '';
            if (!filtered.length) {
              epListEl.innerHTML = '<p style="color:var(--text-secondary);padding:12px 0;">Aucun épisode trouvé pour cette recherche.</p>';
              return;
            }
            filtered.forEach(ep => {
              const row = document.createElement('div');
              row.className = 'episode-row';
              const thumbSrc = ep.still_path ? IMG_STILL + ep.still_path : backdropFull;
              const numPad = String(ep.episode_number).padStart(2, '0');
              row.innerHTML = `
                <div class="episode-num">${numPad}</div>
                <div class="episode-thumb-wrap">
                  <img class="episode-thumb" src="${thumbSrc}" alt="" loading="lazy" />
                  <div class="episode-thumb-play"><span>▶</span></div>
                </div>
                <div style="min-width:0;">
                  <div class="episode-meta-head">
                    <div class="episode-title-txt">S${activeSeasonNum} E${ep.episode_number} · ${escapeHtml(ep.name || 'Épisode ' + ep.episode_number)}</div>
                    ${ep.runtime ? `<span class="episode-dur">${ep.runtime} min</span>` : ''}
                  </div>
                  <div class="episode-desc">${escapeHtml(ep.overview || 'Épisode disponible en VF, VOSTFR et VO sur MetalFlix.')}</div>
                </div>
              `;
              row.addEventListener('click', () => startPlayer(`S${activeSeasonNum} • Ép.${ep.episode_number}`, {
                season: activeSeasonNum,
                episode: ep.episode_number,
                epTitle: ep.name || `Épisode ${ep.episode_number}`,
                totalEpisodes: activeFicheSeasonEps.length,
                duration: ep.runtime ? ep.runtime * 60 : currentModalMeta.duration,
                overview: ep.overview || currentModalMeta.overview,
                restart: true
              }));
              makePressable(row, `Épisode ${ep.episode_number}`);
              epListEl.appendChild(row);
            });
          };

          const loadSeason = async (num) => {
            const epListEl = document.getElementById('modal-episodes-list');
            epListEl.innerHTML = '<p style="color:var(--text-secondary);">Chargement des épisodes…</p>';
            const eps = await ensureSeasonLoaded(id, num);
            activeFicheSeasonEps = eps;
            document.getElementById('fiche-ep-count').textContent = `Saison ${num} · ${eps.length} épisode${eps.length > 1 ? 's' : ''}`;
            if (Number(num) === Number(currentModalMeta.season) && eps.length) {
              currentModalMeta.totalEpisodes = eps.length;
              const curEp = eps.find(x => x.episode_number === currentModalMeta.episode) || eps[0];
              if (curEp) {
                currentModalMeta.epTitle = curEp.name || `Épisode ${curEp.episode_number}`;
                if (curEp.runtime) currentModalMeta.duration = curEp.runtime * 60;
              }
            }
            const searchInp = document.getElementById('fiche-ep-search');
            renderFicheEpisodes(searchInp ? searchInp.value : '');
          };

          document.getElementById('fiche-ep-search').addEventListener('input', (e) => {
            const val = e.target.value;
            const sxe = val.trim().match(/^s(\d+)\s*e(\d+)$/i);
            if (sxe) {
              const targetS = Number(sxe[1]);
              const pill = epWrap.querySelector(`.fiche-season-card[data-snum="${targetS}"]`);
              if (pill && !pill.classList.contains('active')) {
                epWrap.querySelectorAll('.fiche-season-card').forEach(b => b.classList.remove('active'));
                pill.classList.add('active');
                loadSeason(targetS);
                return;
              }
            }
            renderFicheEpisodes(val);
          });

          const pillsWrap = document.getElementById('modal-season-pills');
          pillsWrap.querySelectorAll('.fiche-season-card').forEach(btn => {
            btn.addEventListener('click', () => {
              pillsWrap.querySelectorAll('.fiche-season-card').forEach(b => b.classList.remove('active'));
              btn.classList.add('active');
              loadSeason(btn.dataset.snum);
            });
          });
          await loadSeason(initSeason);
        }

        if (castList.length) {
          const castSec = document.getElementById('fiche-cast-section');
          castSec.className = 'fiche-section';
          castSec.innerHTML = `
            <div class="fiche-section-head">
              <h3 class="fiche-section-title">Casting & Distribution</h3>
            </div>
            <div class="cast-strip">
              ${castList.map(c => {
                const initials = (c.name || '?').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
                return `
                  <div class="cast-card">
                    ${c.profile_path
                      ? `<img class="cast-photo" src="https://image.tmdb.org/t/p/w185${c.profile_path}" alt="${escapeHtml(c.name)}" loading="lazy" />`
                      : `<div class="cast-avatar-fallback">${escapeHtml(initials)}</div>`}
                    <div class="cast-name">${escapeHtml(c.name)}</div>
                    <div class="cast-role">${escapeHtml(c.character || 'Rôle')}</div>
                  </div>
                `;
              }).join('')}
            </div>
          `;
        }

        if (ytVideos.length) {
          const vidSec = document.getElementById('fiche-videos-section');
          vidSec.className = 'fiche-section';
          vidSec.innerHTML = `
            <div class="fiche-section-head">
              <h3 class="fiche-section-title">Bandes-annonces & Vidéos</h3>
            </div>
            <div class="trailer-strip" id="fiche-trailer-strip"></div>
          `;
          const strip = document.getElementById('fiche-trailer-strip');
          ytVideos.slice(0, 6).forEach(v => {
            const card = document.createElement('button');
            card.type = 'button';
            card.className = 'trailer-card';
            card.innerHTML = `
              <div class="trailer-card-thumb">
                <img src="https://img.youtube.com/vi/${v.key}/hqdefault.jpg" alt="" loading="lazy" />
                <div class="trailer-play-badge"><span>▶</span></div>
              </div>
              <div class="trailer-card-info">
                <div style="font-size:0.82rem;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(v.name || 'Bande-annonce')}</div>
                <div style="font-size:0.72rem;color:var(--text-secondary);margin-top:2px;">${escapeHtml(v.type || 'Vidéo')} · YouTube</div>
              </div>
            `;
            card.addEventListener('click', () => {
              currentTrailerKey = v.key;
              startPlayer('', { lang: 'trailer' });
            });
            strip.appendChild(card);
          });
        }

        const targetGenres = new Set((details.genres || []).map(g => g.id));
        const targetIsAnime = isAnimeItem(details);
        const recPool = [];
        const seenSim = new Set([id]);
        for (const candidate of [...(recs.results || []), ...(similar.results || [])]) {
          if (!candidate || !candidate.poster_path || seenSim.has(candidate.id) || !isReleased(candidate)) continue;
          seenSim.add(candidate.id);
          const cGenres = candidate.genre_ids || [];
          const overlap = cGenres.filter(g => targetGenres.has(g)).length;
          const isFromRecs = (recs.results || []).some(r => r.id === candidate.id);
          const animeMatch = targetIsAnime === isAnimeItem(candidate) ? 2 : -2;
          const score = (isFromRecs ? 10 : 0) + overlap * 3 + animeMatch;
          recPool.push({ candidate, score, overlap });
        }
        const simList = recPool
          .filter(x => x.overlap > 0 || x.score >= 10)
          .sort((a, b) => b.score - a.score)
          .slice(0, 10)
          .map(x => x.candidate);

        if (simList.length) {
          const simSec = document.getElementById('fiche-similar-section');
          simSec.className = 'fiche-section';
          simSec.innerHTML = `<div class="fiche-section-head"><h3 class="fiche-section-title">Recommandations</h3></div>`;
          const simGrid = document.createElement('div');
          simGrid.className = 'responsive-grid';
          simList.forEach(s => simGrid.appendChild(createMediaCard(s, { defaultType: s.media_type || type })));
          simSec.appendChild(simGrid);
        }

        if (autoPlay) startPlayer('');
      }

      function renderModalActionButtons() {
        if (!currentModalItem) return;
        const saved = isInWatchlist(currentModalItem.id, currentModalItem.media_type);
        const watched = isWatched(currentModalItem.id, currentModalItem.media_type);
        const existing = account.continueWatching.find(i => i.id === currentModalItem.id && i.media_type === currentModalItem.media_type);
        const actions = document.getElementById('modal-actions');

        let playLabel = '▶ Regarder';
        if (currentModalItem.media_type === 'tv') {
          playLabel = existing
            ? `▶ Reprendre S${currentModalMeta.season} E${currentModalMeta.episode}`
            : `▶ Regarder S${currentModalMeta.season} E${currentModalMeta.episode}`;
        } else if (existing) {
          playLabel = `▶ Reprendre (${existing.progress}%)`;
        }

        actions.innerHTML = `
          <button class="btn-primary" id="modal-play-btn" type="button" data-tv-start>${playLabel}</button>
          <button class="btn-glass ${saved ? 'active-saved' : ''}" id="modal-wl-btn" type="button">${saved ? '✓ Dans Ma Liste' : '+ Ma Liste'}</button>
          <button class="btn-glass ${watched ? 'active-saved' : ''}" id="modal-watched-btn" type="button">${watched ? '✓ Déjà vu' : 'Marquer vu'}</button>
          ${currentTrailerKey ? '<button class="btn-glass" id="modal-trailer-btn" type="button">Bande-annonce</button>' : ''}
        `;

        document.getElementById('modal-play-btn').onclick = () => startPlayer('');
        document.getElementById('modal-wl-btn').onclick = () => {
          toggleWatchlist(currentModalItem);
          renderModalActionButtons();
        };
        document.getElementById('modal-watched-btn').onclick = () => {
          markAsWatched(currentModalItem);
          renderModalActionButtons();
        };
        const trBtn = document.getElementById('modal-trailer-btn');
        if (trBtn) trBtn.onclick = () => startPlayer('', { lang: 'trailer' });
      }

      /**
       * « Regarder » : la vue lecture s'ouvre dans la fiche (lecteur en haut,
       * serveurs en dessous, épisodes à droite) avec le vrai lecteur MetalFlix
       * (src/site/PlayerHost.tsx) monté dans #player-screen. Sur télé, le
       * lecteur reste en plein écran, piloté à la télécommande.
       */
      function startPlayer(episodeLabel = '', epContext = null) {
        if (!currentModalItem) return;
        const item = currentModalItem;
        if (epContext) currentModalMeta = { ...currentModalMeta, ...epContext };
        const screen = document.getElementById('player-screen');
        const lbl = document.getElementById('player-progress-label');

        // Bande-annonce YouTube dans le cadre du lecteur.
        if (epContext && epContext.lang === 'trailer') {
          if (!currentTrailerKey) return;
          if (window.MetalFlixPlayer && window.MetalFlixPlayer.close) window.MetalFlixPlayer.close();
          currentModalMeta.lang = 'trailer';
          detailModal.classList.add('is-watching');
          modalBackdrop.scrollTop = 0;
          clearPlayerScreen();
          screen.insertAdjacentHTML('beforeend', `<iframe src="https://www.youtube.com/embed/${currentTrailerKey}?autoplay=1&rel=0" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen style="width:100%;height:100%;border:0;"></iframe>`);
          renderWatchTopbar();
          renderWatchSidebar(currentModalMeta.season);
          renderWatchServerControls();
          document.getElementById('watch-end-time-text').textContent = 'Bande-annonce';
          if (lbl) lbl.textContent = '';
          bindMarkDone();
          return;
        }

        currentModalMeta.lang = 'vf';
        const existing = account.continueWatching.find(i => i.id === item.id && i.media_type === item.media_type);
        let initial;
        if (epContext && epContext.season != null && (epContext.restart || !existing)) {
          initial = { season: Number(epContext.season) || 1, episode: Number(epContext.episode) || 1 };
        } else if (existing && (!epContext || (Number(existing.season || 1) === Number(currentModalMeta.season) && Number(existing.episode || 1) === Number(currentModalMeta.episode)))) {
          initial = {
            season: existing.season || 1,
            episode: existing.episode || 1,
            progress: Math.min(0.95, (existing.progress || 0) / 100),
            seconds: existing.seconds || undefined
          };
        } else {
          initial = { season: Number(currentModalMeta.season) || 1, episode: Number(currentModalMeta.episode) || 1 };
        }
        currentModalMeta.season = initial.season;
        currentModalMeta.episode = initial.episode;
        currentModalMeta.progress = initial.progress ? Math.round(initial.progress * 100) : 0;
        currentModalMeta.remainingSec = undefined;
        const logo = titleLogoCache.get(`${item.media_type}_${item.id}`) || currentModalMeta.logoUrl || null;

        if (!WATCH_INLINE || !window.MetalFlixPlayer) {
          if (window.MetalFlixPlayer) window.MetalFlixPlayer.open({ item, anime: currentModalIsAnime, initial, logo, seasons: currentModalMeta.totalSeasons || undefined });
          return;
        }

        detailModal.classList.add('is-watching');
        modalBackdrop.scrollTop = 0;
        clearPlayerScreen();
        if (lbl) lbl.textContent = `${currentModalMeta.progress}%`;
        renderWatchTopbar();
        renderWatchSidebar(currentModalMeta.season);
        renderWatchServerControls();
        updateWatchEndTimeDisplay();
        bindMarkDone();
        window.MetalFlixPlayer.open({ item, anime: currentModalIsAnime, initial, logo, seasons: currentModalMeta.totalSeasons || undefined, embed: screen });
      }

      function bindMarkDone() {
        document.getElementById('player-mark-done-btn').onclick = () => {
          markAsWatched(currentModalItem);
          exitWatchMode();
        };
      }

      /** Choix d'un serveur sous le lecteur : le lecteur bascule tout seul. */
      function loadPlayerServer(lang = 'vf', serverId = '') {
        if (currentModalMeta.lang === 'trailer') {
          startPlayer('', {});
          if (serverId) setTimeout(() => window.MetalFlixPlayer && window.MetalFlixPlayer.setServer && window.MetalFlixPlayer.setServer(serverId), 0);
          return;
        }
        if (serverId && window.MetalFlixPlayer && window.MetalFlixPlayer.setServer) window.MetalFlixPlayer.setServer(serverId);
      }

      /** Le lecteur annonce ses serveurs (liste, actif, état). */
      function onPlayerServers(info) {
        playerServers = info || { servers: [], languages: [], lang: 'vf' };
        if (detailModal.classList.contains('is-watching')) renderWatchServerControls();
      }

      /** Progression réelle du lecteur : bas de la vue lecture, épisode suivi. */
      function onPlayerProgress(item, update) {
        if (!currentModalItem || !detailModal.classList.contains('is-watching')) return;
        if (Number(item.id) !== Number(currentModalItem.id)) return;
        const pct = Math.max(0, Math.min(100, Math.round((update.ratio || 0) * 100)));
        currentModalMeta.progress = pct;
        if (update.seconds && update.ratio > 0.002) {
          const duration = update.seconds / update.ratio;
          currentModalMeta.duration = duration;
          currentModalMeta.remainingSec = Math.max(60, duration - update.seconds);
        }
        const lbl = document.getElementById('player-progress-label');
        if (lbl) lbl.textContent = `${pct}%`;
        updateWatchEndTimeDisplay();
        if (currentModalItem.media_type === 'tv' && update.season && update.episode &&
            (Number(update.season) !== Number(currentModalMeta.season) || Number(update.episode) !== Number(currentModalMeta.episode))) {
          currentModalMeta.season = Number(update.season);
          currentModalMeta.episode = Number(update.episode);
          const eps = currentModalMeta.episodesBySeason[currentModalMeta.season] || [];
          const epObj = eps.find(x => x.episode_number === currentModalMeta.episode);
          currentModalMeta.epTitle = epObj ? (epObj.name || `Épisode ${currentModalMeta.episode}`) : '';
          renderWatchTopbar();
          renderWatchSidebar(currentModalMeta.season);
        }
      }

      async function openSagaModal(col) {
        modalBackdrop.classList.add('open');
        modalBackdrop.scrollTop = 0;
        updateBodyScrollLock();
        exitWatchMode();
        document.getElementById('fiche-cast-section').innerHTML = '';
        document.getElementById('fiche-videos-section').innerHTML = '';
        document.getElementById('fiche-similar-section').innerHTML = '';

        const full = col.parts ? col : await tmdb(`/collection/${col.id}`);
        const parts = [...(full.parts || [])].filter(isReleased).sort((a, b) => (a.release_date || '9999').localeCompare(b.release_date || '9999'));

        const bgUrl = full.backdrop_path
          ? `${IMG_BACKDROP}${full.backdrop_path}`
          : (parts[0] && parts[0].backdrop_path ? `${IMG_BACKDROP}${parts[0].backdrop_path}` : '');
        document.getElementById('modal-backdrop-img').src = bgUrl;
        document.getElementById('detail-ambient-img').src = bgUrl;
        document.getElementById('fiche-type-chip').textContent = 'SAGA';

        document.getElementById('modal-badges').innerHTML = `
          <span class="badge-chip red">SAGA INTÉGRALE</span>
          <span class="badge-chip vf">${parts.length} TITRES SORTIS</span>
        `;
        document.getElementById('modal-title-slot').innerHTML = `<h2 class="modal-hero-title" id="modal-title">${escapeHtml(full.name || full.label)}</h2>`;
        document.getElementById('modal-actions').innerHTML = `
          ${parts.length ? '<button class="btn-primary" id="saga-play-first-btn" type="button">▶ Regarder le 1er film</button>' : ''}
          <button class="btn-glass" id="saga-add-all-btn" type="button">+ Ajouter toute la saga à Ma Liste</button>
        `;
        if (parts.length) {
          document.getElementById('saga-play-first-btn').onclick = () => openDetailModal(parts[0].id, 'movie', true);
        }
        document.getElementById('saga-add-all-btn').onclick = () => {
          parts.forEach(p => {
            if (!isInWatchlist(p.id, 'movie')) account.watchlist.unshift(normalizeItem(p, 'movie'));
          });
          saveAccount();
          showToast(`${parts.length} films de la saga ajoutés à Ma Liste !`);
        };

        const sagaOverview = full.overview || `Retrouvez tous les films de la saga ${full.name} dans l’ordre officiel.`;
        document.getElementById('modal-meta').innerHTML = `<span>Ordre chronologique de sortie</span>`;
        document.getElementById('modal-overview').textContent = sagaOverview;
        document.getElementById('modal-overview-full').textContent = sagaOverview;
        document.getElementById('modal-specs').innerHTML = `<div><strong>Nombre de films :</strong> ${parts.length}</div><div><strong>Serveur :</strong> MetalFlix</div>`;

        const extraEl = document.getElementById('modal-extra-section');
        extraEl.innerHTML = `<div class="fiche-section"><div class="fiche-section-head"><h3 class="fiche-section-title">Chronologie de la saga</h3></div><div class="saga-timeline-list" id="saga-timeline-list"></div></div>`;
        const listEl = document.getElementById('saga-timeline-list');

        parts.forEach((film, idx) => {
          const row = document.createElement('div');
          row.className = 'episode-row';
          const thumbSrc = film.backdrop_path ? IMG_STILL + film.backdrop_path : (film.poster_path ? IMG_POSTER + film.poster_path : '');
          row.innerHTML = `
            <div class="episode-num">${String(idx + 1).padStart(2, '0')}</div>
            <div class="episode-thumb-wrap">
              <img class="episode-thumb" src="${thumbSrc}" alt="" loading="lazy" />
              <div class="episode-thumb-play"><span>▶</span></div>
            </div>
            <div style="min-width:0;">
              <div class="episode-meta-head">
                <div class="episode-title-txt">${escapeHtml(film.title)}</div>
                <span class="episode-dur">${(film.release_date || '').slice(0, 4) || ''}</span>
              </div>
              <div class="episode-desc">${escapeHtml(film.overview || 'Synopsis disponible sur la fiche du film.')}</div>
            </div>
          `;
          row.addEventListener('click', () => openDetailModal(film.id, 'movie', false));
          makePressable(row, film.title);
          listEl.appendChild(row);
        });
      }

      function refreshVisibleActionButtons() {
        renderHeroContent();
        if (currentModalItem) renderModalActionButtons();
      }

      /* ============================================================
         REAL STUDIO LOGOS LOADER (TMDB + OFFICIAL VECTOR BRANDS)
         ============================================================ */
      async function fetchFirstTmdbLogo(endpoint, params = {}) {
        try {
          const data = await tmdb(endpoint, params);
          const logos = (data && data.logos) || [];
          if (!logos.length) return null;
          const svg = logos.find(l => l.file_path && l.file_path.endsWith('.svg'));
          const png = logos.find(l => l.file_path && l.aspect_ratio >= 1.1) || logos[0];
          const chosen = svg || png;
          if (!chosen || !chosen.file_path) return null;
          const size = chosen.file_path.endsWith('.svg') ? 'original' : 'w500';
          return `https://image.tmdb.org/t/p/${size}${chosen.file_path}`;
        } catch {
          return null;
        }
      }

      function tryLoadImg(url) {
        return new Promise((resolve) => {
          if (!url) return resolve(false);
          const img = new Image();
          img.onload = () => resolve(true);
          img.onerror = () => resolve(false);
          img.src = url;
        });
      }

      async function loadStudioLogos() {
        const specs = [
          {
            key: 'disney',
            alt: 'Disney+',
            cls: 'disney-glow',
            tmdbEndpoint: '/network/2739/images'
          },
          {
            key: 'pixar',
            alt: 'Pixar',
            cls: 'mono-white',
            tmdbEndpoint: '/company/3/images'
          },
          {
            key: 'marvel',
            alt: 'Marvel Studios',
            cls: '',
            directUrls: ['https://upload.wikimedia.org/wikipedia/commons/b/b9/Marvel_Logo.svg'],
            tmdbEndpoint: '/company/420/images'
          },
          {
            key: 'dc',
            alt: 'DC',
            cls: '',
            directUrls: [
              'https://upload.wikimedia.org/wikipedia/commons/7/71/DC_Comics_2024.svg',
              'https://commons.wikimedia.org/wiki/Special:FilePath/DC_Comics_2024.svg'
            ],
            tmdbEndpoint: '/company/9993/images',
            fallbackEndpoint: '/company/128064/images'
          },
          {
            key: 'canal',
            alt: 'CANAL+',
            cls: 'invert-only',
            tmdbEndpoint: '/network/285/images'
          },
          {
            key: 'netflix',
            alt: 'Netflix',
            cls: '',
            directUrls: [
              'https://upload.wikimedia.org/wikipedia/commons/0/08/Netflix_2015_logo.svg',
              'https://commons.wikimedia.org/wiki/Special:FilePath/Netflix_2015_logo.svg'
            ],
            tmdbEndpoint: '/network/213/images'
          },
          {
            key: 'starwars',
            alt: 'Star Wars',
            cls: '',
            tmdbEndpoint: '/movie/11/images',
            tmdbParams: { include_image_language: 'en,null' }
          },
          {
            key: 'ghibli',
            alt: 'Studio Ghibli',
            cls: 'mono-white',
            directUrls: ['https://upload.wikimedia.org/wikipedia/commons/a/a6/Studio_Ghibli.svg'],
            tmdbEndpoint: '/company/10342/images'
          }
        ];

        await Promise.all(specs.map(async (s) => {
          const tile = document.querySelector(`.studio-tile[data-studio="${s.key}"]`);
          if (!tile) return;

          let finalUrl = null;
          if (Array.isArray(s.directUrls)) {
            for (const candidate of s.directUrls) {
              if (await tryLoadImg(candidate)) {
                finalUrl = candidate;
                break;
              }
            }
          }
          if (!finalUrl && s.tmdbEndpoint) {
            const url = await fetchFirstTmdbLogo(s.tmdbEndpoint, s.tmdbParams || {});
            if (url && await tryLoadImg(url)) finalUrl = url;
          }
          if (!finalUrl && s.fallbackEndpoint) {
            const url = await fetchFirstTmdbLogo(s.fallbackEndpoint);
            if (url && await tryLoadImg(url)) finalUrl = url;
          }
          if (!finalUrl) return;

          const img = document.createElement('img');
          img.className = `studio-logo-img ${s.cls}`.trim();
          img.src = finalUrl;
          img.alt = s.alt;
          img.loading = 'eager';
          const svg = tile.querySelector('.studio-svg');
          if (svg) svg.replaceWith(img);
          else tile.appendChild(img);
        }));
      }

      /* ============================================================
         PIXEL-FLIP INTRO CONTROLLER & INTERSECTION OBSERVER
         ============================================================ */
      function finishIntroImmediate() {
        clearTimeout(window.__introFlipTimer);
        clearTimeout(window.__introTimer);
        const home = document.getElementById('home-view');
        if (home) home.classList.remove('pixel-blur-under');
        const splash = document.getElementById('intro-splash');
        if (splash) splash.classList.add('done');
      }

      function playIntro() {
        const splash = document.getElementById('intro-splash');
        const grid = document.getElementById('pixel-grid');
        const home = document.getElementById('home-view');
        if (!splash || !grid) return;

        splash.classList.remove('done', 'flipping', 'grid-ready');
        if (home) home.classList.add('pixel-blur-under');

        const stage = splash.querySelector('.intro-stage');
        if (stage) stage.replaceWith(stage.cloneNode(true));

        const w = window.innerWidth || 1280;
        const h = window.innerHeight || 720;
        const cols = Math.max(10, Math.min(18, Math.round(w / 90)));
        const rows = Math.max(7, Math.min(13, Math.ceil(h / (w / cols))));
        grid.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
        grid.style.gridTemplateRows = `repeat(${rows}, 1fr)`;

        const shades = ['#07080c', '#0b0d14', '#0f121b', '#131722', '#0a0c12'];
        const frag = document.createDocumentFragment();
        const midR = (rows - 1) / 2;
        const midC = (cols - 1) / 2;

        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const tile = document.createElement('div');
            tile.className = 'pixel-tile';
            const distCenter = Math.hypot(r - midR, c - midC);
            const isRedSpark = distCenter < 2.2 && ((r * 7 + c * 13) % 5 === 0);
            tile.style.background = isRedSpark
              ? 'linear-gradient(145deg, #2b0910, #14080d)'
              : shades[(r * cols + c + (r % 3)) % shades.length];
            const waveDelay = ((c * 0.65 + r * 0.85) * 0.042) + (((r * 17 + c * 31) % 7) * 0.016);
            tile.style.setProperty('--flip-delay', `${waveDelay.toFixed(3)}s`);
            tile.style.setProperty('--flip-dur', `${(0.52 + ((r + c) % 3) * 0.07).toFixed(2)}s`);
            frag.appendChild(tile);
          }
        }
        grid.innerHTML = '';
        grid.appendChild(frag);
        splash.classList.add('grid-ready');

        clearTimeout(window.__introFlipTimer);
        clearTimeout(window.__introTimer);

        window.__introFlipTimer = setTimeout(() => {
          splash.classList.add('flipping');
          if (home) home.classList.remove('pixel-blur-under');
        }, 720);

        const maxDelayMs = ((cols * 0.65 + rows * 0.85) * 42) + 750;
        window.__introTimer = setTimeout(() => {
          finishIntroImmediate();
        }, Math.round(720 + maxDelayMs));
      }

      function setupCarouselsAndObservers() {
        const leftChevronSvg = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>';
        const rightChevronSvg = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>';

        document.querySelectorAll('.carousel-wrap').forEach(wrap => {
          const track = wrap.querySelector('.cards-track');
          const prev = wrap.querySelector('.carousel-arrow.prev');
          const next = wrap.querySelector('.carousel-arrow.next');
          if (prev) prev.innerHTML = leftChevronSvg;
          if (next) next.innerHTML = rightChevronSvg;

          const updateArrowProximity = (clientX) => {
            if (!track) return;
            const rect = wrap.getBoundingClientRect();
            const relX = clientX - rect.left;
            const canLeft = track.scrollLeft > 8;
            const canRight = (track.scrollLeft + track.clientWidth) < (track.scrollWidth - 8);
            if (prev) prev.classList.toggle('near', relX <= 165 && canLeft);
            if (next) next.classList.toggle('near', (rect.width - relX) <= 165 && canRight);
          };

          wrap.addEventListener('mousemove', (e) => updateArrowProximity(e.clientX), { passive: true });
          wrap.addEventListener('mouseleave', () => {
            if (prev) prev.classList.remove('near');
            if (next) next.classList.remove('near');
          }, { passive: true });

          if (prev && track) prev.addEventListener('click', () => {
            track.scrollBy({ left: -track.clientWidth * 0.78, behavior: 'smooth' });
            setTimeout(() => prev.classList.toggle('near', track.scrollLeft > 8), 320);
          });
          if (next && track) next.addEventListener('click', () => {
            track.scrollBy({ left: track.clientWidth * 0.78, behavior: 'smooth' });
            setTimeout(() => next.classList.toggle('near', (track.scrollLeft + track.clientWidth) < (track.scrollWidth - 8)), 320);
          });
        });

        const io = new IntersectionObserver((entries) => {
          entries.forEach(entry => {
            if (entry.isIntersecting) {
              entry.target.classList.add('visible');
              io.unobserve(entry.target);
            }
          });
        }, { threshold: 0.08 });

        document.querySelectorAll('.row-section').forEach(sec => io.observe(sec));

        setupSpatialDepthOfField();
      }

      function setupSpatialDepthOfField() {
        if (!window.matchMedia('(hover: hover)').matches) return;
        const FRAME_SEL = '.media-card, .top10-card, .saga-card, .studio-tile';
        let activeHovered = null;
        let clearTimer = null;
        let scrollRaf = null;
        let lastPointerX = -9999;
        let lastPointerY = -9999;
        let dimmedEls = [];

        function clearAllDof() {
          if (!dimmedEls.length && !activeHovered) return;
          dimmedEls.forEach(el => {
            el.classList.remove('dof-dimmed');
            el.style.removeProperty('--dof-blur');
            el.style.removeProperty('--dof-bright');
            el.style.removeProperty('--dof-scale');
            el.style.removeProperty('--dof-opacity');
          });
          dimmedEls = [];
          activeHovered = null;
        }

        window.__clearDof = clearAllDof;

        function applySpatialDof(hovered, force = false) {
          clearTimeout(clearTimer);
          if (!force && activeHovered === hovered) return;
          activeHovered = hovered;

          const container = hovered.closest('#search-results-grid, #sagas-full-grid, #catalog-grid, #account-tab-content, #detail-modal, #home-view') || document;
          const frames = Array.from(container.querySelectorAll(FRAME_SEL));
          const hRect = hovered.getBoundingClientRect();
          const hx = hRect.left + hRect.width / 2;
          const hy = hRect.top + hRect.height / 2;
          const stepX = Math.max(hRect.width, 135) + 16;
          const stepY = Math.max(hRect.height, 135) + 32;
          const vh = window.innerHeight;
          const vw = window.innerWidth;

          const nextDimmed = [];

          frames.forEach(el => {
            if (el === hovered) {
              el.classList.remove('dof-dimmed');
              el.style.removeProperty('--dof-blur');
              el.style.removeProperty('--dof-bright');
              el.style.removeProperty('--dof-scale');
              el.style.removeProperty('--dof-opacity');
              return;
            }
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.bottom < -220 || r.top > vh + 220 || r.right < -220 || r.left > vw + 220) {
              if (el.classList.contains('dof-dimmed')) {
                el.classList.remove('dof-dimmed');
              }
              return;
            }

            const dx = Math.abs((r.left + r.width / 2) - hx) / stepX;
            const dy = Math.abs((r.top + r.height / 2) - hy) / stepY;
            const dist = Math.hypot(dx, dy);

            let blur, bright, opacity;
            if (dist <= 1.28) {
              blur = '0.4px';
              bright = '0.88';
              opacity = '0.96';
            } else if (dist <= 2.2) {
              blur = '0.9px';
              bright = '0.78';
              opacity = '0.9';
            } else if (dist <= 3.3) {
              blur = '1.4px';
              bright = '0.68';
              opacity = '0.84';
            } else {
              blur = '1.9px';
              bright = '0.58';
              opacity = '0.78';
            }

            el.style.setProperty('--dof-blur', blur);
            el.style.setProperty('--dof-bright', bright);
            el.style.setProperty('--dof-opacity', opacity);
            el.classList.add('dof-dimmed');
            nextDimmed.push(el);
          });

          dimmedEls.forEach(el => {
            if (!nextDimmed.includes(el)) {
              el.classList.remove('dof-dimmed');
              el.style.removeProperty('--dof-blur');
              el.style.removeProperty('--dof-bright');
              el.style.removeProperty('--dof-opacity');
            }
          });
          dimmedEls = nextDimmed;
        }

        document.addEventListener('pointermove', (e) => {
          if (e.pointerType && e.pointerType !== 'mouse') return;
          lastPointerX = e.clientX;
          lastPointerY = e.clientY;
        }, { passive: true });

        document.addEventListener('pointerover', (e) => {
          if (e.pointerType && e.pointerType !== 'mouse') return;
          lastPointerX = e.clientX;
          lastPointerY = e.clientY;
          const frame = e.target.closest(FRAME_SEL);
          if (frame) {
            applySpatialDof(frame, false);
          } else if (activeHovered && !e.target.closest('.carousel-arrow')) {
            clearTimeout(clearTimer);
            clearTimer = setTimeout(clearAllDof, 65);
          }
        }, { passive: true });

        document.addEventListener('mouseleave', clearAllDof, { passive: true });

        // Keep focus-blur synced smoothly when scrolling with the mouse wheel
        document.addEventListener('scroll', () => {
          if (lastPointerX < 0 || lastPointerY < 0) return;
          if (scrollRaf) return;
          scrollRaf = requestAnimationFrame(() => {
            scrollRaf = null;
            const under = document.elementFromPoint(lastPointerX, lastPointerY);
            const frame = under ? under.closest(FRAME_SEL) : null;
            if (frame) {
              applySpatialDof(frame, true);
            } else {
              clearAllDof();
            }
          });
        }, { passive: true, capture: true });
      }

      function goHomeFromAnywhere(e) {
        if (e) e.preventDefault();
        closeModal();
        closeSearchOverlay();
        closeAccountPage();
        switchView('home');
      }

      /* ============================================================
         EVENT WIRING & INIT
         ============================================================ */
      function initEvents() {
        const headerEl = document.getElementById('site-header');
        let lastScrollY = window.scrollY;
        window.addEventListener('scroll', () => {
          const y = window.scrollY;
          if (y > 60 && y > lastScrollY) {
            headerEl.classList.add('nav-hidden');
          } else if (y < lastScrollY || y <= 60) {
            headerEl.classList.remove('nav-hidden');
          }
          lastScrollY = y;
        }, { passive: true });

        // Bandeau : glisser le doigt à gauche / à droite change de titre.
        (() => {
          const hero = document.getElementById('hero-section');
          let sx = 0, sy = 0, st = 0, on = false;
          hero.addEventListener('touchstart', (e) => {
            if (e.touches.length !== 1) { on = false; return; }
            on = true; sx = e.touches[0].clientX; sy = e.touches[0].clientY; st = Date.now();
          }, { passive: true });
          hero.addEventListener('touchend', (e) => {
            if (!on || heroItems.length < 2) return;
            on = false;
            const t = e.changedTouches[0];
            const dx = t.clientX - sx, dy = t.clientY - sy;
            const min = Date.now() - st < 300 ? 30 : 50;
            if (Math.abs(dx) < min || Math.abs(dx) < Math.abs(dy) * 1.2) return;
            setHeroSlide((heroIdx + (dx < 0 ? 1 : -1) + heroItems.length) % heroItems.length);
            if (heroTimer) clearInterval(heroTimer);
            heroTimer = setInterval(() => {
          // Télé : la vedette ne change plus quand on est descendu dans les rangées (moins de travail pour la box).
          if (IS_TV && window.scrollY > 120) return;
          setHeroSlide((heroIdx + 1) % heroItems.length);
        }, 7500);
          }, { passive: true });
        })();

        document.getElementById('skip-intro-btn').addEventListener('click', () => {
          finishIntroImmediate();
        });

        // Clicking ANY METALFLIX logo returns directly to Home
        document.getElementById('logo-home-btn').addEventListener('click', goHomeFromAnywhere);
        document.querySelectorAll('.js-go-home').forEach(btn => {
          btn.addEventListener('click', goHomeFromAnywhere);
        });

        document.querySelectorAll('.nav-btn[data-view], .mob-nav-btn[data-view]').forEach(btn => {
          btn.addEventListener('click', () => switchView(btn.dataset.view));
        });
        document.querySelectorAll('[data-jump-view]').forEach(btn => {
          btn.addEventListener('click', () => switchView(btn.dataset.jumpView));
        });

        // Studios Watermarks
        document.querySelectorAll('.studio-tile').forEach(tile => {
          tile.addEventListener('click', () => switchView('studio', tile.dataset.studio));
        });

        // Sagas View
        document.querySelectorAll('#saga-category-pills .filter-pill').forEach(pill => {
          pill.addEventListener('click', () => {
            document.querySelectorAll('#saga-category-pills .filter-pill').forEach(p => p.classList.remove('active'));
            pill.classList.add('active');
            loadAllSagasView(pill.dataset.sagacat);
          });
        });
        document.getElementById('saga-search-btn').addEventListener('click', () => searchSagasDynamic(document.getElementById('saga-search-input').value));
        document.getElementById('saga-search-input').addEventListener('keydown', (e) => {
          if (e.key === 'Enter') searchSagasDynamic(e.target.value);
        });

        // Search Overlay
        document.getElementById('open-search-btn').addEventListener('click', openSearchOverlay);
        document.getElementById('mob-search-btn').addEventListener('click', openSearchOverlay);
        document.getElementById('close-search-btn').addEventListener('click', closeSearchOverlay);
        tvSearchInput.addEventListener('input', triggerSearch);
        document.getElementById('tv-clear-btn').addEventListener('click', () => { tvSearchInput.value = ''; triggerSearch(); tvSearchInput.focus(); });

        document.querySelectorAll('#search-type-filters .filter-pill').forEach(btn => {
          btn.addEventListener('click', () => {
            if (typeof window.__clearDof === 'function') window.__clearDof();
            document.querySelectorAll('#search-type-filters .filter-pill').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            searchType = btn.dataset.stype;
            searchOverlay.scrollTo({ top: 0, behavior: 'smooth' });
            if (tvSearchInput.value.trim()) executeSearch(tvSearchInput.value.trim());
            else loadDefaultSearchSuggestions();
          });
        });

        document.querySelectorAll('#search-genre-filters .tv-genre-item').forEach(btn => {
          btn.addEventListener('click', () => {
            if (typeof window.__clearDof === 'function') window.__clearDof();
            document.querySelectorAll('#search-genre-filters .tv-genre-item').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            searchGenreId = btn.dataset.sgenre || '';
            searchOverlay.scrollTo({ top: 0, behavior: 'smooth' });
            if (tvSearchInput.value.trim()) executeSearch(tvSearchInput.value.trim());
            else loadDefaultSearchSuggestions();
          });
        });

        // Close custom year dropdowns when clicking outside or pressing Escape
        document.addEventListener('click', (e) => {
          if (!e.target.closest('.year-dropdown')) {
            document.querySelectorAll('.year-dropdown.open').forEach(d => d.classList.remove('open'));
          }
        });

        // Infinite scroll for Search Overlay & Catalog Views
        searchOverlay.addEventListener('scroll', () => {
          if (!searchOverlay.classList.contains('open')) return;
          if (searchOverlay.scrollTop + searchOverlay.clientHeight >= searchOverlay.scrollHeight - 420) {
            loadMoreSearchResults();
          }
        }, { passive: true });

        window.addEventListener('scroll', () => {
          if (['movies', 'tv', 'anime', 'studio'].includes(currentView) && typeof catalogState.loadMoreFn === 'function') {
            if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 480) {
              catalogState.loadMoreFn();
            }
          }
        }, { passive: true });

        document.getElementById('open-account-btn').addEventListener('click', () => openAccountPage('continue'));
        document.getElementById('mob-account-btn').addEventListener('click', () => openAccountPage('continue'));
        document.getElementById('go-account-continue').addEventListener('click', () => openAccountPage('continue'));
        document.getElementById('close-account-btn').addEventListener('click', closeAccountPage);

        document.querySelectorAll('.account-tab-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            activeAccountTab = btn.dataset.atab;
            document.querySelectorAll('.account-tab-btn').forEach(b => b.classList.toggle('active', b === btn));
            renderAccountTabContent();
          });
        });

        document.getElementById('account-avatar-xl').addEventListener('click', () => {
          account.avatarIdx = (account.avatarIdx + 1) % AVATAR_GRADIENTS.length;
          saveAccount();
          showToast('Couleur d’avatar mise à jour !');
        });

        document.getElementById('edit-profile-btn').addEventListener('click', () => {
          const next = prompt('Entrez votre pseudo METALFLIX :', account.username);
          if (next && next.trim()) {
            account.username = next.trim().slice(0, 24);
            saveAccount();
            showToast(`Profil mis à jour : ${account.username}`);
          }
        });

        // Fiche plein écran & vue lecture
        document.getElementById('close-modal-btn').addEventListener('click', closeModal);
        document.getElementById('fiche-back-btn').addEventListener('click', closeModal);
        document.getElementById('watch-back-fiche-btn').addEventListener('click', exitWatchMode);
        document.getElementById('watch-next-btn').addEventListener('click', goToNextWatchItem);
        modalBackdrop.addEventListener('click', (e) => { if (e.target === modalBackdrop) closeModal(); });

        // Global keyboard shortcuts
        // Écouté en premier (capture) : si le lecteur est ouvert, Échap est pour lui seul.
        window.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') {
            if (document.querySelector('.mf-modal')) return;
            // Un menu du lecteur intégré est ouvert : Échap le ferme d'abord (géré par le lecteur).
            if (document.querySelector('#player-screen .popover-menu.open, #player-screen .episodes-drawer.open')) return;
            if (detailModal.classList.contains('is-watching')) exitWatchMode();
            else if (modalBackdrop.classList.contains('open')) closeModal();
            else if (searchOverlay.classList.contains('open')) closeSearchOverlay();
            else if (accountPage.classList.contains('open')) closeAccountPage();
          } else if ((e.key === '/' || (e.ctrlKey && e.key.toLowerCase() === 'k')) && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
            e.preventDefault();
            openSearchOverlay();
          }
        }, true);
      }

      /* ============================================================
         PONT AVEC LE LECTEUR METALFLIX (progression réelle)
         ============================================================ */
      let lastSavedPct = -1;
      window.__mfSite = {
        toast: (msg) => showToast(msg),
        lists: () => ({ continueWatching: account.continueWatching, watched: account.watched, watchlist: account.watchlist }),
        applyCloud: (lists, cloudUser) => applyCloudState(lists, cloudUser),
        isInWatchlist: (item) => isInWatchlist(item.id, item.media_type),
        toggleWatchlist: (item) => toggleWatchlist(item),
        servers: (info) => onPlayerServers(info),
        playerClosed() { if (detailModal.classList.contains('is-watching')) exitWatchMode(); },
        progress(item, update) {
          onPlayerProgress(item, update);
          const norm = normalizeItem(item);
          const series = norm.media_type === 'tv';
          const pct = Math.round((update.ratio || 0) * 100);
          if (Math.abs(pct - lastSavedPct) < 1) return;
          lastSavedPct = pct;
          // Fin d'un film : il passe dans « Déjà vus ».
          if (!series && pct >= 92) {
            if (!isWatched(norm.id, norm.media_type)) markAsWatched(norm);
            return;
          }
          account.continueWatching = account.continueWatching.filter(i => !(i.id === norm.id && i.media_type === norm.media_type));
          account.continueWatching.unshift({
            ...norm,
            progress: Math.min(pct, 91),
            season: series ? update.season : undefined,
            episode: series ? update.episode : undefined,
            seconds: update.seconds,
            episodeLabel: series ? `S${update.season} • Ép.${update.episode}` : '',
            updatedAt: Date.now()
          });
          saveAccount();
        },
        reset() { lastSavedPct = -1; }
      };

      // Télécommande : « Retour » ramène d'abord à l'accueil (voir lib/tv.ts).
      if (typeof window.__mfSetAppBack === 'function') {
        window.__mfSetAppBack(() => {
          if (detailModal.classList.contains('is-watching')) { exitWatchMode(); return true; }
          if (currentView !== 'home') { switchView('home'); return true; }
          return false;
        });
      }

      async function boot() {
        if (IS_TV) finishIntroImmediate();
        else playIntro();

        setupCarouselsAndObservers();
        initEvents();
        syncAccountUI();

        try {
          await Promise.all([loadHero(), loadHomeRows(), loadStudioLogos()]);
        } catch (err) {
          console.error(err);
          showToast('Erreur de connexion à TMDB — vérifiez votre accès réseau.');
        }
      }

      boot();
    })();
  