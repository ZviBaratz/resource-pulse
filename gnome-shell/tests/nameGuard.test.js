// lib/nameGuard.js: the display-name guard.
// SHAPE_SAMPLES holds one sample per SECRET_SHAPE_PATTERNS name in lib/nameGuard.js; the rows here read nothing
// outside the product.
import {test, assertEqual} from './harness.js';
// The member names are read through the namespace, so a missing export fails its row rather than the whole run.
import * as nameGuard from '../extensions/resource-pulse@zvibaratz.github.io/lib/nameGuard.js';

const REDACTED = '—';

// One synthetic string per shape, built at runtime from made-up characters so no token-shaped literal is committed.
const SHAPE_SAMPLES = {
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

test('nameGuard: an ordinary slug, a branch and a label pass through', () => {
    for (const name of ['home-sync', 'user/cockpit-stage-1', 'ABC-123 home sync', 'teammate 2.1.259'])
        assertEqual(nameGuard.guardDisplayName(name), name);
});
test('nameGuard: a name over 64 characters is redacted', () => {
    assertEqual(nameGuard.guardDisplayName('a'.repeat(65)), REDACTED);
    assertEqual(nameGuard.guardDisplayName('a'.repeat(64)), 'a'.repeat(64));
});
test('nameGuard: length is counted in characters, not UTF-16 units', () => {
    assertEqual(nameGuard.guardDisplayName('😀'.repeat(64)), '😀'.repeat(64));
    assertEqual(nameGuard.guardDisplayName('😀'.repeat(65)), REDACTED);
});
test('nameGuard: a non-string, an empty string and a control character are redacted', () => {
    assertEqual(nameGuard.guardDisplayName(null), REDACTED);
    assertEqual(nameGuard.guardDisplayName(''), REDACTED);
    assertEqual(nameGuard.guardDisplayName('a\u001bb'), REDACTED);
    assertEqual(nameGuard.guardDisplayName('a\u007fb'), REDACTED);
});
test('nameGuard: every shape pattern has a sample here', () => {
    assertEqual(Object.keys(SHAPE_SAMPLES).sort(), nameGuard.SECRET_SHAPE_PATTERNS.map(({name}) => name).sort());
});
for (const [shapeName, sample] of Object.entries(SHAPE_SAMPLES)) {
    test(`nameGuard: a ${shapeName}-shaped name is redacted`, () => {
        assertEqual(nameGuard.guardDisplayName(sample), REDACTED);
        const pattern = nameGuard.SECRET_SHAPE_PATTERNS.find(({name}) => name === shapeName).pattern;
        assertEqual(pattern.test(sample), true);
    });
}

test('nameGuard: free text (a session\'s ask) passes through whatever its length, the caller capping it', () => {
    const longQuestion = `Pick A or B? ${'x'.repeat(200)}`;
    assertEqual(['Pick A or B?', longQuestion, 'a ▸ b'].map(text => nameGuard.guardFreeText(text)),
        ['Pick A or B?', longQuestion, 'a ▸ b']);
});
test('nameGuard: free text with a control character, or with any secret shape anywhere in it, and a non-string, are ' +
    'redacted whole', () => {
    const shapedTexts = Object.values(SHAPE_SAMPLES).map(sample => `Use ${sample} for ${'x'.repeat(80)}?`);
    assertEqual([...shapedTexts, 'a\u001bb', 'a\u007fb', null, 42].map(text => nameGuard.guardFreeText(text)),
        [...shapedTexts.map(() => REDACTED), REDACTED, REDACTED, REDACTED, REDACTED]);
});
test('nameGuard: free text with a C1 control, a line separator or a paragraph separator is redacted whole', () =>
    assertEqual(['Pick A\u0085or B?', 'Pick A\u0080', '\u009fB?', 'Pick A\u2028or B?', 'Pick A\u2029or B?']
        .map(text => nameGuard.guardFreeText(text)), [REDACTED, REDACTED, REDACTED, REDACTED, REDACTED]));
test('nameGuard: free text with a bidirectional embedding, override or isolate, which draws it in another order, is ' +
    'redacted whole', () => {
    const bidiControls = ['\u202a', '\u202b', '\u202c', '\u202d', '\u202e', '\u2066', '\u2067', '\u2068', '\u2069'];
    assertEqual(bidiControls.map(control => nameGuard.guardFreeText(`Use ${control}drocsid?`)),
        bidiControls.map(() => REDACTED));
});
test('nameGuard: free text whose credential shape is split by a character that draws nothing there (a zero-width ' +
    'space, joiner or soft hyphen, a variation selector, the combining grapheme joiner, a Hangul filler) is redacted ' +
    'whole, as the shape reads whole; a format character elsewhere, and an emoji\'s joiner in a name, are kept', () => {
    const tokenTail = 'A1'.repeat(18);
    const splitTokens = ['\u200b', '\u200d', '\u00ad', '\ufeff', '\ufe0f', '\u034f', '\u3164'].map(splitCharacter =>
        `Use ghp_${splitCharacter}${tokenTail}?`);
    const emojiName = 'dev \u{1f469}\u200d\u{1f4bb}';
    assertEqual({
        splitTokens: splitTokens.map(text => nameGuard.guardFreeText(text)),
        softHyphenatedText: nameGuard.guardFreeText('Re\u00adtry the suite?'),
        emojiName: nameGuard.guardDisplayName(emojiName),
    }, {splitTokens: splitTokens.map(() => REDACTED), softHyphenatedText: 'Re\u00adtry the suite?', emojiName});
});
