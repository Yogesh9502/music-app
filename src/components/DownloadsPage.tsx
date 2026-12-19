import { useEffect, useState } from 'react';
import {
  clearFinished,
  pauseDownload,
  removeDownload,
  resumeDownload,
  retryDownload,
  useDownloads,
} from '../lib/downloads';
import { getAllTracks, type Track } from '../lib/db';
import { AppIcon } from './AppIcon';
import { getAudioStorageUsage, getStorageEstimate } from '../lib/storage';

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDate(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(timestamp);
}

export function DownloadsPage() {
  const downloads = useDownloads();
  const [history, setHistory] = useState<Track[]>([]);
  const [musicBytes, setMusicBytes] = useState(0);
  const [quotaBytes, setQuotaBytes] = useState(0);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const hasFinished = downloads.some(download => download.status === 'done' || download.status === 'error');
  const completedCount = downloads.filter(download => download.status === 'done').length;

  useEffect(() => {
    let active = true;
    async function refreshHistory() {
      try {
        const tracks = await getAllTracks();
        const bytes = await getAudioStorageUsage(tracks.map(track => track.id));
        const estimate = await getStorageEstimate().catch(() => ({ used: 0, quota: 0 }));
        if (active) {
          setHistory(tracks.sort((a, b) => b.downloadedAt - a.downloadedAt));
          setMusicBytes(bytes);
          setQuotaBytes(estimate.quota);
          setHistoryError(null);
        }
      } catch (error) {
        if (active) setHistoryError(error instanceof Error ? error.message : 'Could not load download history.');
      }
    }
    void refreshHistory();
    window.addEventListener('offline-music-library-updated', refreshHistory);
    return () => {
      active = false;
      window.removeEventListener('offline-music-library-updated', refreshHistory);
    };
  }, [completedCount]);

  return (
    <div className="downloads-page">
      <section className="storage-summary" aria-label="Music storage usage">
        <div className="storage-summary-copy">
          <span className="card-kicker">OFFLINE STORAGE</span>
          <strong>{formatBytes(musicBytes)}</strong>
          <span>Music files saved on this device · {history.length} tracks</span>
        </div>
        {quotaBytes > 0 && (
          <div className="storage-quota">
            <span>Browser storage allowance</span>
            <strong>{formatBytes(quotaBytes)}</strong>
            <div className="storage-quota-track"><span style={{ width: `${Math.min(100, (musicBytes / quotaBytes) * 100)}%` }} /></div>
          </div>
        )}
      </section>

      <section className="download-queue-section">
        <div className="section-heading-row">
          <div>
            <span className="card-kicker">DOWNLOAD MANAGER</span>
            <h2>Queue</h2>
          </div>
          {hasFinished && <button className="btn-secondary" onClick={clearFinished}>Clear finished</button>}
        </div>

        {downloads.length === 0 && <p className="empty">No active downloads. Search for a song to start.</p>}

        <div className="download-list">
          {downloads.map(download => (
            <div key={download.id} className={`download-row status-${download.status}`}>
              {download.thumbnail && <img src={download.thumbnail} alt="" loading="lazy" />}
              <div className="meta">
                <div className="title">{download.title}</div>
                <div className="artist">
                  {download.artist}
                  {download.status === 'downloading' && download.bytesDownloaded > 0 && (
                    <> · {formatBytes(download.bytesDownloaded)}{download.totalBytes > 0 && ` / ~${formatBytes(download.totalBytes)}`}</>
                  )}
                </div>
                {download.status === 'error' && download.error && (
                  <div className="error-inline" title={download.error}>{download.error}</div>
                )}
              </div>

              <div className="download-status">
                {download.status === 'pending' && <span className="pending-tag">Queued</span>}
                {download.status === 'paused' && <span className="paused-tag">Paused</span>}
                {download.status === 'downloading' && (
                  <>
                    <div className="progress-bar"><div className="progress-fill" style={{ width: `${download.progress}%` }} /></div>
                    <span className="progress-text">{download.progress}%</span>
                  </>
                )}
                {download.status === 'done' && <span className="done-tag">
                  <AppIcon name="check" size={14} /> Done
                </span>}
                {download.status === 'error' && <span className="error-tag" title={download.error}>Failed</span>}
              </div>

              <div className="download-row-actions">
                {(download.status === 'downloading' || download.status === 'pending') && (
                  <button onClick={() => pauseDownload(download.id)} aria-label={`Pause ${download.title}`}>Pause</button>
                )}
                {download.status === 'paused' && (
                  <button onClick={() => resumeDownload(download.id)}>Resume</button>
                )}
                {download.status === 'error' && (
                  <button onClick={() => retryDownload(download.id)}>Retry</button>
                )}
                {download.status !== 'done' && (
                  <button className="del-btn" onClick={() => removeDownload(download.id)} title="Cancel download" aria-label={`Cancel ${download.title}`}><AppIcon name="close" size={16} /></button>
                )}
              </div>
            </div>
          ))}
        </div>
        <p className="storage-note">Pausing stops the current transfer. Resuming starts that track again from the beginning.</p>
      </section>

      <section className="download-history-section">
        <div className="section-heading-row">
          <div>
            <span className="card-kicker">YOUR COLLECTION</span>
            <h2>Download history</h2>
          </div>
          <span className="history-count">{history.length} saved</span>
        </div>
        {historyError && <div className="error" role="alert">{historyError}</div>}
        {history.length === 0 ? (
          <p className="empty">Completed downloads will appear here and remain available after a browser refresh.</p>
        ) : (
          <div className="download-list">
            {history.map(track => (
              <div key={track.id} className="download-row history-row">
                {track.thumbnail && <img src={track.thumbnail} alt="" loading="lazy" />}
                <div className="meta">
                  <div className="title">{track.title}</div>
                  <div className="artist">{track.artist}</div>
                </div>
                <div className="history-date">{formatDate(track.downloadedAt)}</div>
                <span className="done-tag"><AppIcon name="check" size={14} /> Saved</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
