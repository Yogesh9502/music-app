import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

export interface Track {
  id: string;
  sourceId: string;
  title: string;
  artist: string;
  album?: string;
  duration: number;
  thumbnail?: string;
  downloadedAt: number;
  /** Optional fields preserve compatibility with tracks saved by earlier releases. */
  isFavorite?: boolean;
  playCount?: number;
  lastPlayedAt?: number;
}

export type StoredDownloadStatus = 'pending' | 'downloading' | 'paused' | 'done' | 'error';

export interface StoredDownload {
  id: string;
  sourceId: string;
  title: string;
  artist: string;
  thumbnail?: string | null;
  duration: number;
  status: StoredDownloadStatus;
  progress: number;
  bytesDownloaded: number;
  totalBytes: number;
  error?: string;
  trackId?: string;
  updatedAt: number;
}

export interface SavedPlaylistTrackStatus {
  state: 'queued' | 'done' | 'error';
  matched?: string;
  sourceId?: string;
  message?: string;
}

/** Spotify-imported playlist record. Kept separate from user-created playlists. */
export interface SavedPlaylist {
  id: string;
  url: string;
  name: string;
  tracks: Array<{ title: string; artist: string }>;
  statuses: Record<string, SavedPlaylistTrackStatus>;
  savedAt: number;
}

export interface CustomPlaylist {
  id: string;
  name: string;
  trackIds: string[];
  createdAt: number;
  updatedAt: number;
}

interface MusicDB extends DBSchema {
  tracks: {
    key: string;
    value: Track;
    indexes: { 'by-artist': string; 'by-title': string; 'by-source-id': string };
  };
  downloads: {
    key: string;
    value: StoredDownload;
    indexes: { 'by-updated-at': number };
  };
  playlists: {
    key: string;
    value: SavedPlaylist;
    indexes: { 'by-saved-at': number };
  };
  customPlaylists: {
    key: string;
    value: CustomPlaylist;
    indexes: { 'by-updated-at': number };
  };
}

let dbPromise: Promise<IDBPDatabase<MusicDB>> | null = null;

export function getDB() {
  if (!dbPromise) {
    dbPromise = openDB<MusicDB>('offline-music', 3, {
      upgrade(db, oldVersion, _newVersion, transaction) {
        if (oldVersion < 1) {
          const tracks = db.createObjectStore('tracks', { keyPath: 'id' });
          tracks.createIndex('by-artist', 'artist');
          tracks.createIndex('by-title', 'title');
        }
        if (oldVersion < 2) {
          transaction.objectStore('tracks').createIndex('by-source-id', 'sourceId');
          const downloads = db.createObjectStore('downloads', { keyPath: 'id' });
          downloads.createIndex('by-updated-at', 'updatedAt');
          const playlists = db.createObjectStore('playlists', { keyPath: 'id' });
          playlists.createIndex('by-saved-at', 'savedAt');
        }
        if (oldVersion < 3) {
          const customPlaylists = db.createObjectStore('customPlaylists', { keyPath: 'id' });
          customPlaylists.createIndex('by-updated-at', 'updatedAt');
        }
      },
    });
  }
  return dbPromise;
}

function notifyLibraryUpdated() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('offline-music-library-updated'));
}

export async function addTrack(track: Track) {
  const db = await getDB();
  await db.put('tracks', track);
  notifyLibraryUpdated();
}

export async function getAllTracks(): Promise<Track[]> {
  const db = await getDB();
  return db.getAll('tracks');
}

export async function getTrackBySourceId(sourceId: string): Promise<Track | undefined> {
  const db = await getDB();
  return db.getFromIndex('tracks', 'by-source-id', sourceId);
}

export async function markTrackPlayed(id: string) {
  const db = await getDB();
  const track = await db.get('tracks', id);
  if (!track) return;
  await db.put('tracks', {
    ...track,
    playCount: (track.playCount ?? 0) + 1,
    lastPlayedAt: Date.now(),
  });
  notifyLibraryUpdated();
}

export async function deleteTrack(id: string) {
  const db = await getDB();
  const tx = db.transaction(['tracks', 'customPlaylists'], 'readwrite');
  await tx.objectStore('tracks').delete(id);
  const playlists = await tx.objectStore('customPlaylists').getAll();
  for (const playlist of playlists) {
    if (!playlist.trackIds.includes(id)) continue;
    await tx.objectStore('customPlaylists').put({
      ...playlist,
      trackIds: playlist.trackIds.filter(trackId => trackId !== id),
      updatedAt: Date.now(),
    });
  }
  await tx.done;
  notifyLibraryUpdated();
}

export async function saveDownload(download: StoredDownload) {
  const db = await getDB();
  await db.put('downloads', download);
}

export async function getAllDownloads(): Promise<StoredDownload[]> {
  const db = await getDB();
  return db.getAll('downloads');
}

export async function deleteDownload(id: string) {
  const db = await getDB();
  await db.delete('downloads', id);
}

export async function savePlaylist(playlist: SavedPlaylist) {
  const db = await getDB();
  await db.put('playlists', playlist);
}

export async function getAllPlaylists(): Promise<SavedPlaylist[]> {
  const db = await getDB();
  return (await db.getAll('playlists')).sort((a, b) => b.savedAt - a.savedAt);
}

export async function deletePlaylist(id: string) {
  const db = await getDB();
  await db.delete('playlists', id);
}

export async function saveCustomPlaylist(playlist: CustomPlaylist) {
  const db = await getDB();
  await db.put('customPlaylists', playlist);
  notifyLibraryUpdated();
}

export async function getAllCustomPlaylists(): Promise<CustomPlaylist[]> {
  const db = await getDB();
  return (await db.getAll('customPlaylists')).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteCustomPlaylist(id: string) {
  const db = await getDB();
  await db.delete('customPlaylists', id);
  notifyLibraryUpdated();
}

export async function addTracksToCustomPlaylist(playlistId: string, trackIds: string[]) {
  const db = await getDB();
  const playlist = await db.get('customPlaylists', playlistId);
  if (!playlist) throw new Error('This playlist no longer exists.');
  const available = new Set((await db.getAll('tracks')).map(track => track.id));
  const merged = [...playlist.trackIds];
  for (const id of trackIds) {
    if (available.has(id) && !merged.includes(id)) merged.push(id);
  }
  await db.put('customPlaylists', { ...playlist, trackIds: merged, updatedAt: Date.now() });
  notifyLibraryUpdated();
}

export async function removeTrackFromCustomPlaylist(playlistId: string, trackId: string) {
  const db = await getDB();
  const playlist = await db.get('customPlaylists', playlistId);
  if (!playlist) return;
  await db.put('customPlaylists', {
    ...playlist,
    trackIds: playlist.trackIds.filter(id => id !== trackId),
    updatedAt: Date.now(),
  });
  notifyLibraryUpdated();
}
