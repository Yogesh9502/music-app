import { useEffect, useState } from 'react';
import { getAllTracks, deleteTrack, type Track } from '../lib/db';
import { deleteAudio } from '../lib/storage';

export function LibraryPage({ onPlay, onQueue }: { onPlay: (track: Track) => void; onQueue: (track: Track) => void }) {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getAllTracks()
      .then(savedTracks => {
        if (active) setTracks(savedTracks);
      })
      .catch(error => {
        if (active) setError(error instanceof Error ? error.message : 'Could not load your library.');
      });
    return () => { active = false; };
  }, []);

  async function refresh() {
    try {
      setTracks(await getAllTracks());
      setError(null);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not refresh your library.');
    }
  }

  async function remove(track: Track) {
    try {
      await deleteAudio(track.id).catch(() => undefined);
      await deleteTrack(track.id);
      await refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not remove this track.');
    }
  }

  return (
    <div className="library-page">
      {error && <div className="error" role="alert">{error}</div>}
      {tracks.length === 0 && <p className="empty">No songs yet. Search and download something.</p>}
      <div className="track-list">
        {tracks.map(track => (
          <div key={track.id} className="track-row">
            {track.thumbnail && <img src={track.thumbnail} alt="" loading="lazy" />}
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
              <div className="artist">{track.artist}</div>
            </div>
            <button className="play-btn" onClick={() => onPlay(track)} aria-label={`Play ${track.title}`}>▶</button>
            <button className="queue-add-btn" onClick={() => onQueue(track)} aria-label={`Add ${track.title} to queue`} title="Add to queue">＋</button>
            <button className="del-btn" onClick={() => remove(track)} title="Remove" aria-label={`Remove ${track.title}`}>✕</button>
          </div>
        ))}
      </div>
    </div>
  );
}
