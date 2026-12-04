// The display-name guard: every short name the cockpit draws (a workspace label or directory naming a session, a
// mount label, a config card id) passes through guardDisplayName first. A name that is not a string of 1 to
// COCKPIT_NAME_MAX_CHARS characters, that carries a control character, or that has the shape of a credential is drawn
// as COCKPIT_REDACTED_NAME. Free text the cockpit draws (a session's ask) passes through guardFreeText, which keeps the
// same two rules, also refuses the controls that can hide or reorder text, looks for the shapes with every format
// character taken out, and leaves the length to its caller. Pure: no Gio and no Shell import.
//
// SECRET_SHAPE_PATTERNS lists common credential shapes. Only the shapes are listed, not the by-name rules
// (`…TOKEN=value`): a name has no `VAR=value` context. A rule that redacts a match inside a longer line would keep the
// rest of the line; here a match anywhere in the name redacts the whole name, so the patterns below are unanchored.
import {COCKPIT_NAME_MAX_CHARS, COCKPIT_REDACTED_NAME} from './constants.js';

/** Matches a control character (below 0x20, or 0x7f). */
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/u;
/**
 * Matches what free text may not carry besides a control character: a C1 control (0x80 to 0x9f), the line and
 * paragraph separators, and the bidirectional embeddings, overrides and isolates, which draw text in an order other
 * than its own.
 */
const FREE_TEXT_HIDING_CHARACTER_PATTERN = /[\u0080-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u;
/**
 * Matches every format character (Unicode Cf: zero-width spaces and joiners, soft hyphens and the like). A name keeps
 * them, since emoji are joined by one; free text is searched for the credential shapes without them.
 */
const FORMAT_CHARACTER_PATTERN = /\p{Cf}/gu;

/**
 * The credential shapes. A keyed rule (aws-secret, saml-request, vpn-auth-challenge, bearer, private-key,
 * url-password) keeps its key in the pattern: the whole name goes, so key and value both match. private-key matches
 * the BEGIN header alone (the rest of a key block is no part of a name).
 *
 * @type {ReadonlyArray<{name: string, pattern: RegExp}>}
 */
export const SECRET_SHAPE_PATTERNS = Object.freeze([
    {name: 'github-token', pattern: /gh[pousr]_[A-Za-z0-9]{30,}/},
    {name: 'github-pat', pattern: /github_pat_[A-Za-z0-9_]{20,}/},
    {name: 'anthropic-key', pattern: /sk-ant-[A-Za-z0-9_-]{20,}/},
    {name: 'slack-token', pattern: /xox[baprse]-[A-Za-z0-9-]{10,}/},
    {name: 'aws-access-key-id', pattern: /AKIA[0-9A-Z]{16}/},
    {name: 'aws-temp-key-id', pattern: /ASIA[0-9A-Z]{16}/},
    {name: 'aws-secret', pattern: /aws_secret_access_key\s*=\s*[A-Za-z0-9/+=]{30,}/},
    {name: 'gitlab-pat', pattern: /glpat-[A-Za-z0-9_-]{20,}/},
    {name: 'notion-token', pattern: /ntn_[A-Za-z0-9]{40,}/},
    {name: 'linear-key', pattern: /lin_api_[A-Za-z0-9]{30,}/},
    {name: 'saml-request', pattern: /SAMLRequest=[A-Za-z0-9%+/=_-]{20,}/},
    {name: 'vpn-auth-challenge', pattern: /CRV1:[^\s"<]+/},
    {name: 'bearer', pattern: /[Bb]earer\s+[A-Za-z0-9._~+/-]{20,}/},
    {name: 'private-key', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/},
    {name: 'url-password', pattern: /https?:\/\/[^:@\s/]+:[^@\s/]+@/},
].map(Object.freeze));

/**
 * Guards a name that is about to be published or drawn.
 *
 * @param {*} name - The candidate display name.
 * @returns {string} The name itself when it is a string of 1 to COCKPIT_NAME_MAX_CHARS characters (code points)
 *     with no control character and no secret shape; otherwise COCKPIT_REDACTED_NAME.
 */
export function guardDisplayName(name) {
    if (typeof name !== 'string' || name === '')
        return COCKPIT_REDACTED_NAME;
    if ([...name].length > COCKPIT_NAME_MAX_CHARS)
        return COCKPIT_REDACTED_NAME;
    const isUnsafe = CONTROL_CHARACTER_PATTERN.test(name) || hasSecretShape(name);
    return isUnsafe ? COCKPIT_REDACTED_NAME : name;
}

/**
 * Guards free text that is about to be published or drawn, such as the first line of a session's question. The
 * caller caps its length after the guard, so a secret past the cap still redacts the whole text.
 *
 * @param {*} text - The candidate text.
 * @returns {string} The text itself when it is a string with no control character (C0 or C1), no line or paragraph
 *     separator, no bidirectional control, and no secret shape anywhere in it once its format characters are taken
 *     out; otherwise COCKPIT_REDACTED_NAME.
 */
export function guardFreeText(text) {
    if (typeof text !== 'string')
        return COCKPIT_REDACTED_NAME;
    if (CONTROL_CHARACTER_PATTERN.test(text) || FREE_TEXT_HIDING_CHARACTER_PATTERN.test(text))
        return COCKPIT_REDACTED_NAME;
    // A zero-width character can split a credential's shape while the text still draws as the credential, so the
    // shapes are looked for in the text as it draws.
    const textAsDrawn = text.replace(FORMAT_CHARACTER_PATTERN, '');
    return hasSecretShape(textAsDrawn) ? COCKPIT_REDACTED_NAME : text;
}

/**
 * @param {string} text - A name, or free text.
 * @returns {boolean} Whether any of SECRET_SHAPE_PATTERNS matches anywhere in it.
 */
function hasSecretShape(text) {
    return SECRET_SHAPE_PATTERNS.some(({pattern}) => pattern.test(text));
}
