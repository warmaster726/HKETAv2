/*
 * Apply the stored theme before first paint so there is no light flash.
 *
 * This lives in an external file, not an inline <script>, so the Worker's Content
 * Security Policy can keep `script-src 'self'` with no inline exception. It is loaded
 * synchronously in <head> (no defer/async) for the same reason it used to be inline:
 * the theme attribute must be set before the first paint.
 */
try {
  var t = localStorage.getItem("hkbus.theme");
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
} catch (_) {
  /* storage blocked (private mode, sandboxed frame): follow the OS theme */
}
