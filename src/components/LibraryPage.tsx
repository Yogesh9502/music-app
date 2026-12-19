
import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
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

    try {
      await deleteCustomPlaylist(playlist.id);
      await deletePlaylistFolder(playlist.id).catch(() => undefined);

      if (targetPlaylistId === playlist.id) setTargetPlaylistId('');
      if (expandedPlaylistId === playlist.id) setExpandedPlaylistId(null);

      await refresh();
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : 'Could not delete this playlist.');
    }
  }

  async function remove(track: Track) {
    try {
      await deleteAudio(track.id).catch(() => undefined);
      await deleteTrack(track.id);
      await removeMirroredLibraryTrack(track.id).catch(() => undefined);
      await syncAllPlaylistFolders().catch(() => undefined);
      setSelectedTrackIds(current => current.filter(id => id !== track.id));
      await refresh();
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : 'Could not remove this track.');
    }
  }

  const favoriteCount = tracks.filter(track => track.isFavorite === true).length;
  const recentCount = tracks.filter(track => Boolean(track.lastPlayedAt)).length;
  const mostPlayedCount = tracks.filter(track => (track.playCount ?? 0) > 0).length;
  const trackById = useMemo(
    () => new Map(tracks.map(track => [track.id, track])),
    [tracks],
  );

  return (
    <div className="library-page">
      {error && <div className="error" role="alert">{error}</div>}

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
            ＋ {selectionMode && selectedTrackIds.length > 0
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

                return (
                  <article className="m6-playlist-card" key={playlist.id}>
                    <div className="m6-playlist-card-top">
                      <span className="m6-playlist-icon" aria-hidden="true">♫</span>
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
          <span className="library-search-icon" aria-hidden="true">⌕</span>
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

          return (
            <div
              key={track.id}
              className={`track-row ${selected ? 'is-selected' : ''}`}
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
                ▶
              </button>

              <button
                type="button"
                className="queue-add-btn"
                onClick={() => onQueue(track)}
                aria-label={`Add ${track.title} to queue`}
                title="Add to queue"
              >
                ＋
              </button>

              <button
                type="button"
                className="del-btn"
                onClick={() => void remove(track)}
                title="Remove"
                aria-label={`Remove ${track.title}`}
              >
                ✕
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
