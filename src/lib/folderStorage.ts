import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { CustomPlaylist, Track } from './db';

type FolderPermissionDescriptor = {
  mode: 'readwrite';
};

interface PermissionAwareDirectoryHandle extends FileSystemDirectoryHandle {
  queryPermission(
    descriptor: FolderPermissionDescriptor,
  ): Promise<PermissionState>;

  requestPermission(
    descriptor: FolderPermissionDescriptor,
  ): Promise<PermissionState>;
}

interface DirectoryPickerWindow extends Window {
  showDirectoryPicker(options: {
    mode: 'readwrite';
  }): Promise<PermissionAwareDirectoryHandle>;
}

interface PlaylistFolderRecord {
  id: string;
  folderName: string;
  fileNames: string[];
}

interface LibraryFileRecord {
  id: string;
  fileName: string;
}

interface FolderDB extends DBSchema {
  settings: { key: string; value: FileSystemDirectoryHandle };
  libraryFiles: { key: string; value: LibraryFileRecord };
  playlistFolders: { key: string; value: PlaylistFolderRecord };
}

export interface FolderStatus {
  supported: boolean;
  selected: boolean;
  directoryName: string | null;
  permission: PermissionState | 'unsupported' | 'unselected';
}

let folderDbPromise: Promise<IDBPDatabase<FolderDB>> | null = null;

function getFolderDB() {
  if (!folderDbPromise) {
    folderDbPromise = openDB<FolderDB>('offline-wave-folder-settings', 1, {
      upgrade(db) {
        db.createObjectStore('settings');
        db.createObjectStore('libraryFiles', { keyPath: 'id' });
        db.createObjectStore('playlistFolders', { keyPath: 'id' });
      },
    });
  }
  return folderDbPromise;
}

function supportsDirectoryPicker() {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

async function getSelectedHandle() {
  const db = await getFolderDB();
  return db.get('settings', 'selected-directory');
}

async function getPermittedHandle() {
  const handle = await getSelectedHandle();
  if (!handle) return null;
  const permissionHandle = handle as PermissionAwareDirectoryHandle;
  const permission = await permissionHandle.queryPermission({
    mode: 'readwrite',
  });
  if (permission !== 'granted') {
    throw new Error('The selected music folder needs permission. Use Reconnect folder in Settings.');
  }
  return handle;
}

async function getMusicRoot(handle: FileSystemDirectoryHandle) {
  return handle.getDirectoryHandle('OfflineWave', { create: true });
}

function safeName(value: string) {
  const cleaned = Array.from(value.normalize('NFKC'), character => {
    const code = character.charCodeAt(0);
    const invalidCharacters = '\\/:*?"<>|';

    return invalidCharacters.includes(character) || code <= 31
      ? '_'
      : character;
  })
    .join('')
    .replace(/[. ]+$/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 90);
  return cleaned || 'Untitled';
}


async function extensionFor(blob: Blob): Promise<string> {
  const mime = blob.type.toLowerCase().split(';')[0].trim();

  const extensions: Record<string, string> = {
    'audio/mpeg': 'mp3',
    'audio/mp3': 'mp3',
    'audio/mp4': 'm4a',
    'audio/x-m4a': 'm4a',
    'audio/aac': 'aac',
    'audio/ogg': 'ogg',
    'audio/opus': 'opus',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/webm': 'webm',
    'audio/flac': 'flac',
    'audio/x-flac': 'flac',
  };

  // Prefer a known MIME type.
  if (extensions[mime]) return extensions[mime];

  // OPFS files ending in .audio can lose their original MIME type.
  // Inspect their actual content instead.
  const bytes = new Uint8Array(
    await blob.slice(0, 65_536).arrayBuffer(),
  );

  const ascii = (start: number, length: number) =>
    String.fromCharCode(...bytes.slice(start, start + length));

  // WebM / Matroska container signature.
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  ) {
    return 'webm';
  }

  // MP4 / M4A container signature.
  if (bytes.length >= 8 && ascii(4, 4) === 'ftyp') {
    return 'm4a';
  }

  // OGG / Opus container signature.
  if (bytes.length >= 4 && ascii(0, 4) === 'OggS') {
    const hasOpusHead = new TextDecoder('ascii')
      .decode(bytes)
      .includes('OpusHead');

    return hasOpusHead ? 'opus' : 'ogg';
  }

  // MP3 with ID3 metadata.
  if (bytes.length >= 3 && ascii(0, 3) === 'ID3') {
    return 'mp3';
  }

  // MP3 frame sync.
  if (
    bytes.length >= 2 &&
    bytes[0] === 0xff &&
    (bytes[1] & 0xe0) === 0xe0
  ) {
    return 'mp3';
  }

  // FLAC.
  if (bytes.length >= 4 && ascii(0, 4) === 'fLaC') {
    return 'flac';
  }

  // WAV.
  if (
    bytes.length >= 12 &&
    ascii(0, 4) === 'RIFF' &&
    ascii(8, 4) === 'WAVE'
  ) {
    return 'wav';
  }

  // AAC ADTS.
  if (
    bytes.length >= 2 &&
    bytes[0] === 0xff &&
    (bytes[1] & 0xf6) === 0xf0
  ) {
    return 'aac';
  }

  return 'audio';
}

