// lib/cockpitConfig.js: the cockpit layout config's parser and validator, and the shipped template it must accept.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {test, assertEqual} from './harness.js';
// The member names are read through the namespaces, so a missing export fails its row rather than the whole run.
import * as cockpitConfig from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitConfig.js';
import * as cockpitProtocol from '../extensions/resource-pulse@zvibaratz.github.io/lib/cockpitProtocol.js';
import * as constants from '../extensions/resource-pulse@zvibaratz.github.io/lib/constants.js';

const REPO_ROOT_URI = GLib.uri_resolve_relative(import.meta.url, '../../', GLib.UriFlags.NONE);
const [REPO_ROOT] = GLib.filename_from_uri(REPO_ROOT_URI);
const TEMPLATE_PATH = GLib.build_filenamev([REPO_ROOT, 'examples', 'resource-pulse-cockpit.json.template']);

/**
 * Reads a file as text (tests may block).
 *
 * @param {string} path - Absolute path.
 * @returns {string} Its contents.
 */
function readSource(path) {
    const [, contentBytes] = Gio.File.new_for_path(path).load_contents(null);
    return new TextDecoder().decode(contentBytes);
}

/**
 * A config text with one group per given [id, columns, cards] row, each captioned with its id.
 *
 * @param {Array<[string, number, string[]]>} groupRows - The groups.
 * @returns {string} The JSON text of a version 1 config.
 */
function configTextOf(groupRows) {
    const groups = groupRows.map(([id, columns, cards]) => ({id, caption: id.toUpperCase(), columns, cards}));
    return JSON.stringify({version: 1, groups});
}

/**
 * @param {string} text - Config text.
 * @returns {string|null} The error parseCockpitConfig gives for it.
 */
function errorOf(text) {
    return cockpitConfig.parseCockpitConfig(text).error;
}

const SINGLE_GROUP_ROW = ['g', 1, ['system']];

