# OfflineWave — Redesign & Upgrade Log

All changes were implemented with zero breaking changes to existing IndexedDB storage, Spotify playlist import, download queue, or File System Access folder sync logic.

## What Was Changed

### 1. Next-Gen Spatial Obsidian Design System (`src/theme.css`)
- Introduced a unified OLED-friendly dark obsidian palette (`#06070b`) with translucent glassmorphism surfaces (`backdrop-filter: blur(22px–30px) saturate(140%–165%)`), subtle specular inner borders, and smooth cubic-bezier transitions.
- Replaced generic font fallbacks with **Plus Jakarta Sans** (UI/body), **Space Grotesk** (display headings, brand, stats), and **JetBrains Mono** (timestamps, folder tree, badges) — with clean offline system fallbacks.
- Upgraded tiny `9px–11px` micro-text across Library, Settings, Spotify, and Downloads to comfortable, legible sizes (`12px–14px` body, bold `clamp(30px, 4.4vw, 46px)` display headings).
- Styled the navigation as a **floating segmented pill bar** on desktop and a **native-style bottom dock** on mobile (`<= 700px`), with a live pulsing green dot for the local server indicator.
- Unified button, input, focus-ring, card, track row, scrollbar, and Spotify accent styling across all 5 tabs.

### 2. Dynamic Album-Art Ambient Backdrop & Live Equalizer (`src/App.tsx`, `src/components/PlayerBar.tsx`)
- Wired the existing `extractColor()` utility in `PlayerBar` to broadcast the active track's cover color to `App`.
- Added a subtle animated **ambient mesh backdrop** (`.ambient-backdrop`, `.ambient-orb`, `.ambient-grid`) that smoothly shifts its glow to match whatever song is currently playing.
- Added animated **live CSS equalizer bars** (`.eq-bars`) inside the PlayerBar and the page header orbit while audio is playing.
- Added global **keyboard shortcuts** (safe — ignored when typing inside inputs/textareas/selects):
  - `Space` — Play / Pause
  - `M` — Mute / Unmute
- Upgraded the PlayerBar into a sleek floating glass dock with dynamic cover-color border glow and a glowing scrubber thumb.

### 3. Unified Vector Iconography (`src/components/AppIcon.tsx`, `LibraryPage.tsx`, `SpotifyImport.tsx`, `PlayerBar.tsx`)
- Added `arrowUpRight`, `trash`, and `edit` Lucide icons to `AppIcon`.
- Replaced raw Unicode glyphs (`♫`, `⌕`, `＋`, `▶`, `✕`, `↓`, `↻`, `◷`, `↗`) across Library, Spotify Import, and Queue with crisp, consistent Lucide icons.

### 4. Library Overview Bento Stats (`src/components/LibraryPage.tsx`)
- Added a sleek 4-card stats strip at the top of the Library tab showing **Offline Tracks**, **Playlists**, **Favorites**, and **Total Plays** at a glance (responsive 4-col desktop / 2-col mobile).

### 5. Clean Reset & PWA Branding (`src/index.css`, `src/main.tsx`, `index.html`, `vite.config.ts`)
- Removed conflicting leftover Vite starter CSS from `src/index.css` (e.g., `#root { width: 1126px; text-align: center }` and light-mode defaults).
- Updated app title, description, PWA manifest name, and browser `theme-color` to **OfflineWave** (`#06070b`) with `viewport-fit=cover` and iOS standalone web app meta tags.

## Verification
- `npm.cmd run build` (`tsc -b && vite build`) — **passed** with zero errors and generated the updated PWA service worker (`dist/sw.js`).
- Checked `server/index.mjs` security hygiene: already binds to `127.0.0.1`, enforces strict CORS allowlist, disables `x-powered-by`, limits JSON body size to `32kb`, validates YouTube IDs with regex, and uses `execFile`/`spawn` without a shell.

## Smart Suggestions for Next Steps
1. **Clean up backup/temp files** — Remove old unused files in the root (`test.webm`, `npm`, `*.backup`, `*.milestone7-backup`, `milestone7/`) once you're sure you don't need them, to keep the repo tidy and secure.
2. **Real Audio Visualizer (Web Audio API)** — Upgrade the CSS equalizer bars to a real-time frequency visualizer reacting to the actual audio output inside the player or a fullscreen "Now Playing" view.
3. **Fullscreen Now Playing Mode** — Add a tap-to-expand immersive mobile/desktop view with large album art, blur backdrop, synced lyrics (optional local `.lrc`), and big touch controls.
4. **Media Session API** — Integrate `navigator.mediaSession` so lock-screen controls, headphone buttons, and Windows/Android media popups show track title, artist, artwork, and play/pause/skip controls.
5. **Library Backup Export / Import** — Add a one-click JSON metadata + playlists backup/restore in Settings so your playlists and favorites survive clearing browser data.
6. **Cache Google Fonts for Offline Use** — Add a Workbox runtime cache rule in `vite.config.ts` for Google Fonts so `Plus Jakarta Sans` and `Space Grotesk` stay cached even when completely offline.
7. **Bundle Cleanup** — Consolidate the layered CSS files (`styles.css`, `library.css`, `library-milestone-6.css`, `settings-milestone-7.css`, `theme.css`) into a single modular stylesheet later to shrink CSS size and remove dead rules.
