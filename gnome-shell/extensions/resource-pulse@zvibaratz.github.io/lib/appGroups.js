// Which of the sampler's groups a process belongs to, read from its control group: the name of the last part of
// /proc/<pid>/cgroup, named as the sampler's `describe_cgroup` (resource-pulse-sampler/src/apps.rs) names it. Both are
// held to one table of names (gnome-shell/tests/golden/app-groups/leaf-names.json).
//
// - An app's scope is matched on the still-escaped name, `app-gnome\x2dcalculator-1.scope` being the app
//   gnome-calculator and not an app "calculator" started by gnome; every other kind on the unescaped one.
// - Each `\xNN` escape is one character, U+00NN, as the sampler turns it.
//
// Pure: no Shell, St, Clutter or GLib import, so it runs under plain gjs.

/** An app's scope named after what launched it: the launcher, then the app's id. */
const LAUNCHED_APP_SCOPE_PATTERN = /^app-(?:gnome|flatpak|kde|dbus|systemd)-(.+)-\d+\.scope$/;
/** An app's scope with no launcher named. */
const APP_SCOPE_PATTERN = /^app-(.+)-\d+\.scope$/;
/** A snap's scope or service: the snap's name between its first two dots. */
const SNAP_PATTERN = /^snap\.([^.]+)\./;
/** A container's scope; every container is in the one group. */
const DOCKER_SCOPE_PATTERN = /^docker-.*\.scope$/;
/** Any other service or scope: its name, without the instance after an '@'. */
const UNIT_PATTERN = /^(.+?)(?:@.*)?\.(?:service|scope)$/;
const SYSTEMD_ESCAPE_PATTERN = /\\x([0-9a-fA-F]{2})/g;
const HEX_RADIX = 16;
/** How the one line of the unified hierarchy starts in /proc/<pid>/cgroup. */
const UNIFIED_HIERARCHY_PREFIX = '0::';
/** How the sampler's group keys start, by the kind of group. */
const APP_GROUP_KEY_PREFIX = 'app:';
const SNAP_GROUP_KEY_PREFIX = 'snap:';
const UNIT_GROUP_KEY_PREFIX = 'unit:';
const CONTAINERS_GROUP_KEY = 'docker:docker';

/**
 * @param {string} name - A unit's name, escaped as systemd escapes it.
 * @returns {string} The name with each `\xNN` as the one character it stands for.
 */
function unescapeSystemdName(name) {
    return name.replace(SYSTEMD_ESCAPE_PATTERN, (_escape, hexDigits) =>
        String.fromCharCode(Number.parseInt(hexDigits, HEX_RADIX)));
}

/**
 * The key of the group the sampler ranks a control group under.
 *
 * @param {string} leafName - The control group's own name, the last part of its path, still escaped.
 * @returns {string} For example 'app:org.gnome.Calculator', 'snap:<name>', 'docker:docker' or 'unit:<name>'.
 */
export function groupKeyOfLeaf(leafName) {
    const appScopeMatch = LAUNCHED_APP_SCOPE_PATTERN.exec(leafName) ?? APP_SCOPE_PATTERN.exec(leafName);
    if (appScopeMatch !== null) {
        const appId = unescapeSystemdName(appScopeMatch[1]);
        return `${APP_GROUP_KEY_PREFIX}${appId}`;
    }
    const name = unescapeSystemdName(leafName);
    const snapMatch = SNAP_PATTERN.exec(name);
    if (snapMatch !== null)
        return `${SNAP_GROUP_KEY_PREFIX}${snapMatch[1]}`;
    if (DOCKER_SCOPE_PATTERN.test(name))
        return CONTAINERS_GROUP_KEY;
    const unitName = UNIT_PATTERN.exec(name)?.[1] ?? name;
    return `${UNIT_GROUP_KEY_PREFIX}${unitName}`;
}

/**
 * The key of the group of the process a /proc/<pid>/cgroup text is about.
 *
 * @param {string} cgroupText - The file's text.
 * @returns {string|null} Its group's key; null for a text with no line of the unified hierarchy, or a process in the
 *     hierarchy's root.
 */
export function groupKeyOfCgroupText(cgroupText) {
    const unifiedLine = cgroupText.split('\n').find(line => line.startsWith(UNIFIED_HIERARCHY_PREFIX));
    if (unifiedLine === undefined)
        return null;
    const leafName = unifiedLine.slice(unifiedLine.lastIndexOf('/') + 1);
    return leafName === '' ? null : groupKeyOfLeaf(leafName);
}

/**
 * @param {string} groupKey - A ranked group's key.
 * @returns {string|null} The app's id, for an app's; null for any other group's.
 */
export function appIdOfGroupKey(groupKey) {
    return groupKey.startsWith(APP_GROUP_KEY_PREFIX) ? groupKey.slice(APP_GROUP_KEY_PREFIX.length) : null;
}

/**
 * @param {string} groupKey - A ranked group's key.
 * @returns {boolean} True for an app's or a snap's; false for a service, the containers, the kernel and short jobs.
 */
export function isAppGroup(groupKey) {
    return groupKey.startsWith(APP_GROUP_KEY_PREFIX) || groupKey.startsWith(SNAP_GROUP_KEY_PREFIX);
}
