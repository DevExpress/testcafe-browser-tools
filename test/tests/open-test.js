var fs           = require('fs');
var os           = require('os');
var path         = require('path');
var childProcess = require('child_process');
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

        // NOTE: TestCafe passes the temporary Chrome profile path unquoted: --user-data-dir=<os.tmpdir()>/testcafe/...
        it('Should keep non-ASCII spaces in an unquoted cmd argument', function () {
            var profileArg  = '--user-data-dir=' + path.join(tmpDir, 'My\u00a0Profile\u3000Dir');
            var browserInfo = {
                path: process.execPath,
                cmd:  '"' + RECORD_ARGS_SCRIPT + '" "' + outFile + '" ' + profileArg + ' --headless'
            };

            return openAndGetBrowserRun(browserInfo, 'http://localhost/')
                .then(function (run) {
                    expect(run.args).eql([profileArg, '--headless', 'http://localhost/']);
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

        // NOTE: A browser reads an argument that starts with '-' (or '/' in Chromium on Windows) as a command line switch.
        it('Should raise an error if the page URL does not start with a URL scheme', function () {
            var pageUrls    = ['--remote-debugging-port=9222', '-new-instance', '/remote-debugging-port=9222', 'localhost/page'];
            var browserInfo = {
                path: process.execPath,
                cmd:  [RECORD_ARGS_SCRIPT, outFile]
            };

            return Promise.all(pageUrls.map(function (pageUrl) {
                return browserTools.open(browserInfo, pageUrl).then(function () {
                    throw new Error('Promise rejection expected for the "' + pageUrl + '" page URL.');
                }, function (err) {
                    return err;
                });
            }))
                .then(function (errors) {
                    errors.forEach(function (err, index) {
                        expect(err).instanceOf(browserTools.errors.InvalidPageUrlError);
                        expect(err.message).eql('Unable to run the browser. The "' + pageUrls[index] +
                                                '" page URL does not start with a URL scheme (for example, http:).');
                    });

                    // NOTE: Give the browser, if it was started, time to write its arguments.
                    return delay(500);
                })
                .then(function () {
                    expect(fs.existsSync(outFile)).eql(false, 'The browser was started.');
                });
        });

        it('Should pass a page URL that starts with any URL scheme', function () {
            var pageUrls    = ['about:blank', 'file:///tmp/page.html', 'chrome-extension://id/page.html'];
            var browserInfo = {
                path: process.execPath,
                cmd:  [RECORD_ARGS_SCRIPT, outFile]
            };

            return pageUrls.reduce(function (previousRun, pageUrl) {
                return previousRun
                    .then(function () {
                        return openAndGetBrowserRun(browserInfo, pageUrl);
                    })
                    .then(function (run) {
                        expect(run.args).eql([pageUrl]);

                        fs.unlinkSync(outFile);
                    });
            }, Promise.resolve());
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

        it('Should start a browser whose path is relative to the current directory', function () {
            var browserPath = createBrowserWithSpacesInPath();
            var cwd         = process.cwd();

            process.chdir(tmpDir);

            var browserInfo = {
                path: path.relative(tmpDir, browserPath),
                cmd:  [RECORD_ARGS_SCRIPT, outFile]
            };

            return openAndGetBrowserRun(browserInfo, 'http://localhost/')
                .finally(function () {
                    process.chdir(cwd);
                })
                .then(function (run) {
                    expect(run.args).eql(['http://localhost/']);

                    if (OS.win)
                        expect(run.cwd).eql(path.dirname(browserPath));
                });
        });
    });

    describe('Launcher exit status on macOS', function () {
        var EventEmitter = require('events');
        var proxyquire   = require('proxyquire');

        // NOTE: open() waits until the macOpenCmdTemplate process exits, and the process exits as the callback says.
        function openWithLauncherExit (exitLauncher) {
            var openMock = proxyquire('../../lib/api/open', {
                'os-family': { win: null, mac: ['mac'], linux: null },

                'child_process': {
                    spawn: function () {
                        var child = new EventEmitter();

                        child.unref = function () {};

                        setTimeout(function () {
                            child.emit('spawn');
                            exitLauncher(child);
                        });

                        return child;
                    }
                }
            });

            var browserInfo = {
                path:               process.execPath,
                macOpenCmdTemplate: 'open -n -a "{{{path}}}" --args {{{pageUrl}}}'
            };

            return openMock.default(browserInfo, 'http://localhost/');
        }

        it('Should resolve if the launcher exits with code 0', function () {
            return openWithLauncherExit(function (child) {
                child.emit('exit', 0, null);
            });
        });

        it('Should raise an error if the launcher exits with a non-zero code', function () {
            return openWithLauncherExit(function (child) {
                child.emit('exit', 1, null);
            })
                .then(function () {
                    throw new Error('Promise rejection expected');
                }, function (err) {
                    expect(err).instanceOf(browserTools.errors.UnableToRunBrowsersError);
                });
        });

        it('Should raise an error if the launcher is terminated by a signal', function () {
            return openWithLauncherExit(function (child) {
                child.emit('exit', null, 'SIGTERM');
            })
                .then(function () {
                    throw new Error('Promise rejection expected');
                }, function (err) {
                    expect(err).instanceOf(browserTools.errors.UnableToRunBrowsersError);
                });
        });
    });

    describe('Browser process lifetime', function () {
        var OPEN_BROWSER_SCRIPT = path.join(__dirname, 'data/open-browser.js');

        var tmpDir       = null;
        var pidFile      = null;
        var caller       = null;
        var callerExited = null;
        var browserPid   = null;

        this.timeout(WAIT_TIMEOUT * 3);

        // NOTE: Reads /proc/<pid>/stat on Linux. The fields that follow the executable name (which is enclosed
        // in parentheses) are the state, the parent process ID, the process group ID and the session ID.
        function getLinuxProcessStat (pid) {
            var stat   = fs.readFileSync('/proc/' + pid + '/stat', 'utf8');
            var fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');

            return {
                state:   fields[0],
                ppid:    Number(fields[1]),
                pgrp:    Number(fields[2]),
                session: Number(fields[3])
            };
        }

        // NOTE: On Linux, a zombie process (it has exited, but its parent has not reaped it yet) is not running.
        function isProcessRunning (pid) {
            try {
                process.kill(pid, 0);
            }
            catch (err) {
                return err.code === 'EPERM';
            }

            if (!OS.linux)
                return true;

            try {
                return getLinuxProcessStat(pid).state !== 'Z';
            }
            catch (err) {
                return false;
            }
        }

        function waitForProcessExit (pid) {
            var startTime = Date.now();

            function check () {
                if (!isProcessRunning(pid))
                    return Promise.resolve(true);

                if (Date.now() - startTime > WAIT_TIMEOUT)
                    return Promise.resolve(false);

                return delay(WAIT_INTERVAL).then(check);
            }

            return check();
        }

        function stopProcess (pid) {
            if (!pid || !isProcessRunning(pid))
                return;

            try {
                process.kill(pid, 'SIGKILL');
            }
            catch (err) {
                // NOTE: The process has just exited.
            }
        }

        // NOTE: Starts a process that calls open(), as a test runner does. It exits when the browser is running,
        // or keeps running with the --keep-running argument.
        function startCaller (args, options) {
            caller = childProcess.spawn(process.execPath, [OPEN_BROWSER_SCRIPT, pidFile].concat(args), Object.assign({ stdio: 'ignore' }, options));

            callerExited = new Promise(function (resolve) {
                caller.once('exit', resolve);
            });
        }

        function waitForCallerExit () {
            var timer = null;

            var timeout = new Promise(function (resolve, reject) {
                timer = setTimeout(function () {
                    reject(new Error('The calling process did not exit.'));
                }, WAIT_TIMEOUT);
            });

            return Promise.race([callerExited, timeout]).finally(function () {
                clearTimeout(timer);
            });
        }

        function getBrowserPid () {
            return waitForFile(pidFile).then(function (data) {
                browserPid = Number(data);

                return browserPid;
            });
        }

        beforeEach(function () {
            tmpDir       = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-tools-open-test-'));
            pidFile      = path.join(tmpDir, 'browser.pid');
            caller       = null;
            callerExited = null;
            browserPid   = null;
        });

        afterEach(function () {
            // NOTE: The browser may be running even if the test failed before it read the browser's process ID.
            if (!browserPid && fs.existsSync(pidFile))
                browserPid = Number(fs.readFileSync(pidFile, 'utf8'));

            stopProcess(browserPid);

            if (caller)
                stopProcess(caller.pid);

            fs.rmSync(tmpDir, { recursive: true, force: true });
        });

        // NOTE: On Windows, Node.js stops a child process that is not detached when the parent process exits.
        it('Should keep the browser running after the calling process exits', function () {
            startCaller([]);

            return waitForCallerExit()
                .then(function (code) {
                    expect(code).eql(0, 'The calling process failed.');

                    return getBrowserPid();
                })
                .then(function () {
                    return delay(500);
                })
                .then(function () {
                    expect(isProcessRunning(browserPid)).eql(true, 'The browser was stopped when the calling process exited.');
                });
        });

        // NOTE: On Linux, the browser stays in the process group and session of the calling process, as it did when
        // it was started via a shell. The next test checks that signals sent to the process group reach the browser.
        it('Should start the browser in the process group and session of the calling process', function () {
            if (!OS.linux)
                this.skip();

            // NOTE: The calling process runs in a new session, so it leads its own session and process group.
            startCaller(['--keep-running'], { detached: true });

            return getBrowserPid()
                .then(function () {
                    var callerStat  = getLinuxProcessStat(caller.pid);
                    var browserStat = getLinuxProcessStat(browserPid);

                    // NOTE: Checks that /proc/<pid>/stat is read correctly.
                    expect(callerStat.pgrp).eql(caller.pid, 'Unexpected process group ID of the calling process.');
                    expect(callerStat.session).eql(caller.pid, 'Unexpected session ID of the calling process.');
                    expect(browserStat.ppid).eql(caller.pid, 'The browser is not a child of the calling process.');

                    expect({ pgrp: browserStat.pgrp, session: browserStat.session })
                        .eql({ pgrp: caller.pid, session: caller.pid }, 'The browser is not in the process group and session of the calling process.');
                });
        });

        it('Should stop the browser when a signal is sent to the process group of the calling process', function () {
            if (!OS.linux)
                this.skip();

            // NOTE: The calling process runs in a new process group, so the signal does not reach the test runner.
            startCaller(['--keep-running'], { detached: true });

            return getBrowserPid()
                .then(function () {
                    // NOTE: A negative process ID sends the signal to every process in the group, as 'kill -- -PGID' does.
                    process.kill(-caller.pid, 'SIGTERM');

                    return waitForCallerExit();
                })
                .then(function () {
                    return waitForProcessExit(browserPid);
                })
                .then(function (browserExited) {
                    expect(browserExited).eql(true, 'The browser did not receive a signal sent to the process group of the calling process.');
                });
        });
    });
});
