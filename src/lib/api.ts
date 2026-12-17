const BASE = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:3456').replace(/\/$/, '');

export interface SearchResult {
  id: string;
  title: string;
  artist: string;
  duration: number;
  thumbnail?: string | null;
}

export interface SearchState {
  query: string;
  results: SearchResult[];
  loading: boolean;
  error: string | null;
}

function errorMessage(value: unknown, fallback: string): string {
  return value instanceof Error ? value.message : fallback;
}

async function detectAudioMime(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return 'audio/webm';
  }
  if (bytes.length >= 8 && String.fromCharCode(...bytes.slice(4, 8)) === 'ftyp') {
    return 'audio/mp4';
  }
  if (bytes.length >= 4 && String.fromCharCode(...bytes.slice(0, 4)) === 'OggS') {
    return 'audio/ogg';
  }
  if (bytes.length >= 3 && String.fromCharCode(...bytes.slice(0, 3)) === 'ID3') {
    return 'audio/mpeg';
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) {
    return 'audio/mpeg';
  }
  return 'application/octet-stream';
}

export async function searchSongs(query: string): Promise<SearchResult[]> {
  const response = await fetch(`${BASE}/api/search?q=${encodeURIComponent(query)}`, {
    signal: AbortSignal.timeout(65_000),
  });

  if (!response.ok) {
    const data = await response.json().catch(() => null) as { error?: string } | null;
    throw new Error(data?.error || `Search failed (HTTP ${response.status}).`);
  }

  const data: unknown = await response.json();
  if (!Array.isArray(data)) throw new Error('The music server returned an invalid search response.');
  return data as SearchResult[];
}

export async function downloadSong(
  videoId: string,
  onProgress?: (loaded: number) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
    throw new Error('Invalid YouTube video ID.');
  }

  const response = await fetch(`${BASE}/api/download/${encodeURIComponent(videoId)}`, { signal });
  if (!response.ok) {
    const data = await response.json().catch(() => null) as { error?: string } | null;
    throw new Error(data?.error || `Download failed (HTTP ${response.status}).`);
  }

  if (!onProgress || !response.body) {
    const blob = await response.blob();
    if (blob.size < 10_000) throw new Error('Downloaded audio is empty or incomplete.');
    return new Blob([blob], { type: await detectAudioMime(blob) });
  }

  const reader = response.body.getReader();
  const chunks: BlobPart[] = [];
  let loaded = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        loaded += value.byteLength;
        onProgress(loaded);
      }
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  }

  const rawBlob = new Blob(chunks);
  if (rawBlob.size < 10_000) throw new Error('Downloaded audio is empty or incomplete.');
  return new Blob([rawBlob], { type: await detectAudioMime(rawBlob) });
}

export async function checkServer(): Promise<boolean> {
  try {
    const response = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(2000) });
    return response.ok;
  } catch {
    return false;
  }
}

export function getErrorMessage(error: unknown, fallback = 'Something went wrong.'): string {
  return errorMessage(error, fallback);
}
