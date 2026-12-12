// The name guard's golden: the inputs of nameGuard.test.js that are text, and what lib/nameGuard.js gives for them,
// with texts beyond them at the ends of each credential shape, which the compiled sampler matches by hand rather than
// by a regular expression. A row added to nameGuard.test.js needs its case added here too. Written by
// write-sessions-goldens.js.
import * as nameGuard from '../extensions/resource-pulse@zvibaratz.github.io/lib/nameGuard.js';
import {SHAPE_SAMPLES, committablePieces} from './secretShapeSamples.js';

/** The characters that split a shape while the text still reads whole, the test's and others of each kind. */
const INVISIBLE_CHARACTERS = [
    '\u200b', '\u200d', '\u00ad', '\ufeff', '\ufe0f', '\u034f', '\u3164',
    '\u0301', '\u20dd', '\u115f', '\u1160', '\uffa0', '\u180e', '\u{e0001}', '\u{e0100}',
];
/** Characters that draw something, so a shape they split is none: a letter, a space, a spacing mark, an emoji. */
const VISIBLE_CHARACTERS = ['\u00e9', ' ', '\u0903', '\u{1f600}'];
const BIDIRECTIONAL_CONTROLS =
    ['\u202a', '\u202b', '\u202c', '\u202d', '\u202e', '\u2066', '\u2067', '\u2068', '\u2069'];
/** White space as a JavaScript regular expression knows it, then a character only other languages count as such. */
const SPACES_AND_NEXT_LINE = [' ', '\t', '  ', '\u00a0', '\ufeff', '\u2003', '\u0085'];

/** The opening of a private key's header, and its end, apart so that no header is written here. */
const KEY_HEADER_OPENING = '-----BEGIN ';
const KEY_HEADER_END = 'PRIVATE KEY-----';
/** The openings of a URL and of a VPN challenge, apart so that neither shape is written here. */
const HTTP_OPENING = 'http://';
const HTTPS_OPENING = 'https://';
const CHALLENGE_OPENING = 'CRV' + '1:';

/**
 * A shape that is an opening and a run of characters: texts on both sides of its shortest run.
 *
 * @param {string} opening - What the shape starts with.
 * @param {string} runCharacters - Every kind of character its run may hold.
 * @param {number} shortestRun - The length of its shortest run.
 * @returns {string[]} The shortest match, one character fewer, the run broken in its middle, and the match inside
 *     other text.
 */
function textsAroundShortestRun(opening, runCharacters, shortestRun) {
    const run = runCharacters.repeat(shortestRun).slice(0, shortestRun);
    const brokenRun = `${run.slice(0, shortestRun / 2)} ${run.slice(shortestRun / 2)}`;
    return [`${opening}${run}`, `${opening}${run.slice(1)}`, `${opening}${brokenRun}`, `x${opening}${run}!`];
}

/**
 * @returns {string[]} The texts at the ends of the shapes that are more than an opening and a run.
 */
function textsAroundOtherShapes() {
    const secretRun = 'k/+='.repeat(8);
    const tokenRun = 'tok.en_~+/-9'.repeat(2);
    return [
        // An opening that overlaps its own start, and one that fails before one that matches.
        `xoxoxb-${'1'.repeat(10)}`, `AKIAKIA${'Q'.repeat(13)}`, `AKIAKIA${'Q'.repeat(12)}`,
        `ghp_short ghp_${'a'.repeat(30)}`,
        ...SPACES_AND_NEXT_LINE.flatMap(space => [`aws_secret_access_key${space}=${space}${secretRun}`,
            `bearer${space}${tokenRun}`, `${CHALLENGE_OPENING}${space}`, `${HTTPS_OPENING}u${space}:p@h`]),
        `aws_secret_access_key=${secretRun}`, `aws_secret_access_key==${secretRun}`,
        `aws_secret_access_key ${secretRun}`, `aws_secret_access_key= ${'k'.repeat(29)}`,
        `bearer${tokenRun}`, `BEARER ${tokenRun}`, `Bearer ${'t'.repeat(19)}`, `Bearer ${'t'.repeat(20)}`,
        ...['', '"', '<', 'x', '\u{1f600}'].map(next => `${CHALLENGE_OPENING}${next}`), 'crv1:x',
        ...['', 'EC ', 'A B ', ' ', 'PRIVATE KEY ', 'ec '].map(kind =>
            `${KEY_HEADER_OPENING}${kind}${KEY_HEADER_END}`),
        `${KEY_HEADER_OPENING}${KEY_HEADER_END.slice(0, -1)}`, `${KEY_HEADER_OPENING}PRIVATE KEY BLOCK-----`,
        `${KEY_HEADER_OPENING}PUBLIC KEY-----`, `--${KEY_HEADER_OPENING}${KEY_HEADER_END}`,
        `${KEY_HEADER_OPENING}${KEY_HEADER_OPENING}${KEY_HEADER_END}`,
        `${KEY_HEADER_OPENING}XPRIVATE KEY-----`, `${KEY_HEADER_OPENING}PRIVATE KEY -----`,
        `${HTTP_OPENING}u:p@h`,
        ...['u:p@h', 'u:p', 'u@h', ':p@h', 'u:@h', 'u:p/x@h', 'u:p:q@h', 'u:p@@h'].map(rest =>
            `${HTTPS_OPENING}${rest}`),
        'ftp://u:p@h',
        ...['a/b:c@d', 'u/:p@h', `${HTTP_OPENING}u:p@h`, 'u:p q@h'].map(rest => `${HTTPS_OPENING}${rest}`),
        'HTTPS://u:p@h', `${HTTPS_OPENING}h/?next=${HTTPS_OPENING}u:p@h`,
    ];
}

