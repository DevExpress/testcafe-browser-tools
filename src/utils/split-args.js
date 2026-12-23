import OS from 'os-family';

const WHITESPACE_RE = /[ \t\r\n]/;
const DOUBLE_QUOTE  = '"';
const SINGLE_QUOTE  = '\'';

// NOTE: Splits a string of command line arguments into an array without using a shell.
// Arguments are separated by whitespace. Quotes group text that contains whitespace and are removed;
// they can appear anywhere in an argument (e.g. --dir="C:\My Dir").
// Double quotes are recognized on all platforms. Single quotes are recognized everywhere except Windows:
// on Windows, an apostrophe is an ordinary character (as it is for cmd.exe and the Windows argument parser),
// so unquoted paths like C:\Users\O'Neil\... are kept intact.
// There are no escape characters, so backslashes in Windows paths are kept as is.
// No other shell syntax (variables, ~, globs, redirection, etc.) is interpreted.
export default function splitArgs (str, { singleQuotes = !OS.win } = {}) {
    const quotes = singleQuotes ? [DOUBLE_QUOTE, SINGLE_QUOTE] : [DOUBLE_QUOTE];
    const args   = [];

    let current  = '';
    let quote    = null;
    let hasValue = false;

    for (const char of String(str || '')) {
        if (quote) {
            if (char === quote)
                quote = null;
            else
                current += char;
        }
        else if (quotes.includes(char)) {
            quote    = char;
            hasValue = true;
        }
        else if (WHITESPACE_RE.test(char)) {
            if (hasValue)
                args.push(current);

            current  = '';
            hasValue = false;
        }
        else {
            current += char;
            hasValue = true;
        }
    }

    if (hasValue)
        args.push(current);

    return args;
}
