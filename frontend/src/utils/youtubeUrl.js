const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'www.youtu.be', 'youtube-nocookie.com', 'www.youtube-nocookie.com']);

/** True only for a real http(s) YouTube link, judged by the parsed hostname. */
export function isYouTubeUrl(value) {
  if (!value || typeof value !== 'string') return false;
  try {
    const url = new URL(value.trim());
    return (url.protocol === 'https:' || url.protocol === 'http:') && YOUTUBE_HOSTS.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** True when the exercise has something a YouTube player can open: a YouTube URL or a video id. */
export function hasExerciseVideo(exercise) {
  if (!exercise) return false;
  const url = exercise.video_url || exercise.youtube_url;
  if (url) return isYouTubeUrl(url) || /^[\w-]{11}$/.test(String(url).trim());
  return /^[\w-]{11}$/.test(String(exercise.video_id || '').trim());
}
