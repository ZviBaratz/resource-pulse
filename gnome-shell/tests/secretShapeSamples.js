// One synthetic text per credential shape of lib/nameGuard.js. Every sample is built at runtime from made-up
// characters, so no token-shaped literal is committed.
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
