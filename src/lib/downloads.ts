import { useSyncExternalStore } from 'react';
import { downloadSong, type SearchResult, getErrorMessage } from './api';
import {
  addTrack,
  deleteDownload,
  getAllDownloads,
  getTrackBySourceId,
  saveDownload,
  type StoredDownload,
  type Track,
} from './db';
import { deleteAudio, saveAudio } from './storage';
import { mirrorLibraryTrack } from './folderStorage';

export type DownloadStatus = 'pending' | 'downloading' | 'paused' | 'done' | 'error';

export interface DownloadItem {
  id: string;
  sourceId: string;
  title: string;
  artist: string;
  thumbnail?: string | null;
  duration: number;
  status: DownloadStatus;
  progress: number;
  bytesDownloaded: number;
  totalBytes: number;
  error?: string;
  trackId?: string;
}

let items: DownloadItem[] = [];
const listeners = new Set<() => void>();
const controllers = new Map<string, AbortController>();
const enqueueInProgress = new Set<string>();
let nextId = 1;
let processing = false;
let initialized = false;
let initialization: Promise<void> | null = null;

function emit() {
  listeners.forEach(listener => listener());
}

function subscribe(callback: () => void) {
  listeners.add(callback);
  return () => { listeners.delete(callback); };
}

function getSnapshot() {
  return items;
}

function toStored(item: DownloadItem): StoredDownload {
  return { ...item, updatedAt: Date.now() };
}

function persist(item: DownloadItem) {
  void saveDownload(toStored(item)).catch(error => {
    console.error('Could not save download history:', error);
  });
}

export function initializeDownloads(): Promise<void> {
  if (initialization) return initialization;
  initialization = (async () => {
    try {
      const saved = await getAllDownloads();
      items = saved.map(record => ({
        ...record,
        // A browser refresh interrupts a live request. Put it back in the queue.
        status: record.status === 'downloading' ? 'pending' : record.status,
        progress: record.status === 'downloading' ? 0 : record.progress,
        bytesDownloaded: record.status === 'downloading' ? 0 : record.bytesDownloaded,
      }));
      for (const item of items) {
        if (item.status === 'pending' && item.progress === 0 && item.bytesDownloaded === 0) persist(item);
      }
      const largestId = items.reduce((largest, item) => {
        const parsed = Number(item.id.replace(/^dl-/, ''));
        return Number.isFinite(parsed) ? Math.max(largest, parsed) : largest;
      }, 0);
      nextId = largestId + 1;
      initialized = true;
      emit();
      void runQueue();
    } catch (error) {
      initialization = null;
      throw error;
    }
  })();
  return initialization;
}

export function useDownloads(): DownloadItem[] {
  return useSyncExternalStore(subscribe, getSnapshot);
}

function update(id: string, patch: Partial<DownloadItem>) {
  let updated: DownloadItem | undefined;
  items = items.map(item => {
    if (item.id !== id) return item;
    updated = { ...item, ...patch };
    return updated;
  });
  if (updated) persist(updated);
  emit();
}

export async function enqueueDownload(result: SearchResult): Promise<void> {
  await initializeDownloads();
  const existing = items.find(item => item.sourceId === result.id);
  if (existing) {
    if (existing.status === 'error') retryDownload(existing.id);
    else if (existing.status === 'paused') resumeDownload(existing.id);
    return;
  }
  if (enqueueInProgress.has(result.id)) return;
  enqueueInProgress.add(result.id);
  try {
    const savedTrack = await getTrackBySourceId(result.id);
    if (savedTrack) return;
    const duplicate = items.find(item => item.sourceId === result.id);
    if (duplicate) return;
    const item: DownloadItem = {
      id: `dl-${nextId++}`,
      sourceId: result.id,
      title: result.title,
      artist: result.artist,
      thumbnail: result.thumbnail ?? undefined,
      duration: result.duration,
      status: 'pending',
      progress: 0,
      bytesDownloaded: 0,
      totalBytes: 0,
    };
    items = [...items, item];
    persist(item);
    emit();
    void runQueue();
  } finally {
    enqueueInProgress.delete(result.id);
  }
}

