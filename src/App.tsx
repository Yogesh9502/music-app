import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { SearchPage } from './components/SearchPage';
import { LibraryPage } from './components/LibraryPage';
import { DownloadsPage } from './components/DownloadsPage';
import { SpotifyImport } from './components/SpotifyImport';
import { SettingsPage } from './components/SettingsPage';
import { PlayerBar } from './components/PlayerBar';
import type { Track } from './lib/db';
import { getAllTracks, markTrackPlayed } from './lib/db';
import { loadAudioURL } from './lib/storage';
import { checkServer, getErrorMessage, type SearchState } from './lib/api';
import { initializeDownloads, useDownloads } from './lib/downloads';
import { AppIcon } from './components/AppIcon';
import { ToastStack } from './components/ToastStack';
import { showToast } from './lib/toast';
import './styles.css';

type Tab = 'library' | 'search' | 'spotify' | 'downloads' | 'settings';
type RepeatMode = 'off' | 'one' | 'all';
interface SavedPlayerState {
  queueIds: string[];
  currentId: string | null;
  shuffle: boolean;
  repeat: RepeatMode;
}

const PLAYER_STATE_KEY = 'offline-wave-player-state';

const pageCopy: Record<Tab, { eyebrow: string; title: string; description: string }> = {
  library: { eyebrow: 'YOUR COLLECTION', title: 'Your library', description: 'All your downloaded music, ready to play offline.' },
  search: { eyebrow: 'DISCOVER MUSIC', title: 'Find your next track', description: 'Search YouTube and add music to your offline collection.' },
  spotify: { eyebrow: 'PLAYLIST IMPORT', title: 'Bring your playlists', description: 'Paste a Spotify playlist and queue its tracks for download.' },
  downloads: { eyebrow: 'DOWNLOAD MANAGER', title: 'Your downloads', description: 'Track progress, retry failed items, and manage your queue.' },
  settings: { eyebrow: 'DEVICE STORAGE', title: 'Storage & folders', description: 'Choose where your exported music and playlist folders are organized.' },
};

