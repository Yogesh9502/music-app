import type { FormEvent } from 'react';
import type { SearchState } from '../lib/api';
import { useEffect, useState } from 'react';
import { getTrackBySourceId } from '../lib/db';
import { getErrorMessage, searchSongs } from '../lib/api';
import { enqueueDownload, useDownloads } from '../lib/downloads';
import { AppIcon } from './AppIcon';

interface Props {
  state: SearchState;
  setState: React.Dispatch<React.SetStateAction<SearchState>>;
}

export function SearchPage({ state, setState }: Props) {
  const downloads = useDownloads();
  const [savedSourceIds, setSavedSourceIds] = useState<Set<string>>(() => new Set());
  const completedCount = downloads.filter(download => download.status === 'done').length;
  const { query, results, loading, error } = state;

  useEffect(() => {
    let active = true;
    Promise.all(results.map(async result => (await getTrackBySourceId(result.id)) ? result.id : null))
      .then(ids => { if (active) setSavedSourceIds(new Set(ids.filter((id): id is string => id !== null))); })
      .catch(() => { if (active) setSavedSourceIds(new Set()); });
    return () => { active = false; };
  }, [results, completedCount]);

  async function runSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const searchQuery = query.trim();
    if (!searchQuery || loading) return;

    setState(current => ({ ...current, loading: true, error: null, results: [] }));
    try {
      const searchResults = await searchSongs(searchQuery);
      setState(current => ({ ...current, results: searchResults, loading: false }));
    } catch (searchError) {
      setState(current => ({ ...current, error: getErrorMessage(searchError, 'Search failed.'), loading: false }));
    }
  }

  function statusOf(sourceId: string) {
    return downloads.find(download => download.sourceId === sourceId);
  }

  return (
    <div className="search-page">
      <form onSubmit={runSearch} className="search-bar">
        <input
          value={query}
          onChange={event => setState(current => ({ ...current, query: event.target.value }))}
          placeholder="Song name or artist…"
          maxLength={200}
        />
        <button type="submit" disabled={loading || !query.trim()}>{loading ? 'Searching…' : 'Search'}</button>
      </form>

      {error && <div className="error" role="alert">{error}</div>}
      {!loading && !error && query.trim() && results.length === 0 && (
        <p className="empty">No results yet. Run a search to find songs.</p>
      )}

      <div className="result-list">
        {results.map(result => {
          const download = statusOf(result.id);
          const alreadySaved = savedSourceIds.has(result.id);
          return (
            <div key={result.id} className="result-row">
              {result.thumbnail && <img src={result.thumbnail} alt="" loading="lazy" />}
              <div className="meta">
                <div className="title">{result.title}</div>
                <div className="artist">{result.artist}</div>
              </div>
              <div className="duration">
                {Math.floor(result.duration / 60)}:{String(result.duration % 60).padStart(2, '0')}
              </div>
              {download?.status === 'done' || alreadySaved ? (
                <span className="done-tag"><AppIcon name="check" size={14} /> In library</span>
              ) : download?.status === 'downloading' ? (
                <span className="dl-progress">{download.progress}%</span>
              ) : download?.status === 'pending' ? (
                <span className="pending-tag">Queued</span>
              ) : download?.status === 'error' ? (
                <button onClick={() => void enqueueDownload(result)}><AppIcon name="refresh" size={16} /> Retry</button>
              ) : (
                <button onClick={() => void enqueueDownload(result)}><AppIcon name="downloads" size={16} /> Download</button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
