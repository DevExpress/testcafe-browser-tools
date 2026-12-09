var fs           = require('fs');
var os           = require('os');
var path         = require('path');
var expect       = require('chai').expect;
var OS           = require('os-family');
var browserTools = require('../../lib/index');

var RECORD_ARGS_SCRIPT = path.join(__dirname, 'data/record-args.js');
var WAIT_TIMEOUT       = 10000;
var WAIT_INTERVAL      = 100;

function delay (ms) {
    return new Promise(function (resolve) {
        setTimeout(resolve, ms);
    });
}

// NOTE: On Windows and Linux, open() does not wait for the browser process to start.
function waitForFile (filePath) {
    var startTime = Date.now();

    function check () {
        if (fs.existsSync(filePath)) {
            return delay(WAIT_INTERVAL).then(function () {
                return fs.readFileSync(filePath, 'utf8');
            });
        }

        if (Date.now() - startTime > WAIT_TIMEOUT)
            return Promise.reject(new Error('The browser was not started: ' + filePath + ' was not created.'));

        return delay(WAIT_INTERVAL).then(check);
    }

    return check();
}

// NOTE: The URL contains, in order: command chaining (cmd.exe and sh), breaking out of double quotes,
// sh command substitution ($() and backticks), breaking out of single quotes,
// cmd.exe variable expansion (%VAR% and !VAR!) and the cmd.exe escape character.
function getInjectionUrl (markerPath) {
    var injected = 'echo pwned>"' + markerPath + '"';

    return 'http://localhost:1337/browser/connect?a=1&b=2' +
           '&' + injected + '&' +
           '"&' + injected + '&"' +
           '$(' + injected + ')' +
           '`' + injected + '`' +
           '\'; ' + injected + '; \'' +
           '%PATH%!PATH!^';
}

