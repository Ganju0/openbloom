/**
 * Runtime budget for generated HTML wallpapers.
 *
 * Wallpapers render behind the whole app, continuously, so an unconstrained
 * canvas can keep a discrete GPU busy for no visible benefit. The guard is
 * injected into served wallpaper HTML before any of its own scripts run and
 * caps the frame rate, forces a 1x backing store, and stops ticking while the
 * document is hidden.
 */

export const WALLPAPER_GUARD_MARKER = 'data-openroom-wallpaper-guard';

const GUARD_SCRIPT = `<script ${WALLPAPER_GUARD_MARKER}>
(function () {
  'use strict';
  try {
    Object.defineProperty(window, 'devicePixelRatio', {
      configurable: true,
      get: function () { return 1; }
    });
  } catch (e) {}
  var raf = window.requestAnimationFrame;
  if (!raf) return;
  raf = raf.bind(window);
  var MIN_MS = 1000 / 32;
  var last = -Infinity;
  window.requestAnimationFrame = function (cb) {
    var id = 0;
    function step(now) {
      if (document.hidden) {
        id = raf(step);
        return;
      }
      if (now - last >= MIN_MS) {
        last = now;
        cb.call(window, now);
      } else {
        id = raf(step);
      }
    }
    id = raf(step);
    return id;
  };
})();
</script>`;

export function injectWallpaperGuard(html: string): string {
  if (!html || html.includes(WALLPAPER_GUARD_MARKER)) return html;

  const head = html.match(/<head\b[^>]*>/i);
  if (head && head.index !== undefined) {
    const afterHead = head.index + head[0].length;
    const headRest = html.slice(afterHead);
    const headEnd = headRest.search(/<\/head>/i);
    const headBody = headRest.slice(0, headEnd >= 0 ? headEnd : headRest.length);
    const charset = headBody.match(/<meta\b[^>]*charset[^>]*>/i);
    const firstScript = headBody.search(/<script\b/i);
    const afterCharset =
      charset?.index !== undefined && (firstScript < 0 || charset.index < firstScript);
    const at = afterHead + (afterCharset ? charset!.index + charset![0].length : 0);
    return `${html.slice(0, at)}${GUARD_SCRIPT}${html.slice(at)}`;
  }

  const doctype = html.match(/^\s*<!doctype[^>]*>/i);
  if (doctype && doctype.index === 0) {
    const at = doctype[0].length;
    return `${html.slice(0, at)}${GUARD_SCRIPT}${html.slice(at)}`;
  }

  return `${GUARD_SCRIPT}${html}`;
}
