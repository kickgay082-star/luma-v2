import { VideoSourceType } from '@luma/shared';

export interface ReadyMovieItem {
  id: string;
  title: string;
  subtitle: string;
  quality: string;
  sourceType: VideoSourceType;
  url: string;
  custom?: boolean;
}

export const BUILTIN_READY_MOVIES: ReadyMovieItem[] = [
  {
    id: 'bbb-1080p60',
    title: 'Big Buck Bunny (1080p 60 FPS)',
    subtitle: 'Animasyon · Yüksek akıcılık 60 FPS direkt MP4',
    quality: '1080p · 60 FPS',
    sourceType: 'mp4',
    url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
  },
  {
    id: 'tears-of-steel',
    title: 'Tears of Steel (Bilim Kurgu)',
    subtitle: 'Blender Open Movie · 1080p direkt MP4',
    quality: '1080p · HD',
    sourceType: 'mp4',
    url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4',
  },
  {
    id: 'sintel-hd',
    title: 'Sintel (Fantastik Macera)',
    subtitle: 'Blender Open Movie · 1080p direkt MP4',
    quality: '1080p · HD',
    sourceType: 'mp4',
    url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4',
  },
  {
    id: 'elephants-dream',
    title: 'Elephants Dream (Kısa Film)',
    subtitle: 'Bilim Kurgu · Direkt MP4',
    quality: '1080p · HD',
    sourceType: 'mp4',
    url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ElephantsDream.mp4',
  },
];

const CUSTOM_MOVIES_KEY = 'luma_custom_ready_movies_v1';

export function loadCustomReadyMovies(): ReadyMovieItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_MOVIES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCustomReadyMovies(items: ReadyMovieItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CUSTOM_MOVIES_KEY, JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
}
