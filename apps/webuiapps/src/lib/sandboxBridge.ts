/** Injected into every sandboxed iframe (apps and the centered canvas). */
export const SANDBOX_BRIDGE = `<script>
(function () {
  function memoryStorage() {
    var m = new Map();
    return {
      getItem: function (k) { return m.has(k) ? m.get(k) : null; },
      setItem: function (k, v) { m.set(k, String(v)); },
      removeItem: function (k) { m.delete(k); },
      clear: function () { m.clear(); },
      key: function (i) { return Array.from(m.keys())[i] || null; },
      get length() { return m.size; }
    };
  }
  try { Object.defineProperty(window, 'localStorage', { value: memoryStorage(), configurable: true }); } catch (_) {}
  try { Object.defineProperty(window, 'sessionStorage', { value: memoryStorage(), configurable: true }); } catch (_) {}
})();
window.openroom = {
  emit: function (event, payload) { parent.postMessage({ type: "openroom:emit", event: event, payload: payload }, "*"); },
  setState: function (state) { parent.postMessage({ type: "openroom:state", state: state }, "*"); }
};
</script>`;
