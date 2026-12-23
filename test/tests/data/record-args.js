// NOTE: A fake browser for the open() tests: writes the arguments it receives and its working directory to a file.
var fs = require('fs');

var args    = process.argv.slice(2);
var outFile = args.shift();

fs.writeFileSync(outFile, JSON.stringify({ args: args, cwd: process.cwd() }));
