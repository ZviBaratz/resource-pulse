# The golden files

For each scenario, what a client of the Resource Pulse sampler receives on the bus: every Sample, in order, and
the `GetState` reply after the last step. The files are the definition of what the sampler computes from a fixture
root. The compiled sampler (`resource-pulse-sampler/`) is held to them, and the shell's parsers read them.

They were recorded from an earlier gjs sampler and its D-Bus service by a generator script. The generator was deleted
with that sampler, so **a golden file is edited by hand, in a reviewed pull request.** If the program and a golden
file disagree, find which of the two is wrong. Never change the expected file, the scenario or the comparison only to
make the check pass.

## A scenario: `scenarios/<name>.json`

```json
{"description": "...", "serviceStartedAtUsec": 1793999995000000,
 "appNames": {"org.example.Editor.desktop": "Example Editor"}, "steps": [...]}
```

- `description`: what the scenario is for, in words. No check reads it.
- `serviceStartedAtUsec`: the service's start time in real microseconds, which the state reports.
- `appNames`: the name each `.desktop` id resolves to. An id not listed resolves to no name.
- `steps`, at least one, applied in order:
  - `{"tick": {"fsRoot", "monotonicUsec", "realUsec", "clockLabel"}}` is one tick over the fixture root `fsRoot`,
    a directory under `gnome-shell/tests/fixtures/`. `monotonicUsec` is the sampler's clock, `clockLabel` the
    snapshot's `HH:MM`, and `realUsec` the Sample's `sampledAtUsec`. A tick always publishes one Sample.
    - An optional `"slot"` is the tick's slot on the sampler's 2 s grid, counted from the first tick's, which is
      0. Without it, a tick is in the slot after the previous tick's, so it misses nothing, however far apart
      `monotonicUsec` puts the two. A tick whose slot is more than one after the previous tick's missed the
      slots between, as after a stall.
  - `{"suspend": {"usec"}}`: the machine sleeps `usec` microseconds. The boot clock moves on and the sampler's
    clock does not. The next tick missed one tick for each whole 2 s slept since the first tick, less those
    already counted, so a remainder carries over to the next suspend.
  - `{"watchDetail": true, "fsRoot", "monotonicUsec", "realUsec"}`: a detail watch starts, and its scan reads
    `fsRoot`. It publishes a reveal, a Sample whose `appendedHistory` is `null` and whose `sampledAtUsec` is
    `realUsec`, unless the sampler holds the scan back. The rules for that are in `set_detail_watched`
    (`resource-pulse-sampler/src/sampler/mod.rs`).
  - `{"watchDetail": false}`: the watch ends, which publishes nothing.

The clock is set before the root, and the root before the call. The first step's root is the one the sampler
starts on. The missed ticks are counted by the program's own counter (`resource-pulse-sampler/src/missed_ticks.rs`),
fed each tick's slot and the time slept.

## An expected file: `expected/<name>.json`

```json
{"samples": [<every Sample, parsed>], "state": <the GetState reply, parsed>}
```

The Samples are numbered from 1 (`sequence`). The state's `sequence` is the last Sample's, its
`latestSampledAtUsec` is that Sample's `sampledAtUsec`, and its `serviceStartedAtUsec` is the scenario's. The
shapes are those of `buildSamplePayload` and `buildStatePayload` in `lib/protocol.js`, whose typedefs (`Snapshot`,
`AppRanking`, `AppendedHistory`, `Histories`) say what each field holds. A tick's `appendedHistory` holds its
snapshot's CPU and memory fractions and, under `pressureAvg10`, the snapshot's own three pressure percents, then
`missedTickCount`, the ticks it missed, at most 150. Each missed tick is a gap in every history before the tick's
values. The state's `histories` holds the newest 150 of each, the three pressure histories under `pressureAvg10`. Each
scenario has exactly one expected file of the same name, and each expected file has a scenario.

## How equal is judged

Equal means equal as parsed JSON. The keys must be the same, with none extra and none missing. `null` must stand
where `null` stands, strings must be equal, and every number must be the same double, bit for bit. Key order and
number spelling do not count, so `100` and `1e2` are the same value. The files are indented JSON with two spaces and
a final newline, which is how `generate.js` wrote them. Keep that layout so a diff shows the values that changed.

## What reads them

- `resource-pulse-sampler/tests/golden.rs` runs the program's sampler, its bus face and its payload writer through
  each scenario, over the same fixture roots with the real file reader, and compares the result with the expected
  file. It has one test per scenario, listed in `SCENARIOS_WITH_A_TEST`, and a test that fails when a scenario, an
  expected file and that list do not match. So **a new scenario needs its line there too.** Its other rows check the
  comparison itself, and that every number in every file survives the program's JSON writer with the same bits.
  Cargo counts these tests in the sampler table (`scripts/test-resource-pulse-sampler.sh`).
