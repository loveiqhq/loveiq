/**
 * Keeps report keys out of everything Google's tags send. A report's address is its key: whoever
 * has it can open the report (`rpt_`), a shared one (`rpts_`) or a prepaid one (`rpp_`). Google
 * reads the page's address itself, so the guard wipes the keys from each request to Google as it
 * leaves (fetch, sendBeacon, and the images, scripts and frames Google Ads measures with), and nothing
 * else: our own requests need the key. Requests that carry none go out unchanged.
 *
 * Inline in app/layout.tsx, ahead of Google's script. Tested in tests/report-address-guard.test.ts.
 */
export const REPORT_ADDRESS_GUARD = `(function () {
  var KEY = /rp(?:ts?|p)_[A-Za-z0-9]{8,}/g;
  var GOOGLE = /^https:\\/\\/([^/]+\\.)?(google|google-analytics|googleadservices|googletagmanager|doubleclick|googlesyndication)\\.[a-z.]+\\//;
  function wipe(value) {
    return typeof value === "string" ? value.replace(KEY, "[token]") : value;
  }
  var send = window.fetch;
  if (send)
    window.fetch = function (url, init) {
      var to = typeof url === "string" ? url : url instanceof URL ? url.href : "";
      if (!GOOGLE.test(to)) return send.apply(window, arguments);
      return send.call(
        window,
        wipe(to),
        init && init.body ? Object.assign({}, init, { body: wipe(init.body) }) : init
      );
    };
  var beacon = navigator.sendBeacon;
  if (beacon)
    navigator.sendBeacon = function (url, body) {
      return GOOGLE.test(url)
        ? beacon.call(navigator, wipe(String(url)), wipe(body))
        : beacon.apply(navigator, arguments);
    };
  [window.HTMLImageElement, window.HTMLScriptElement, window.HTMLIFrameElement].forEach(function (Tag) {
    var src = Tag && Object.getOwnPropertyDescriptor(Tag.prototype, "src");
    if (!src || !src.set) return;
    Object.defineProperty(Tag.prototype, "src", {
      configurable: true,
      enumerable: src.enumerable,
      get: src.get,
      set: function (value) {
        src.set.call(this, GOOGLE.test(value) ? wipe(String(value)) : value);
      },
    });
  });
})();`;
