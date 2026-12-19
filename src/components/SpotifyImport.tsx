import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { resolveSpotifyPlaylist, type PlaylistTrack } from '../lib/spotify';
import { getErrorMessage, searchSongs } from '../lib/api';
import {
  deletePlaylist,
  getAllPlaylists,
  getTrackBySourceId,
  savePlaylist,
  type SavedPlaylist,
  type SavedPlaylistTrackStatus,
} from '../lib/db';
import { AppIcon } from './AppIcon';
import { enqueueDownload, retryDownload, useDownloads } from '../lib/downloads';
import { showToast } from '../lib/toast';

type Status =
  | { state: 'pending' }
  | { state: 'searching' }
  | { state: 'queued'; matched: string; sourceId: string }
  | { state: 'done'; matched?: string; sourceId?: string }
  | { state: 'error'; message: string };

function spotifyPlaylistId(url: string): string | null {
  try {
    const parsed = new URL(url);
    const match = parsed.pathname.match(/^\/playlist\/([A-Za-z0-9]+)\/?$/);
    return parsed.hostname === 'open.spotify.com' ? match?.[1] ?? null : null;
  } catch {
    return null;
  }
}

function storedStatuses(statuses: Record<number, Status>): Record<string, SavedPlaylistTrackStatus> {
  const saved: Record<string, SavedPlaylistTrackStatus> = {};
  for (const [index, status] of Object.entries(statuses)) {
    if (status.state === 'queued') saved[index] = { state: 'queued', matched: status.matched, sourceId: status.sourceId };
    if (status.state === 'done') saved[index] = { state: 'done', matched: status.matched, sourceId: status.sourceId };
    if (status.state === 'error') saved[index] = { state: 'error', message: status.message };
  }
  return saved;
}

function restoredStatuses(statuses: Record<string, SavedPlaylistTrackStatus>): Record<number, Status> {
  const restored: Record<number, Status> = {};
  for (const [index, status] of Object.entries(statuses)) {
    if (status.state === 'queued' && status.sourceId) {
      restored[Number(index)] = { state: 'queued', matched: status.matched ?? 'YouTube match', sourceId: status.sourceId };
    } else if (status.state === 'done') {
      restored[Number(index)] = { state: 'done', matched: status.matched, sourceId: status.sourceId };
    } else if (status.state === 'error') {
      restored[Number(index)] = { state: 'error', message: status.message ?? 'Track matching failed.' };
    }
  }
  return restored;
}

