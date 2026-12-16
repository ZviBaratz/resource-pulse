// Where the cockpit's checks come from (cockpitChecksSource.js) and where its tile is drawn at all
// (lib/checksPresence.js): a fake checks client stands for the sampler's.
import {test, assertEqual} from './harness.js';
import {makeChecks} from './checksFixtures.js';
// Read through the namespace, so a missing export fails its row rather than the whole run.
import * as checksSourceModule from '../extensions/resource-pulse@zvibaratz.github.io/cockpitChecksSource.js';
import * as checksPresence from '../extensions/resource-pulse@zvibaratz.github.io/lib/checksPresence.js';

const MACHINE = Object.freeze({id: 'machine', caption: 'Machine', columns: 1,
    cards: Object.freeze(['system', 'apps', 'connections'])});
const AGENTS = Object.freeze({id: 'agents', caption: 'Agents', columns: 1, cards: Object.freeze(['sessions'])});
const TEMPLATE_LAYOUT = Object.freeze({version: 1, monitor: null, groups: Object.freeze([MACHINE, AGENTS])});
const CHECKS_LAYOUT = Object.freeze({...TEMPLATE_LAYOUT,
    groups: Object.freeze([{...MACHINE, cards: [...MACHINE.cards, 'checks']}, AGENTS])});
/** A queue as a read answers it, and the same queue once its running check has ended. */
const CHECKS = makeChecks();
const OTHER_CHECKS = makeChecks({running: []});

/** A checks client as the source drives it: what it says is set by hand, and what it was asked is recorded. */
class FakeChecksClient {
    /** @param {{onChecksChanged: Function}} callbacks - The source's. */
    constructor({onChecksChanged}) {
        this._onChecksChanged = onChecksChanged;
        this.checks = null;
        this.isAbsent = false;
        this.hasOwnerAnswered = false;
        this.isReadPending = false;
        this.isWatchWanted = false;
        this.asked = [];
        this.isDestroyed = false;
    }

    setWatchWanted(isWanted) {
        this.isWatchWanted = isWanted;
        this.asked.push(`watch ${isWanted}`);
    }

    readAgainIfFailed() {
        this.asked.push('read again');
    }

    destroy() {
        this.isDestroyed = true;
    }

    /**
     * Answers a read as the sampler would, and tells of it where the real client tells.
     *
     * @param {object} answer - What it says now.
     * @param {boolean} [isTold] - Whether it tells: true unless given.
     * @returns {void}
     */
    answer({checks = null, isAbsent = false}, isTold = true) {
        this.checks = checks;
        this.isAbsent = isAbsent;
        this.hasOwnerAnswered = true;
        if (isTold)
            this._onChecksChanged({isBesideASample: false});
    }

    /**
     * Takes a change the sampler sent (a ChecksChanged, just after its tick's Sample), and tells of it as beside a
     * Sample, as the real client does.
     *
     * @param {object} change - What it says now.
     * @returns {void}
     */
    change({checks = null, isAbsent = false}) {
        this.checks = checks;
        this.isAbsent = isAbsent;
        this._onChecksChanged({isBesideASample: true});
    }
}

/**
 * A source on fake clients, recording what it told and every client it made.
 *
 * @param {boolean} [isAbsentAtStart] - What the last enable knew.
 * @returns {{source: object, clients: FakeChecksClient[], told: string[], logged: string[]}} The fixture.
 */
function makeSource(isAbsentAtStart = false) {
    const clients = [];
    const told = [];
    const logged = [];
    const source = new checksSourceModule.CockpitChecksSource({
        errorLog: {log: line => logged.push(line)}, isAbsentAtStart,
        onPresenceChanged: () => told.push(`presence absent=${source.isAbsent}`),
        onChecksChanged: () => told.push('checks'),
        createClient: callbacks => {
            const client = new FakeChecksClient(callbacks);
            clients.push(client);
            return client;
        },
    });
    return {source, clients, told, logged};
}

test('checks source: the client is made only where the layout names the card, once, and destroyed when a new ' +
    'layout no longer does; no layout makes none', () => {
    const {source, clients} = makeSource();
    source.followLayout(null);
    source.followLayout(TEMPLATE_LAYOUT);
    const madeWithoutTheCard = clients.length;
    source.followLayout(CHECKS_LAYOUT);
    source.followLayout(CHECKS_LAYOUT);
    const madeWithTheCard = [clients.length, source.isFollowing];
    source.followLayout(TEMPLATE_LAYOUT);
    assertEqual([madeWithoutTheCard, madeWithTheCard, clients[0].isDestroyed, source.isFollowing],
        [0, [1, true], true, false]);
});

test('checks source: a sampler that says there is nothing to draw takes the card out of the layout, tells once and ' +
    'logs nothing; the layout drawn is then one object, every group but the card as it was', () => {
    const {source, clients, told, logged} = makeSource();
    source.followLayout(CHECKS_LAYOUT);
    const drawnBefore = source.layoutToDraw(CHECKS_LAYOUT);
    clients[0].answer({isAbsent: true});
    const drawn = source.layoutToDraw(CHECKS_LAYOUT);
    assertEqual({
        drawnBefore: drawnBefore === CHECKS_LAYOUT, told, logged,
        cards: drawn.groups.map(group => group.cards), sameObject: source.layoutToDraw(CHECKS_LAYOUT) === drawn,
        agentsKept: drawn.groups[1] === AGENTS, otherLayout: source.layoutToDraw(TEMPLATE_LAYOUT) === TEMPLATE_LAYOUT,
    }, {
        drawnBefore: true, told: ['presence absent=true', 'checks'], logged: [],
        cards: [['system', 'apps', 'connections'], ['sessions']], sameObject: true, agentsKept: true,
        otherLayout: true,
    });
});