async function trackFileName(track: Track, blob: Blob) {
  return `${safeName(track.title)}-${track.id}.${await extensionFor(blob)}`;
}

async function writeFile(directory: FileSystemDirectoryHandle, fileName: string, blob: Blob) {
  const fileHandle = await directory.getFileHandle(fileName, { create: true });
  const writable = await fileHandle.createWritable();
  try {
    await writable.write(blob);
  } finally {
    await writable.close();
  }
}

async function removeKnownFiles(directory: FileSystemDirectoryHandle, fileNames: string[]) {
  for (const fileName of fileNames) {
    try {
      await directory.removeEntry(fileName);
    } catch {
      // A missing exported copy is harmless; never remove untracked user files.
    }
  }
}

export async function getFolderStatus(): Promise<FolderStatus> {
  if (!supportsDirectoryPicker()) {
    return { supported: false, selected: false, directoryName: null, permission: 'unsupported' };
  }
  const handle = await getSelectedHandle();
  if (!handle) {
    return { supported: true, selected: false, directoryName: null, permission: 'unselected' };
  }
  let permission: PermissionState;

  try {
    permission = await (
      handle as PermissionAwareDirectoryHandle
    ).queryPermission({ mode: 'readwrite' });
  } catch {
    return {
      supported: true,
      selected: true,
      directoryName: handle.name,
      permission: 'denied',
    };
  }

  return {
    supported: true,
    selected: true,
    directoryName: handle.name,
    permission,
  };
}

export async function selectMusicFolder(): Promise<FolderStatus> {
  if (!supportsDirectoryPicker()) {
    throw new Error('This browser does not support choosing a device folder. App-managed offline storage will continue to work.');
  }
  const pickerWindow = window as unknown as DirectoryPickerWindow;
  const handle = await pickerWindow.showDirectoryPicker({ mode: 'readwrite' });
  const permission = await (
    handle as PermissionAwareDirectoryHandle
  ).requestPermission({ mode: 'readwrite' });
  if (permission !== 'granted') throw new Error('Folder access was not granted. Your offline library was not changed.');

  const db = await getFolderDB();
  const previous = await db.get('settings', 'selected-directory');
  let sameFolder = false;
  if (previous) {
    try {
      sameFolder = await previous.isSameEntry(handle);
    } catch {
      sameFolder = false;
    }
  }
  if (!sameFolder) {
    const tx = db.transaction(['libraryFiles', 'playlistFolders'], 'readwrite');
    await Promise.all([tx.objectStore('libraryFiles').clear(), tx.objectStore('playlistFolders').clear()]);
    await tx.done;
  }
  await db.put('settings', handle, 'selected-directory');
  const root = await getMusicRoot(handle);
  await root.getDirectoryHandle('Library', { create: true });
  await root.getDirectoryHandle('Playlists', { create: true });
  return getFolderStatus();
}