- `gnome-shell/tests/protocol.test.js` runs `parseSamplePayload` and `parseStatePayload` over every file and fails
  on any value the parsers lose ("protocol: the parsers read every golden file"). It also round-trips one Sample of
  `a-then-b.json` through `buildSamplePayload`.

Several fixture roots under `gnome-shell/tests/fixtures/` are read only through a scenario. Before you delete a
root, search the scenarios for its name.

## The names of control groups: `app-groups/leaf-names.json`

Names of control-group directories, each with the group key the sampler ranks the group under: `leafName`, the last part
of a process's control group as systemd spells it, and `groupKey`. A click on a Heaviest row finds the app's window by
the group its process is in, so the extension names a group as the sampler does. Edited by hand, like the scenarios.

What reads it:

- `resource-pulse-sampler/tests/app_group_names.rs` holds the sampler's `describe_cgroup` to every key.
- `gnome-shell/tests/clickDestinations.test.js` holds `lib/appGroups.js` to every key.

## The sessions model's files: `sessions/`

The files under `sessions/` hold the compiled sampler's sessions model (`resource-pulse-sampler/src/sessions/`) to the
extension's JavaScript, which it ports. Unlike the files above, these are **written by the JavaScript, never by hand**:
`gnome-shell/tests/write-sessions-goldens.js` builds each case, runs the module, and writes the inputs with the text the
module gives for them. The cases copy the inputs of the module's gjs tests, so a row added to those tests needs its case
added to the script too (or to `sessionsSourceGolden.js` and `nameGuardGolden.js`, which build the two largest files for
it). Cases beyond them pin where `JSON.parse` and the sampler's JSON reader could differ, where each pattern the sampler
matches by hand begins and ends, and the order of a history's and a source's sessions. To write them:

```sh
gjs -m gnome-shell/tests/write-sessions-goldens.js gnome-shell/tests/golden/sessions
```

- `claude-session-files.json` (`lib/claudeSessionFiles.js`): `fileNames`, each folder entry with whether it is a
  session file; `files`, each file's text with what `parseSessionFile` reads in it and what `isSessionFileWaiting` and
  `restingSinceUsecOf` say of that reading.
- `process-identity.json` (`lib/procPid.js`): `statTexts`, each text of a `/proc/<pid>/stat` with what
  `processIdentityFrom` gives for it.
- `session-state-history.json` (`lib/sessionStateHistory.js`): `histories`, each run of samples (a minute and each
  session key's state, `null` for a state that is not text) with the letters by session key after the last, in the
  history's order; `minutes`, each wall-clock time with its minute.
- `name-guard.json` (`lib/nameGuard.js`): `names` and `freeTexts`, each text with what is published of it; `shapeNames`,
  the credential shapes in their order; `shapeTexts`, each text with the names of the shapes found in it.
- `sessions-source.json` (`lib/sessions.js` and the reader in `lib/cockpitProtocol.js`): `sources`, each sample's inputs
  (an empty one left out), whether its snapshot's text is a JSON object (`isSnapshotAnObject`), the sessions source as
  the bus carries it, and its sessions' keys and the states its minute records in `sessionKeysText` and
  `historyStatesText`; `herdrNotRunning`, the source while herdr is not running; `transcriptPaths`, each session with
  the places its transcript may be; `procStatusTexts`, each `/proc/<pid>/status` with the memory read in it.
- `stat-only-paths.json` (`service/sources/sourceIo.js`): `paths`, each path, under a home that does not exist, with
  whether `readFileRefusingSecrets` refuses to open it.

The files hold printable ASCII alone, every other character as its escape. A text that may have the shape of a
credential is written in pieces (`textPieces`, `snapshotTextPieces`, `waitingForPieces`), which joined are the text, so
no file holds such a shape; the script stops rather than write one.

Each case's `outputText` is the module's result as `JSON.stringify` writes it, and **equal means equal as text**, byte
for byte: the same keys in the same order, and every number spelt as JavaScript spells it.

What reads them:

- `resource-pulse-sampler/tests/sessions_golden.rs` runs the Rust port over each case and compares its text with
  `outputText`. One of its tests fails when the directory holds a file it does not read.
- `resource-pulse-sampler/src/sessions/sessions_sampler/tests/golden_cases.rs` makes of each case of
  `sessions-source.json` the made-up files and herdr replies that hold its inputs, has the sampler take one sample of
  them, and compares its text with `outputText`, the state histories apart: one sample holds a single minute. It counts
  the cases one sample can give, so adding such a case to the file moves that count.
- `scripts/test-resource-pulse-sampler.sh` runs the script again into a directory of its own and fails on any
  difference from the committed files, so a change to a module, or to its inputs, shows in the diff of the pull request
  that makes it. After such a change, run the script and commit what it writes.
