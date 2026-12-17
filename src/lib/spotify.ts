const BASE = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:3456').replace(/\/$/, '');

export interface PlaylistTrack {
  title: string;
  artist: string;
}

export async function resolveSpotifyPlaylist(url: string): Promise<PlaylistTrack[]> {
  const response = await fetch(`${BASE}/api/spotify/resolve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
    signal: AbortSignal.timeout(25_000),
  });

  const data = await response.json().catch(() => null) as {
    error?: string;
    tracks?: PlaylistTrack[];
  } | null;

  if (!response.ok) {
    throw new Error(data?.error || `Spotify playlist request failed (HTTP ${response.status}).`);
  }
  if (!Array.isArray(data?.tracks)) {
    throw new Error('Spotify returned an invalid playlist response.');
  }
  return data.tracks;
}