export function SpotifyImport() {
  const [url, setUrl] = useState('');
  const [resolving, setResolving] = useState(false);
  const [tracks, setTracks] = useState<PlaylistTrack[]>([]);
  const [statuses, setStatuses] = useState<Record<number, Status>>({});
  const [error, setError] = useState<string | null>(null);
  const [batchRunning, setBatchRunning] = useState(false);
  const [playlistName, setPlaylistName] = useState('Spotify playlist');
  const [playlistId, setPlaylistId] = useState<string | null>(null);
  const [savedPlaylists, setSavedPlaylists] = useState<SavedPlaylist[]>([]);
  const downloads = useDownloads();
  const mountedRef = useRef(true);
  const cancelRef = useRef(false);
  const batchRunningRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    void getAllPlaylists()
      .then(saved => { if (mountedRef.current) setSavedPlaylists(saved); })
      .catch(loadError => { if (mountedRef.current) setError(getErrorMessage(loadError, 'Could not load saved playlists.')); });
    return () => { mountedRef.current = false; };
  }, []);

  useEffect(() => {
    if (!playlistId || tracks.length === 0) return;
    const playlist: SavedPlaylist = {
      id: playlistId,
      url,
      name: playlistName,
      tracks,
      statuses: storedStatuses(statuses),
      savedAt: Date.now(),
    };
    void savePlaylist(playlist).then(() => {
      if (!mountedRef.current) return;
      setSavedPlaylists(current => [playlist, ...current.filter(item => item.id !== playlist.id)]);
    }).catch(saveError => {
      if (mountedRef.current) setError(getErrorMessage(saveError, 'Could not save this playlist.'));
    });
  }, [playlistId, url, playlistName, tracks, statuses]);

  useEffect(() => {
    setStatuses(current => {
      let changed = false;
      const next = { ...current };
      for (const [indexText, status] of Object.entries(current)) {
        if (status.state !== 'queued') continue;
        const queued = downloads.find(item => item.sourceId === status.sourceId);
        if (queued?.status === 'done') {
          next[Number(indexText)] = { state: 'done', matched: status.matched, sourceId: status.sourceId };
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [downloads]);

  async function handleResolve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!url.trim() || resolving) return;
    setResolving(true);
    setError(null);
    setTracks([]);
    setStatuses({});
    setPlaylistName('Imported Spotify playlist');

    try {
      const playlistTracks = await resolveSpotifyPlaylist(url.trim());
      if (mountedRef.current) {
        const id = spotifyPlaylistId(url.trim()) ?? `spotify-${crypto.randomUUID()}`;
        const name = 'Imported Spotify playlist';
        setTracks(playlistTracks);
        setPlaylistName(name);
        setPlaylistId(id);
        showToast(`Loaded ${playlistTracks.length} tracks from Spotify`, 'success', 2600);
      }
    } catch (resolveError) {
      if (mountedRef.current) setError(getErrorMessage(resolveError, 'Failed to load playlist.'));
    } finally {
      if (mountedRef.current) setResolving(false);
    }
  }

  async function downloadOne(index: number): Promise<void> {
    const track = tracks[index];
    if (!track) return;

    setStatuses(current => ({ ...current, [index]: { state: 'searching' } }));
    try {
      const query = `${track.artist} ${track.title}`.trim();
      const results = await searchSongs(query);
      if (results.length === 0) throw new Error('No YouTube match found for this track.');

      const match = results[0];
      const alreadySaved = await getTrackBySourceId(match.id);
      if (alreadySaved) {
        if (mountedRef.current) setStatuses(current => ({ ...current, [index]: { state: 'done', matched: match.title, sourceId: match.id } }));
        return;
      }
      const existingDownload = downloads.find(item => item.sourceId === match.id);
      if (existingDownload?.status === 'error') retryDownload(existingDownload.id);
      else await enqueueDownload(match);
      if (mountedRef.current) {
        const currentDownload = downloads.find(item => item.sourceId === match.id);
        setStatuses(current => ({
          ...current,
          [index]: currentDownload?.status === 'done'
            ? { state: 'done', matched: match.title, sourceId: match.id }
            : { state: 'queued', matched: match.title, sourceId: match.id },
        }));
      }
    } catch (searchError) {
      if (mountedRef.current) {
        setStatuses(current => ({ ...current, [index]: { state: 'error', message: getErrorMessage(searchError, 'Track search failed.') } }));
      }
    }
  }

  async function downloadAll() {
    if (batchRunningRef.current || tracks.length === 0) return;
    cancelRef.current = false;
    batchRunningRef.current = true;
    setBatchRunning(true);

    try {
      for (let index = 0; index < tracks.length; index++) {
        if (cancelRef.current || !mountedRef.current) break;
        const currentStatus = statuses[index];
        if (currentStatus?.state === 'searching') continue;
        if (currentStatus?.state === 'queued' || currentStatus?.state === 'done') {
          const queuedItem = downloads.find(item => item.sourceId === currentStatus.sourceId);
          if (currentStatus.state === 'done' || (queuedItem && queuedItem.status !== 'error')) continue;
        }
        await downloadOne(index);
        if (index < tracks.length - 1 && !cancelRef.current) {
          await new Promise(resolve => setTimeout(resolve, 350));
        }
      }
    } finally {
      batchRunningRef.current = false;
      if (mountedRef.current) setBatchRunning(false);
    }
  }

  function cancelBatch() {
    cancelRef.current = true;
    batchRunningRef.current = false;
    setBatchRunning(false);
  }

  function openSavedPlaylist(playlist: SavedPlaylist) {
    setUrl(playlist.url);
    setTracks(playlist.tracks);
    setPlaylistName(playlist.name);
    setPlaylistId(playlist.id);
    setStatuses(restoredStatuses(playlist.statuses));
    setError(null);
  }

  async function removeSavedPlaylist(id: string) {
    try {
      await deletePlaylist(id);
      setSavedPlaylists(current => current.filter(playlist => playlist.id !== id));
      if (playlistId === id) {
        setPlaylistId(null);
        setTracks([]);
        setStatuses({});
      }
    } catch (removeError) {
      setError(getErrorMessage(removeError, 'Could not remove the saved playlist.'));
    }
  }

  const queuedCount = Object.values(statuses).filter(status => status.state === 'queued').length;
  const searchingCount = Object.values(statuses).filter(status => status.state === 'searching').length;
  const failedCount = Object.values(statuses).filter(status => status.state === 'error').length;
  const completedCount = Object.values(statuses).filter(status => status.state === 'done' || (
    status.state === 'queued' && downloads.find(item => item.sourceId === status.sourceId)?.status === 'done'
  )).length;
  const downloadFailedCount = Object.values(statuses).filter(status =>
    status.state === 'queued' && downloads.find(item => item.sourceId === status.sourceId)?.status === 'error',
  ).length;
  const retryableCount = tracks.filter((_, index) => {
    const status = statuses[index];
    if (!status || status.state === 'pending' || status.state === 'error') return true;
    return status.state === 'queued' && downloads.find(item => item.sourceId === status.sourceId)?.status === 'error';
  }).length;
  const completion = tracks.length ? Math.round((completedCount / tracks.length) * 100) : 0;

  return (
    <div className="spotify-page">
      <section className="spotify-import-card">
        <div className="spotify-card-icon" aria-hidden="true">
          <AppIcon name="spotify" size={34} />
        </div>
        <div className="spotify-card-copy">
          <span className="card-kicker">PLAYLIST IMPORTER</span>
          <h2>Sync your Spotify playlist</h2>
          <p>Bring your favourite tracks into your offline library. Paste a public playlist link to get started.</p>
        </div>
        <form onSubmit={handleResolve} className="spotify-form">
          <label className="sr-only" htmlFor="spotify-playlist-url">Spotify playlist URL</label>
          <span className="input-link-icon"><AppIcon name="arrowUpRight" size={16} /></span>
          <input
            id="spotify-playlist-url"
            value={url}
            onChange={event => setUrl(event.target.value)}
            placeholder="https://open.spotify.com/playlist/..."
            autoComplete="url"
          />
          <button type="submit" disabled={resolving || batchRunning || !url.trim()}>
            {resolving ? <><span className="button-spinner" /> Loading</> : 'Load playlist'}
          </button>
        </form>
        <div className="spotify-card-foot"><span className="secure-dot" /> Public Spotify playlist links are supported</div>
      </section>

      {error && <div className="error" role="alert">{error}</div>}

      {resolving && (
        <section className="spotify-results" aria-busy="true" aria-label="Loading Spotify playlist">
          <div className="skeleton-list">
            {[0, 1, 2, 3].map(index => (
              <div className="skeleton-row" key={index}>
                <div className="skeleton-thumb shimmer" />
                <div className="skeleton-meta">
                  <div className="skeleton-line shimmer" style={{ width: `${58 + (index % 3) * 12}%` }} />
                  <div className="skeleton-line short shimmer" style={{ width: `${32 + (index % 2) * 16}%` }} />
                </div>
                <div className="skeleton-pill shimmer" />
              </div>
            ))}
          </div>
        </section>
      )}

      {savedPlaylists.length > 0 && (
        <section className="saved-playlists-section">
          <div className="section-heading-row">
            <div>
              <span className="card-kicker">SAVED LOCALLY</span>
              <h2>Your saved playlists</h2>
            </div>
            <span className="history-count">{savedPlaylists.length} playlists</span>
          </div>
          <div className="saved-playlists-list">
            {savedPlaylists.map(playlist => (
              <div className="saved-playlist-row" key={playlist.id}>
                <div className="saved-playlist-art" aria-hidden="true"><AppIcon name="music" size={18} /></div>
                <div className="meta">
                  <div className="title">{playlist.name}</div>
                  <div className="artist">{playlist.tracks.length} tracks · Saved {new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(playlist.savedAt)}</div>
                </div>
                <button className="btn-secondary" onClick={() => openSavedPlaylist(playlist)}>Open</button>
                <button className="del-btn" onClick={() => void removeSavedPlaylist(playlist.id)} aria-label={`Remove ${playlist.name}`} title="Remove saved playlist"><AppIcon name="trash" size={15} /></button>
              </div>
            ))}
          </div>
        </section>
      )}

      {tracks.length > 0 && (
        <section className="spotify-results">
          <div className="spotify-playlist-heading">
            <div className="playlist-art" aria-hidden="true"><span>♫</span><i>♫</i></div>
            <div className="playlist-heading-copy">
              <span className="card-kicker">{playlistName.toUpperCase()}</span>
              <h2>Playlist tracks</h2>
              <p>{tracks.length} tracks <span>·</span> {completedCount} downloaded <span>·</span> {queuedCount} queued{failedCount + downloadFailedCount ? ` · ${failedCount + downloadFailedCount} failed` : ''}</p>
            </div>
            <div className="playlist-progress-ring" style={{ '--progress': `${completion}%` } as React.CSSProperties}>
              <span>{completion}%</span>
            </div>
          </div>

          <div className="spotify-toolbar">
            <div className="spotify-count">
              <strong>{completedCount}</strong> / {tracks.length} downloaded
              {searchingCount > 0 && <span className="toolbar-live"> · Matching {searchingCount}</span>}
            </div>
            <div className="spotify-toolbar-actions">
              {batchRunning ? (
                <button className="btn-secondary" onClick={cancelBatch}>Stop queueing</button>
              ) : (
                <button
                  className="btn-primary"
                  onClick={() => void downloadAll()}
                  disabled={retryableCount === 0}
                >
                  <AppIcon name="downloads" size={16} />
                  {failedCount + downloadFailedCount ? 'Retry remaining' : 'Download all'}
                </button>
              )}
            </div>
          </div>

          <div className="spotify-list">
            {tracks.map((track, index) => {
              const status = statuses[index] ?? { state: 'pending' as const };
              return (
                <div key={`${track.title}-${track.artist}-${index}`} className={`spotify-row status-${status.state}`}>
                  <div className="spotify-track-number">{String(index + 1).padStart(2, '0')}</div>
                  <div className="spotify-track-art" aria-hidden="true"><AppIcon name="music" size={15} /></div>
                  <div className="meta spotify-track-meta">
                    <div className="title">{track.title}</div>
                    <div className="artist">{track.artist}</div>
                    {status.state === 'queued' && <div className="matched">YouTube match: {status.matched}</div>}
                    {status.state === 'error' && <div className="error-inline">{status.message}</div>}
                  </div>

                  <div className="row-status">
                    {(status.state === 'pending') && (
                      <button className="btn-secondary spotify-download-btn" onClick={() => void downloadOne(index)}>Download <AppIcon name="downloads" size={14} /></button>
                    )}
                    {status.state === 'searching' && <span className="pending-tag"><span className="mini-spinner" /> Matching</span>}
                    {status.state === 'done' && <span className="done-tag"><AppIcon name="check" size={14} /> Downloaded</span>}
                    {status.state === 'queued' && (() => {
                      const queueItem = downloads.find(item => item.sourceId === status.sourceId);
                      if (queueItem?.status === 'done') return <span className="done-tag"><AppIcon name="check" size={14} /> Downloaded</span>;
                      if (queueItem?.status === 'downloading') return (
                        <span className="btn-morph-progress" style={{ '--p': `${queueItem.progress}%` } as React.CSSProperties}>
                          <span className="btn-morph-fill" />
                          <span className="btn-morph-label">{queueItem.progress}%</span>
                        </span>
                      );
                      if (queueItem?.status === 'paused') return <span className="paused-tag">Paused</span>;
                      if (queueItem?.status === 'error') return <button className="btn-secondary spotify-download-btn" onClick={() => retryDownload(queueItem.id)}>Retry <AppIcon name="refresh" size={13} /></button>;
                      return <span className="pending-tag"><AppIcon name="clock" size={13} /> Queued</span>;
                    })()}
                    {status.state === 'error' && (
                      <button className="btn-secondary spotify-download-btn" onClick={() => void downloadOne(index)}>Retry <AppIcon name="refresh" size={13} /></button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <p className="spotify-note">Imported playlists and track matching status are saved on this device. Downloads continue in the shared queue when you switch tabs.</p>
        </section>
      )}

      {!tracks.length && !resolving && !error && savedPlaylists.length === 0 && (
        <div className="spotify-empty-state">
          <div className="empty-visual"><span>♫</span><i>♪</i><b>♫</b></div>
          <h3>Your next playlist is one link away</h3>
          <p>Load a Spotify playlist to see every track and choose what to download.</p>
        </div>
      )}
    </div>
  );
}