/**
 * @returns {string[]} Every text the shapes are tried on: each sample, and texts on both sides of each shape's ends.
 */
function shapeTexts() {
    return [
        ...Object.values(SHAPE_SAMPLES),
        ...['ghp_', 'gho_', 'ghu_', 'ghs_', 'ghr_', 'ghx_', 'GHP_'].flatMap(opening =>
            textsAroundShortestRun(opening, 'aZ0', 30)),
        ...textsAroundShortestRun('github_pat_', 'aZ0_', 20),
        ...textsAroundShortestRun('sk-ant-', 'aZ0_-', 20),
        ...['xoxb-', 'xoxa-', 'xoxp-', 'xoxr-', 'xoxs-', 'xoxe-', 'xoxz-'].flatMap(opening =>
            textsAroundShortestRun(opening, 'aZ0-', 10)),
        ...['AKIA', 'ASIA'].flatMap(opening =>
            [...textsAroundShortestRun(opening, 'Z0', 16), `${opening}${'q'.repeat(16)}`]),
        ...textsAroundShortestRun('glpat-', 'aZ0_-', 20),
        ...textsAroundShortestRun('ntn_', 'aZ0', 40),
        ...textsAroundShortestRun('lin_api_', 'aZ0', 30),
        ...textsAroundShortestRun('SAMLRequest=', 'aZ0%+/=_-', 20),
        ...textsAroundOtherShapes(),
    ];
}

/**
 * @param {string} text - A text.
 * @param {string} outputText - What the module gives for it, as JSON text.
 * @returns {{textPieces: string[], outputText: string}} The case, its text in pieces a file may hold.
 */
function textCase(text, outputText) {
    return {textPieces: committablePieces(text), outputText};
}

/**
 * @returns {object} The name guard's golden: each text with what guardDisplayName or guardFreeText gives for it, and
 *     each shape text with the names of the SECRET_SHAPE_PATTERNS that match it.
 */
export function nameGuardGolden() {
    const samples = Object.values(SHAPE_SAMPLES);
    const tokenTail = 'A1'.repeat(18);
    const names = [
        'home-sync', 'user/cockpit-stage-1', 'ABC-123 home sync', 'teammate 2.1.259', 'a'.repeat(65), 'a'.repeat(64),
        '\u{1f600}'.repeat(64), '\u{1f600}'.repeat(65), '', 'a\u001bb', 'a\u007fb', ...samples,
        'dev \u{1f469}\u200d\u{1f4bb}',
        // Beyond the tests: what only free text refuses, the first character past the controls, and a name of a split
        // shape, which the guard on names does not put together.
        'a\u0085b', 'a\u2028b', 'a\u202eb', ' ', '\u0000', `ghp_\u200b${tokenTail}`,
    ];
    const freeTexts = [
        'Pick A or B?', `Pick A or B? ${'x'.repeat(200)}`, 'a ▸ b',
        ...samples.map(sample => `Use ${sample} for ${'x'.repeat(80)}?`), 'a\u001bb', 'a\u007fb',
        'Pick A\u0085or B?', 'Pick A\u0080', '\u009fB?', 'Pick A\u2028or B?', 'Pick A\u2029or B?',
        ...BIDIRECTIONAL_CONTROLS.map(control => `Use ${control}drocsid?`),
        ...INVISIBLE_CHARACTERS.map(character => `Use ghp_${character}${tokenTail}?`),
        'Re\u00adtry the suite?',
        // Beyond the tests: the neighbours of the refused ranges, and a shape split by something seen.
        '', 'a\u00a0b', 'a\u2027b', 'a\u202fb', 'a\u2065b', 'a\u206ab',
        ...VISIBLE_CHARACTERS.map(character => `Use ghp_${character}${tokenTail}?`),
    ];
    return {
        description: 'lib/nameGuard.js: each name and free text as it is published, and the credential shapes in ' +
            'each text; a text is its pieces joined',
        shapeNames: nameGuard.SECRET_SHAPE_PATTERNS.map(({name}) => name),
        names: names.map(name => textCase(name, JSON.stringify(nameGuard.guardDisplayName(name)))),
        freeTexts: freeTexts.map(text => textCase(text, JSON.stringify(nameGuard.guardFreeText(text)))),
        shapeTexts: shapeTexts().map(text => textCase(text, JSON.stringify(
            nameGuard.SECRET_SHAPE_PATTERNS.filter(({pattern}) => pattern.test(text)).map(({name}) => name)))),
    };
}