function readPlayerState(): SavedPlayerState | null {
  try {
    const raw = localStorage.getItem(PLAYER_STATE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<SavedPlayerState>;
    return {
      queueIds: Array.isArray(value.queueIds) ? value.queueIds.filter((id): id is string => typeof id === 'string') : [],
      currentId: typeof value.currentId === 'string' ? value.currentId : null,
      shuffle: value.shuffle === true,
      repeat: value.repeat === 'one' || value.repeat === 'all' ? value.repeat : 'off',
    };
  } catch {
    return null;
  }
}

export default function App() {
  const [tab, setTab] = useState<Tab>('library');
  const [current, setCurrent] = useState<Track | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [queue, setQueue] = useState<Track[]>([]);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<RepeatMode>('off');
  const [queueReady, setQueueReady] = useState(false);
  const [serverOnline, setServerOnline] = useState(false);
  const [playError, setPlayError] = useState<string | null>(null);
  const [search, setSearch] = useState<SearchState>({ query: '', results: [], loading: false, error: null });
  const [ambientColor, setAmbientColor] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const navRef = useRef<HTMLElement | null>(null);
  const [pillStyle, setPillStyle] = useState<CSSProperties>({ opacity: 0 });

  const downloads = useDownloads();
  const activeDownload = downloads.find(download => download.status === 'downloading');
  const pendingCount = downloads.filter(download => download.status === 'pending').length;
  const activeCount = (activeDownload ? 1 : 0) + pendingCount;
  const copy = pageCopy[tab];

  useEffect(() => {
    void initializeDownloads().catch(error => {
      setPlayError(getErrorMessage(error, 'Could not restore your download queue.'));
    });
  }, []);

  useEffect(() => {
    let active = true;
    async function restorePlayer() {
      try {
        const saved = readPlayerState();
        const tracks = await getAllTracks();
        if (!active) return;
        const byId = new Map(tracks.map(track => [track.id, track]));
        const restoredQueue = (saved?.queueIds ?? []).map(id => byId.get(id)).filter((track): track is Track => Boolean(track));
        setQueue(restoredQueue);
        setShuffle(saved?.shuffle ?? false);
        setRepeat(saved?.repeat ?? 'off');
        const restoredCurrent = saved?.currentId ? byId.get(saved.currentId) : undefined;
        if (restoredCurrent) {
          setCurrent(restoredCurrent);
          // const url = await loadAudioURL(restoredCurrent.id);
          // if (active) setAudioUrl(url);
        }
      } catch (error) {
        if (active) setPlayError(getErrorMessage(error, 'Could not restore the player.'));
      } finally {
        if (active) setQueueReady(true);
      }
    }
    void restorePlayer();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!queueReady) return;
    const saved: SavedPlayerState = {
      queueIds: queue.map(track => track.id),
      currentId: current?.id ?? null,
      shuffle,
      repeat,
    };
    localStorage.setItem(PLAYER_STATE_KEY, JSON.stringify(saved));
  }, [queue, current, shuffle, repeat, queueReady]);

  useEffect(() => {
    let active = true;
    const refreshServerStatus = async () => {
      const online = await checkServer();
      if (active) setServerOnline(online);
    };
    void refreshServerStatus();
    const interval = window.setInterval(refreshServerStatus, 10_000);
    return () => { active = false; window.clearInterval(interval); };
  }, []);

  useEffect(() => () => {
    if (audioUrl) URL.revokeObjectURL(audioUrl);
  }, [audioUrl]);

  async function startTrack(track: Track, addToQueue = true) {
    try {
      const url = await loadAudioURL(track.id);
      void markTrackPlayed(track.id).catch(() => undefined);
      setPlayError(null);
      if (addToQueue) {
        setQueue(existing => existing.some(item => item.id === track.id) ? existing : [...existing, track]);
      }
      setCurrent(track);
      setAudioUrl(url);
    } catch (error) {
      setPlayError(getErrorMessage(error, 'Could not open this downloaded audio file.'));
    }
  }

  useLayoutEffect(() => {
    const updatePill = () => {
      const nav = navRef.current;
      if (!nav) return;
      const activeBtn = nav.querySelector<HTMLButtonElement>('button.active');
      if (!activeBtn) {
        setPillStyle({ opacity: 0 });
        return;
      }
      setPillStyle({
        opacity: 1,
        width: `${activeBtn.offsetWidth}px`,
        height: `${activeBtn.offsetHeight}px`,
        transform: `translate3d(${activeBtn.offsetLeft}px, ${activeBtn.offsetTop}px, 0)`,
      });
    };
    updatePill();
    window.addEventListener('resize', updatePill);
    return () => window.removeEventListener('resize', updatePill);
  }, [tab, activeCount]);

  function addToQueue(track: Track) {
    setQueue(existing => {
      if (existing.some(item => item.id === track.id)) {
        showToast(`“${track.title}” is already in queue`, 'info', 2000);
        return existing;
      }
      showToast(`Added “${track.title}” to queue`, 'success', 2200);
      return [...existing, track];
    });
  }

  async function playNext(ended = false) {
    if (!queue.length) return;
    if (ended && repeat === 'one' && current) {
      await startTrack(current, false);
      return;
    }
    if (!current) {
      await startTrack(queue[0], false);
      return;
    }
    const currentIndex = queue.findIndex(track => track.id === current.id);
    let next: Track | undefined;
    if (shuffle && queue.length > 1) {
      const choices = queue.filter(track => track.id !== current.id);
      next = choices[Math.floor(Math.random() * choices.length)];
    } else if (currentIndex >= 0 && currentIndex < queue.length - 1) {
      next = queue[currentIndex + 1];
    } else if (repeat === 'all' || (!ended && currentIndex === -1)) {
      next = queue[0];
    }
    if (next) await startTrack(next, false);
    else if (ended) setCurrent(null);
  }

  async function playPrevious() {
    if (!current || !queue.length) return;
    const index = queue.findIndex(track => track.id === current.id);
    if (index > 0) await startTrack(queue[index - 1], false);
    else if (repeat === 'all' && queue.length) await startTrack(queue[queue.length - 1], false);
    else await startTrack(current, false);
  }

  function removeFromQueue(id: string) {
    setQueue(existing => existing.filter(track => track.id !== id));
  }

  const shellStyle = ambientColor
    ? ({ '--ambient-color': ambientColor } as CSSProperties)
    : undefined;

  return (
    <div className="app-shell" style={shellStyle}>
      <div className="ambient-backdrop" aria-hidden="true">
        <div className="ambient-orb ambient-orb-1" />
        <div className="ambient-orb ambient-orb-2" />
        <div className="ambient-grid" />
      </div>
      <header className="app-header">
        <div className="brand-lockup">
          <div className="brand-mark" aria-hidden="true">
            <AppIcon name="brand" size={24} />
          </div>
          <div className="brand-copy">
            <span className="brand-name">OFFLINE<span>WAVE</span></span>
            <span className="brand-caption">YOUR MUSIC. YOUR SPACE.</span>
          </div>
        </div>

        <nav ref={navRef} className="main-nav" aria-label="Main navigation">
          <span className="nav-pill-indicator" style={pillStyle} aria-hidden="true" />
          <button
            className={tab === 'library' ? 'active' : ''}
            onClick={() => setTab('library')}
            aria-current={tab === 'library' ? 'page' : undefined}
          >
            <AppIcon name="library" size={16} className="nav-icon-svg" />
            <span>Library</span>
          </button>

          <button
            className={tab === 'search' ? 'active' : ''}
            onClick={() => setTab('search')}
            aria-current={tab === 'search' ? 'page' : undefined}
          >
            <AppIcon name="search" size={16} className="nav-icon-svg" />
            <span>Discover</span>
          </button>

          <button
            className={tab === 'spotify' ? 'active' : ''}
            onClick={() => setTab('spotify')}
            aria-current={tab === 'spotify' ? 'page' : undefined}
          >
            <AppIcon name="spotify" size={16} className="nav-icon-svg spotify-nav-icon" />
            <span>Spotify</span>
          </button>

          <button
            className={tab === 'downloads' ? 'active' : ''}
            onClick={() => setTab('downloads')}
            aria-current={tab === 'downloads' ? 'page' : undefined}
          >
            <AppIcon name="downloads" size={16} className="nav-icon-svg" />
            <span>Downloads</span>
            {activeCount > 0 && <span className="badge">{activeCount}</span>}
          </button>

          <button
            className={tab === 'settings' ? 'active' : ''}
            onClick={() => setTab('settings')}
            aria-current={tab === 'settings' ? 'page' : undefined}
          >
            <AppIcon name="settings" size={16} className="nav-icon-svg" />
            <span>Settings</span>
          </button>
        </nav>
        <div className={`server-status ${serverOnline ? 'online' : 'offline'}`} title={serverOnline ? 'Download server connected' : 'Download server offline'}><span className="server-dot" /><span>{serverOnline ? 'Server online' : 'Server offline'}</span></div>
      </header>

      {activeDownload && tab !== 'downloads' && (
        <button className="download-strip" onClick={() => setTab('downloads')}>
          <span className="strip-symbol">
            <AppIcon name="downloads" size={16} />
          </span>
          <span className="strip-label">Downloading <strong>{activeDownload.title}</strong>{activeDownload.progress > 0 && ` · ${activeDownload.progress}%`}{pendingCount > 0 && ` · ${pendingCount} more queued`}</span><span className="strip-open">
            View queue <AppIcon name="external" size={14} />
          </span><span className="strip-track"><span style={{ width: `${activeDownload.progress}%` }} /></span>
        </button>
      )}

      <main className="app-main">
        <div className="page-heading"><div><div className="eyebrow">{copy.eyebrow}</div><h1>{copy.title}</h1><p>{copy.description}</p></div><div className={`heading-orbit ${isPlaying ? 'is-playing' : ''}`} aria-hidden="true">
          {isPlaying ? (
            <div className="eq-bars is-playing">
              <span /><span /><span /><span />
            </div>
          ) : (
            <AppIcon name="music" size={28} />
          )}
        </div></div>
        {playError && <div className="error" role="alert">{playError}</div>}
        <section className={`tab-panel ${tab === 'library' ? 'is-active' : ''}`} hidden={tab !== 'library'} aria-hidden={tab !== 'library'}><LibraryPage onPlay={track => void startTrack(track)} onQueue={addToQueue} onPlayPlaylist={tracks => { if (!tracks.length) return; setQueue(tracks); void startTrack(tracks[0], false); }} /></section>
        <section className={`tab-panel ${tab === 'search' ? 'is-active' : ''}`} hidden={tab !== 'search'} aria-hidden={tab !== 'search'}><SearchPage state={search} setState={setSearch} /></section>
        <section className={`tab-panel ${tab === 'spotify' ? 'is-active' : ''}`} hidden={tab !== 'spotify'} aria-hidden={tab !== 'spotify'}><SpotifyImport /></section>
        <section className={`tab-panel ${tab === 'downloads' ? 'is-active' : ''}`} hidden={tab !== 'downloads'} aria-hidden={tab !== 'downloads'}><DownloadsPage /></section>
        <section className={`tab-panel ${tab === 'settings' ? 'is-active' : ''}`} hidden={tab !== 'settings'} aria-hidden={tab !== 'settings'}><SettingsPage /></section>
      </main>

      <ToastStack />
      <PlayerBar
        track={current}
        audioUrl={audioUrl}
        queue={queue}
        shuffle={shuffle}
        repeat={repeat}
        onToggleShuffle={() => setShuffle(value => !value)}
        onCycleRepeat={() => setRepeat(value => value === 'off' ? 'all' : value === 'all' ? 'one' : 'off')}
        onNext={() => void playNext(false)}
        onPrevious={() => void playPrevious()}
        onEnded={() => void playNext(true)}
        onPlayQueue={track => void startTrack(track, false)}
        onRemoveQueue={removeFromQueue}
        onResume={() => {
          if (current) void startTrack(current, false);
        }}
        onAccentChange={setAmbientColor}
        onPlayingChange={setIsPlaying}
      />
    </div>
  );
}
