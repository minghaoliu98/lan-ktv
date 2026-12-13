// 从任意文本中解析 YouTube videoId
const ID = '([A-Za-z0-9_-]{11})';
const PATTERNS = [
  new RegExp(`(?:youtube\\.com|youtube-nocookie\\.com)/(?:watch\\?(?:[^\\s#]*&)?v=|embed/|shorts/|live/|v/)${ID}`, 'i'),
  new RegExp(`youtu\\.be/${ID}`, 'i'),
];

export function parseYouTubeId(text: string): string | null {
  if (!text) return null;
  for (const re of PATTERNS) {
    const m = text.match(re);
    if (m) return m[1];
  }
  return null;
}

export function thumbUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;
}

export function formatDuration(sec: number | null | undefined): string {
  if (sec == null || !isFinite(sec)) return '';
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return (h ? `${h}:` : '') + `${mm}:${String(r).padStart(2, '0')}`;
}
