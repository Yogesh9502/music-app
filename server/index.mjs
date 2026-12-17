import express from 'express';
import cors from 'cors';
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const app = express();
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 3456);
const YT_DLP = process.env.YT_DLP_PATH || 'yt-dlp';
const YT_CLIENT = 'youtube:player_client=default,-tv_simply';
const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url));
const COOKIES_FILE = path.join(SERVER_DIR, 'cookies.txt');
const ALLOWED_ORIGINS = new Set(
  (process.env.APP_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173')
    .split(',')
    .map(value => value.trim())
    .filter(Boolean),
);

app.disable('x-powered-by');
app.use(cors({
  origin(origin, callback) {
    // Requests from curl / local command-line tools do not send an Origin header.
    if (!origin || ALLOWED_ORIGINS.has(origin)) return callback(null, true);
    return callback(new Error('Origin not allowed by local music server'));
  },
  methods: ['GET', 'POST'],
  allowedHeaders: ['Content-Type'],
}));
app.use(express.json({ limit: '32kb' }));

function cookieArgs() {
  return existsSync(COOKIES_FILE) ? ['--cookies', COOKIES_FILE] : [];
}

function cleanError(value, fallback = 'The request failed.') {
  const message = String(value || '').trim();
  return message ? message.slice(0, 1200) : fallback;
}

app.get('/api/health', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, service: 'music-server' });
});

app.get('/api/search', (req, res) => {
  const query = String(req.query.q ?? '').trim();
  if (!query) return res.status(400).json({ error: 'Enter a song name or artist.' });
  if (query.length > 200) return res.status(400).json({ error: 'Search query is too long (maximum 200 characters).' });

  const args = [
    `ytsearch10:${query}`,
    '--flat-playlist',
    '--dump-json',
    '--no-warnings',
    '--no-playlist',
    '--extractor-args', YT_CLIENT,
    ...cookieArgs(),
  ];

  execFile(YT_DLP, args, { maxBuffer: 50 * 1024 * 1024, timeout: 60_000, windowsHide: true }, (error, stdout, stderr) => {
    if (error) {
      const detail = stderr?.split('\n').map(line => line.trim()).filter(Boolean).slice(-3).join(' | ');
      return res.status(502).json({ error: cleanError(detail || error.message, 'YouTube search failed. Check yt-dlp and your internet connection.') });
    }

    const results = String(stdout)
      .split(/\r?\n/)
      .filter(Boolean)
      .map(line => {
        try { return JSON.parse(line); } catch { return null; }
      })
      .filter(Boolean)
      .filter(item => typeof item.id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(item.id))
      .map(item => ({
        id: item.id,
        title: String(item.title || 'Untitled'),
        artist: String(item.channel || item.uploader || item.artist || 'Unknown'),
        duration: Number.isFinite(Number(item.duration)) ? Number(item.duration) : 0,
        thumbnail: Array.isArray(item.thumbnails) && item.thumbnails.length
          ? item.thumbnails[item.thumbnails.length - 1]?.url ?? null
          : item.thumbnail ?? null,
      }));

    res.set('Cache-Control', 'no-store');
    return res.json(results);
  });
});

