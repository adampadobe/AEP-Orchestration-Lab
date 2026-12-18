(function (global) {
  'use strict';
  // Compatibility only: the common generator owns creation and reads old receipts.
  global.LloydsDemoRegistration = {
    init(hooks) { global.DemoProfileGenerator?.registerHooks(hooks); },
    verify(data, record) { return global.DemoProfileGenerator?.verify(data, record) === true; },
    verifyActive(data) { global.DemoProfileGenerator?.verifyActive(data); },
    loyaltyReady() {},
    loyaltyUnverified() {},
  };
})(window);
