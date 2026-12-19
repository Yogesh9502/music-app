import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent } from 'react';
import type { Track } from '../lib/db';
import { extractColor } from '../lib/color';
import { AppIcon } from './AppIcon';

type RepeatMode = 'off' | 'one' | 'all';

function fmt(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const minutes = Math.floor(sec / 60);
  const seconds = Math.floor(sec % 60);
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

interface Props {
  track: Track | null;
  audioUrl: string | null;
  queue: Track[];
  shuffle: boolean;
  repeat: RepeatMode;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onEnded: () => void;
  onPlayQueue: (track: Track) => void;
  onRemoveQueue: (id: string) => void;
  onResume: () => void;
  onAccentChange?: (color: string | null) => void;
  onPlayingChange?: (playing: boolean) => void;
}

export function PlayerBar({ track, audioUrl, queue, shuffle, repeat, onToggleShuffle, onCycleRepeat, onNext, onPrevious, onEnded, onPlayQueue, onRemoveQueue, onResume, onAccentChange, onPlayingChange }: Props) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [showQueue, setShowQueue] = useState(false);
  const [volume, setVolume] = useState<number>(() => {
    const stored = Number(localStorage.getItem('player-volume'));
    return Number.isFinite(stored) && stored >= 0 && stored <= 1 ? stored : 1;
  });
  const [accentData, setAccentData] = useState<{ thumbnail: string; color: string | null } | null>(null);
  const seekingRef = useRef(false);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !audioUrl) return;
    audio.src = audioUrl;
    audio.load();
    setCurrentTime(0);
    setDuration(0);
    audio.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    return () => {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    };
  }, [audioUrl]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume;
    localStorage.setItem('player-volume', String(volume));
  }, [volume]);

  useEffect(() => {
    const thumbnail = track?.thumbnail;
    if (!thumbnail) return;

    let active = true;
    extractColor(thumbnail)
      .then(color => {
        if (active) setAccentData({ thumbnail, color });
      })
      .catch(() => {
        if (active) setAccentData({ thumbnail, color: null });
      });

    return () => { active = false; };
  }, [track?.thumbnail]);

  const accent = track?.thumbnail && accentData?.thumbnail === track.thumbnail
    ? accentData.color
    : null;

  useEffect(() => {
    onAccentChange?.(accent);
  }, [accent, onAccentChange]);

  useEffect(() => {
    onPlayingChange?.(playing);
  }, [playing, onPlayingChange]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
      if (event.code === 'Space' && track) {
        event.preventDefault();
        const audio = audioRef.current;
        if (!audio) return;
        if (!audio.getAttribute('src')) {
          onResume();
          return;
        }
        if (audio.paused) audio.play().catch(() => setPlaying(false));
        else audio.pause();
      } else if (event.key.toLowerCase() === 'm' && track) {
        setVolume(current => current === 0 ? 1 : 0);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [track, onResume]);

  function toggle() {
    const audio = audioRef.current;
    if (!audio) return;

    // Restore the selected track only after the user presses Play.
    if (!audio.getAttribute('src') && track) {
      onResume();
      return;
    }

    if (audio.paused) {
      audio.play().catch(() => setPlaying(false));
    } else {
      audio.pause();
    }
  }

  function previous() {
    const audio = audioRef.current;
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      setCurrentTime(0);
      return;
    }
    onPrevious();
  }

  function onSeekDown(event: PointerEvent<HTMLDivElement>) {
    if (!audioRef.current || !duration) return;
    seekingRef.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    onSeekMove(event);
  }

  function onSeekMove(event: PointerEvent<HTMLDivElement>) {
    if (!seekingRef.current || !audioRef.current || !duration) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    const percentage = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    audioRef.current.currentTime = percentage * duration;
    setCurrentTime(percentage * duration);
  }

  function onSeekUp(event: PointerEvent<HTMLDivElement>) {
    seekingRef.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

  const percentage = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const playerStyle = { '--accent-current': track?.thumbnail && accent ? accent : 'var(--accent)' } as CSSProperties;

  return (
    <div className="player-dock">
      {showQueue && (
        <aside className="player-queue-panel" aria-label="Playback queue">
          <div className="queue-heading"><div><strong>Up next</strong><span>{queue.length} {queue.length === 1 ? 'track' : 'tracks'}</span></div><button onClick={() => setShowQueue(false)} aria-label="Close queue"><AppIcon name="close" /></button></div>
          {queue.length === 0 ? <p className="queue-empty">Your queue is empty. Add tracks from your library.</p> : (
            <div className="queue-items">
              {queue.map((item, index) => (
                <div className={`queue-item ${item.id === track?.id ? 'is-current' : ''}`} key={item.id}>
                  {item.thumbnail && <img src={item.thumbnail} alt="" />}
                  <button className="queue-track-meta" onClick={() => onPlayQueue(item)}><strong>{item.title}</strong><span>{item.artist}{item.id === track?.id ? ' · Playing' : ''}</span></button>
                  <button className="queue-remove" onClick={() => onRemoveQueue(item.id)} aria-label={`Remove ${item.title} from queue`}><AppIcon name="close" size={14} /></button>
                  <span className="queue-index">{index + 1}</span>
                </div>
              ))}
            </div>
          )}
        </aside>
      )}
      <div className={`player-bar ${playing ? 'is-playing' : ''}`} style={playerStyle}>
        <audio
          ref={audioRef}
          onTimeUpdate={event => { if (!seekingRef.current) setCurrentTime(event.currentTarget.currentTime); }}
          onLoadedMetadata={event => setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)}
          onEnded={onEnded}
          onPause={() => setPlaying(false)}
          onPlay={() => setPlaying(true)}
        />
        {track ? (
          <>
            {track.thumbnail && <img src={track.thumbnail} alt="" />}
            <div className="meta">
              <div className="title">{track.title}</div>
              <div className="artist">{track.artist}</div>
            </div>
            <div className={`eq-bars player-eq ${playing ? 'is-playing' : ''}`} aria-hidden="true">
              <span /><span /><span /><span />
            </div>
            <div className="player-controls">
              <button
                className={`minor-control ${shuffle ? 'control-active' : ''}`}
                onClick={onToggleShuffle}
                aria-label="Toggle shuffle"
                aria-pressed={shuffle}
                title="Shuffle"
              >
                <AppIcon name="shuffle" />
              </button>

              <button
                className="minor-control"
                onClick={previous}
                aria-label="Previous track"
                title="Previous"
              >
                <AppIcon name="previous" />
              </button>

              <button
                className="play-toggle"
                onClick={toggle}
                aria-label={playing ? 'Pause' : 'Play'}
              >
                <AppIcon name={playing ? 'pause' : 'play'} size={20} />
              </button>

              <button
                className="minor-control"
                onClick={onNext}
                aria-label="Next track"
                title="Next"
              >
                <AppIcon name="next" />
              </button>

              <button
                className={`minor-control ${repeat !== 'off' ? 'control-active' : ''}`}
                onClick={onCycleRepeat}
                aria-label={`Repeat ${repeat}`}
                aria-pressed={repeat !== 'off'}
                title={`Repeat: ${repeat}`}
              >
                <AppIcon name={repeat === 'one' ? 'repeatOne' : 'repeat'} />
              </button>
            </div>
            <div className="seek-area">
              <div className="seek-bar" role="slider" aria-label="Playback position" aria-valuemin={0} aria-valuemax={Math.floor(duration)} aria-valuenow={Math.floor(currentTime)} tabIndex={0} onPointerDown={onSeekDown} onPointerMove={onSeekMove} onPointerUp={onSeekUp} onPointerCancel={onSeekUp} onKeyDown={event => {
                if (!audioRef.current) return;
                if (event.key === 'ArrowRight') audioRef.current.currentTime = Math.min(duration, currentTime + 5);
                if (event.key === 'ArrowLeft') audioRef.current.currentTime = Math.max(0, currentTime - 5);
              }}>
                <div className="seek-fill" style={{ width: `${percentage}%` }} /><div className="seek-thumb" style={{ left: `${percentage}%` }} />
              </div>
              <div className="seek-time">{fmt(currentTime)} / {fmt(duration)}</div>
            </div>
            <div className="volume-area">
              <span className="vol-icon">
                <AppIcon name={volume === 0 ? 'volumeMuted' : 'volume'} />
              </span>

              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={volume}
                onChange={event => setVolume(Number(event.target.value))}
                className="vol-slider"
                aria-label="Volume"
              />
            </div>
            <button className={`queue-toggle ${showQueue ? 'control-active' : ''}`} onClick={() => setShowQueue(value => !value)} aria-expanded={showQueue} aria-label="Show playback queue" title="Queue"><AppIcon name="queue" /><span>{queue.length}</span></button>
          </>
        ) : (
          <><div className="meta empty">Nothing playing</div><button className="queue-toggle" onClick={() => setShowQueue(value => !value)} aria-expanded={showQueue} aria-label="Show playback queue" title="Queue"><AppIcon name="queue" /><span>{queue.length}</span></button></>
        )}
      </div>
    </div>
  );
}
