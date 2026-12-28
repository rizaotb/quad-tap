/**
 * Full-screen arena layout helpers.
 * Corner touch buttons float on the topmost overlay layer without constraining
 * or shrinking the playable game screen.
 */

export function computeArenaRect(canvasWidth, canvasHeight) {
  const sideInset = Math.max(6, Math.min(14, Math.round(canvasWidth * 0.012)));
  const topInset = 48; // Only clear the slim floating top-center HUD pill
  const bottomInset = 8;

  return {
    x: sideInset,
    y: topInset,
    width: Math.max(200, canvasWidth - sideInset * 2),
    height: Math.max(180, canvasHeight - topInset - bottomInset)
  };
}

export function isPortraitViewport(width, height) {
  return height > width;
}

export function shouldRotatePad(playerId, portrait) {
  if (!portrait || (playerId !== 0 && playerId !== 1)) return false;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      return window.matchMedia('(pointer: coarse)').matches;
    } catch {
      return false;
    }
  }
  return false;
}
