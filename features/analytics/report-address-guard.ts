/**
 * Google Analytics gets a report's address without its key, since whoever has the address can open
 * the report. On a report, and on the page a reader goes to from one (its referrer), this tells
 * gtag which address to send, before anything is sent and before each navigation inside the app.
 * Every other page is left alone. Covers Google Analytics only.
 *
 * Inline in app/layout.tsx, ahead of GA's `config`. Tested in tests/report-address-guard.test.ts.
 */
export const REPORT_ADDRESS_GUARD = `(function () {
  var KEY = /^\\/report\\/[^/]+/;
  var guarded = false;
  function clean(address) {
    try {
      var url = new URL(address, window.location.href);
      if (url.origin !== window.location.origin || !KEY.test(url.pathname)) return null;
      url.pathname = url.pathname.replace(KEY, "/report/[token]");
      url.searchParams.delete("token");
      return url.href;
    } catch (e) {
      return null;
    }
  }
  function tell(to, from) {
    var page = clean(to);
    var referrer = from ? clean(from) : null;
    if (!guarded && !page && !referrer) return;
    guarded = true;
    var params = { page_location: page || new URL(to, window.location.href).href };
    if (from) params.page_referrer = referrer || from;
    window.gtag("set", params);
  }
  tell(window.location.href, document.referrer);
  ["pushState", "replaceState"].forEach(function (name) {
    var original = window.history[name];
    window.history[name] = function (state, unused, address) {
      try {
        if (address) {
          var next = new URL(address, window.location.href);
          tell(next.href, next.pathname !== window.location.pathname ? window.location.href : "");
        }
      } catch (e) {}
      return original.apply(this, arguments);
    };
  });
  window.addEventListener("popstate", function () {
    tell(window.location.href, "");
  });
})();`;