test('checks source: what the last enable knew stands until the sampler answers: absent at start draws no card, a ' +
    'failed read or a sampler gone keeps it, an answer with checks brings the card back, once', () => {
    const {source, clients, told} = makeSource(true);
    source.followLayout(CHECKS_LAYOUT);
    const atStart = source.layoutToDraw(CHECKS_LAYOUT) === CHECKS_LAYOUT;
    source.onSample();
    const afterSampleUnanswered = source.isAbsent;
    clients[0].answer({checks: makeChecks()});
    assertEqual([atStart, afterSampleUnanswered, source.isAbsent, told,
        source.layoutToDraw(CHECKS_LAYOUT) === CHECKS_LAYOUT], [false, true, false, ['presence absent=false', 'checks'],
        true]);
});

test('checks source: an answer the client does not tell (a present sampler while the tile is covered) is taken at ' +
    'the next Sample, which also asks the client to read again after a failure', () => {
    const {source, clients, told} = makeSource(true);
    source.followLayout(CHECKS_LAYOUT);
    clients[0].answer({checks: null, isAbsent: false}, false);
    const beforeSample = source.isAbsent;
    source.onSample();
    assertEqual([beforeSample, source.isAbsent, told, clients[0].asked], [true, false, ['presence absent=false'],
        ['read again']]);
});

test('checks source: the checks, and whether a read is pending, are the client\'s; with no client, none and no; the ' +
    'watch is handed to it; destroyed, it destroys the client and follows no layout more', () => {
    const {source, clients} = makeSource();
    const withNoClient = [source.checks, source.isReadPending];
    source.followLayout(CHECKS_LAYOUT);
    const checks = makeChecks();
    clients[0].answer({checks});
    clients[0].isReadPending = true;
    source.setWatchWanted(true);
    const withClient = [source.checks === checks, source.isReadPending, clients[0].asked];
    source.destroy();
    source.destroy();
    source.followLayout(CHECKS_LAYOUT);
    assertEqual([withNoClient, withClient, clients[0].isDestroyed, clients.length],
        [[null, false], [true, true, ['watch true']], true, 1]);
});

test('checks source: a change the sampler sends beside a Sample is not told, as the drawing\'s next Sample draws ' +
    'it, though the source holds it at once; whether the card is drawn follows such a change at once all the same; ' +
    'the answer to a read is told', () => {
    const {source, clients, told} = makeSource();
    source.followLayout(CHECKS_LAYOUT);
    const [client] = clients;
    client.answer({checks: CHECKS});
    const toldOfTheAnswer = [...told];
    client.change({checks: OTHER_CHECKS});
    const afterTheChange = {told: told.slice(toldOfTheAnswer.length), holds: source.checks};
    client.change({checks: null, isAbsent: true});
    assertEqual({toldOfTheAnswer, afterTheChange, toldOfTheGateGone: told.slice(toldOfTheAnswer.length)}, {
        toldOfTheAnswer: ['checks'], afterTheChange: {told: [], holds: OTHER_CHECKS},
        toldOfTheGateGone: ['presence absent=true'],
    });
});

test('checks presence: a layout names the card in any group; one without it, no groups or none at all does not', () => {
    assertEqual([CHECKS_LAYOUT, TEMPLATE_LAYOUT, {groups: null}, null, {groups: [null, {cards: 'checks'}]}]
        .map(layout => checksPresence.layoutNamesTheChecksCard(layout)), [true, false, false, false, false]);
});

test('checks presence: the layout without the card keeps the rest, a group left empty included; one without the ' +
    'card is itself', () => {
    const alone = {...TEMPLATE_LAYOUT, groups: [MACHINE, {id: 'queue', caption: 'Queue', columns: 1,
        cards: ['checks']}]};
    assertEqual([checksPresence.layoutWithoutTheChecksCard(alone).groups.map(group => group.cards),
        checksPresence.layoutWithoutTheChecksCard(TEMPLATE_LAYOUT) === TEMPLATE_LAYOUT],
    [[['system', 'apps', 'connections'], []], true]);
});

test('checks presence: the checks are watched while the tile or its plate is found visible, never under the ' +
    'overview, and never where the layer holds neither', () => {
    const wanted = (visiblePartIds, checksPartIds, isOverviewVisible = false) =>
        checksPresence.isChecksWatchWanted({visiblePartIds, checksPartIds, isOverviewVisible});
    assertEqual([
        wanted(['checks'], ['checks', 'plate:0']), wanted(['plate:0'], ['checks', 'plate:0']),
        wanted(['system', 'plate:1'], ['checks', 'plate:0']), wanted(['checks'], ['checks', 'plate:0'], true),
        wanted(['system'], []),
    ], [true, true, false, false, false]);
});

test('checks source: the checks are watched while its client is told something that draws them is seen, and not ' +
    'with no client: the layer keeps what the tile drew while they are not', () => {
    const {source} = makeSource();
    const watched = [source.isWatched];
    source.followLayout(CHECKS_LAYOUT);
    watched.push(source.isWatched);
    source.setWatchWanted(true);
    watched.push(source.isWatched);
    source.setWatchWanted(false);
    watched.push(source.isWatched);
    source.setWatchWanted(true);
    source.followLayout(TEMPLATE_LAYOUT);
    watched.push(source.isWatched);
    assertEqual(watched, [false, false, true, false, false]);
});
