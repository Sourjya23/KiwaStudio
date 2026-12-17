/**
 * Remote Stream Controller
 * Allows the Kiwa Autonomous Clipping Engine to take remote control access of the
 * active stream player (YouTube IFrame via postMessage, Twitch, Kick, or HTML5 video)
 * and advance through the stream timeline to analyze candidate viral moments.
 */

export function remoteSeekStream(
  iframe: HTMLIFrameElement | null,
  video: HTMLVideoElement | null,
  timeSec: number
): void {
  // HTML5 Video element (direct MP4 / local capture)
  if (video && !video.paused) {
    try {
      video.currentTime = timeSec;
    } catch {}
    return;
  }

  // YouTube & external Iframe players (postMessage command)
  if (iframe && iframe.contentWindow) {
    try {
      iframe.contentWindow.postMessage(
        JSON.stringify({
          event: 'command',
          func: 'seekTo',
          args: [timeSec, true],
        }),
        '*'
      );
      iframe.contentWindow.postMessage(
        JSON.stringify({
          event: 'command',
          func: 'playVideo',
          args: [],
        }),
        '*'
      );
    } catch {
      // Cross-origin message safety
    }
  }
}

export function remotePlayStream(
  iframe: HTMLIFrameElement | null,
  video: HTMLVideoElement | null
): void {
  if (video) {
    video.play().catch(() => {});
    return;
  }
  if (iframe && iframe.contentWindow) {
    try {
      iframe.contentWindow.postMessage(
        JSON.stringify({
          event: 'command',
          func: 'playVideo',
          args: [],
        }),
        '*'
      );
    } catch {}
  }
}

export function remotePauseStream(
  iframe: HTMLIFrameElement | null,
  video: HTMLVideoElement | null
): void {
  if (video) {
    video.pause();
    return;
  }
  if (iframe && iframe.contentWindow) {
    try {
      iframe.contentWindow.postMessage(
        JSON.stringify({
          event: 'command',
          func: 'pauseVideo',
          args: [],
        }),
        '*'
      );
    } catch {}
  }
}
