import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const targets = [
  'src/App.tsx',
  'src/lib/storage.ts',
  'src/lib/downloads.ts',
  'src/components/LibraryPage.tsx',
];
for (const file of targets) {
  if (!fs.existsSync(path.join(root, file))) {
    console.error(`Missing ${file}. Run this script from the music-app project root.`);
    process.exit(1);
  }
}

function replaceOnce(source, before, after, label) {
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + before.length) >= 0) {
    throw new Error(`Could not safely apply change: ${label}. The source does not match the expected GitHub baseline.`);
  }
  return source.slice(0, first) + after + source.slice(first + before.length);
}

function backup(file) {
  const full = path.join(root, file);
  const backupPath = `${full}.milestone7-backup`;
  if (!fs.existsSync(backupPath)) fs.copyFileSync(full, backupPath);
}

try {
  for (const file of targets) backup(file);

  let storage = fs.readFileSync(path.join(root, 'src/lib/storage.ts'), 'utf8');
  storage = storage.replace(
    'export async function loadAudioURL(id: string): Promise<string> {',
    'export async function getAudioBlob(id: string): Promise<Blob> {\n  const dir = await root();\n  const fh = await dir.getFileHandle(`${id}.audio`);\n  return fh.getFile();\n}\n\nexport async function loadAudioURL(id: string): Promise<string> {'
  );
  fs.writeFileSync(path.join(root, 'src/lib/storage.ts'), storage, 'utf8');

  let downloads = fs.readFileSync(path.join(root, 'src/lib/downloads.ts'), 'utf8');
  downloads = replaceOnce(
    downloads,
    "import { deleteAudio, saveAudio } from './storage';",
    "import { deleteAudio, saveAudio } from './storage';\nimport { mirrorLibraryTrack } from './folderStorage';",
    'download folder mirror import'
  );
  downloads = replaceOnce(
    downloads,
    '      try {\n        await addTrack(track);\n      } catch (error) {',
    "      try {\n        await addTrack(track);\n        void mirrorLibraryTrack(track, blob).catch(error => {\n          window.dispatchEvent(new CustomEvent('offline-wave-folder-sync-error', {\n            detail: error instanceof Error ? error.message : 'A downloaded song could not be copied to the selected folder.',\n          }));\n        });\n      } catch (error) {",
    'automatic copy after download'
  );
  fs.writeFileSync(path.join(root, 'src/lib/downloads.ts'), downloads, 'utf8');

  let library = fs.readFileSync(path.join(root, 'src/components/LibraryPage.tsx'), 'utf8');
  library = replaceOnce(
    library,
    "import { deleteAudio } from '../lib/storage';",
    "import { deleteAudio, getAudioBlob } from '../lib/storage';\nimport { deletePlaylistFolder, getFolderStatus, removeMirroredLibraryTrack, syncPlaylistFolder } from '../lib/folderStorage';",
    'library folder imports'
  );
  const refreshBlock = `  async function refresh() {
    try {
      const [savedTracks, savedPlaylists] = await Promise.all([getAllTracks(), getAllCustomPlaylists()]);
      setTracks(savedTracks);
      setPlaylists(savedPlaylists);
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not refresh your library.');
    }
  }
`;
  const helpers = `${refreshBlock}
  async function syncPlaylistToFolder(playlist: CustomPlaylist) {
    const folderStatus = await getFolderStatus();
    if (!folderStatus.selected || folderStatus.permission !== 'granted') return;
    const allTracks = await getAllTracks();
    const byId = new Map(allTracks.map(track => [track.id, track]));
    const entries: Array<{ track: Track; blob: Blob }> = [];
    for (const id of playlist.trackIds) {
      const track = byId.get(id);
      if (!track) continue;
      try {
        entries.push({ track, blob: await getAudioBlob(id) });
      } catch {
        // Missing app-managed audio is skipped; it is never fetched from the internet here.
      }
    }
    await syncPlaylistFolder(playlist, entries);
  }

  async function syncPlaylistById(playlistId: string) {
    const saved = await getAllCustomPlaylists();
    const playlist = saved.find(item => item.id === playlistId);
    if (playlist) await syncPlaylistToFolder(playlist);
  }

  async function syncAllPlaylistFolders() {
    const saved = await getAllCustomPlaylists();
    for (const playlist of saved) await syncPlaylistToFolder(playlist);
  }

  async function removePlaylistTrack(playlist: CustomPlaylist, track: Track) {
    try {
      await removeTrackFromCustomPlaylist(playlist.id, track.id);
      await syncPlaylistById(playlist.id).catch(() => undefined);
      await refresh();
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : 'Could not remove this playlist track.');
    }
  }
`;
  library = replaceOnce(library, refreshBlock, helpers, 'playlist folder sync helpers');
  library = replaceOnce(
    library,
    '      await saveCustomPlaylist(playlist);\n      setNewPlaylistName',
    '      await saveCustomPlaylist(playlist);\n      await syncPlaylistToFolder(playlist).catch(() => undefined);\n      setNewPlaylistName',
    'create playlist folder'
  );
  library = replaceOnce(
    library,
    '      await addTracksToCustomPlaylist(targetPlaylistId, visibleTracks.map(track => track.id));\n      await refresh();',
    '      await addTracksToCustomPlaylist(targetPlaylistId, visibleTracks.map(track => track.id));\n      await syncPlaylistById(targetPlaylistId).catch(() => undefined);\n      await refresh();',
    'sync after adding playlist tracks'
  );
  const renameWithDateNow = '      await saveCustomPlaylist({ ...playlist, name, updatedAt: Date.now() });\n      await refresh();';
  const renameWithStableTimestamp = '      const updatedAt = new Date().getTime();\n      await saveCustomPlaylist({ ...playlist, name, updatedAt });\n      await refresh();';
  if (library.includes(renameWithDateNow)) {
    library = replaceOnce(
      library,
      renameWithDateNow,
      '      const updatedPlaylist = { ...playlist, name, updatedAt: Date.now() };\n      await saveCustomPlaylist(updatedPlaylist);\n      await syncPlaylistToFolder(updatedPlaylist).catch(() => undefined);\n      await refresh();',
      'sync renamed playlist folder'
    );
  } else {
    library = replaceOnce(
      library,
      renameWithStableTimestamp,
      '      const updatedPlaylist = { ...playlist, name, updatedAt };\n      await saveCustomPlaylist(updatedPlaylist);\n      await syncPlaylistToFolder(updatedPlaylist).catch(() => undefined);\n      await refresh();',
      'sync renamed playlist folder'
    );
  }
  library = replaceOnce(
    library,
    '      await deleteCustomPlaylist(playlist.id);\n      if (targetPlaylistId',
    '      await deleteCustomPlaylist(playlist.id);\n      await deletePlaylistFolder(playlist.id).catch(() => undefined);\n      if (targetPlaylistId',
    'remove playlist folder after confirmation'
  );
  library = replaceOnce(
    library,
    '      await deleteTrack(track.id);\n      await refresh();',
    '      await deleteTrack(track.id);\n      await removeMirroredLibraryTrack(track.id).catch(() => undefined);\n      await syncAllPlaylistFolders().catch(() => undefined);\n      await refresh();',
    'remove exported track and update playlists'
  );
  library = replaceOnce(
    library,
    'onClick={() => void removeTrackFromCustomPlaylist(playlist.id, track.id).then(refresh)}',
    'onClick={() => void removePlaylistTrack(playlist, track)}',
    'playlist track removal handler'
  );
  fs.writeFileSync(path.join(root, 'src/components/LibraryPage.tsx'), library, 'utf8');

  let app = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  app = replaceOnce(
    app,
    "import { SpotifyImport } from './components/SpotifyImport';",
    "import { SpotifyImport } from './components/SpotifyImport';\nimport { SettingsPage } from './components/SettingsPage';",
    'settings page import'
  );
  app = replaceOnce(app, "type Tab = 'library' | 'search' | 'spotify' | 'downloads';", "type Tab = 'library' | 'search' | 'spotify' | 'downloads' | 'settings';", 'settings tab type');
  app = replaceOnce(
    app,
    "  downloads: { eyebrow: 'DOWNLOAD MANAGER', title: 'Your downloads', description: 'Track progress, retry failed items, and manage your queue.' },\n};",
    "  downloads: { eyebrow: 'DOWNLOAD MANAGER', title: 'Your downloads', description: 'Track progress, retry failed items, and manage your queue.' },\n  settings: { eyebrow: 'DEVICE STORAGE', title: 'Storage & folders', description: 'Choose where your exported music and playlist folders are organized.' },\n};",
    'settings page heading'
  );
  app = replaceOnce(
    app,
    '          <button className={tab === \'downloads\' ? \'active\' : \'\'} onClick={() => setTab(\'downloads\')} aria-current={tab === \'downloads\' ? \'page\' : undefined}><span className="nav-icon">↓</span><span>Downloads</span>{activeCount > 0 && <span className="badge">{activeCount}</span>}</button>\n',
    '          <button className={tab === \'downloads\' ? \'active\' : \'\'} onClick={() => setTab(\'downloads\')} aria-current={tab === \'downloads\' ? \'page\' : undefined}><span className="nav-icon">↓</span><span>Downloads</span>{activeCount > 0 && <span className="badge">{activeCount}</span>}</button>\n          <button className={tab === \'settings\' ? \'active\' : \'\'} onClick={() => setTab(\'settings\')} aria-current={tab === \'settings\' ? \'page\' : undefined}><span className="nav-icon">⚙</span><span>Settings</span></button>\n',
    'settings navigation button'
  );
  app = replaceOnce(
    app,
    '        <section className={`tab-panel ${tab === \'downloads\' ? \'is-active\' : \'\'}`} hidden={tab !== \'downloads\'} aria-hidden={tab !== \'downloads\'}><DownloadsPage /></section>\n',
    '        <section className={`tab-panel ${tab === \'downloads\' ? \'is-active\' : \'\'}`} hidden={tab !== \'downloads\'} aria-hidden={tab !== \'downloads\'}><DownloadsPage /></section>\n        <section className={`tab-panel ${tab === \'settings\' ? \'is-active\' : \'\'}`} hidden={tab !== \'settings\'} aria-hidden={tab !== \'settings\'}><SettingsPage /></section>\n',
    'settings page panel'
  );
  fs.writeFileSync(path.join(root, 'src/App.tsx'), app, 'utf8');

  fs.copyFileSync(new URL('./folderStorage.ts', import.meta.url), path.join(root, 'src/lib/folderStorage.ts'));
  fs.copyFileSync(new URL('./SettingsPage.tsx', import.meta.url), path.join(root, 'src/components/SettingsPage.tsx'));
  fs.copyFileSync(new URL('./settings-milestone-7.css', import.meta.url), path.join(root, 'src/components/settings-milestone-7.css'));

  console.log('Milestone 7 files and integrations were applied. Existing source backups end in .milestone7-backup.');
  console.log('Next run: npm run lint && npm run build');
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  console.error('The script stopped before completing. Restore the *.milestone7-backup files if any source file was modified.');
  process.exit(1);
}
