/**
 * Injected into every sandboxed iframe (HTML apps and the centered canvas).
 *
 * Provides a persistent localStorage shim backed by the host window (cached in
 * browser localStorage and synced to the server per user/app), plus the
 * window.openroom bridge.
 */

export function buildSandboxBridge(initialData?: Record<string, string>): string {
  const safeJson = JSON.stringify(initialData ?? {}).replace(/</g, '\\u003c');
  return `<script>
(function () {
  var initial = ${safeJson};
  function createStorage(persist) {
    var m = new Map();
    if (persist && initial && typeof initial === 'object') {
      Object.keys(initial).forEach(function (k) {
        if (typeof initial[k] === 'string') m.set(k, initial[k]);
      });
    }
    var notify = function (op, key, value) {
      if (!persist) return;
      try {
        parent.postMessage({ type: 'openroom:storage', op: op, key: key, value: value }, '*');
      } catch (_) {}
    };
    var api = {
      getItem: function (k) { var key = String(k); return m.has(key) ? m.get(key) : null; },
      setItem: function (k, v) { var key = String(k); var val = String(v); m.set(key, val); notify('set', key, val); },
      removeItem: function (k) { var key = String(k); m.delete(key); notify('remove', key); },
      clear: function () { m.clear(); notify('clear'); },
      key: function (i) { return Array.from(m.keys())[i] || null; },
      get length() { return m.size; }
    };
    if (typeof Proxy === 'function') {
      return new Proxy(api, {
        get: function (target, prop) {
          if (prop in target) {
            var val = target[prop];
            return typeof val === 'function' ? val.bind(target) : val;
          }
          if (typeof prop === 'string') return m.has(prop) ? m.get(prop) : undefined;
          return undefined;
        },
        set: function (target, prop, value) {
          if (typeof prop === 'string' && !(prop in target)) {
            target.setItem(prop, value);
            return true;
          }
          return false;
        },
        deleteProperty: function (target, prop) {
          if (typeof prop === 'string') {
            target.removeItem(prop);
            return true;
          }
          return false;
        },
        ownKeys: function () { return Array.from(m.keys()); },
        getOwnPropertyDescriptor: function (target, prop) {
          if (typeof prop === 'string' && m.has(prop)) {
            return { enumerable: true, configurable: true, value: m.get(prop) };
          }
          return undefined;
        }
      });
    }
    return api;
  }
  var ls = createStorage(true);
  var ss = createStorage(false);
  try { Object.defineProperty(window, 'localStorage', { value: ls, configurable: true }); } catch (_) {}
  try { Object.defineProperty(window, 'sessionStorage', { value: ss, configurable: true }); } catch (_) {}
  window.openroom = {
    emit: function (event, payload) { parent.postMessage({ type: "openroom:emit", event: event, payload: payload }, "*"); },
    setState: function (state) { parent.postMessage({ type: "openroom:state", state: state }, "*"); },
    storage: {
      get: function (k) { return ls.getItem(k); },
      set: function (k, v) { ls.setItem(k, v); },
      remove: function (k) { ls.removeItem(k); },
      clear: function () { ls.clear(); }
    }
  };
})();
</script>`;
}

export const SANDBOX_BRIDGE = buildSandboxBridge();
