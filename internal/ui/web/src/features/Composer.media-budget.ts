// Matches internal/ui/media.go. Reserve muxing headroom and audio before
// assigning the video bitrate; refuse unusable quality before codec work.
// The target also stays below the source's own rate: a result is used only when
// it is at least 20% smaller, so aim for 70%. 0 means that is not possible at
// usable quality: keep the original without starting a codec.
export function videoBitrate(duration: number, audio: boolean, size: number, cap = 32 * 1024 * 1024): number | null {
  if (!(duration > 0 && duration <= 300) || !Number.isFinite(cap) || cap <= 0) return null;
  const sound = audio ? 128_000 : 0;
  const rate = Math.min(2_500_000, Math.floor(cap * 8 * .9 / duration) - sound);
  if (rate < 650_000) return null;
  const smaller = Math.floor(size * 8 * .7 / duration) - sound;
  return smaller >= 650_000 ? Math.min(rate, smaller) : 0;
}
