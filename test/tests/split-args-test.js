var expect    = require('chai').expect;
var OS        = require('os-family');
var splitArgs = require('../../lib/utils/split-args').default;

var WITH_SINGLE_QUOTES    = { singleQuotes: true };
var WITHOUT_SINGLE_QUOTES = { singleQuotes: false };

describe('[Utils] Split args', function () {
    it('Should split arguments by whitespace', function () {
        expect(splitArgs('  --a   --b=1\t-c\n-d ')).eql(['--a', '--b=1', '-c', '-d']);
    });

    it('Should not split arguments by non-ASCII whitespace', function () {
        var unicodeSpaces = ['\u00a0', '\u2002', '\u2009', '\u202f', '\u3000', '\ufeff', '\u2028', '\u000b', '\u000c'];

        unicodeSpaces.forEach(function (space) {
            expect(splitArgs('--user-data-dir=/tmp/My' + space + 'Profile --headless'))
                .eql(['--user-data-dir=/tmp/My' + space + 'Profile', '--headless']);
        });
    });

    it('Should return an empty array for an empty or missing string', function () {
        expect(splitArgs('')).eql([]);
        expect(splitArgs('   ')).eql([]);
        expect(splitArgs(void 0)).eql([]);
        expect(splitArgs(null)).eql([]);
    });

    it('Should group double-quoted text and remove the quotes', function () {
        expect(splitArgs('-profile "C:\\Temp\\My Profile" "a b"')).eql(['-profile', 'C:\\Temp\\My Profile', 'a b']);
    });

    it('Should handle double quotes inside an argument', function () {
        expect(splitArgs('--user-data-dir="/tmp/my profile" --x="1 2"3')).eql(['--user-data-dir=/tmp/my profile', '--x=1 23']);
    });

    it('Should keep empty double-quoted arguments', function () {
        expect(splitArgs('-e ""')).eql(['-e', '']);
    });

    it('Should not treat backslashes as escape characters', function () {
        expect(splitArgs('C:\\dir\\ "C:\\a b\\"')).eql(['C:\\dir\\', 'C:\\a b\\']);
    });

    it('Should not interpret shell syntax', function () {
        expect(splitArgs('$HOME ~ * %PATH% !PATH! a&b a|b $(id) `id` > out ;'))
            .eql(['$HOME', '~', '*', '%PATH%', '!PATH!', 'a&b', 'a|b', '$(id)', '`id`', '>', 'out', ';']);
    });

    it('Should treat the rest of the string as quoted if a quote is not closed', function () {
        expect(splitArgs('--a "b c')).eql(['--a', 'b c']);
    });

    it('Should recognize single quotes only on non-Windows platforms by default', function () {
        var args = splitArgs('--dir=C:\\Users\\O\'Neil\\Temp --headless');

        if (OS.win)
            expect(args).eql(['--dir=C:\\Users\\O\'Neil\\Temp', '--headless']);
        else
            expect(args).eql(['--dir=C:\\Users\\ONeil\\Temp --headless']);
    });

    describe('With single quotes', function () {
        it('Should group single-quoted text and remove the quotes', function () {
            expect(splitArgs('\'a b\' --x=\'1 2\'3', WITH_SINGLE_QUOTES)).eql(['a b', '--x=1 23']);
        });

        it('Should keep the other quote type inside quotes', function () {
            expect(splitArgs('"it\'s" \'say "hi"\'', WITH_SINGLE_QUOTES)).eql(['it\'s', 'say "hi"']);
        });

        it('Should keep empty single-quoted arguments', function () {
            expect(splitArgs('-e \'\'', WITH_SINGLE_QUOTES)).eql(['-e', '']);
        });
    });

    describe('Without single quotes', function () {
        it('Should keep apostrophes as ordinary characters', function () {
            expect(splitArgs('--user-data-dir=C:\\Users\\O\'Neil\\AppData\\Local\\Temp\\profile --headless=new \'a b\'', WITHOUT_SINGLE_QUOTES))
                .eql(['--user-data-dir=C:\\Users\\O\'Neil\\AppData\\Local\\Temp\\profile', '--headless=new', '\'a', 'b\'']);
        });

        it('Should keep apostrophes inside double quotes', function () {
            expect(splitArgs('"it\'s here" -x', WITHOUT_SINGLE_QUOTES)).eql(['it\'s here', '-x']);
        });
    });
});
