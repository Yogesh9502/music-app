import {
  ArrowUpRight,
  AudioWaveform,
  Check,
  Clock,
  Database,
  Disc,
  Download,
  ExternalLink,
  Library,
  ListMusic,
  Music,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Repeat1,
  Search,
  Settings,
  Shuffle,
  SkipBack,
  SkipForward,
  Star,
  Trash2,
  Volume2,
  VolumeX,
  X,
  type LucideIcon,
} from 'lucide-react';

const icons = {
  brand: AudioWaveform,
  library: Library,
  search: Search,
  spotify: Disc,
  downloads: Download,
  settings: Settings,
  external: ExternalLink,
  arrowUpRight: ArrowUpRight,
  music: Music,
  plus: Plus,
  play: Play,
  close: X,
  star: Star,
  shuffle: Shuffle,
  previous: SkipBack,
  pause: Pause,
  next: SkipForward,
  repeat: Repeat,
  repeatOne: Repeat1,
  volume: Volume2,
  volumeMuted: VolumeX,
  queue: ListMusic,
  check: Check,
  refresh: RefreshCw,
  storage: Database,
  clock: Clock,
  trash: Trash2,
  edit: Pencil,
} satisfies Record<string, LucideIcon>;

export type AppIconName = keyof typeof icons;

interface AppIconProps {
  name: AppIconName;
  size?: number;
  strokeWidth?: number;
  fill?: string;
  className?: string;
}

export function AppIcon({
  name,
  size = 18,
  strokeWidth = 2,
  fill = 'none',
  className,
}: AppIconProps) {
  const Icon = icons[name];

  return (
    <Icon
      size={size}
      strokeWidth={strokeWidth}
      fill={fill}
      className={className}
      aria-hidden="true"
      focusable="false"
      style={{
        display: 'inline-block',
        verticalAlign: 'middle',
        flexShrink: 0,
      }}
    />
  );
}
