/**
 * Legacy URL only. All profile state, requests and rendering belong to the
 * canonical drawer; synchronous legacy script consumers retain their ordering.
 */
(function (global) {
  'use strict';
  if (global.DemoProfileDrawer || document.querySelector('script[data-aep-canonical-drawer]')) return;
  const source = new URL('aep-profile-drawer.js', document.currentScript.src);
  source.search = new URL(document.currentScript.src).search;
  if (document.readyState === 'loading') {
    document.write('<script data-aep-canonical-drawer src="' + source.href.replace(/&/g, '&amp;').replace(/"/g, '&quot;') + '"><\/script>');
    return;
  }
  const script = document.createElement('script');
  script.src = source.href;
  script.dataset.aepCanonicalDrawer = '';
  script.addEventListener('error', () => console.error('[aep-profile-drawer] canonical drawer failed to load'));
  document.head.appendChild(script);
})(window);