export async function reconnectMusicFolder(): Promise<FolderStatus> {
  const handle = await getSelectedHandle();
  if (!handle) throw new Error('Choose a music folder first.');
  const permission = await (
    handle as PermissionAwareDirectoryHandle
  ).requestPermission({ mode: 'readwrite' });
  if (permission !== 'granted') throw new Error('Folder permission was not granted.');
  const root = await getMusicRoot(handle);
  await root.getDirectoryHandle('Library', { create: true });
  await root.getDirectoryHandle('Playlists', { create: true });
  return getFolderStatus();
}

export async function disconnectMusicFolder() {
  const db = await getFolderDB();
  await db.delete('settings', 'selected-directory');
  // Existing exported files are deliberately left untouched on the user's device.
}

export async function mirrorLibraryTrack(track: Track, blob: Blob) {
  const handle = await getPermittedHandle();
  if (!handle) return false;
  const root = await getMusicRoot(handle);
  const library = await root.getDirectoryHandle('Library', { create: true });
  const fileName = await trackFileName(track, blob);
  await writeFile(library, fileName, blob);
  const db = await getFolderDB();
  await db.put('libraryFiles', { id: track.id, fileName });
  return true;
}

export async function removeMirroredLibraryTrack(trackId: string) {
  const handle = await getPermittedHandle();
  if (!handle) return;
  const db = await getFolderDB();
  const record = await db.get('libraryFiles', trackId);
  if (!record) return;
  const root = await getMusicRoot(handle);
  const library = await root.getDirectoryHandle('Library', { create: true });
  await removeKnownFiles(library, [record.fileName]);
  await db.delete('libraryFiles', trackId);
}

export async function syncPlaylistFolder(
  playlist: CustomPlaylist,
  tracks: Array<{ track: Track; blob: Blob }>,
) {
  const handle = await getPermittedHandle();
  if (!handle) return false;
  const db = await getFolderDB();
  const root = await getMusicRoot(handle);
  const playlistsRoot = await root.getDirectoryHandle('Playlists', { create: true });
  const previous = await db.get('playlistFolders', playlist.id);
  const folderName = `${safeName(playlist.name)}-${playlist.id.slice(-6)}`;
  const destination = await playlistsRoot.getDirectoryHandle(folderName, { create: true });
  const nextFileNames: string[] = [];

  // Complete every new copy before removing any old, app-managed playlist copies.
  for (const item of tracks) {
    const fileName = await trackFileName(item.track, item.blob);
    await writeFile(destination, fileName, item.blob);
    nextFileNames.push(fileName);
  }

  if (previous) {
    if (previous.folderName === folderName) {
      await removeKnownFiles(destination, previous.fileNames.filter(name => !nextFileNames.includes(name)));
    } else {
      try {
        const oldDirectory = await playlistsRoot.getDirectoryHandle(previous.folderName);
        await removeKnownFiles(oldDirectory, previous.fileNames);
        try {
          await playlistsRoot.removeEntry(previous.folderName);
        } catch {
          // Leave a non-empty folder alone rather than recursively deleting user content.
        }
      } catch {
        // The previous exported folder may already have been moved or removed by the user.
      }
    }
  }

  await db.put('playlistFolders', { id: playlist.id, folderName, fileNames: nextFileNames });
  return true;
}

export async function deletePlaylistFolder(playlistId: string) {
  const handle = await getPermittedHandle();
  if (!handle) return;
  const db = await getFolderDB();
  const record = await db.get('playlistFolders', playlistId);
  if (!record) return;
  const root = await getMusicRoot(handle);
  const playlistsRoot = await root.getDirectoryHandle('Playlists', { create: true });
  try {
    const directory = await playlistsRoot.getDirectoryHandle(record.folderName);
    await removeKnownFiles(directory, record.fileNames);
    try {
      await playlistsRoot.removeEntry(record.folderName);
    } catch {
      // Unknown files are preserved; only the app's known copies are removed.
    }
  } catch {
    // Folder was already removed outside the app.
  }
  await db.delete('playlistFolders', playlistId);
}
