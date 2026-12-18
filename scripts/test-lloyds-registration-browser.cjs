'use strict';
require('./test-demo-profile-generator-browser.cjs').runLegacy().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