test('cockpitConfig: the shipped template parses to the shipped layout, naming each card the cockpit draws once but ' +
    'the checks queue\'s, which needs checks-gate', () => {
    const {layout, error} = cockpitConfig.parseCockpitConfig(readSource(TEMPLATE_PATH));
    assertEqual(error, null);
    assertEqual(layout.monitor, {vendor: null, product: null});
    assertEqual(layout.groups.map(g => [g.id, g.columns, g.cards]), [
        ['machine', 2, ['system', 'apps', 'connections']],
        ['agents', 1, ['sessions']],
    ]);
    assertEqual(layout.groups.map(g => g.caption), ['MACHINE', 'AGENTS']);
    const drawnCardIdsButTheChecksQueue = constants.COCKPIT_DRAWN_CARD_IDS.filter(cardId => cardId !== 'checks');
    assertEqual(layout.groups.flatMap(g => g.cards).sort(), drawnCardIdsButTheChecksQueue.sort());
});
test('cockpitConfig: a layout may name the checks queue\'s card, after Connections in the machine group or in the ' +
    'agents group, and a group of it alone', () => {
    const inTheMachineGroup = configTextOf([['machine', 2, ['system', 'apps', 'connections', 'checks']],
        ['agents', 1, ['sessions']]]);
    const inTheAgentsGroup = configTextOf([['machine', 2, ['system', 'apps', 'connections']],
        ['agents', 1, ['sessions', 'checks']]]);
    const alone = configTextOf([['machine', 2, ['system']], ['queue', 1, ['checks']]]);
    assertEqual([inTheMachineGroup, inTheAgentsGroup, alone].map(text => {
        const {layout, error} = cockpitConfig.parseCockpitConfig(text);
        return [error, layout.groups.flatMap(g => g.cards).includes('checks')];
    }), [[null, true], [null, true], [null, true]]);
});
test('cockpitConfig: the layout for the template survives cockpitProtocol.parseLayout unchanged', () => {
    const {layout} = cockpitConfig.parseCockpitConfig(readSource(TEMPLATE_PATH));
    assertEqual(cockpitProtocol.parseLayout(layout), layout);
});
test('cockpitConfig: an unknown card id is an error naming the field; the ids a config may name are the cards the ' +
    'cockpit draws', () => {
    const text = JSON.stringify({version: 1, groups: [{id: 'g', caption: 'G', columns: 1, cards: ['weather']}]});
    assertEqual(cockpitConfig.parseCockpitConfig(text), {layout: null, error: "groups[0].cards[0]: unknown card id 'weather'"});
    assertEqual(constants.COCKPIT_CARD_IDS, constants.COCKPIT_DRAWN_CARD_IDS);
});
test('cockpitConfig: a card repeated across groups is an error', () => {
    const text = configTextOf([['machine', 1, ['system']], ['agents', 1, ['system']]]);
    assertEqual(errorOf(text), "groups[1].cards[0]: repeated card id 'system'");
});
test('cockpitConfig: a group id repeated is an error', () => {
    const text = configTextOf([['machine', 1, ['system']], ['machine', 1, ['apps']]]);
    assertEqual(errorOf(text), "groups[1].id: repeated group id 'machine'");
});
test('cockpitConfig: a card repeated within one group is an error', () => {
    assertEqual(errorOf(configTextOf([['machine', 2, ['system', 'system']]])), "groups[0].cards[1]: repeated card id 'system'");
});
test('cockpitConfig: a card id too long to print is redacted in the error', () => {
    const text = configTextOf([['machine', 1, ['x'.repeat(65)]]]);
    assertEqual(errorOf(text), "groups[0].cards[0]: unknown card id '—'");
});
test('cockpitConfig: a card id of exactly the name limit prints as is', () => {
    const cardId = 'x'.repeat(64);
    assertEqual(errorOf(configTextOf([['machine', 1, [cardId]]])), `groups[0].cards[0]: unknown card id '${cardId}'`);
});
test('cockpitConfig: a card id with a control character is redacted in the error', () => {
    const text = configTextOf([['machine', 1, ['bad\u001bid']]]);
    assertEqual(errorOf(text), "groups[0].cards[0]: unknown card id '—'");
});
test('cockpitConfig: a token-shaped card id is redacted in the error', () => {
    const tokenShapedCardId = 'ghp_' + 'A1'.repeat(18);
    assertEqual(errorOf(configTextOf([['machine', 1, [tokenShapedCardId]]])), "groups[0].cards[0]: unknown card id '—'");
});
test('cockpitConfig: a repeated group id that is unsafe to print is redacted in the error', () => {
    const text = configTextOf([['bad\u007fid', 1, ['system']], ['bad\u007fid', 1, ['apps']]]);
    assertEqual(errorOf(text), "groups[1].id: repeated group id '—'");
});
test('cockpitConfig: a version that is not a number names its type, never its text', () => {
    assertEqual(errorOf('{"version": "1", "groups": []}'), 'version: expected 1, got string');
});
test('cockpitConfig: columns above the grid width is an error', () => {
    const text = configTextOf([['a', 2, ['system']], ['b', 2, ['apps']], ['c', 1, ['connections']]]);
    assertEqual(errorOf(text), 'groups[2].columns: columns total 5 exceeds 4');
});
test('cockpitConfig: columns filling the grid exactly are accepted', () => {
    const text = configTextOf([['a', 2, ['system']], ['b', 2, ['apps']]]);
    assertEqual(errorOf(text), null);
});
test('cockpitConfig: malformed JSON and a wrong version are errors, never a throw', () => {
    assertEqual(cockpitConfig.parseCockpitConfig('{').layout, null);
    assertEqual(cockpitConfig.parseCockpitConfig('{"version": 2, "groups": []}').error, 'version: expected 1, got 2');
});
test('cockpitConfig: text that is not JSON, JSON that is not an object, or not text, is its own error', () => {
    assertEqual(errorOf('{'), 'config: malformed JSON');
    assertEqual(errorOf('[1]'), 'config: expected a JSON object');
    assertEqual(errorOf('[]'), 'config: expected a JSON object');
    assertEqual(cockpitConfig.parseCockpitConfig(null), {layout: null, error: 'config: expected JSON text'});
    assertEqual(cockpitConfig.parseCockpitConfig(undefined), {layout: null, error: 'config: expected JSON text'});
});
test('cockpitConfig: a missing version names the field', () => {
    assertEqual(errorOf('{"groups": []}'), 'version: expected 1, got undefined');
});
test('cockpitConfig: the monitor is optional and its fields are null when absent', () => {
    const text = configTextOf([SINGLE_GROUP_ROW]);
    assertEqual(cockpitConfig.parseCockpitConfig(text).layout.monitor, {vendor: null, product: null});
    const vendorOnly = JSON.stringify({version: 1, monitor: {vendor: 'ACM'}, groups: JSON.parse(text).groups});
    assertEqual(cockpitConfig.parseCockpitConfig(vendorOnly).layout.monitor, {vendor: 'ACM', product: null});
});
test('cockpitConfig: a mistyped monitor is an error naming the field', () => {
    const groups = JSON.parse(configTextOf([SINGLE_GROUP_ROW])).groups;
    assertEqual(errorOf(JSON.stringify({version: 1, monitor: 'ACM', groups})), 'monitor: expected an object');
    assertEqual(errorOf(JSON.stringify({version: 1, monitor: {vendor: 5}, groups})), 'monitor.vendor: expected a string');
    assertEqual(errorOf(JSON.stringify({version: 1, monitor: {product: []}, groups})), 'monitor.product: expected a string');
});
test('cockpitConfig: groups must be a non-empty array', () => {
    assertEqual(errorOf('{"version": 1}'), 'groups: expected a non-empty array');
    assertEqual(errorOf('{"version": 1, "groups": []}'), 'groups: expected a non-empty array');
    assertEqual(errorOf('{"version": 1, "groups": {}}'), 'groups: expected a non-empty array');
});
test('cockpitConfig: a group that is not an object is an error', () => {
    assertEqual(errorOf('{"version": 1, "groups": [5]}'), 'groups[0]: expected an object');
});
test('cockpitConfig: a bad group field is an error naming that field', () => {
    const goodGroup = {id: 'a', caption: 'A', columns: 1, cards: ['system']};
    const errorWith = override => errorOf(JSON.stringify({version: 1, groups: [goodGroup, {...goodGroup, id: 'b', cards: ['apps'], ...override}]}));
    assertEqual(errorWith({id: ''}), 'groups[1].id: expected a non-empty string');
    assertEqual(errorWith({id: 3}), 'groups[1].id: expected a non-empty string');
    assertEqual(errorWith({caption: ''}), 'groups[1].caption: expected a non-empty string');
    assertEqual(errorWith({columns: 3}), 'groups[1].columns: expected 1 or 2');
    assertEqual(errorWith({columns: '1'}), 'groups[1].columns: expected 1 or 2');
    assertEqual(errorWith({cards: []}), 'groups[1].cards: expected a non-empty array');
    assertEqual(errorWith({cards: 'apps'}), 'groups[1].cards: expected a non-empty array');
    assertEqual(errorWith({cards: [4]}), "groups[1].cards[0]: unknown card id '—'");
});
test('cockpitConfig: keys starting with an underscore and unknown keys are ignored', () => {
    const text = JSON.stringify({
        _comment: 'x', version: 1, extra: true, monitor: {_note: 1, vendor: 'ACM', other: 2},
        groups: [{_note: 'y', id: 'g', caption: 'G', columns: 1, cards: ['system'], future: 1}],
    });
    assertEqual(cockpitConfig.parseCockpitConfig(text), {
        layout: {
            monitor: {vendor: 'ACM', product: null}, groups: [{id: 'g', caption: 'G', columns: 1, cards: ['system']}],
        },
        error: null,
    });
});

