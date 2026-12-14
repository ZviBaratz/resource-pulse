// Claude Code's session files (~/.claude/sessions/<pid>.json) as the tests write them: the fields 2.1.337 writes that
// the sampler's sessions worker reads, and a few it does not, which it must pass over.

/** The home directory of the rows that run on a fake file system. */
export const FAKE_HOME = '/home/tester';
/** Where that home's session files are. */
export const FAKE_CLAUDE_SESSIONS_FOLDER = `${FAKE_HOME}/.claude/sessions`;

/**
 * @param {number} pid - A Claude Code process.
 * @returns {string} Its session file's path under FAKE_CLAUDE_SESSIONS_FOLDER.
 */
export function sessionFilePath(pid) {
    return `${FAKE_CLAUDE_SESSIONS_FOLDER}/${pid}.json`;
}

/**
 * @param {object} session - What the file says.
 * @param {number} session.pid - The Claude Code process.
 * @param {string} session.sessionId - Its session.
 * @param {number} session.startTicks - The process's start, in clock ticks after boot.
 * @param {string} session.status - busy, idle, shell or waiting.
 * @param {number} session.statusSinceMs - When that status began, in milliseconds since the epoch.
 * @param {string} [session.waitingFor] - What a waiting session waits for; left out of the file when not given.
 * @param {string} [session.cwd] - The session's working directory.
 * @returns {string} The file's text.
 */
export function sessionFileText({pid, sessionId, startTicks, status, statusSinceMs, waitingFor, cwd = '/srv/project'}) {
    return JSON.stringify({
        pid, sessionId, cwd, startedAt: 1_796_100_000_000, procStart: String(startTicks), version: '2.1.337',
        kind: 'interactive', entrypoint: 'cli', name: 'a session', nameSource: 'derived', status, waitingFor,
        updatedAt: statusSinceMs, statusUpdatedAt: statusSinceMs,
    });
}
