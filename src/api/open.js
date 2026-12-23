import path from 'path';
import { spawn } from 'child_process';
import Mustache from 'mustache';
import OS from 'os-family';
import exists from '../utils/fs-exists-promised';
import splitArgs from '../utils/split-args';
import { BrowserPathNotSetError, UnableToRunBrowsersError, InvalidPageUrlError } from '../errors';
import Logger from '../utils/logger';

const logger = new Logger('testcafe:browser-tools:open');

const CMD_PLACEHOLDER      = '{{{cmd}}}';
const PAGE_URL_PLACEHOLDER = '{{{pageUrl}}}';
const URL_SCHEME_RE        = /^[a-z][a-z\d+.-]*:/i;

function checkPageUrl (pageUrl) {
    if (pageUrl && !URL_SCHEME_RE.test(String(pageUrl)))
        throw new InvalidPageUrlError({ pageUrl: String(pageUrl) });
}

async function checkBrowserPath (browserInfo) {
    if (!browserInfo.path) {
        //NOTE: Path may be undefined when winOpenCmdTemplate is specified
        if (OS.win && browserInfo.winOpenCmdTemplate)
            return;

        throw new BrowserPathNotSetError();
    }

    var fileExists = await exists(browserInfo.path);

    if (!fileExists)
        throw new UnableToRunBrowsersError({ path: browserInfo.path });
}

function getCmdArgs (cmd) {
    if (Array.isArray(cmd))
        return cmd.map(String);

    return splitArgs(cmd);
}

function getTemplateLaunchParams (template, { browserPath, cmdArgs, pageUrl }) {
    var args = [];

    splitArgs(template).forEach(arg => {
        if (arg === CMD_PLACEHOLDER)
            args.push(...cmdArgs);
        else if (arg === PAGE_URL_PLACEHOLDER) {
            if (pageUrl)
                args.push(pageUrl);
        }
        else
            args.push(Mustache.render(arg, { path: browserPath, cmd: cmdArgs.join(' '), pageUrl }));
    });

    return { file: args[0], args: args.slice(1) };
}

function getDefaultLaunchParams ({ browserPath, cmdArgs, pageUrl }) {
    return {
        file: browserPath,
        args: pageUrl ? [...cmdArgs, pageUrl] : cmdArgs
    };
}

function getLaunchParams (browserInfo, pageUrl) {
    var params = {
        browserPath: browserInfo.path,
        cmdArgs:     getCmdArgs(browserInfo.cmd),
        pageUrl:     pageUrl ? String(pageUrl) : ''
    };

    if (OS.win) {
        if (browserInfo.winOpenCmdTemplate)
            return getTemplateLaunchParams(browserInfo.winOpenCmdTemplate, params);

        params.browserPath = path.resolve(browserInfo.path);

        return Object.assign(getDefaultLaunchParams(params), { cwd: path.dirname(params.browserPath) });
    }

    if (OS.mac && browserInfo.macOpenCmdTemplate) {
        // NOTE: We wait until the 'open' utility exits. It returns when the application is started.
        // Browsers cannot be started concurrently on macOS, so callers open them one by one.
        return Object.assign(getTemplateLaunchParams(browserInfo.macOpenCmdTemplate, params), { waitForExit: true });
    }

    return getDefaultLaunchParams(params);
}

function launch ({ file, args, cwd, waitForExit }) {
    return new Promise((resolve, reject) => {
        var child = spawn(file, args, { cwd, detached: !!OS.win, stdio: 'ignore' });

        child.once('error', reject);

        if (waitForExit) {
            child.once('exit', (code, signal) => {
                if (code === 0)
                    resolve();
                else if (signal)
                    reject(new Error(`The "${file}" process was terminated by the ${signal} signal.`));
                else
                    reject(new Error(`The "${file}" process exited with code ${code}.`));
            });
        }
        else {
            child.once('spawn', () => {
                child.unref();
                resolve();
            });
        }
    });
}

/**
 * Opens the web page in a new instance of the browser.
 * @function
 * @async
 * @name open
 * @param {BrowserInfo} browserInfo - Provides information on the browser where the web page should be opened.
 * @param {string} pageUrl - Specifies the web page URL. The URL must start with a scheme (for example, http:).
 *  To open a local file, use a file: URL.
 */
export default async function (browserInfo, pageUrl) {
    checkPageUrl(pageUrl);

    await checkBrowserPath(browserInfo);

    if (!OS.win && !OS.mac && !OS.linux)
        return;

    try {
        var launchParams = getLaunchParams(browserInfo, pageUrl);

        logger.log(launchParams);

        await launch(launchParams);
    }
    catch (err) {
        logger.log(err);

        throw new UnableToRunBrowsersError({ path: browserInfo.path });
    }
}
