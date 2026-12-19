import type { FormEvent } from 'react';
import type { SearchState } from '../lib/api';
import { useEffect, useState } from 'react';
import { getTrackBySourceId } from '../lib/db';
import { getErrorMessage, searchSongs } from '../lib/api';
import { enqueueDownload, useDownloads } from '../lib/downloads';
import { showToast } from '../lib/toast';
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
      {loading && (
        <div className="skeleton-list" aria-busy="true" aria-label="Searching songs">
          {[0, 1, 2, 3, 4].map(index => (
            <div className="skeleton-row" key={index}>
              <div className="skeleton-thumb shimmer" />
              <div className="skeleton-meta">
                <div className="skeleton-line shimmer" style={{ width: `${62 + (index % 3) * 11}%` }} />
                <div className="skeleton-line short shimmer" style={{ width: `${34 + (index % 2) * 14}%` }} />
              </div>
              <div className="skeleton-pill shimmer" />
            </div>
          ))}
        </div>
      )}
      {!loading && !error && query.trim() && results.length === 0 && (
        <p className="empty">No results yet. Run a search to find songs.</p>
      )}

      {!loading && <div className="result-list">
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
                <span className="done-tag btn-morph-done"><AppIcon name="check" size={14} /> In library</span>
              ) : download?.status === 'downloading' ? (
                <span className="btn-morph-progress" style={{ '--p': `${download.progress}%` } as React.CSSProperties}>
                  <span className="btn-morph-fill" />
                  <span className="btn-morph-label">{download.progress}%</span>
                </span>
              ) : download?.status === 'pending' ? (
                <span className="pending-tag"><AppIcon name="clock" size={13} /> Queued</span>
              ) : download?.status === 'error' ? (
                <button className="btn-secondary" onClick={() => { void enqueueDownload(result); showToast(`Retrying “${result.title}”`, 'info', 2000); }}><AppIcon name="refresh" size={15} /> Retry</button>
              ) : (
                <button className="btn-primary" onClick={() => { void enqueueDownload(result); showToast(`Queued “${result.title}”`, 'success', 2200); }}><AppIcon name="downloads" size={15} /> Download</button>
              )}
            </div>
          );
        })}
      </div>}
    </div>
  );
}