describe('open', function () {
    it('Should raise an error if browser path is not specified', function (done) {
        var browserInfo = {
            path: ''
        };

        var open = browserTools
            .open(browserInfo)
            .then(function () {
                throw new Error('Promise rejection expected');
            })
            .catch(function (err) {
                expect(err.message).eql('Unable to run the browser. The browser path or command template is not specified.');
            });

        open
            .then(function () {
                done();
            })
            .catch(done);
    });

    it('Should raise an error if the file at browser.path does not exist.', function (done) {
        var browserInfo = {
            path: './non-existent-browser.exe'
        };

        var open = browserTools
            .open(browserInfo)
            .then(function () {
                throw new Error('Promise rejection expected');
            })
            .catch(function (err) {
                expect(err.message).eql('Unable to run the browser. The file at ./non-existent-browser.exe' +
                                        ' does not exist or is not executable.');
            });

        open
            .then(function () {
                done();
            })
            .catch(done);
    });

    it('Should not raise an error if winOpenCmdTemplate is defined and browser path is not specified', function (done) {
        if (!OS.win)
            this.skip();

        var browserInfo = {
            path:               '',
            winOpenCmdTemplate: '"' + process.execPath + '" -e ""'
        };

        var open = browserTools
            .open(browserInfo)
            .catch(function () {
                throw new Error('Promise resolution expected');
            });

        open
            .then(function () {
                done();
            })
            .catch(done);
    });

    describe('Should start the browser without a shell', function () {
        var tmpDir     = null;
        var outFile    = null;
        var markerPath = null;

        this.timeout(WAIT_TIMEOUT * 2);

        beforeEach(function () {
            tmpDir     = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-tools-open-test-'));
            outFile    = path.join(tmpDir, 'args.json');
            markerPath = path.join(tmpDir, 'pwned.txt');
        });

        afterEach(function () {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        });

        function checkNoInjectedCommandExecuted () {
            // NOTE: Give injected commands, if any, time to complete.
            return delay(500).then(function () {
                expect(fs.existsSync(markerPath)).eql(false, 'A command injected via the page URL was executed.');
            });
        }

        // NOTE: Returns the arguments and the working directory of the fake browser.
        function openAndGetBrowserRun (browserInfo, pageUrl) {
            return browserTools
                .open(browserInfo, pageUrl)
                .then(function () {
                    return waitForFile(outFile);
                })
                .then(function (data) {
                    return checkNoInjectedCommandExecuted().then(function () {
                        return JSON.parse(data);
                    });
                }, function (err) {
                    return checkNoInjectedCommandExecuted().then(function () {
                        throw err;
                    });
                });
        }

        // NOTE: A copy of the Node.js executable at a path with spaces, to be used as a browser.
        function createBrowserWithSpacesInPath () {
            var browserDir  = path.join(tmpDir, 'my browser');
            var browserPath = path.join(browserDir, OS.win ? 'fake browser.exe' : 'fake browser');

            fs.mkdirSync(browserDir);

            try {
                fs.linkSync(process.execPath, browserPath);
            }
            catch (e) {
                fs.copyFileSync(process.execPath, browserPath);
                fs.chmodSync(browserPath, 0o755);
            }

            return browserPath;
        }

        it('Should pass the page URL as a single argument without interpreting it', function () {
            // NOTE: A trailing backslash must not escape anything on Windows.
            var pageUrl     = getInjectionUrl(markerPath) + '\\';
            var browserInfo = {
                path:               process.execPath,
                cmd:                '"' + RECORD_ARGS_SCRIPT + '" "' + outFile + '"',
                macOpenCmdTemplate: '"{{{path}}}" {{{cmd}}} {{{pageUrl}}}'
            };

            return openAndGetBrowserRun(browserInfo, pageUrl)
                .then(function (run) {
                    expect(run.args).eql([pageUrl]);
                });
        });

        it('Should pass the page URL as a single argument without interpreting it (winOpenCmdTemplate)', function () {
            if (!OS.win)
                this.skip();

            var pageUrl     = getInjectionUrl(markerPath) + '\\';
            var browserInfo = {
                path:               '',
                winOpenCmdTemplate: '"' + process.execPath + '" "' + RECORD_ARGS_SCRIPT + '" "' + outFile + '" "{{{pageUrl}}}"'
            };

            return openAndGetBrowserRun(browserInfo, pageUrl)
                .then(function (run) {
                    expect(run.args).eql([pageUrl]);
                });
        });

        it('Should split the cmd string into arguments', function () {
            var browserInfo = {
                path: process.execPath,
                cmd:  '"' + RECORD_ARGS_SCRIPT + '" "' + outFile + '" --dir="C:\\My Dir\\" \'single quoted\'  plain $HOME %PATH%'
            };

            // NOTE: Single quotes group arguments everywhere except Windows, where an apostrophe is an ordinary character.
            var singleQuotedArgs = OS.win ? ['\'single', 'quoted\''] : ['single quoted'];

            return openAndGetBrowserRun(browserInfo, 'http://localhost/')
                .then(function (run) {
                    expect(run.args).eql(['--dir=C:\\My Dir\\'].concat(singleQuotedArgs, ['plain', '$HOME', '%PATH%', 'http://localhost/']));
                });
        });

        it('Should keep an apostrophe in an unquoted Windows path', function () {
            if (!OS.win)
                this.skip();

            var browserInfo = {
                path: process.execPath,
                cmd:  '"' + RECORD_ARGS_SCRIPT + '" "' + outFile + '" --user-data-dir=C:\\Users\\O\'Neil\\AppData\\Local\\Temp\\profile --headless=new'
            };

            return openAndGetBrowserRun(browserInfo, 'http://localhost/')
                .then(function (run) {
                    expect(run.args).eql(['--user-data-dir=C:\\Users\\O\'Neil\\AppData\\Local\\Temp\\profile', '--headless=new', 'http://localhost/']);
                });
        });

        it('Should pass cmd array items as arguments as is', function () {
            var browserInfo = {
                path: process.execPath,
                cmd:  [RECORD_ARGS_SCRIPT, outFile, 'arg with spaces', '"quoted"', '']
            };

            return openAndGetBrowserRun(browserInfo, 'http://localhost/')
                .then(function (run) {
                    expect(run.args).eql(['arg with spaces', '"quoted"', '', 'http://localhost/']);
                });
        });

        it('Should not pass an empty page URL', function () {
            var browserInfo = {
                path: process.execPath,
                cmd:  [RECORD_ARGS_SCRIPT, outFile]
            };

            return openAndGetBrowserRun(browserInfo, '')
                .then(function (run) {
                    expect(run.args).eql([]);
                });
        });

        it('Should start a browser whose path contains spaces', function () {
            var browserPath = createBrowserWithSpacesInPath();
            var browserInfo = {
                path: browserPath,
                cmd:  [RECORD_ARGS_SCRIPT, outFile]
            };

            return openAndGetBrowserRun(browserInfo, 'http://localhost/')
                .then(function (run) {
                    expect(run.args).eql(['http://localhost/']);

                    // NOTE: On Windows, the browser runs in its directory.
                    if (OS.win)
                        expect(run.cwd).eql(path.dirname(browserPath));
                });
        });
    });
});
