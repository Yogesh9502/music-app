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

export interface SavedPlaylist {
  id: string;
  url: string;
  name: string;
  tracks: Array<{ title: string; artist: string }>;
  statuses: Record<string, SavedPlaylistTrackStatus>;
  savedAt: number;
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
}

let dbPromise: Promise<IDBPDatabase<MusicDB>> | null = null;

export function getDB() {
  if (!dbPromise) {
    dbPromise = openDB<MusicDB>('offline-music', 2, {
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
      },
    });
  }
  return dbPromise;
}

export async function addTrack(track: Track) {
  const db = await getDB();
  await db.put('tracks', track);
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('offline-music-library-updated'));
}

export async function getAllTracks(): Promise<Track[]> {
  const db = await getDB();
  return db.getAll('tracks');
}

export async function getTrackBySourceId(sourceId: string): Promise<Track | undefined> {
  const db = await getDB();
  return db.getFromIndex('tracks', 'by-source-id', sourceId);
}

export async function deleteTrack(id: string) {
  const db = await getDB();
  await db.delete('tracks', id);
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('offline-music-library-updated'));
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
