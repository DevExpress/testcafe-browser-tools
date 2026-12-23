// NOTE: Calls open() in a separate process, as a test runner does: starts the fake browser and waits until it runs.
// Then the process exits or, with --keep-running, keeps running until it is stopped.
var fs           = require('fs');
var path         = require('path');
var browserTools = require('../../../lib/index');

var BROWSER_SCRIPT = path.join(__dirname, 'long-running-browser.js');
var MAX_LIFETIME   = 60000;
var WAIT_INTERVAL  = 100;

var pidFile     = process.argv[2];
var keepRunning = process.argv[3] === '--keep-running';

function waitForBrowser () {
    if (fs.existsSync(pidFile))
        return Promise.resolve();

    return new Promise(function (resolve) {
        setTimeout(resolve, WAIT_INTERVAL);
    }).then(waitForBrowser);
}

browserTools
    .open({ path: process.execPath, cmd: [BROWSER_SCRIPT, pidFile] }, 'http://localhost/')
    .then(waitForBrowser)
    .then(function () {
        if (keepRunning)
            setTimeout(function () {}, MAX_LIFETIME);
    })
    .catch(function (err) {
        console.error(err);

        process.exitCode = 1;
    });
