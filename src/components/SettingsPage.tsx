import { useEffect, useState } from 'react';
import { getAllCustomPlaylists, getAllTracks } from '../lib/db';
import { getAudioBlob } from '../lib/storage';
import {
  disconnectMusicFolder,
  getFolderStatus,
  mirrorLibraryTrack,
  reconnectMusicFolder,
  selectMusicFolder,
  syncPlaylistFolder,
  type FolderStatus,
} from '../lib/folderStorage';
import './settings-milestone-7.css';
import { AppIcon } from './AppIcon';

export function SettingsPage() {
  const [status, setStatus] = useState<FolderStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [progress, setProgress] = useState('');

  async function refreshStatus() {
    try {
      setStatus(await getFolderStatus());
    } catch (statusError) {
      setError(statusError instanceof Error ? statusError.message : 'Could not read folder settings.');
    }
  }

  useEffect(() => {
    let active = true;

    void getFolderStatus()
      .then(nextStatus => {
        if (active) setStatus(nextStatus);
      })
      .catch(statusError => {
        if (active) {
          setError(
            statusError instanceof Error
              ? statusError.message
              : 'Could not read folder settings.'
          );
        }
      });

    const handleSyncError = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      setError(detail || 'A downloaded song could not be copied to the selected folder.');
    };

    window.addEventListener('offline-wave-folder-sync-error', handleSyncError);

    return () => {
      active = false;
      window.removeEventListener('offline-wave-folder-sync-error', handleSyncError);
    };
  }, []);

  async function chooseFolder() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const next = await selectMusicFolder();
      setStatus(next);
      setMessage('Folder selected. Your existing offline library has not been moved or deleted. Use Sync existing library to create its copies.');
    } catch (chooseError) {
      setError(chooseError instanceof Error ? chooseError.message : 'Could not select this folder.');
    } finally {
      setBusy(false);
    }
  }

  async function reconnectFolder() {
    setBusy(true);
    setError('');
    try {
      setStatus(await reconnectMusicFolder());
      setMessage('Folder permission restored.');
    } catch (reconnectError) {
      setError(reconnectError instanceof Error ? reconnectError.message : 'Could not reconnect this folder.');
    } finally {
      setBusy(false);
    }
  }

  async function syncExistingLibrary() {
    setBusy(true);
    setError('');
    setMessage('');
    setProgress('Preparing your offline library…');
    try {
      const [tracks, playlists] = await Promise.all([getAllTracks(), getAllCustomPlaylists()]);
      let copiedTracks = 0;
      let copiedPlaylistTracks = 0;
      for (let index = 0; index < tracks.length; index++) {
        const track = tracks[index];
        setProgress(`Copying library ${index + 1} of ${tracks.length}: ${track.title}`);
        const blob = await getAudioBlob(track.id);
        if (await mirrorLibraryTrack(track, blob)) copiedTracks++;
      }
      const byId = new Map(tracks.map(track => [track.id, track]));
      for (let index = 0; index < playlists.length; index++) {
        const playlist = playlists[index];
        setProgress(`Building playlist folders ${index + 1} of ${playlists.length}: ${playlist.name}`);
        const entries: Array<{ track: (typeof tracks)[number]; blob: Blob }> = [];
        for (const id of playlist.trackIds) {
          const track = byId.get(id);
          if (!track) continue;
          try {
            entries.push({ track, blob: await getAudioBlob(id) });
          } catch {
            // A missing local audio file is skipped; it is never downloaded automatically.
          }
        }
        if (await syncPlaylistFolder(playlist, entries)) copiedPlaylistTracks += entries.length;
      }
      setMessage(`Sync complete: ${copiedTracks} library songs copied and ${copiedPlaylistTracks} playlist song copies created.`);
      setProgress('');
    } catch (syncError) {
      setError(syncError instanceof Error ? syncError.message : 'Could not sync your existing library.');
      setProgress('');
    } finally {
      setBusy(false);
      await refreshStatus();
    }
  }

  async function disconnectFolder() {
    setBusy(true);
    setError('');
    try {
      await disconnectMusicFolder();
      setStatus(await getFolderStatus());
      setMessage('Folder disconnected. Existing files in that folder were left untouched; offline playback still uses app-managed storage.');
    } catch (disconnectError) {
      setError(disconnectError instanceof Error ? disconnectError.message : 'Could not disconnect the folder.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="m7-settings-page">
      <section className="m7-settings-card">
        <div className="m7-card-heading"><span className="card-kicker">YOUR DEVICE · YOUR FILES</span><h2>Storage & folders</h2><p>Keep app-managed offline music, and optionally create ordinary audio files in a folder you choose.</p></div>
        <div className="m7-storage-method"><span className="m7-method-icon"><AppIcon name="storage" size={22} /></span><div><strong>App-managed offline storage</strong><p>Always used for playback. Works without the internet and remains the source of truth for your library.</p></div><span className="m7-status-pill">Always on</span></div>
        <div className="m7-folder-status">
          <div><strong>Selected device folder</strong><p>{status?.selected ? status.directoryName : 'No external folder selected'}</p>
            {status?.selected && <small>Permission: {status.permission}</small>}
          </div>
          <span className={`m7-status-pill ${status?.selected && status.permission === 'granted' ? 'is-ready' : ''}`}>{status?.selected ? (status.permission === 'granted' ? 'Connected' : 'Reconnect needed') : 'Not selected'}</span>
        </div>
        {!status?.supported && <p className="m7-info-note">This browser does not offer device-folder selection. Your music still works in app-managed offline storage.</p>}
        <div className="m7-actions">
          <button className="btn-primary" type="button" onClick={() => void chooseFolder()} disabled={busy || !status?.supported}>{status?.selected ? 'Choose another folder' : 'Choose music folder'}</button>
          {status?.selected && status.permission !== 'granted' && <button className="btn-secondary" type="button" onClick={() => void reconnectFolder()} disabled={busy}>Reconnect folder</button>}
          {status?.selected && <button className="btn-secondary" type="button" onClick={() => void disconnectFolder()} disabled={busy}>Disconnect</button>}
        </div>
        {status?.selected && status.permission === 'granted' && <button className="btn-secondary m7-sync-button" type="button" onClick={() => void syncExistingLibrary()} disabled={busy}><AppIcon name="refresh" size={15} /> Sync existing library and playlists</button>}
        {progress && <p className="m7-progress" aria-live="polite">{progress}</p>}
        {message && <p className="m7-success" role="status">{message}</p>}
        {error && <p className="m7-error" role="alert">{error}</p>}
      </section>

      <section className="m7-settings-card">
        <div className="m7-card-heading"><span className="card-kicker">AUTOMATIC ORGANIZATION</span><h2>Folder layout</h2><p>When a device folder is connected, OfflineWave maintains this structure:</p></div>
        <pre className="m7-folder-tree">{`Your chosen folder/
└── OfflineWave/
    ├── Library/       One exported copy per song
    └── Playlists/
        ├── Workout-abc123/
        │   ├── Song One.mp3
        │   └── Song Two.mp3
        └── Relaxing-def456/
            └── Song Three.mp3`}</pre>
        <ul className="m7-rules">
          <li>New downloads are copied into Library automatically when folder access is available.</li>
          <li>Playlist folders contain separate copies. A song in two playlists uses extra device space.</li>
          <li>Removing a playlist removes only the copies OfflineWave created for that playlist; the main library stays intact.</li>
          <li>Disconnecting a folder never deletes files already exported there.</li>
        </ul>
      </section>

      <section className="m7-settings-card m7-platform-note">
        <strong>Device and browser compatibility</strong>
        <p>Folder picking is supported in Chromium-based desktop browsers such as Chrome and Edge. Mobile browser support varies. On browsers without this feature, app-managed storage remains available. Folder access may need to be reconnected after a browser restart or permission change.</p>
        <p>Exported copies are separate from the app's offline library. Clearing browser data or uninstalling the PWA can remove app-managed files, so keep a separate backup of music you cannot replace.</p>
      </section>
    </div>
  );
}
