// One synthetic text per credential shape of lib/nameGuard.js, and the way a file may hold a text that has one. Every
// sample is built at runtime from made-up characters, so no token-shaped literal is committed.
import {SECRET_SHAPE_PATTERNS} from '../extensions/resource-pulse@zvibaratz.github.io/lib/nameGuard.js';

/** A sample by its SECRET_SHAPE_PATTERNS name. */
export const SHAPE_SAMPLES = {
    'github-token': 'ghp_' + 'A1'.repeat(18),
    'github-pat': 'github_pat_' + 'B2'.repeat(15),
    'anthropic-key': 'sk-ant-' + 'c3'.repeat(15),
    'slack-token': 'xoxb-' + '1234'.repeat(3),
    'aws-access-key-id': 'AKIA' + 'Q7'.repeat(8),
    'aws-temp-key-id': 'ASIA' + 'Z9'.repeat(8),
    'aws-secret': 'aws_secret_access_key = ' + 'k/+'.repeat(11),
    'gitlab-pat': 'glpat-' + 'd4'.repeat(12),
    'notion-token': 'ntn_' + 'E5'.repeat(22),
    'linear-key': 'lin_api_' + 'f6'.repeat(17),
    'saml-request': 'SAMLRequest=' + 'ab%2B'.repeat(6),
    'vpn-auth-challenge': 'CRV1:' + 'R:instance-' + 'x'.repeat(8),
    'bearer': 'Bearer ' + 'tok.en-'.repeat(4),
    'private-key': '-----BEGIN RSA ' + 'PRIVATE KEY-----',
    'url-password': 'https://' + 'user' + ':' + 'hunter2' + '@' + 'example.com',
};

/**
 * What a file may not hold in one piece: each credential shape; a private key's header as gitleaks finds one, capitals
 * or not; and two kinds of text that become a shape once JSON escapes them: a challenge's opening before white space or
 * a quote, and a URL with white space in its user or password.
 */
const UNCOMMITTABLE_PATTERNS = [
    ...SECRET_SHAPE_PATTERNS.map(({pattern}) => pattern), /BEGIN[ A-Z0-9_-]*PRIVATE KEY/i, /CRV1:/,
    /https?:\/\/[^@/"\n]*:[^@/"\n]*@/,
];

/** Matches the second half of a surrogate pair, which a cut may not part from its first. */
const LOW_SURROGATE_PATTERN = /[\udc00-\udfff]/;

/**
 * Says whether a file may hold a text as it is.
 *
 * @param {string} text - The text.
 * @returns {boolean} False when a credential shape is found anywhere in it.
 */
export function isCommittable(text) {
    return !UNCOMMITTABLE_PATTERNS.some(pattern => pattern.test(text));
}

/**
 * Cuts a text into pieces a file may hold: each shape found is cut through its middle.
 *
 * @param {string} text - The text.
 * @returns {string[]} The pieces, which joined are the text.
 */
export function committablePieces(text) {
    const match = UNCOMMITTABLE_PATTERNS.map(pattern => pattern.exec(text)).find(found => found !== null);
    if (match === undefined)
        return [text];
    const middleIndex = match.index + Math.floor(match[0].length / 2);
    const cutIndex = LOW_SURROGATE_PATTERN.test(text[middleIndex]) ? middleIndex + 1 : middleIndex;
    return [...committablePieces(text.slice(0, cutIndex)), ...committablePieces(text.slice(cutIndex))];
}
