// NOTE: A fake browser for the open() tests: writes its process ID to a file and keeps running until it is stopped.
// It exits on its own after a while in case a test does not stop it.
var fs = require('fs');

var MAX_LIFETIME = 60000;

fs.writeFileSync(process.argv[2], String(process.pid));

setTimeout(function () {}, MAX_LIFETIME);
