/**
 * Kairos — browser compatibility (Chrome / Edge)
 *
 * The code is written against Firefox's promise-based `browser.*` API. In
 * Chrome and Edge (Manifest V3), `chrome.*` returns promises too, so
 * `browser` can simply be `chrome` — with one difference handled here:
 * a runtime.onMessage listener can't answer by returning a promise in
 * Chrome; it has to call sendResponse and return true.
 *
 * Loaded first in every context (pages, content scripts, background). In
 * Firefox it does nothing.
 */

'use strict';

(function () {
  if (typeof globalThis.browser !== 'undefined' || typeof globalThis.chrome === 'undefined' || !globalThis.chrome.runtime) return;
  const chrome = globalThis.chrome;

  const onMessage = chrome.runtime.onMessage;
  if (onMessage && !onMessage.__kairos) {
    const add = onMessage.addListener.bind(onMessage);
    onMessage.addListener = (listener) => add((message, sender, sendResponse) => {
      let result;
      try {
        result = listener(message, sender);
      } catch (e) {
        console.error('[Kairos]', e);
        return false;
      }
      if (result && typeof result.then === 'function') {
        result.then(sendResponse, (e) => { console.error('[Kairos]', e); sendResponse(undefined); });
        return true; // answer asynchronously
      }
      if (result !== undefined) sendResponse(result);
      return false;
    });
    onMessage.__kairos = true;
  }

  globalThis.browser = chrome;
})();