app.get('/api/download/:id', (req, res) => {
  const { id } = req.params;
  if (!/^[A-Za-z0-9_-]{11}$/.test(id)) {
    return res.status(400).json({ error: 'Invalid YouTube video ID.' });
  }

  let started = false;
  let aborted = false;
  let bytes = 0;
  let stderr = '';

  const args = [
    '--format', 'bestaudio[ext=webm]/bestaudio/best',
    '--output', '-',
    '--no-warnings',
    '--no-playlist',
    '--no-part',
    '--extractor-args', YT_CLIENT,
    ...cookieArgs(),
    `https://www.youtube.com/watch?v=${id}`,
  ];

  const proc = spawn(YT_DLP, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });

  function fail(message) {
    if (aborted || res.destroyed) return;
    const errorMessage = cleanError(message, 'YouTube could not provide this audio.');
    if (!started && !res.headersSent) {
      res.status(502).json({ error: errorMessage });
    } else {
      res.destroy(new Error(errorMessage));
    }
  }

  proc.stderr.on('data', chunk => {
    stderr += chunk.toString();
    if (stderr.length > 10_000) stderr = stderr.slice(-10_000);
  });

  proc.stdout.on('data', chunk => {
    if (!started) {
      started = true;
      res.status(200);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${id}.webm"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
    }

    bytes += chunk.length;
    if (!res.write(chunk)) proc.stdout.pause();
  });

  proc.stdout.on('error', error => fail(error.message));
  res.on('drain', () => proc.stdout.resume());
  proc.on('error', error => fail(`Could not start yt-dlp: ${error.message}`));

  proc.on('close', code => {
    if (aborted || res.destroyed) return;
    if (code !== 0 || bytes === 0) {
      const detail = stderr.split('\n').map(line => line.trim()).filter(Boolean).slice(-3).join(' | ');
      return fail(detail || `yt-dlp exited with code ${code ?? 'unknown'} without audio data.`);
    }
    return res.end();
  });

  res.on('close', () => {
    if (!res.writableEnded) {
      aborted = true;
      proc.kill();
    }
  });
});

app.post('/api/spotify/resolve', async (req, res) => {
  const url = String(req.body?.url ?? '').trim();
  if (!url) return res.status(400).json({ error: 'Paste a Spotify playlist URL.' });

  let playlistId;
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== 'open.spotify.com' || !['http:', 'https:'].includes(parsed.protocol)) {
      return res.status(400).json({ error: 'Use a playlist link from open.spotify.com.' });
    }
    const match = parsed.pathname.match(/^\/playlist\/([A-Za-z0-9]+)\/?$/);
    playlistId = match?.[1];
  } catch {
    return res.status(400).json({ error: 'That Spotify playlist URL is not valid.' });
  }

  if (!playlistId) return res.status(400).json({ error: 'The URL does not contain a Spotify playlist ID.' });

  try {
    const embedUrl = `https://open.spotify.com/embed/playlist/${playlistId}`;
    const response = await fetch(embedUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      return res.status(502).json({ error: `Spotify returned HTTP ${response.status}.` });
    }

    const html = await response.text();
    const jsonMatch = html.match(/<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
    if (!jsonMatch) {
      return res.status(502).json({ error: 'Spotify did not provide playlist data. The playlist may be private or Spotify may have changed its page format.' });
    }

    const data = JSON.parse(jsonMatch[1]);
    const tracks = findTrackList(data) ?? [];
    if (tracks.length === 0) {
      return res.status(404).json({ error: 'No tracks were found. Check that the playlist is public and contains tracks.' });
    }
    return res.json({ tracks });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown Spotify error.';
    return res.status(502).json({ error: cleanError(message, 'Could not load the Spotify playlist.') });
  }
});

function findTrackList(node) {
  if (!node || typeof node !== 'object') return null;

  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findTrackList(item);
      if (found) return found;
    }
    return null;
  }

  if (Array.isArray(node.trackList)) {
    const tracks = node.trackList
      .map(track => ({
        title: String(track?.title ?? '').trim(),
        artist: String(track?.subtitle ?? '').trim(),
      }))
      .filter(track => track.title);
    if (tracks.length) return tracks;
  }

  for (const value of Object.values(node)) {
    const found = findTrackList(value);
    if (found) return found;
  }
  return null;
}

app.use((error, _req, res, _next) => {
  const status = error?.type === 'entity.too.large' ? 413 : 500;
  res.status(status).json({ error: cleanError(error?.message, 'Local music server error.') });
});

app.listen(PORT, HOST, () => {
  console.log(`Music server running at http://${HOST}:${PORT}`);
  if (existsSync(COOKIES_FILE)) {
    console.log('YouTube cookies file detected (kept local; do not share it).');
  } else {
    console.log('No cookies.txt found; yt-dlp will try without an authenticated session.');
  }
});