/**
 * @param {*} vpnApp - The config's `vpnApp`; undefined leaves it out.
 * @returns {{vpnAppId: (string|null|undefined), error: (string|null)}} The layout's VPN app, and the config's error.
 */
function vpnAppOf(vpnApp) {
    const config = {version: 1, groups: [{id: 'g', caption: 'G', columns: 1, cards: ['connections']}], vpnApp};
    const {layout, error} = cockpitConfig.parseCockpitConfig(JSON.stringify(config));
    return {vpnAppId: layout?.vpnAppId, error};
}

test('cockpitConfig: vpnApp is optional; a desktop id is the layout\'s VPN app; with none the layout has no such ' +
    'field', () =>
    assertEqual([vpnAppOf('org.example.Vpn.desktop'), vpnAppOf(undefined)], [
        {vpnAppId: 'org.example.Vpn.desktop', error: null}, {vpnAppId: undefined, error: null},
    ]));

test('cockpitConfig: a vpnApp that is not a string, does not end in .desktop, is .desktop alone, or holds a / is an ' +
    'error naming the field, a string guarded for display and anything else by its type', () => {
    const expected = 'vpnApp: expected a desktop id ending in .desktop with no /, got';
    assertEqual([
        42, 'org.example.Vpn', '.desktop', '/usr/share/applications/vpn.desktop', 'ghp_' + 'A1'.repeat(18),
    ].map(vpnApp => vpnAppOf(vpnApp)), [
        {vpnAppId: undefined, error: `${expected} number`},
        {vpnAppId: undefined, error: `${expected} 'org.example.Vpn'`},
        {vpnAppId: undefined, error: `${expected} '.desktop'`},
        {vpnAppId: undefined, error: `${expected} '/usr/share/applications/vpn.desktop'`},
        {vpnAppId: undefined, error: `${expected} '—'`},
    ]);
});

test('cockpitConfig: a layout with a VPN app survives cockpitProtocol.parseLayout unchanged', () => {
    const {layout} = cockpitConfig.parseCockpitConfig(JSON.stringify({
        version: 1, groups: [{id: 'g', caption: 'G', columns: 1, cards: ['connections']}],
        vpnApp: 'org.example.Vpn.desktop',
    }));
    assertEqual(cockpitProtocol.parseLayout(layout), layout);
});
test('cockpitConfig: cockpitConfigPath joins the config home and the relative path', () => {
    assertEqual(cockpitConfig.cockpitConfigPath('/tmp/xdg'), '/tmp/xdg/resource-pulse/cockpit.json');
});
