
import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, PointerEvent as ReactPointerEvent } from 'react';
import {
  addTrack,
  addTracksToCustomPlaylist,
  deleteCustomPlaylist,
  deleteTrack,
  getAllCustomPlaylists,
  getAllTracks,
  removeTrackFromCustomPlaylist,
  saveCustomPlaylist,
  type CustomPlaylist,
  type Track,
} from '../lib/db';
import { deleteAudio, getAudioBlob } from '../lib/storage';
import {
  deletePlaylistFolder,
  getFolderStatus,
  removeMirroredLibraryTrack,
  syncPlaylistFolder,
} from '../lib/folderStorage';
import { AppIcon } from './AppIcon';
import { showToast } from '../lib/toast';
import '../library.css';
import './library-milestone-6.css';

type LibraryFilter = 'all' | 'favorites' | 'recent' | 'most-played';
type LibrarySort = 'recent' | 'title' | 'artist';
function getCurrentTimestamp() {
  return Date.now();
}

export function LibraryPage({
  onPlay,
  onQueue,
  onPlayPlaylist,
}: {
  onPlay: (track: Track) => void;
  onQueue: (track: Track) => void;
  onPlayPlaylist: (tracks: Track[]) => void;
}) {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [playlists, setPlaylists] = useState<CustomPlaylist[]>([]);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<LibraryFilter>('all');
  const [sort, setSort] = useState<LibrarySort>('recent');
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [targetPlaylistId, setTargetPlaylistId] = useState('');
  const [expandedPlaylistId, setExpandedPlaylistId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // New: multi-select state for library tracks.
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedTrackIds, setSelectedTrackIds] = useState<string[]>([]);

  // Delete collapse & swipe action states.
  const [deletingIds, setDeletingIds] = useState<string[]>([]);
  const [deletingPlaylistIds, setDeletingPlaylistIds] = useState<string[]>([]);
  const [swipeState, setSwipeState] = useState<{ id: string; dx: number } | null>(null);
  const swipeStartRef = useRef<{ id: string; x: number; y: number; active: boolean } | null>(null);

  async function refresh() {
    try {
      const [savedTracks, savedPlaylists] = await Promise.all([
        getAllTracks(),
        getAllCustomPlaylists(),
      ]);
      setTracks(savedTracks);
      setPlaylists(savedPlaylists);
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not refresh your library.');
    }
  }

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
        // Missing app-managed audio is skipped; never fetched from the internet here.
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
    for (const playlist of saved) {
      await syncPlaylistToFolder(playlist);
    }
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

  useEffect(() => {
    let active = true;

    const load = async () => {
      try {
        const [savedTracks, savedPlaylists] = await Promise.all([
          getAllTracks(),
          getAllCustomPlaylists(),
        ]);

        if (active) {
          setTracks(savedTracks);
          setPlaylists(savedPlaylists);
          setError(null);
        }
      } catch (loadError) {
        if (active) {
          setError(loadError instanceof Error ? loadError.message : 'Could not load your library.');
        }
      }
    };

    const handleLibraryUpdate = () => {
      void load();
    };

    void load();
    window.addEventListener('offline-music-library-updated', handleLibraryUpdate);

    return () => {
      active = false;
      window.removeEventListener('offline-music-library-updated', handleLibraryUpdate);
    };
  }, []);

  const visibleTracks = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();

    return tracks
      .filter(track => {
        if (filter === 'favorites') return track.isFavorite === true;
        if (filter === 'recent') return Boolean(track.lastPlayedAt);
        if (filter === 'most-played') return (track.playCount ?? 0) > 0;
        return true;
      })
      .filter(track =>
        `${track.title} ${track.artist} ${track.album ?? ''}`
          .toLocaleLowerCase()
          .includes(normalizedQuery),
      )
      .sort((a, b) => {
        if (filter === 'recent') {
          return (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0);
        }
        if (filter === 'most-played') {
          return (b.playCount ?? 0) - (a.playCount ?? 0)
            || (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0);
        }
        if (sort === 'title') return a.title.localeCompare(b.title);
        if (sort === 'artist') {
          return a.artist.localeCompare(b.artist) || a.title.localeCompare(b.title);
        }
        return b.downloadedAt - a.downloadedAt;
      });
  }, [tracks, query, filter, sort]);

  async function toggleFavorite(track: Track) {
    const updatedTrack = { ...track, isFavorite: !track.isFavorite };

    try {
      await addTrack(updatedTrack);
      setTracks(current =>
        current.map(item => item.id === track.id ? updatedTrack : item),
      );
      setError(null);
      showToast(
        updatedTrack.isFavorite ? `Saved “${track.title}” to favorites` : `Removed from favorites`,
        updatedTrack.isFavorite ? 'success' : 'info',
        2000,
      );
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not update this favorite.');
    }
  }

  function toggleTrackSelection(trackId: string) {
    setSelectedTrackIds(current =>
      current.includes(trackId)
        ? current.filter(id => id !== trackId)
        : [...current, trackId],
    );
  }

  function selectAllVisibleTracks() {
    setSelectedTrackIds(current => {
      const next = new Set(current);
      visibleTracks.forEach(track => next.add(track.id));
      return [...next];
    });
  }

  function clearSelection() {
    setSelectedTrackIds([]);
  }

  function exitSelectionMode() {
    setSelectionMode(false);
    setSelectedTrackIds([]);
  }

  async function addSelectedTracksToPlaylist() {
    if (!targetPlaylistId || selectedTrackIds.length === 0) return;

    try {
      await addTracksToCustomPlaylist(targetPlaylistId, selectedTrackIds);
      await syncPlaylistById(targetPlaylistId).catch(() => undefined);
      setError(null);
      exitSelectionMode();
      setExpandedPlaylistId(targetPlaylistId);
      await refresh();
    } catch (addError) {
      setError(addError instanceof Error ? addError.message : 'Could not add selected tracks to this playlist.');
    }
  }

  async function createPlaylist(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const name = newPlaylistName.trim();
    if (!name) return;

    if (name.length > 60) {
      setError('Playlist names must be 60 characters or fewer.');
      return;
    }

    try {
      const now = Date.now();

      const playlist: CustomPlaylist = {
        id: `custom-${crypto.randomUUID()}`,
        name,
        trackIds: [],
        createdAt: now,
        updatedAt: now,
      };

      await saveCustomPlaylist(playlist);

      // If songs are selected, put them directly into the new playlist.
      if (selectedTrackIds.length > 0) {
        await addTracksToCustomPlaylist(playlist.id, selectedTrackIds);
      }

      await syncPlaylistById(playlist.id).catch(() => undefined);

      setNewPlaylistName('');
      setTargetPlaylistId(playlist.id);
      setExpandedPlaylistId(playlist.id);
      exitSelectionMode();
      await refresh();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not create this playlist.');
    }
  }

  async function addVisibleTracks() {
    if (!targetPlaylistId) return;

    try {
      await addTracksToCustomPlaylist(
        targetPlaylistId,
        visibleTracks.map(track => track.id),
      );
      await syncPlaylistById(targetPlaylistId).catch(() => undefined);
      await refresh();
    } catch (addError) {
      setError(addError instanceof Error ? addError.message : 'Could not add tracks to this playlist.');
    }
  }

  async function renamePlaylist(playlist: CustomPlaylist) {
    const name = window.prompt('Enter a new playlist name:', playlist.name)?.trim();

    if (!name || name === playlist.name) return;

    if (name.length > 60) {
      setError('Playlist names must be 60 characters or fewer.');
      return;
    }

    try {
      const updatedAt = getCurrentTimestamp();
      const updatedPlaylist = { ...playlist, name, updatedAt };

      await saveCustomPlaylist(updatedPlaylist);
      await syncPlaylistToFolder(updatedPlaylist).catch(() => undefined);
      await refresh();
    } catch (renameError) {
      setError(renameError instanceof Error ? renameError.message : 'Could not rename this playlist.');
    }
  }

  async function removePlaylist(playlist: CustomPlaylist) {
    if (!window.confirm(`Delete the playlist “${playlist.name}”? Your downloaded songs will not be deleted.`)) {
      return;
    }

    setDeletingPlaylistIds(current => [...current, playlist.id]);
    await new Promise(resolve => window.setTimeout(resolve, 260));

    try {
      await deleteCustomPlaylist(playlist.id);
      await deletePlaylistFolder(playlist.id).catch(() => undefined);

      if (targetPlaylistId === playlist.id) setTargetPlaylistId('');
      if (expandedPlaylistId === playlist.id) setExpandedPlaylistId(null);

      await refresh();
      showToast(`Deleted playlist “${playlist.name}”`, 'info', 2400);
    } catch (removeError) {
      setDeletingPlaylistIds(current => current.filter(id => id !== playlist.id));
      setError(removeError instanceof Error ? removeError.message : 'Could not delete this playlist.');
    } finally {
      setDeletingPlaylistIds(current => current.filter(id => id !== playlist.id));
    }
  }

  async function remove(track: Track) {
    if (deletingIds.includes(track.id)) return;
    setDeletingIds(current => [...current, track.id]);
    await new Promise(resolve => window.setTimeout(resolve, 280));

    try {
      await deleteAudio(track.id).catch(() => undefined);
      await deleteTrack(track.id);
      await removeMirroredLibraryTrack(track.id).catch(() => undefined);
      await syncAllPlaylistFolders().catch(() => undefined);
      setSelectedTrackIds(current => current.filter(id => id !== track.id));
      await refresh();
      showToast(`Removed “${track.title}”`, 'info', 2400);
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : 'Could not remove this track.');
    } finally {
      setDeletingIds(current => current.filter(id => id !== track.id));
    }
  }

  function handleSwipeDown(trackId: string, event: ReactPointerEvent<HTMLDivElement>) {
    if (selectionMode || event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, input, label, select')) return;
    swipeStartRef.current = { id: trackId, x: event.clientX, y: event.clientY, active: false };
  }

  function handleSwipeMove(trackId: string, event: ReactPointerEvent<HTMLDivElement>) {
    const start = swipeStartRef.current;
    if (!start || start.id !== trackId) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (!start.active) {
      if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 8) {
        swipeStartRef.current = null;
        return;
      }
      if (Math.abs(dx) > 10) {
        start.active = true;
        event.currentTarget.setPointerCapture(event.pointerId);
      } else {
        return;
      }
    }
    const clamped = Math.max(-108, Math.min(108, dx));
    setSwipeState({ id: trackId, dx: clamped });
  }

  function handleSwipeUp(track: Track, event: ReactPointerEvent<HTMLDivElement>) {
    const start = swipeStartRef.current;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (start && start.id === track.id && start.active && swipeState?.id === track.id) {
      if (swipeState.dx > 72) {
        onQueue(track);
      } else if (swipeState.dx < -72) {
        void remove(track);
      }
    }
    swipeStartRef.current = null;
    setSwipeState(null);
  }

  const favoriteCount = tracks.filter(track => track.isFavorite === true).length;
  const recentCount = tracks.filter(track => Boolean(track.lastPlayedAt)).length;
  const mostPlayedCount = tracks.filter(track => (track.playCount ?? 0) > 0).length;
  const totalPlays = tracks.reduce((sum, track) => sum + (track.playCount ?? 0), 0);
  const trackById = useMemo(
    () => new Map(tracks.map(track => [track.id, track])),
    [tracks],
  );

  return (
    <div className="library-page">
      {error && <div className="error" role="alert">{error}</div>}

      <div className="library-stats-grid" aria-label="Library overview">
        <div className="library-stat-card">
          <span className="library-stat-label">Offline Tracks</span>
          <strong className="library-stat-value">{tracks.length}</strong>
        </div>
        <div className="library-stat-card">
          <span className="library-stat-label">Playlists</span>
          <strong className="library-stat-value">{playlists.length}</strong>
        </div>
        <div className="library-stat-card">
          <span className="library-stat-label">Favorites</span>
          <strong className="library-stat-value">{favoriteCount}</strong>
        </div>
        <div className="library-stat-card">
          <span className="library-stat-label">Total Plays</span>
          <strong className="library-stat-value">{totalPlays}</strong>
        </div>
      </div>

      <section className="m6-playlists-panel">
        <div className="section-heading-row">
          <div>
            <span className="card-kicker">MAKE IT YOURS</span>
            <h2>Your playlists</h2>
          </div>
          <span className="history-count">{playlists.length} created</span>
        </div>

        <form className="m6-create-playlist" onSubmit={event => void createPlaylist(event)}>
          <label className="library-visually-hidden" htmlFor="m6-playlist-name">
            New playlist name
          </label>
          <input
            id="m6-playlist-name"
            value={newPlaylistName}
            onChange={event => setNewPlaylistName(event.target.value)}
            placeholder="Name your playlist…"
            maxLength={60}
          />
          <button type="submit" className="btn-primary" disabled={!newPlaylistName.trim()}>
            <AppIcon name="plus" size={16} />
            {selectionMode && selectedTrackIds.length > 0
              ? `Create playlist · ${selectedTrackIds.length} selected`
              : 'Create playlist'}
          </button>
        </form>

        {selectionMode && (
          <p className="m6-selection-hint" role="status">
            {selectedTrackIds.length > 0
              ? `${selectedTrackIds.length} song${selectedTrackIds.length === 1 ? '' : 's'} selected. Create a playlist above or add them to an existing playlist below.`
              : 'Select songs from your library. You can select all currently visible songs.'}
          </p>
        )}

        {playlists.length > 0 && (
          <>
            <div className="m6-playlist-target">
              <label htmlFor="m6-target-playlist">Add visible library tracks to</label>
              <select
                id="m6-target-playlist"
                value={targetPlaylistId}
                onChange={event => setTargetPlaylistId(event.target.value)}
              >
                <option value="">Choose a playlist</option>
                {playlists.map(playlist => (
                  <option key={playlist.id} value={playlist.id}>{playlist.name}</option>
                ))}
              </select>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => void addVisibleTracks()}
                disabled={!targetPlaylistId || visibleTracks.length === 0}
              >
                Add {visibleTracks.length} tracks
              </button>
            </div>

            <div className="m6-playlist-grid">
              {playlists.map(playlist => {
                const playlistTracks = playlist.trackIds
                  .map(id => trackById.get(id))
                  .filter((track): track is Track => Boolean(track));

                const expanded = expandedPlaylistId === playlist.id;

                const isDeletingPlaylist = deletingPlaylistIds.includes(playlist.id);

                return (
                  <article className={`m6-playlist-card ${isDeletingPlaylist ? 'is-collapsing' : ''}`} key={playlist.id}>
                    <div className="m6-playlist-card-top">
                      <span className="m6-playlist-icon" aria-hidden="true"><AppIcon name="music" size={20} /></span>
                      <div className="m6-playlist-card-meta">
                        <strong>{playlist.name}</strong>
                        <span>{playlistTracks.length} tracks</span>
                      </div>
                    </div>

                    <div className="m6-playlist-actions">
                      <button
                        type="button"
                        className="btn-primary"
                        onClick={() => onPlayPlaylist(playlistTracks)}
                        disabled={!playlistTracks.length}
                      >
                        <AppIcon name="play" size={16} /> Play all
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => setExpandedPlaylistId(expanded ? null : playlist.id)}
                      >
                        {expanded ? 'Hide tracks' : 'View tracks'}
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => void renamePlaylist(playlist)}
                      >
                        Rename
                      </button>
                      <button
                        type="button"
                        className="del-btn"
                        onClick={() => void removePlaylist(playlist)}
                        aria-label={`Delete ${playlist.name}`}
                        title="Delete playlist"
                      >
                        <AppIcon name="close" size={16} />
                      </button>
                    </div>

                    {expanded && (
                      <div className="m6-playlist-track-list">
                        {playlistTracks.length === 0 && (
                          <p className="queue-empty">
                            This playlist is empty. Add tracks using the selector above.
                          </p>
                        )}

                        {playlistTracks.map(track => (
                          <div className="m6-playlist-track" key={track.id}>
                            <button
                              type="button"
                              className="m6-track-name"
                              onClick={() => onPlay(track)}
                            >
                              <strong>{track.title}</strong>
                              <span>{track.artist}</span>
                            </button>
                            <button
                              type="button"
                              className="queue-remove"
                              onClick={() => void removePlaylistTrack(playlist, track)}
                              aria-label={`Remove ${track.title} from ${playlist.name}`}
                            >
                              <AppIcon name="close" size={16} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </>
        )}

        {playlists.length === 0 && (
          <p className="m6-playlist-hint">
            Create a playlist, then add tracks from your library. Playlists are stored on this device.
          </p>
        )}
      </section>

      <div className="library-toolbar">
        <label className="library-search">
          <span className="library-visually-hidden">Search your library</span>
          <span className="library-search-icon" aria-hidden="true"><AppIcon name="search" size={16} /></span>
          <input
            type="search"
            value={query}
            onChange={event => setQuery(event.target.value)}
            placeholder="Search songs, artists, albums…"
            maxLength={120}
            aria-label="Search your library"
          />
          {query && (
            <button
              type="button"
              className="library-clear-search"
              onClick={() => setQuery('')}
              aria-label="Clear search"
            >
              ×
            </button>
          )}
        </label>

        <div className="library-toolbar-controls">
          <div className="library-filter-group" role="group" aria-label="Filter library">
            <button
              type="button"
              className={filter === 'all' ? 'is-active' : ''}
              aria-pressed={filter === 'all'}
              onClick={() => setFilter('all')}
            >
              All <span>{tracks.length}</span>
            </button>
            <button
              type="button"
              className={filter === 'favorites' ? 'is-active' : ''}
              aria-pressed={filter === 'favorites'}
              onClick={() => setFilter('favorites')}
            >
              ★ Favorites <span>{favoriteCount}</span>
            </button>
            <button
              type="button"
              className={filter === 'recent' ? 'is-active' : ''}
              aria-pressed={filter === 'recent'}
              onClick={() => setFilter('recent')}
            >
              Recent <span>{recentCount}</span>
            </button>
            <button
              type="button"
              className={filter === 'most-played' ? 'is-active' : ''}
              aria-pressed={filter === 'most-played'}
              onClick={() => setFilter('most-played')}
            >
              Most played <span>{mostPlayedCount}</span>
            </button>
          </div>

          <label className="library-sort">
            <span>Sort</span>
            <select
              value={sort}
              onChange={event => setSort(event.target.value as LibrarySort)}
              aria-label="Sort library"
            >
              <option value="recent">Recently added</option>
              <option value="title">Title A–Z</option>
              <option value="artist">Artist A–Z</option>
            </select>
          </label>
        </div>
      </div>

      <div className="library-results-row">
        <p className="library-results-count" aria-live="polite">
          Showing {visibleTracks.length} of {tracks.length} {tracks.length === 1 ? 'track' : 'tracks'}
        </p>

        <button
          type="button"
          className={`library-selection-toggle ${selectionMode ? 'is-active' : ''}`}
          aria-pressed={selectionMode}
          onClick={() => {
            if (selectionMode) {
              exitSelectionMode();
            } else {
              setSelectionMode(true);
              setSelectedTrackIds([]);
            }
          }}
        >
          {selectionMode ? 'Cancel selection' : 'Select songs'}
        </button>
      </div>

      {selectionMode && (
        <section className="library-selection-panel" aria-label="Selected songs actions">
          <div className="library-selection-summary">
            <strong>{selectedTrackIds.length} selected</strong>
            <span>Select songs below, or select all currently visible songs.</span>
          </div>

          <div className="library-selection-actions">
            <button
              type="button"
              className="btn-secondary"
              onClick={selectAllVisibleTracks}
              disabled={visibleTracks.length === 0}
            >
              Select all visible ({visibleTracks.length})
            </button>

            <button
              type="button"
              className="btn-secondary"
              onClick={clearSelection}
              disabled={selectedTrackIds.length === 0}
            >
              Clear
            </button>

            {playlists.length > 0 && (
              <>
                <label className="library-visually-hidden" htmlFor="library-selected-playlist">
                  Destination playlist
                </label>
                <select
                  id="library-selected-playlist"
                  value={targetPlaylistId}
                  onChange={event => setTargetPlaylistId(event.target.value)}
                >
                  <option value="">Choose playlist</option>
                  {playlists.map(playlist => (
                    <option key={playlist.id} value={playlist.id}>{playlist.name}</option>
                  ))}
                </select>

                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => void addSelectedTracksToPlaylist()}
                  disabled={!targetPlaylistId || selectedTrackIds.length === 0}
                >
                  Add selected
                </button>
              </>
            )}
          </div>
        </section>
      )}

      {tracks.length === 0 && (
        <p className="empty library-empty-state">
          No songs yet. Search and download something.
        </p>
      )}

      {tracks.length > 0 && visibleTracks.length === 0 && (
        <div className="library-empty-state">
          <strong>No matching tracks</strong>
          <p>Try another search or change the library filter.</p>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => { setQuery(''); setFilter('all'); }}
          >
            Clear filters
          </button>
        </div>
      )}

      <div className="track-list">
        {visibleTracks.map(track => {
          const selected = selectedTrackIds.includes(track.id);
          const isDeleting = deletingIds.includes(track.id);
          const dx = swipeState?.id === track.id ? swipeState.dx : 0;

          return (
            <div
              key={track.id}
              className={`track-swipe-shell ${isDeleting ? 'is-collapsing' : ''} ${dx > 20 ? 'reveal-queue' : dx < -20 ? 'reveal-delete' : ''}`}
            >
              <div className="track-swipe-bg" aria-hidden="true">
                <span className="swipe-action-queue"><AppIcon name="plus" size={16} /> Queue</span>
                <span className="swipe-action-delete">Delete <AppIcon name="trash" size={15} /></span>
              </div>
              <div
                className={`track-row ${selected ? 'is-selected' : ''} ${dx !== 0 ? 'is-swiping' : ''}`}
                style={dx !== 0 ? { transform: `translate3d(${dx}px, 0, 0)` } : undefined}
                onPointerDown={event => handleSwipeDown(track.id, event)}
                onPointerMove={event => handleSwipeMove(track.id, event)}
                onPointerUp={event => handleSwipeUp(track, event)}
                onPointerCancel={event => handleSwipeUp(track, event)}
              >
              {selectionMode && (
                <label className="library-track-select" aria-label={`Select ${track.title}`}>
                  <input
                    type="checkbox"
                    checked={selected}
                    onChange={() => toggleTrackSelection(track.id)}
                  />
                </label>
              )}

              {track.thumbnail && (
                <img src={track.thumbnail} alt="" loading="lazy" />
              )}

              <div
                className="meta"
                role="button"
                tabIndex={0}
                onClick={() => onPlay(track)}
                onKeyDown={event => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onPlay(track);
                  }
                }}
                aria-label={`Play ${track.title}`}
              >
                <div className="title">{track.title}</div>
                <div className="artist">
                  {track.artist}
                  {(track.playCount ?? 0) > 0 ? ` · ${track.playCount} plays` : ''}
                </div>
              </div>

              <button
                type="button"
                className={`library-favorite-btn ${track.isFavorite ? 'is-favorite' : ''}`}
                onClick={() => void toggleFavorite(track)}
                aria-label={
                  track.isFavorite
                    ? `Remove ${track.title} from favorites`
                    : `Add ${track.title} to favorites`
                }
                aria-pressed={track.isFavorite === true}
                title={track.isFavorite ? 'Remove from favorites' : 'Add to favorites'}
              >
                <AppIcon
                  name="star"
                  size={16}
                  fill={track.isFavorite ? 'currentColor' : 'none'}
                />
              </button>

              <button
                type="button"
                className="play-btn"
                onClick={() => onPlay(track)}
                aria-label={`Play ${track.title}`}
              >
                <AppIcon name="play" size={15} fill="currentColor" />
              </button>

              <button
                type="button"
                className="queue-add-btn"
                onClick={() => onQueue(track)}
                aria-label={`Add ${track.title} to queue`}
                title="Add to queue"
              >
                <AppIcon name="plus" size={16} />
              </button>

              <button
                type="button"
                className="del-btn"
                onClick={() => void remove(track)}
                title="Remove"
                aria-label={`Remove ${track.title}`}
              >
                <AppIcon name="trash" size={15} />
              </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