export function removeDownload(id: string) {
  controllers.get(id)?.abort();
  controllers.delete(id);
  items = items.filter(item => item.id !== id);
  void deleteDownload(id).catch(error => console.error('Could not remove download record:', error));
  emit();
}

export function clearFinished() {
  const removed = items.filter(item => item.status === 'done' || item.status === 'error');
  items = items.filter(item => item.status !== 'done' && item.status !== 'error');
  removed.forEach(item => void deleteDownload(item.id));
  emit();
}

export function retryDownload(id: string) {
  const item = items.find(download => download.id === id);
  if (!item || item.status === 'downloading' || item.status === 'pending') return;
  update(id, { status: 'pending', progress: 0, bytesDownloaded: 0, totalBytes: 0, error: undefined });
  void runQueue();
}

export function pauseDownload(id: string) {
  const item = items.find(download => download.id === id);
  if (!item || (item.status !== 'downloading' && item.status !== 'pending')) return;
  update(id, { status: 'paused' });
  controllers.get(id)?.abort();
}

export function resumeDownload(id: string) {
  const item = items.find(download => download.id === id);
  if (!item || item.status !== 'paused') return;
  update(id, { status: 'pending', progress: 0, bytesDownloaded: 0, totalBytes: 0, error: undefined });
  void runQueue();
}

async function runQueue() {
  if (processing || !initialized) return;
  processing = true;
  try {
    while (true) {
      const next = items.find(item => item.status === 'pending');
      if (!next) break;
      await processOne(next.id);
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  } finally {
    processing = false;
    if (items.some(item => item.status === 'pending')) void runQueue();
  }
}

async function processOne(id: string) {
  const item = items.find(download => download.id === id);
  if (!item) return;

  update(id, { status: 'downloading', progress: 0, bytesDownloaded: 0, totalBytes: 0, error: undefined });
  const controller = new AbortController();
  controllers.set(id, controller);
  const estimatedTotal = Math.max(1, Math.round(item.duration * 16_000));
  let lastPercentage = -1;
  let lastError = 'Download failed.';

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const blob = await downloadSong(item.sourceId, loaded => {
        const current = items.find(download => download.id === id);
        if (!current || current.status !== 'downloading') return;
        const percentage = Math.min(99, Math.round((loaded / estimatedTotal) * 100));
        if (percentage !== lastPercentage) {
          lastPercentage = percentage;
          update(id, { bytesDownloaded: loaded, totalBytes: estimatedTotal, progress: percentage });
        }
      }, controller.signal);

      const afterDownload = items.find(download => download.id === id);
      if (!afterDownload || afterDownload.status !== 'downloading') {
        controllers.delete(id);
        return;
      }
      const trackId = crypto.randomUUID();
      await saveAudio(trackId, blob);
      const beforeLibrarySave = items.find(download => download.id === id);
      if (!beforeLibrarySave || beforeLibrarySave.status !== 'downloading') {
        await deleteAudio(trackId).catch(() => undefined);
        controllers.delete(id);
        return;
      }
      const track: Track = {
        id: trackId,
        sourceId: item.sourceId,
        title: item.title,
        artist: item.artist,
        duration: item.duration,
        thumbnail: item.thumbnail ?? undefined,
        downloadedAt: Date.now(),
      };

      try {
        await addTrack(track);
        void mirrorLibraryTrack(track, blob).catch(error => {
          window.dispatchEvent(new CustomEvent('offline-wave-folder-sync-error', {
            detail: error instanceof Error ? error.message : 'A downloaded song could not be copied to the selected folder.',
          }));
        });
      } catch (error) {
        await deleteAudio(trackId).catch(() => undefined);
        throw error;
      }

      update(id, {
        status: 'done', progress: 100, bytesDownloaded: blob.size, totalBytes: blob.size, trackId,
      });
      controllers.delete(id);
      return;
    } catch (error) {
      const current = items.find(download => download.id === id);
      if (!current || current.status === 'paused' || controller.signal.aborted) {
        controllers.delete(id);
        return;
      }
      lastError = getErrorMessage(error, 'Download failed.');
      lastPercentage = -1;
      if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 900));
    }
  }

  update(id, { status: 'error', error: lastError });
  controllers.delete(id);
}
