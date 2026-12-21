#!/usr/bin/env bash
#
# scripts/resource-pulse-nested.sh
# ================================
#
# Runs the checkout's Resource Pulse in a nested, headless GNOME Shell that
# cannot reach the live session, and drives it over that shell's private bus.
#
# Why not `dbus-run-session gnome-shell --devkit --wayland` with its own config,
# data and cache dirs: that shell still writes the LIVE crash-guard file
# ($XDG_RUNTIME_DIR/gnome-shell-disable-extensions, for 60 s), takes a logind
# sleep inhibitor and calls SetLockedHint on the live session, registers with
# GDM and GeoClue on the real system bus, and posts the user's extension uuids
# to extensions.gnome.org. Here each of those has nowhere to go:
#
#   display      --headless --virtual-monitor: no client of the live compositor
#   run dir      one 0700 directory per run, under a private base ($XDG_RUNTIME_DIR by
#                default), so no other user can list, reach or later claim anything in it
#   runtime dir  a private 0700 XDG_RUNTIME_DIR inside it, short (a socket path is at most 108 bytes)
#   session bus  a private dbus-daemon on a path socket in the run dir; its only activatable
#                service is dconf
#   system bus   a fake, empty dbus-daemon on a path socket in the run dir; fake-gdm.js owns
#                org.gnome.DisplayManager on it
#   environment  env -i with an explicit allowlist: no token, no WAYLAND_DISPLAY or DISPLAY,
#                no live bus; HOME, TMPDIR and every XDG dir inside the run directory
#   settings     the nested dconf only: no lock, no idle blank, a dead proxy, no location
#   apps         the extension-update apps masked, so the shell sees no updater and never
#                checks extensions.gnome.org (updatesSupported is false, which start confirms);
#                allow-extension-installation stays on, because GNOME 50 skips the user
#                extension dir, where both extensions are copied, without it; and one app
#                of the run's own, the probe windows' (it starts nothing), so the replay's
#                Heaviest row of it has a window to go to
#   unsafe mode  only through a throwaway helper extension copied into the run's data dir,
#                which refuses to act in any shell but this one
#   service      the run's copy of the sampler program (the systemd unit's own: start builds
#                it from the checkout's crate with `cargo build --release --locked` into this
#                checkout's build directory, scripts/resource-pulse-cargo-target-dir.sh, before
#                any bus or shell starts, and copies it to <run>/bin/resource-pulse-sampler, so
#                a rebuild while the run lives swaps nothing), started from that copy on the
#                private session bus before the shell, with the same allowlist and nothing
#                more, given --sessions-fixture and the run's cockpit fixture (below), so it
#                serves the run's sessions from that file and never asks herdr (with
#                --no-cockpit, no argument at all; with --checks fixture, --checks-fixture and
#                the run's checks fixture too); the extension's StartUnit finds no systemd
#                there (with --no-cockpit, systemd's stand-in answers it), and it draws from the
#                service's Samples whatever StartUnit answered. With --replay
#                the run's copy of tests/nested/replay-service.js starts in its place, given
#                the run's copy of the extension (and with --checks fixture the run's checks
#                fixture, which it serves as Checks1): the same bus name and protocol, synthetic
#                Samples from a fixed seed, and it refuses any bus but the run's private one
#   gc log       with --gc-log, gnome-shell alone gets JS_GC_PROFILE=0 and
#                JS_GC_PROFILE_NURSERY=0 on top of the allowlist (set after both services
#                start), so SpiderMonkey logs every collection (MajorGC: and MinorGC:
#                lines) to its stderr, log/shell.log
#   cockpit      the run's copy of the cockpit service (service/cockpit.js under gjs), started
#                the same way after the sampler, in fixture mode: start writes the run's
#                state/cockpit-fixture.json from tests/fixtures/cockpit/nested-state.json (its
#                lists full: 42 sessions in every state, nine mounts, so each tile's list
#                overflows into its "+N more" line), every source stamped now with an interval
#                of the run's lifetime (so none goes stale within it) and no window candidates,
#                and RESOURCE_PULSE_COCKPIT_FIXTURE names it to that service alone. It then runs
#                no source, reads no config and never asks herdr (its client is never built), and
#                answers every FocusSession with the file's focusReply; it reads the file again on
#                change. The sampler serves the same file's sessions and focusReply (the
#                extension draws the sampler's sessions over the cockpit's), and reads it again
#                at its next 2 s tick after a change. Its config home is the run's too, so even
#                outside fixture mode it would find no herdr socket
#   identity     a run's launcher, supervisor, services and gnome-shell are recorded by pid AND start
#                time (stat field 22), and count only while both match: a pid alone can be
#                reused once its process ends
#   requests     eval, screenshot, scenario, checks, perf, window, pointer and check go only to a
#                live run: its supervisor running, and its recorded gnome-shell running, as
#                gnome-shell, in the run's own session; scenario and perf also need the run
#                started with --replay, and its replay service running; checks needs the run
#                started with --checks fixture, and its service running; perf also needs
#                --gc-log; window, a click and check also need the cockpit in fixture mode,
#                where a session row's click can reach no herdr; check also needs
#                --replay, whose own rankings its apps-rows step judges, and --gc-log, for
#                the perf pass that ends it (without that pass too: one kind of run for both)
#   windows      window's Gtk 4 window (tests/nested/probe-window.js) refuses to open outside
#                a nested run's own environment; it gets the run's environment, its Wayland
#                display, the Wayland backend and its private bus, and nothing of the
#                caller's; it runs in a session of its own, recorded by pid and start time,
#                and stop and the supervisor's exit end it while it is still that process
#   perf         measures that recorded gnome-shell and nothing else: the cost script is given
#                its pid, never left to look for "the" gnome-shell (the live one is the
#                user's); the window it opens is a client of the nested shell only (the run's
#                environment, its Wayland display in the run's runtime dir, its private bus)
#   lifetime     setsid + timeout --kill-after. stop signals only the run's own session, and
#                only while that session is still led by the run's recorded launcher
#                (timeout, same pid and start time); a run whose session is gone is only
#                cleaned up
#
# Everything it creates is under the run directory. Any isolation step that
# fails stops the run: exit 2, and nothing left running.
#
# It needs gnome-shell, and a GPU render node for what is measured or animated.
# CI runs check cockpit --no-budgets in a container, drawn by the CPU
# (scripts/resource-pulse-functional-checks.sh). This script's hermetic rows
# (usage, the bus configs, the environment, the refusals, check cockpit against
# a stand-in shell) are in scripts/test-resource-pulse-nested*.sh, and the in-shell
# files' own rows (run against a fake shell under plain gjs) in
# gnome-shell/tests/perfProbe.test.js and gnome-shell/tests/cockpitCheck.test.js.
#
# Usage:
#   scripts/resource-pulse-nested.sh start [--gc-log] [--replay] [--monitor-size <width>x<height>]
#           [--monitor-scale <scale>] [--no-cockpit] [--checks <fixture|gate>]
#       start a nested shell with the checkout's Resource Pulse enabled, and its
#       sampler and cockpit services (with --no-cockpit, the sampler and a stand-in
#       for systemd) on the same private bus; print that bus's
#       address on stdout and the run directory on stderr. Without --replay it
#       first builds the sampler program (cargo is then required; its output goes
#       to log/sampler-build.log, and a build that fails, or leaves no program,
#       refuses the run naming that log, with nothing started; the first build
#       takes minutes, a later one seconds). start installs no
#       trap: stopped while it waits for the shell, it leaves running a run that
#       was never confirmed or announced, and stop still finds it. Each option
#       at most once, in any order, recorded in state/run.values (gc-log=1,
#       replay=1, no-cockpit=1, monitor-size=<size>, monitor-scale=<scale>,
#       checks=<mode>):
#         --gc-log  SpiderMonkey logs every collection to log/shell.log
#         --replay  the replay service publishes fixed, synthetic input in place of
#                   the sampler's (busy until a scenario is asked for)
#         --no-cockpit
#                   start no cockpit service: the extension draws only the desktop
#                   card, top right, and a stand-in for systemd answers its
#                   StartUnit as a default install with no cockpit does (the
#                   cockpit's start skipped, never retried); the sampler is given
#                   no sessions fixture. perf then measures the card alone; check
#                   cockpit refuses the run
#         --monitor-size <width>x<height>
#                   the nested monitor's size in device pixels, from 640x480 to
#                   7680x4320 (default 3072x1920); anything else is a usage error,
#                   and a recorded size that is not one refuses the run before
#                   either service starts. perf and check cockpit judge the
#                   cockpit as it is drawn, so they need a size whose work
#                   area holds it
#         --monitor-scale <scale>
#                   the nested monitor's scale, a decimal from 1 to 4 (default 1),
#                   written as a monitor config in the run's own config home before
#                   the shell starts; anything else is a usage error. The monitor
#                   takes only the scales its mode lists (at 3840x2160: 1, 1.5, 2,
#                   2.5, 3 among them; a fractional one named to eight significant
#                   digits, 1.3333334): start checks the shell's scale once it
#                   answers, and refuses the run naming the scales it takes. The
#                   stage is the size over the scale, in logical pixels, and so is
#                   every point and area eval, pointer and screenshot take or give
#         --checks <fixture|gate>
#                   the cockpit's checks tile: the run's fixture lays out the
#                   checks card right after sessions in the agents group, so perf
#                   and check cockpit judge it with the rest. fixture: start writes
#                   state/checks-fixture.json from the state running of
#                   tests/fixtures/checks/nested-states.json, stamped now, and the
#                   sampler is given --checks-fixture <that file> (with --replay the
#                   replay service serves Checks1 from it, by the rules of the
#                   tests' double); `checks <state>` rewrites it. gate: the sampler
#                   is given no checks fixture and reads checks-gate's folders as it
#                   would, in the run: <run>/run/checks (the run's
#                   XDG_RUNTIME_DIR) and <run>/home/.local/state/checks (the run
#                   sets no XDG_STATE_HOME, so the state home is HOME/.local/state),
#                   which start makes empty and private, names on stderr and
#                   records as checks-runtime-dir= and checks-state-dir=, for a
#                   caller to copy a gate's files into or make unreadable; refused
#                   with --replay, whose service reads no gate. Refused with
#                   --no-cockpit, and any other mode is a usage error. Without it,
#                   the run's fixture, the sampler's arguments and what perf and
#                   check cockpit judge are as they were before the option. Two
#                   things are in every run all the same, both inert without it:
#                   every --replay run copies checksServer.js and
#                   checksFileGate.js into its replay folder (the service
#                   imports both, and uses neither without a checks fixture),
#                   and perf's header names the cards it judges
#   scripts/resource-pulse-nested.sh eval <javascript>|-
#       run JavaScript in the nested shell (org.gnome.Shell.Eval) and print the
#       JSON result; '-' reads the code from stdin
#   scripts/resource-pulse-nested.sh screenshot <name.png> [x y width height]
#       save the nested stage (or an area of it, in logical pixels) as
#       <run dir>/shots/<name.png>, and print that path
#   scripts/resource-pulse-nested.sh scenario <idle|light|busy|strained>
#       write the word, and a token new to this request, to <run dir>/run/rp-scenario
#       of a live --replay run; from its next tick the replay service plays that
#       scenario from the start of its sequence, even when it is the one playing:
#       idle CPU 0.2-1.5%, light 2-14%, busy a walk between 15% and 90%; strained busy's
#       walk under a 150 s cycle in which cpu and io pressure pass 25% and then 50%
#       and come back, while swap on disk grows by 1 MiB a tick and then stops
#   scripts/resource-pulse-nested.sh checks <state>
#       rewrite <run dir>/state/checks-fixture.json of a live run started with
#       --checks fixture, in one rename, from the named state of
#       tests/fixtures/checks/nested-states.json (running, running-long-label,
#       two-running, between, held, held-long, idle, no-gate or unreadable),
#       its times stamped now (each <name>SecondsAgo of the state becomes
#       <name>Usec, now less that many seconds; the hour's last minute is
#       floored to the start of its minute), and print what it wrote; a name
#       the file does not hold is a usage error, before a run is looked for, and
#       any other run is refused before it acts. Like scenario, it takes effect
#       at the service's next tick: while the tile is seen, the sampler (or the
#       replay service) looks at the file's time after each Sample and sends one
#       ChecksChanged when the checks differ. perf and check cockpit judge the
#       layout of the run's fixture, which names the checks tile, so they need
#       a state whose gate is installed: with no-gate the extension lays the
#       cockpit out without the tile, and perf stops as not set up, saying so.
#       To judge without the tile, drop it from the run's fixture (from both
#       copies for check cockpit)
#   scripts/resource-pulse-nested.sh perf [--pointer]
#       measure a live run started with --gc-log --replay against the count budgets,
#       in about nine minutes: open one gnome-calculator window, then for each state
#       (disabled; card covered, idle input; covered, busy; top bar hidden, covered,
#       busy; card visible, busy) request its scenario, set it up, wait 40 s, and
#       measure one 60 s window with no eval running. Prints a header naming the
#       run's monitor size (the guide's figures are for the default), a line per state (CPU %
#       of one core and the main thread's median per tick, reported only; major
#       collections, frames, Samples, top-bar paints and the card's redirect, counted
#       by an in-shell probe), then one verdict line naming each broken budget
#       (exit 1): an enabled state's major collections more than the disabled
#       state's plus one; its frames more than its Samples plus the disabled
#       state's frames plus two; covered and idle, more frames than the disabled
#       state's plus three; a top-bar paint while the top bar is hidden; the card
#       not drawn through its offscreen texture; and the disabled state's own
#       major collections more than four (a defect that outlives disable()).
#       In a run started with --no-cockpit, perf measures the card alone: its
#       header says so, each enabled state must draw no layer (a layer stops it
#       with exit 2), the cockpit line says the layer's budgets were not
#       judged, and a fallback verdict judges the fallback timers, so the exit
#       is the worse of the counts and the fallbacks. A nested run with a cockpit
#       whose monitor holds it draws its layer (at the default size it does; at
#       a --monitor-size that does not, the cockpit is held back and perf stops
#       with exit 2), so after each enabled state's
#       counts it reads the cockpit (a line per state), and a second verdict line
#       names each broken cockpit budget (exit 1): a tile (the monitor's
#       among them) or a group's caption plate not drawn through its own
#       texture, the layer drawn through one, and a fallback timeout armed
#       while Samples flow; a state whose record reads no redirect of one of
#       those parts cannot be judged (exit 2). An enabled state the probe does
#       not find set
#       up as it is named (the card covered in the covered states and visible in
#       visible-busy; a tile drawn for every card of the run's fixture that this
#       release draws, the checks card among them where the fixture lays it out,
#       read from the run's fixture as it is when the pass starts, so a fixture
#       edited between two passes has the second judged by its layout, in every
#       enabled state, each through its own texture; none of them visible in the
#       covered states and all of them in visible-busy; the top bar hidden only
#       in topbar-hidden-covered)
#       stops it there, with exit 2; when the run's checks fixture then names
#       no gate (checks no-gate, which the extension draws without the checks
#       tile the fixture lays out), the refusal says so.
#       With --pointer (refused, before it acts, in a run started with
#       --no-cockpit), perf first rests the pointer off the cockpit at check
#       cockpit's rest point, before the disabled state, and four more states
#       follow visible-busy, about seven minutes more, each with busy input and
#       the card and the cockpit visible, its pointer put first:
#       pointer-away, the pointer at the rest point; pointer-parked, on the
#       centre of the middle slot of the monitor tile's CPU plot for the whole
#       window;
#       pointer-sweep-control, down the rest point's column, off the cockpit,
#       in the sweep's own steps; pointer-sweep, across that plot from left to
#       right through each of its 150 slots, a third of a slot a step, 445
#       steps one every 100 ms, each sweep started once the probe is attached.
#       The plot is the monitor tile's area over the CPU trace, found as check
#       cockpit finds it (pointer-part cpu-plot), and its hover is read before
#       and after each window: hovered on the plot, not hovered off the
#       cockpit. On the plot, the moment under the pointer is counted too: its
#       draws at the pointer over the window, each call of its draw outside a
#       Sample's refresh (tests/nested/moment-probe.js), the moment shown at
#       both ends and never dismissed between. Each prints its readings and
#       cockpit lines and one more naming where its pointer was, its steps and
#       the slots of the plot it crossed, on the plot the moment's draws, and
#       for pointer-sweep its CPU over the control's; a third verdict line holds
#       each to every count and cockpit budget of an enabled state, three to a
#       frame bound against a state of the same run, and the moment to no draw
#       parked and at most one a slot crossed on the sweep (exit 1). A pointer
#       that cannot be rested or never arrives, a plot not found or narrower
#       than a pixel a slot, a plot not hovered as named, a moment whose draws
#       cannot be counted, that is not shown or that was dismissed during the
#       window, a sweep's moment that drew more than one fewer than the slots
#       crossed, or a pointer that did not stay or sweep as its state names
#       within the window stops perf with exit 2.
#       Every exit once it acts on the run (a breach, a failure or a signal too)
#       puts the run back: its window and its background measurement ended, the
#       extension enabled and the top bar shown again, and once --pointer has
#       moved the pointer, the pointer rested off the cockpit (a move, which ends
#       a sweep still running). A TERM or an interrupt is taken once perf's
#       current wait ends (up to a minute); perf then says on stderr that it is
#       putting the run back, and ignores TERM and INT until it has (a HUP or a
#       QUIT still ends it, so start it under `nohup`): seconds while the nested
#       shell answers, up to about two minutes more when it does not (two
#       requests of up to a minute each, a third once --pointer has moved the
#       pointer), so up to about three (four) from the stop. A KILL ends it
#       sooner and leaves the run changed. Send its output to a file. With
#       stderr on a pipe whose reader has gone (`| tee`, then Ctrl-C) the stop
#       line raises SIGPIPE: the status is 141, and a note printed during the
#       put-back ends it
#   scripts/resource-pulse-nested.sh window <title>
#       open a small Gtk 4 window titled <title> (a plain name) in a live run whose
#       cockpit serves the run's fixture, as a client of the nested shell only (see
#       windows above); record it in state/windows/<title>.pid and .starttime; name its
#       pid as the one window candidate of the fixture's focusReply; wait until the
#       shell shows it; print its pid. stop, and the run's end, close it
#   scripts/resource-pulse-nested.sh pointer <x> <y> [click]
#       move the nested shell's own virtual pointer (a Clutter virtual device of its
#       seat: tests/nested/pointer.js) to a point in stage pixels, click the primary
#       button there when asked (only in a run whose cockpit serves the fixture), and
#       wait until the shell moved it: a pointer that never arrives is exit 2
#   scripts/resource-pulse-nested.sh check cockpit [--no-budgets]
#       judge the cockpit of a live run started with --gc-log --replay whose cockpit
#       serves the run's fixture and whose session has no window yet (refused
#       otherwise, before it acts), one line per step (ok, bad, or could not judge:
#       never ok), each in-shell step a request of tests/nested/cockpit-check.js or
#       cockpit-layout-check.js, each sent after cockpit-check-tools.js:
#       the extension ACTIVE, and the log so far free of its errors; the layer, and
#       every tile and caption plate at its rectangle of the composition the
#       extension keeps (the composition judged by the layout of the run's
#       fixture when the check starts, the checks card among the cards it draws
#       where the fixture lays it out; the served layout must equal the one
#       in state/cockpit-fixture.start.json, the copy the check puts back at
#       every step, or the run is refused: to judge another layout, one
#       without the checks tile say, edit both copies before the check
#       starts; with --checks fixture the served checks state needs its gate
#       installed, any state but no-gate, since with no-gate the extension
#       lays the cockpit out without the checks tile the fixture names),
#       each tile in the form it gives and, the sessions known, a
#       count of the Sessions tile's columns held; Heaviest's rows against the
#       replay's rankings; that composition kept, the layer placed by it, and no
#       count decided, across a session renamed in the fixture (a Changed, which
#       changes no input of a placement) and three Samples; hover (a session
#       row's tooltip in the extension's own words); the tooltips of a plate's
#       "Waiting on you" and CPU wait, the monitor tile's CPU lane and a "+N
#       more" line where one shows, each in the extension's own words, above it,
#       with no change to its look; two windows of its own (a decoy holding the
#       focus, then herdr-probe, the fixture's one candidate); the clicks (from
#       the decoy's focus, from every window minimized, a reply naming no window,
#       one not focused, two quick clicks, and a plate's "Waiting on you", which
#       focuses the session waiting longest); a click on Heaviest's row of the
#       probe window's app (probe-window.js takes the app id of a desktop file
#       the run carries, and the replay ranks that app), hovered until the row
#       takes a click (its look for the app's window has found one), which then
#       brings its window forward and does not open Resources; cover and
#       reveal; two windows tiled side by side with their seam across a tile,
#       then a one-pixel column opened at the seam and closed again; a source
#       made stale and put back; the layout
#       taken away and given back (read once the dropdown opens: with no layer
#       nothing of the cockpit is seen), then edited and put back, the layer it
#       finds rebuilt each time; the dropdown (its "Waiting on you" too: its
#       tooltip, and its click to the session waiting longest), and with its
#       text size the composition, composed again for it; "Waiting on you" put
#       out in the fixture and lit again with the cockpit seen, faded in; the
#       lock path (disable, enable, the cockpit where it stood, "Waiting on you"
#       lit at once);
#       shots/cockpit-<pass>.png, once window effects are over and the pointer rests
#       4 px in from the stage's left edge at half its height, off the cockpit at any size; the log;
#       and the count budgets through perf (about nine minutes more), which
#       --no-budgets leaves out: the one step that measures, so that the others can
#       be judged where a count means nothing (a shell the CPU draws). A step left
#       out has a line of its own and is in no count. The check may run
#       again in the same run: each pass is numbered in state/run.values, judges the
#       log from where the last pass's log step read to (the first pass from the
#       run's start), keeps its own screenshot, and cannot judge the two clicks whose
#       one log line the extension's limiter (10 minutes, kept across disable and
#       enable) still holds from an earlier pass, naming how long is left. It
#       rewrites only the run's copy of the fixture, and puts it back and closes its
#       windows on every exit. A TERM or an interrupt is taken at once during its
#       perf pass, else once its current request ends (up to a minute); the check
#       then says on stderr what it is putting back (during its perf pass: that it
#       is waiting for perf to put the run back, which perf does once its own
#       current wait ends), and ignores TERM and INT until it has (a HUP or a QUIT
#       still ends it, so start it under `nohup`): about a minute while the
#       nested shell answers, up to about four minutes when it does not (perf's
#       wait and two requests, then the check's own request to close the
#       dropdown, each up to a minute). A second TERM or interrupt, to the check
#       or to perf, cuts neither put-back short; a KILL ends it sooner and leaves
#       the run changed. Send its output to a file. With stderr on a pipe whose
#       reader has gone (`| tee`, then Ctrl-C) the stop line raises SIGPIPE: the
#       status is 141, and a note printed during the put-back ends it.
#       Exit 1 when a step is bad, else 2 when one could not be judged
#   scripts/resource-pulse-nested.sh stop
#       stop the nested shell, its two services, the windows `window` opened and
#       everything else it started;
#       logs (log/service.log is the sampler's, or with --replay the replay
#       service's; log/cockpit.log the cockpit's, or with --no-cockpit
#       log/systemd.log the stand-in's) and shots stay
#
# Environment:
#   RESOURCE_PULSE_NESTED_DIR     the run directory eval, screenshot, scenario, perf and stop act on
#                                 (needed only while more than one run is live)
#   RESOURCE_PULSE_NESTED_BASE    where run directories are made: yours, with no group or
#                                 other access (default $XDG_RUNTIME_DIR, else $TMPDIR)
#   RESOURCE_PULSE_NESTED_LIFETIME_SECONDS  a run's hard lifetime (default 1200)
#   CARGO_BUILD_JOBS              cargo's job cap for start's build of the sampler program (default 4;
#                                 a positive whole number). A caller's CARGO_TARGET_DIR is not used: the
#                                 build goes to this checkout's own directory
#
# Exit: 0 ok; 1 the nested shell ran the request and it failed (an Eval that
#       threw, a screenshot it could not take, a perf count over its budget, a
#       check step bad);
#       2 refused, bad usage or could not run (for perf, also a count it could not
#       judge, or a state not set up as it is named: never a pass and never a
#       breach).

set -uo pipefail

SCRIPT_PATH="$(readlink -f "${BASH_SOURCE[0]}")"
readonly SCRIPT_PATH
REPO_ROOT="$(dirname "$(dirname "$SCRIPT_PATH")")"
readonly REPO_ROOT
readonly NESTED_FILES_DIR="$REPO_ROOT/gnome-shell/tests/nested"
readonly EXTENSION_UUID='resource-pulse@zvibaratz.github.io'
readonly EXTENSION_SOURCE_DIR="$REPO_ROOT/gnome-shell/extensions/$EXTENSION_UUID"
readonly UNSAFE_MODE_HELPER_UUID='resource-pulse-nested-unsafe-mode@local'
readonly NESTED_SESSION_MODE='resource-pulse-nested'
readonly NESTED_SHELL_COMM='gnome-shell'
readonly DCONF_SERVICE_FILE='ca.desrt.dconf.service'
readonly DCONF_SERVICE_NAME='ca.desrt.dconf'
readonly DCONF_SERVICE_EXECUTABLE='/usr/libexec/dconf-service'
readonly FAKE_DISPLAY_MANAGER_NAME='org.gnome.DisplayManager'
# The run's own copy of the extension, relative to the run directory.
readonly RUN_EXTENSION_RELATIVE_PATH="data/gnome-shell/extensions/$EXTENSION_UUID"
# The sampler: the name it owns on the private session bus. Without --replay it is the compiled program (the
# systemd unit's own), which start builds from the checkout's crate with `cargo build --release --locked` into the
# directory CARGO_TARGET_DIR_HELPER_PATH names (this checkout's own: cargo judges freshness by file times, so a
# directory another checkout builds in could hand over that checkout's program), logging to the run's
# SAMPLER_BUILD_LOG_RELATIVE_PATH, and copies into the run at RUN_SAMPLER_PROGRAM_RELATIVE_PATH: the in-bus stage
# starts that copy, so a rebuild while the run lives swaps nothing. cargo's job cap is the caller's CARGO_BUILD_JOBS,
# else FALLBACK_CARGO_BUILD_JOBS (the sampler state tables' own fallback, in scripts/resource-pulse-sampler-table-lib.sh).
# In a run with the cockpit, it is given SAMPLER_SESSIONS_FIXTURE_OPTION and the run's cockpit fixture, whose sessions
# it then serves (the run's config home has no herdr to ask); with --no-cockpit, no argument.
readonly SERVICE_BUS_NAME='io.github.zvibaratz.ResourcePulse1'
readonly SAMPLER_CRATE_MANIFEST_PATH="$REPO_ROOT/resource-pulse-sampler/Cargo.toml"
readonly CARGO_TARGET_DIR_HELPER_PATH="$REPO_ROOT/scripts/resource-pulse-cargo-target-dir.sh"
readonly SAMPLER_PROGRAM_NAME='resource-pulse-sampler'
readonly CARGO_RELEASE_PROFILE_DIR_NAME='release'
readonly RUN_SAMPLER_PROGRAM_RELATIVE_PATH="bin/$SAMPLER_PROGRAM_NAME"
readonly SAMPLER_BUILD_LOG_RELATIVE_PATH='log/sampler-build.log'
readonly FALLBACK_CARGO_BUILD_JOBS=4
readonly SAMPLER_SESSIONS_FIXTURE_OPTION='--sessions-fixture'
# The cockpit service: the run's own copy of it, and the name it owns on the private session bus.
readonly COCKPIT_MAIN_RELATIVE_PATH="$RUN_EXTENSION_RELATIVE_PATH/service/cockpit.js"
readonly COCKPIT_BUS_NAME='io.github.zvibaratz.ResourcePulse.Cockpit1'
# The replay service (--replay): the checkout's files copied into this directory of the run, and its entry module,
# which owns the sampler's bus name in the sampler's place.
readonly REPLAY_RELATIVE_DIR='replay'
readonly REPLAY_MAIN_FILE_NAME='replay-service.js'
# The guard both of the run's own gjs services (the replay's and systemd's stand-in) serve behind: the run's bus alone.
readonly PRIVATE_SESSION_BUS_MODULE_FILE_NAME='privateSessionBus.js'
# checksServer.js and checksFileGate.js serve the checks queue from the run's checks fixture (`start --checks fixture`).
readonly -a REPLAY_FILE_NAMES=("$REPLAY_MAIN_FILE_NAME" replayGenerator.js "$PRIVATE_SESSION_BUS_MODULE_FILE_NAME"
    checksServer.js checksFileGate.js)
# systemd's user manager as a default install with no cockpit answers the extension (--no-cockpit): the checkout's
# files copied into this directory of the run, its entry module, the name it owns on the private session bus, and
# the name it is recorded under.
readonly SYSTEMD_STAND_IN_RELATIVE_DIR='systemd-stand-in'
readonly SYSTEMD_STAND_IN_MAIN_FILE_NAME='systemd-stand-in.js'
readonly -a SYSTEMD_STAND_IN_FILE_NAMES=("$SYSTEMD_STAND_IN_MAIN_FILE_NAME" systemdStandIn.js
    "$PRIVATE_SESSION_BUS_MODULE_FILE_NAME")
readonly SYSTEMD_STAND_IN_MAIN_RELATIVE_PATH="$SYSTEMD_STAND_IN_RELATIVE_DIR/$SYSTEMD_STAND_IN_MAIN_FILE_NAME"
readonly SYSTEMD_BUS_NAME='org.freedesktop.systemd1'
readonly SYSTEMD_STAND_IN_PROCESS_NAME='systemd'
readonly REPLAY_MAIN_RELATIVE_PATH="$REPLAY_RELATIVE_DIR/$REPLAY_MAIN_FILE_NAME"
# The replay service's scenario words, and the file it reads the current one from: in the run's runtime dir.
readonly IDLE_SCENARIO_NAME='idle'
readonly LIGHT_SCENARIO_NAME='light'
readonly BUSY_SCENARIO_NAME='busy'
readonly STRAINED_SCENARIO_NAME='strained'
readonly -a REPLAY_SCENARIO_NAMES=("$IDLE_SCENARIO_NAME" "$LIGHT_SCENARIO_NAME" "$BUSY_SCENARIO_NAME"
    "$STRAINED_SCENARIO_NAME")
readonly REPLAY_SCENARIO_RELATIVE_PATH='run/rp-scenario'

# perf: the cost script that reads the nested shell's CPU (always given the shell's pid, never left to find one),
# the in-shell probe sent through Eval (gnome-shell/tests/nested/perf-probe.js) and the function its text declares,
# with its three requests.
readonly COST_SCRIPT_PATH="$REPO_ROOT/scripts/resource-pulse-cost.sh"
readonly PERF_PROBE_PATH="$NESTED_FILES_DIR/perf-probe.js"
readonly PERF_PROBE_FUNCTION_NAME='resourcePulsePerfProbe'
readonly PERF_PROBE_ATTACH_DISABLED_REQUEST='attach-disabled'
readonly PERF_PROBE_ATTACH_ENABLED_REQUEST='attach-enabled'
readonly PERF_PROBE_READ_REQUEST='read'
# The probe's fourth request: the drawn cockpit's facts at the end of an enabled state's window, after its read.
readonly PERF_PROBE_READ_COCKPIT_REQUEST='read-cockpit'
# The probe's two modes, and where an answer shows which one it ran in: .attached after an attach, .mode after a read.
readonly PERF_PROBE_DISABLED_MODE='disabled'
readonly PERF_PROBE_ENABLED_MODE='enabled'
readonly PERF_PROBE_ATTACHED_KEY='attached'
readonly PERF_PROBE_MODE_KEY='mode'
# The window perf opens over the card, started as a client of the nested shell only, on Wayland alone.
readonly PERF_WINDOW_COMMAND_NAME='gnome-calculator'
readonly PERF_WINDOW_GDK_BACKEND='wayland'
readonly PERF_WINDOW_APPEAR_TIMEOUT_SECONDS=30
readonly PERF_WINDOW_POLL_INTERVAL_SECONDS=1
# Each state: its scenario request, PERF_WARM_UP_SECONDS for the shell to settle into it (the
# 40 s warm-up), then one window of PERF_WINDOW_SECONDS with no eval running.
readonly PERF_WARM_UP_SECONDS=40
readonly PERF_WINDOW_SECONDS=60
# Where a window's CPU % is written while the main thread's median is read at the same time, in the run directory.
readonly PERF_CPU_PERCENT_RELATIVE_PATH='state/perf-cpu-percent'
# The extension's SAMPLE_INTERVAL_SECONDS (lib/constants.js): the disabled state has no client to count Samples, so
# they are counted by time there, for the report only.
readonly PERF_SAMPLE_INTERVAL_SECONDS=2
# The five states, in the order perf measures them. Each begins with its own scenario request, so every run sees the
# same input: idle while disabled and covered; busy, which changes the top bar on every tick, for the rest, the top
# bar hidden included, so that a top bar painting while unmapped would paint on every tick there.
readonly PERF_DISABLED_STATE='disabled'
readonly PERF_COVERED_IDLE_STATE='covered-idle'
readonly PERF_COVERED_BUSY_STATE='covered-busy'
readonly PERF_TOPBAR_HIDDEN_STATE='topbar-hidden-covered'
readonly PERF_VISIBLE_BUSY_STATE='visible-busy'
readonly -a PERF_ENABLED_STATE_NAMES=("$PERF_COVERED_IDLE_STATE" "$PERF_COVERED_BUSY_STATE" "$PERF_TOPBAR_HIDDEN_STATE"
    "$PERF_VISIBLE_BUSY_STATE")
# The count budgets, the counted
# ones over the disabled state of the same run: an enabled state's major collections at most the disabled state's
# plus one; its frames at most its Samples plus the disabled state's frames plus two; covered and idle, at most the
# disabled state's frames plus three (the nested panel's clock and the covered card's dimmed repaint draw a few frames
# in any window); no top-bar paint while the top bar is hidden; the card drawn through an offscreen texture (ALWAYS).
# Each fade the probe counts, of the top bar's mark, of a caption plate or of the waiting bay (St's own cross-fade,
# which draws a frame at every refresh while it runs), adds PERF_FADE_FRAMES_ALLOWANCE frames to either frame bound,
# and is held to it on its own. A breach: more fades of a kind than changes of that kind the extension's rule says
# fade; a fade of the mark while the top bar is hidden; a fade of a plate or the bay that starts while it is frozen.
readonly PERF_MAJOR_COLLECTIONS_ALLOWANCE=1
# And one absolute bound, on the disabled state itself, since the counted budgets are relative to it: an idle nested
# shell makes one or two major collections a minute (three have been seen), and a forced-collection defect five or
# six. One that outlives disable() (a proxy left receiving Samples, say) raises the disabled state with the rest, and
# would pass a budget measured against it.
readonly PERF_MAX_DISABLED_MAJOR_COLLECTIONS=4
readonly PERF_FRAMES_OVER_SAMPLES_ALLOWANCE=2
# The name an enabled state's breach of that frame bound leads with (perf_enabled_state_count_breaches).
readonly PERF_FRAMES_PER_SAMPLE_BREACH_NAME='frames-per-sample'
readonly PERF_COVERED_IDLE_FRAMES_ALLOWANCE=3
readonly PERF_HIDDEN_TOPBAR_PAINTS_ALLOWED=0
readonly PERF_WANTED_CARD_REDIRECT='ALWAYS'
# The probe's fade fields an enabled state's record carries after the card's redirect, in this order: for each kind
# of fade (PERF_FADE_KIND_NOUNS), its fades, its fading changes and the most frames one of its fades drew; then the
# fades of a plate or the bay that started while it was frozen.
readonly -a PERF_FADE_ANSWER_FIELDS=(markFades markFadingChanges markMostFadeFrames plateFades plateFadingChanges
    plateMostFadeFrames bayFades bayFadingChanges bayMostFadeFrames frozenFades)
# The kinds of fade, in that order, by what fades and by what changes of it fade, as the verdict names them.
readonly -a PERF_FADE_KIND_NOUNS=("the top bar's mark" 'the caption plates' 'the waiting bay')
readonly -a PERF_FADE_CHANGE_NOUNS=("changes of the mark's face" "changes of the plates' cells" 'changes of the bay')
readonly PERF_WORDS_PER_FADE_KIND=3
readonly PERF_MARK_FADE_KIND_INDEX=0
readonly PERF_FROZEN_FADES_WORD_INDEX=$(( ${#PERF_FADE_KIND_NOUNS[@]} * PERF_WORDS_PER_FADE_KIND ))
# How many words an enabled state's record has: major collections, frames, Samples, top-bar paints and card
# redirect, then the fade fields.
readonly PERF_RECORD_WORDS_BEFORE_FADES=5
readonly PERF_ENABLED_RECORD_WORD_COUNT=$(( PERF_RECORD_WORDS_BEFORE_FADES + ${#PERF_FADE_ANSWER_FIELDS[@]} ))
# The frames one fade may draw: the mark's 200 ms at the nested monitor's 60 Hz, as measured (the guide's "What it
# costs" has the runs); a plate's and the bay's fades last as long.
readonly PERF_FADE_FRAMES_ALLOWANCE=13
readonly PERF_HIDDEN_TOPBAR_FADES_ALLOWED=0
readonly PERF_FROZEN_FADES_ALLOWED=0
# The fields of the two facts a read answers about how an enabled state was set up (the extension's
# _isAnyPartVisible, the indicator's mapped), and what jq prints for a fact: check_perf_state_setup compares them with
# each state's name.
readonly PERF_CARD_VISIBLE_FIELD='isCardVisible'
readonly PERF_INDICATOR_MAPPED_FIELD='isIndicatorMapped'
readonly PERF_FACT_PATTERN='^(true|false)$'
# A count as perf's readings write it: no leading zero, which bash arithmetic would read as octal.
readonly PERF_COUNT_PATTERN='^(0|[1-9][0-9]*)$'
# The cockpit's layer, drawn in every nested run whose monitor holds the cockpit (read-cockpit): each enabled state's
# facts as words, and its record for perf_cockpit_verdict, "<redirects> <armed fallbacks>". A list of ids or names is
# one word, joined with commas, or PERF_NONE_WORD when empty; the drawn ids and the redirects are PERF_NO_LAYER_WORD
# with no layer; a redirect is "<part>:<name>". The jq program prints the four words (visible ids, drawn ids,
# redirects, armed fallbacks), or nothing when a fact is not of its type or a name is not one plain word.
readonly PERF_NONE_WORD='none'
# One armed-fallbacks word as the cockpit words carry it: PERF_NONE_WORD, or plain names joined with commas.
readonly PERF_FALLBACKS_WORD_PATTERN='^[A-Za-z0-9_-]+(,[A-Za-z0-9_-]+)*$'
readonly PERF_NO_LAYER_WORD='no-layer'
readonly PERF_COCKPIT_RECORD_WORD_COUNT=2
readonly PERF_COCKPIT_WORDS_JQ='
    def is_word_list: type == "array" and all(.[]; type == "string" and test("^[A-Za-z0-9_-]+$"));
    def word: if length == 0 then "none" else join(",") end;
    if (.visibleCardIds | is_word_list) and (.armedCockpitTimers | is_word_list)
        and ((.layerCardIds == null and .cockpitRedirects == null)
            or ((.layerCardIds | is_word_list) and (.cockpitRedirects | type) == "object"
                and (.cockpitRedirects | keys_unsorted | is_word_list)
                and ([.cockpitRedirects[]] | is_word_list)))
    then [(.visibleCardIds | word),
        (if .layerCardIds == null then "no-layer" else (.layerCardIds | word) end),
        (if .cockpitRedirects == null then "no-layer"
            else (.cockpitRedirects | to_entries | map("\(.key):\(.value)") | join(",")) end),
        (.armedCockpitTimers | word)] | join(" ")
    else empty end'
# The cards the run's fixture lays out that this release draws (its layout's ids among COCKPIT_KNOWN_CARD_IDS_JSON),
# as read-cockpit's sorted words. Every nested run serves that fixture, so in every enabled state of a run whose
# monitor holds the cockpit the layer draws exactly these: no layer (a monitor too small, too), or another set, is a
# state not set up as it is named, never a cockpit budget passed on a shell that drew no layer. Not readonly: each perf
# pass sets it from the run's fixture as it is when the pass starts (load_perf_fixture_cards), with the tile and plate
# lists below; these are the values of a run started with no --checks, which a row holds equal to that pass's.
PERF_FIXTURE_DRAWN_CARD_IDS_WORD='apps,connections,sessions,system'
# The layer draws through no texture of its own; each tile draws through its own (the monitor's, the system card's
# tile, among them: the v2 card is drawn nowhere while a layer is shown, and the cardRedirect budget checks its own),
# and so does each group's caption plate.
readonly PERF_LAYER_REDIRECT_PART='layer'
readonly PERF_WANTED_LAYER_REDIRECT='NONE'
readonly PERF_WANTED_TILE_REDIRECT='ALWAYS'
readonly PERF_WANTED_PLATE_REDIRECT='ALWAYS'
# The tiles of the run's fixture: its drawn cards, in COCKPIT_KNOWN_CARD_IDS_JSON's order (set with the word above).
PERF_TILE_CARD_IDS=(system apps connections sessions)
# A caption plate as read-cockpit names it, "plate-<its group's index>", and the plates of the run's fixture: one for
# each of its groups that draws a card (set with the word above).
readonly PERF_PLATE_PART_PATTERN='^plate-(0|[1-9][0-9]*)$'
readonly PERF_PLATE_PART_PREFIX='plate-'
PERF_FIXTURE_PLATE_PART_NAMES=(plate-0 plate-1)
# Every part the redirect rule covers: a cockpit record must read the redirect of each, or it cannot be judged (set
# with the word above).
PERF_REDIRECT_PART_NAMES=("$PERF_LAYER_REDIRECT_PART" "${PERF_TILE_CARD_IDS[@]}" "${PERF_FIXTURE_PLATE_PART_NAMES[@]}")
# What load_perf_fixture_cards reads of a fixture, as three lines: the drawn ids sorted and joined with commas, the
# tiles in the known ids' order and the plates' part names, each list joined with spaces. Nothing (a jq error) for a
# fixture with no layout, or one that draws no card.
# shellcheck disable=SC2016  # A jq program: jq binds $known and $plate_prefix.
readonly PERF_FIXTURE_CARDS_JQ='[.state.layout.groups[].cards[] | select(IN($known[]))] as $drawn
    | if ($drawn | length) == 0 then error("the layout draws no card") else . end
    | ($drawn | unique | join(",")),
      ([$known[] | select(IN($drawn[]))] | join(" ")),
      ([.state.layout.groups | to_entries[] | select([.value.cards[] | select(IN($known[]))] | length > 0)
        | "\($plate_prefix)\(.key)"] | join(" "))'
readonly PERF_REDIRECT_PAIR_PATTERN='^[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$'
# SpiderMonkey's collection lines in the shell's log (`start --gc-log`): the line's first column, then its pid.
readonly MAJOR_COLLECTION_LINE_PREFIX='MajorGC:'
readonly MINOR_COLLECTION_LINE_PREFIX='MinorGC:'
# What perf runs in the nested shell around the probe: the windows of the session, the one window perf opened (an
# error unless there is exactly one), and each state's steps. Each answers a word, or throws.
readonly PERF_NORMAL_WINDOWS_JS='global.display.list_all_windows()
    .filter(window => window.get_window_type() === Meta.WindowType.NORMAL)'
readonly PERF_ONE_WINDOW_JS="(() => {
    const normalWindows = $PERF_NORMAL_WINDOWS_JS;
    if (normalWindows.length !== 1)
        throw new Error('perf expects exactly one window in the nested session, found ' + normalWindows.length);
    return normalWindows[0];
})()"
readonly PERF_EXTENSION_JS="Main.extensionManager.lookup('$EXTENSION_UUID').stateObj"
readonly PERF_COUNT_WINDOWS_JS="$PERF_NORMAL_WINDOWS_JS.length"
# Whether St animates in the nested shell: gnome-shell turns its animations off without GPU rendering, for remote
# access or under VNC, and then no fade is drawn, so none is counted.
readonly PERF_ANIMATIONS_ENABLED_JS='imports.gi.St.Settings.get().enable_animations'
readonly PERF_DISABLE_EXTENSION_JS="(() => {
    Main.extensionManager.disableExtension('$EXTENSION_UUID');
    return 'disabled';
})()"
readonly PERF_ENABLE_EXTENSION_JS="(() => {
    Main.extensionManager.enableExtension('$EXTENSION_UUID');
    return 'enabled';
})()"
# Mutter 50.1's meta_window_maximize takes no flags (its Meta-18.typelib records no argument): one passed would only
# make GJS log "Too many arguments" into the shell's log.
readonly PERF_COVER_CARD_JS="(() => {
    const coveringWindow = $PERF_ONE_WINDOW_JS;
    coveringWindow.unminimize();
    coveringWindow.maximize();
    return 'covered';
})()"
readonly PERF_UNCOVER_CARD_JS="(() => { $PERF_ONE_WINDOW_JS.minimize(); return 'uncovered'; })()"
readonly PERF_HIDE_TOPBAR_JS="(() => { $PERF_EXTENSION_JS._indicator.hide(); return 'hidden'; })()"
readonly PERF_SHOW_TOPBAR_JS="(() => { $PERF_EXTENSION_JS._indicator.show(); return 'shown'; })()"
# perf's exit, on every path, puts the run back as perf found it: the extension enabled when it has no indicator
# (perf disabled it), then the indicator shown when it has one (perf hid it). Neither throws for a part that is not
# there.
readonly PERF_INDICATOR_OR_NULL_JS="Main.extensionManager.lookup('$EXTENSION_UUID')?.stateObj?._indicator ?? null"
readonly PERF_RESTORE_EXTENSION_JS="(() => {
    if ($PERF_INDICATOR_OR_NULL_JS)
        return 'enabled already';
    Main.extensionManager.enableExtension('$EXTENSION_UUID');
    return 'enabled';
})()"
readonly PERF_RESTORE_TOPBAR_JS="(() => {
    const indicator = $PERF_INDICATOR_OR_NULL_JS;
    indicator?.show();
    return indicator ? 'shown' : 'no indicator';
})()"

# perf --pointer (PERF_POINTER_OPTION): four more states after visible-busy, each set up and measured as it is (busy
# input, the card and the cockpit visible, the top bar shown), with the pointer put first: off the cockpit at the rest
# point (pointer_rest_point), on the centre of the middle slot of the monitor tile's CPU plot, sweeping down the rest
# point's column off the cockpit in the sweep's own steps (the control, whose frames the sweep is held against), or
# sweeping that plot from left to right. Before the disabled state, perf rests the pointer at the rest point, so that
# the states it measures before these have the pointer away too.
readonly PERF_POINTER_OPTION='--pointer'
readonly PERF_POINTER_AWAY_STATE='pointer-away'
readonly PERF_POINTER_PARKED_STATE='pointer-parked'
readonly PERF_POINTER_SWEEP_CONTROL_STATE='pointer-sweep-control'
readonly PERF_POINTER_SWEEP_STATE='pointer-sweep'
readonly -a PERF_POINTER_STATE_NAMES=("$PERF_POINTER_AWAY_STATE" "$PERF_POINTER_PARKED_STATE"
    "$PERF_POINTER_SWEEP_CONTROL_STATE" "$PERF_POINTER_SWEEP_STATE")
# The CPU plot, as check cockpit's pointer-part names it: the monitor tile's area over the CPU trace (monitorTile.js
# _plotAreaRows' first), which takes the pointer for the moment under it, so pointer-part's rectangle is the plot's on
# the stage. The area is hover-tracked, so its hover (check cockpit's part-hover) says whether the pointer is on the
# plot. (The CPU lane's own area, cpu-lane, is its present in the now column, where its tooltip shows.)
readonly PERF_PLOT_PART='cpu-plot'
# The plot's Samples, lib/constants.js CARD_HISTORY_SAMPLES (a table holds the two equal), drawn a slot apart: the
# plot's width over one fewer. A slot is a Sample's place as the extension reads the pointer over the plot: the Sample
# nearest the pointer's x, round(x / width * (PERF_PLOT_SLOT_COUNT - 1)) from the plot's left edge, so the two end
# slots are half as wide as the others.
readonly PERF_PLOT_SLOT_COUNT=150
# The sweep: a third of a slot a step, from a third of a slot in from the plot's left edge to a third of a slot in from
# its right (two thirds of a slot short of the plot's width), so that by that rule each step crosses at most one slot,
# no point lies on a slot's edge, and the sweep goes from the first slot to the last, crossing one fewer than
# PERF_PLOT_SLOT_COUNT (perf_sweep_slots_crossed). Its steps, about 45 s of them, end inside the window
# (PERF_WINDOW_SECONDS).
readonly PERF_SWEEP_STEPS_PER_SLOT=3
readonly PERF_SWEEP_STEP_COUNT=$(( (PERF_PLOT_SLOT_COUNT - 1) * PERF_SWEEP_STEPS_PER_SLOT - 2 ))
readonly PERF_SWEEP_STEP_INTERVAL_MS=100
# The decimals of the sweep's step as the shell is given it. The shell puts each point at the start plus its index
# times the step, so the step's rounding is multiplied by up to PERF_SWEEP_STEP_COUNT: to a thousandth of a pixel it
# put the last point of a plot 158 px wide in slot 148; to a billionth it stays under a millionth of a pixel.
readonly PERF_SWEEP_STEP_DECIMALS=9
# The slot the parked pointer stands on: the plot's middle one, at its centre (perf_parked_point), half a slot from
# either of its edges by the slot rule, so that no rounding of the pointer's place moves it to the next slot.
readonly PERF_PARKED_SLOT=$(( PERF_PLOT_SLOT_COUNT / 2 ))
# How many fewer draws at the pointer than the slots its pointer crossed pointer-sweep's moment may make and still be
# judged. Never more: the moment draws only where the slot under the pointer changed, which a sweep to the right does
# once a slot, and only a dismiss (which perf refuses: read_perf_moment_draws) makes it draw a slot again. Fewer comes
# from the shell merging motions: with three points to each slot, event handling that lags the sweep's timer by about
# three steps can deliver the motions queued meanwhile as their last, and one merged across two slot edges draws once
# for both slots. A stall of the whole main loop merges nothing, since the sweep's timer runs on that loop too.
readonly PERF_SWEEP_MOMENT_MISSED_DRAWS_ALLOWANCE=1
# The ways pointer.js sweeps: the plot's sweep to the right, the control's down its column.
readonly PERF_SWEEP_RIGHT_DIRECTION='right'
readonly PERF_SWEEP_DOWN_DIRECTION='down'
# The control's column, centred on the rest point (half the stage's height), starts at least this far below the
# stage's top, so that it never meets the top bar (32 logical px tall in the default theme): a plot too wide for the
# column to fit below it has no control.
readonly PERF_CONTROL_SWEEP_TOP_CLEARANCE_PX=64
# A number of the plot's rectangle, as pointer-part answers it: a non-negative decimal.
readonly PERF_PLOT_NUMBER_PATTERN='^[0-9]+([.][0-9]+)?$'
# The rest point, as pointer_rest_point prints it: two whole numbers.
readonly PERF_POINTER_REST_POINT_PATTERN='^[0-9]+ [0-9]+$'
# A pointer state's record for perf_pointer_verdict: its count record, its cockpit record and its motion record, the
# steps its pointer made within the window, the slots of the CPU plot it crossed and the draws the moment under it made
# at the pointer, outside a Sample's refresh (PERF_MOMENT_NOT_COUNTED_WORD where they are not counted: off the
# cockpit).
readonly PERF_POINTER_MOTION_RECORD_WORD_COUNT=3
readonly PERF_MOMENT_NOT_COUNTED_WORD='-'
readonly PERF_POINTER_RECORD_WORD_COUNT=$(( PERF_ENABLED_RECORD_WORD_COUNT + PERF_COCKPIT_RECORD_WORD_COUNT +
    PERF_POINTER_MOTION_RECORD_WORD_COUNT ))
# How many more frames beyond its Samples a still pointer's state may draw than its reference state of the same run
# (perf_pointer_verdict): pointer-away than visible-busy, pointer-parked than pointer-away.
readonly PERF_POINTER_AWAY_FRAMES_OVER_VISIBLE_ALLOWANCE=1
readonly PERF_POINTER_PARKED_FRAMES_OVER_AWAY_ALLOWANCE=2
# Where a pointer state's hover is read, in the words of a state found not set up as named.
readonly PERF_BEFORE_WINDOW_WORDS='before its window'
readonly PERF_AFTER_WINDOW_WORDS='after its window'

# start's options, and the run value each records as requested (name=1) in state/run.values.
readonly GC_LOG_OPTION='--gc-log'
readonly REPLAY_OPTION='--replay'
readonly NO_COCKPIT_OPTION='--no-cockpit'
readonly GC_LOG_RUN_VALUE_NAME='gc-log'
readonly REPLAY_RUN_VALUE_NAME='replay'
# With it, the in-bus stage starts no cockpit service, so the extension draws only the desktop card, and starts
# systemd's stand-in in its place, so the extension's StartUnit calls are answered as on a default install with no
# cockpit: what perf measures as the card alone.
readonly NO_COCKPIT_RUN_VALUE_NAME='no-cockpit'
readonly REQUESTED_RUN_VALUE='1'
# start's --checks <fixture|gate>: the cockpit's checks tile in the run, recorded as checks=<mode> in state/run.values.
# Both modes lay the tile out in the run's cockpit fixture (CHECKS_CARD_LAYOUT_JQ). fixture: the run's checks are
# CHECKS_FIXTURE_RELATIVE_PATH, written from a state of CHECKS_STATES_PATH (start's: CHECKS_FIXTURE_START_STATE), which
# the sampler serves (SAMPLER_CHECKS_FIXTURE_OPTION) or, with --replay, the replay service (its second argument); the
# `checks <state>` request rewrites it. gate: the sampler reads checks-gate's folders as it would, in the run's own
# runtime dir and state home, which start makes empty; refused with --replay, whose service reads no gate. Refused with
# --no-cockpit, which draws no tile.
readonly CHECKS_OPTION='--checks'
readonly CHECKS_RUN_VALUE_NAME='checks'
readonly CHECKS_FIXTURE_MODE='fixture'
readonly CHECKS_GATE_MODE='gate'
readonly CHECKS_MODE_SYNTAX="<$CHECKS_FIXTURE_MODE|$CHECKS_GATE_MODE>"
# start's --monitor-size: the nested monitor's size, <width>x<height> in the mode's device pixels (the stage is the
# size over the scale: 3840x2160 at scale 2 is a 1920 x 1080 stage), recorded as monitor-size=<size> in
# state/run.values. Without it the run's monitor is DEFAULT_NESTED_MONITOR_SIZE. Each length
# is three or four digits with no leading zero, so the arithmetic that checks its bounds cannot overflow; the bounds
# are the sizes the headless backend is asked to take, from a small VGA screen to 8K.
readonly MONITOR_SIZE_OPTION='--monitor-size'
readonly MONITOR_SIZE_RUN_VALUE_NAME='monitor-size'
readonly MONITOR_SIZE_SYNTAX='<width>x<height>'
readonly DEFAULT_NESTED_MONITOR_SIZE='3072x1920'
readonly MONITOR_SIZE_PATTERN='^([1-9][0-9]{2,3})x([1-9][0-9]{2,3})$'
readonly MIN_MONITOR_WIDTH_PX=640
readonly MAX_MONITOR_WIDTH_PX=7680
readonly MIN_MONITOR_HEIGHT_PX=480
readonly MAX_MONITOR_HEIGHT_PX=4320
# start's --monitor-scale: the nested monitor's scale, recorded as monitor-scale=<scale> in state/run.values. Without
# it the monitor is at DEFAULT_NESTED_MONITOR_SCALE and no monitor config is written. A scale is a decimal from 1 to
# MAX_MONITOR_SCALE with at most seven decimal places, enough to name a fractional scale as Mutter lists it
# (1.3333334). The monitor takes only the scales its mode lists, which start checks once the shell answers. The
# stage, and every point and area the harness takes or gives, is in logical pixels: the size divided by the scale.
readonly MONITOR_SCALE_OPTION='--monitor-scale'
readonly MONITOR_SCALE_RUN_VALUE_NAME='monitor-scale'
readonly MONITOR_SCALE_SYNTAX='<scale>'
readonly DEFAULT_NESTED_MONITOR_SCALE='1'
readonly MONITOR_SCALE_PATTERN='^[1-4](\.[0-9]{1,7})?$'
readonly MAX_MONITOR_SCALE=4
# How far the scale the shell reports may be from the one asked for: Mutter keeps a scale as a float.
readonly MONITOR_SCALE_TOLERANCE=0.000001
# How many significant digits a supported scale is named with: enough for Mutter to take the name back (1.3333334).
readonly MONITOR_SCALE_SIGNIFICANT_DIGITS=8
# The nested shell's one virtual monitor as Mutter 50 names it (DisplayConfig's GetCurrentState), and its mode's
# refresh rate: what the run's monitor config must name for Mutter to apply its scale. The config is written to the
# run's own config home, where Mutter reads it at startup.
readonly VIRTUAL_MONITOR_CONNECTOR='Meta-0'
readonly VIRTUAL_MONITOR_VENDOR='MetaVendor'
readonly VIRTUAL_MONITOR_PRODUCT='MetaVirtualMonitor'
readonly VIRTUAL_MONITOR_SERIAL='0x00'
readonly VIRTUAL_MONITOR_REFRESH_RATE='60.000'
readonly MONITORS_CONFIG_FILE_NAME='monitors.xml'
# The scale the nested shell's primary monitor is at, as the in-shell probe after start reads it.
readonly MONITOR_SCALE_PROBE_SCRIPT='Main.layoutManager.primaryMonitor?.geometry_scale ?? null'
# The scales the current mode of the first monitor lists, in GetCurrentState's --json=short reply.
readonly SUPPORTED_SCALES_JQ='.data[1][0][1][] | select(.[6]["is-current"].data == true) | .[5][]'
# With --gc-log, the nested gnome-shell's environment gains these and nothing else. Each is a threshold (in ms for
# major collections, in µs for nursery ones) past which SpiderMonkey logs a collection to stderr, as MajorGC: and
# MinorGC: lines: 0 logs every one.
readonly -a GC_LOG_ENVIRONMENT_ASSIGNMENTS=(JS_GC_PROFILE=0 JS_GC_PROFILE_NURSERY=0)
# The cockpit's layout config: the checkout's template, copied to this path under the run's XDG_CONFIG_HOME.
readonly COCKPIT_CONFIG_TEMPLATE="$REPO_ROOT/examples/resource-pulse-cockpit.json.template"
readonly COCKPIT_CONFIG_RELATIVE_PATH='resource-pulse/cockpit.json'
# The cockpit service's fixture mode (service/cockpit.js: it runs no source, reads no config, never asks herdr, and
# answers every FocusSession with the file's focusReply): the checkout's nested fixture, written into the run with
# fresh stamps (write_run_cockpit_fixture) beside a copy as written, recorded as cockpit-fixture= in state/run.values,
# and named to the cockpit service alone by its variable. The sampler is given its path too, by its option
# (SAMPLER_SESSIONS_FIXTURE_OPTION), and serves its sessions and focusReply.
readonly COCKPIT_FIXTURE_TEMPLATE="$REPO_ROOT/gnome-shell/tests/fixtures/cockpit/nested-state.json"
readonly COCKPIT_FIXTURE_RELATIVE_PATH='state/cockpit-fixture.json'
readonly COCKPIT_FIXTURE_START_RELATIVE_PATH='state/cockpit-fixture.start.json'
readonly COCKPIT_FIXTURE_RUN_VALUE_NAME='cockpit-fixture'
readonly COCKPIT_FIXTURE_ENVIRONMENT_VARIABLE='RESOURCE_PULSE_COCKPIT_FIXTURE'
# Every source stamped now ($now_usec) with an interval of the run's lifetime ($interval_seconds), no window candidates.
# shellcheck disable=SC2016  # A jq program: jq binds $now_usec and $interval_seconds.
readonly COCKPIT_FIXTURE_FRESH_JQ='
    .state.sources |= with_entries(.value.sampledAtUsec = $now_usec | .value.intervalSeconds = $interval_seconds)
    | .focusReply.windowPidCandidates = []'
# The wall clock in microseconds, as current_time_usec prints it: sixteen digits until the year 2286.
readonly TIME_USEC_PATTERN='^[1-9][0-9]{15}$'
# --checks: the tile's card id, and where the run's fixture lays it out: right after the sessions card, in the group
# that holds it (the template's agents group). A layout with no such group, or one that has the tile already, is left
# as it is only in the second case; the first fails (jq's error), so start refuses the run.
readonly COCKPIT_CHECKS_CARD_ID='checks'
readonly COCKPIT_AGENTS_GROUP_ID='agents'
readonly COCKPIT_SESSIONS_CARD_ID='sessions'
# shellcheck disable=SC2016  # A jq program: jq binds the $ names.
readonly CHECKS_CARD_LAYOUT_JQ='if ([.state.layout.groups[] | select(.id == $group_id and IN(.cards[]; $after_id))]
        | length) != 1 then error("no single group \($group_id) holding \($after_id)") else . end
    | (.state.layout.groups[] | select(.id == $group_id) | .cards) |= (if IN(.[]; $card_id) then .
        else (index($after_id) + 1) as $after_index | .[:$after_index] + [$card_id] + .[$after_index:] end)'
# --checks fixture: the states (each a checks object as lib/checksProtocol.js reads it, or null, its times offsets in
# seconds before now, in fields named <name>SecondsAgo), the run's file the service serves, and the state start writes.
# A state is named by a word of CHECKS_STATE_NAME_PATTERN that the states file holds. CHECKS_FIXTURE_STAMP_JQ writes a
# state's times from now: each <name>SecondsAgo becomes <name>Usec, now less that many seconds (a null stays null).
# The hour's last minute (hourLastMinuteSecondsAgo) is the time that minute starts, as lib/checksProtocol.js defines
# hourLastMinuteUsec, so its stamp is floored to a whole minute (CHECKS_MINUTE_START_KEY_STEM, MICROSECONDS_PER_MINUTE).
readonly CHECKS_STATES_PATH="$REPO_ROOT/gnome-shell/tests/fixtures/checks/nested-states.json"
readonly CHECKS_FIXTURE_RELATIVE_PATH='state/checks-fixture.json'
readonly CHECKS_FIXTURE_START_STATE='running'
# The state that names no checks-gate, and how a served checks fixture is found to name none: the extension then lays
# the cockpit out without the checks tile (lib/checksPresence.js), whatever the run's fixture names.
readonly CHECKS_NO_GATE_STATE='no-gate'
readonly CHECKS_NAMES_NO_GATE_JQ='.isGateInstalled == false'
readonly CHECKS_STATE_NAME_PATTERN='^[a-z][a-z0-9-]*$'
readonly SAMPLER_CHECKS_FIXTURE_OPTION='--checks-fixture'
readonly SECONDS_AGO_KEY_SUFFIX='SecondsAgo'
readonly USEC_KEY_SUFFIX='Usec'
readonly CHECKS_MINUTE_START_KEY_STEM='hourLastMinute'
readonly MICROSECONDS_PER_MINUTE=60000000
# shellcheck disable=SC2016  # A jq program: jq binds the $ names.
readonly CHECKS_FIXTURE_STAMP_JQ='.[$state] | walk(if type == "object" then with_entries(
        if (.key | endswith($ago_suffix)) then
            (.key == $minute_key_stem + $ago_suffix) as $is_minute_start
            | .key |= (.[:-($ago_suffix | length)] + $usec_suffix)
            | .value |= (if type == "number" then $now_usec - (. * 1000000 | floor)
                | if $is_minute_start then (. / $minute_usec | floor) * $minute_usec else . end
              else . end)
        else . end) else . end)'
# --checks gate: checks-gate's two folders in the run, relative to the run directory: $XDG_RUNTIME_DIR/checks (the
# run's runtime dir is <run>/run), and the state home's checks folder, which the sampler finds under HOME/.local/state
# since the run's environment sets no XDG_STATE_HOME (as checks-gate finds it). Recorded in state/run.values under
# these names.
readonly CHECKS_GATE_RUNTIME_RELATIVE_DIR='run/checks'
readonly CHECKS_GATE_STATE_RELATIVE_DIR='home/.local/state/checks'
readonly CHECKS_GATE_RUNTIME_DIR_RUN_VALUE_NAME='checks-runtime-dir'
readonly CHECKS_GATE_STATE_DIR_RUN_VALUE_NAME='checks-state-dir'

# The in-shell halves of window, pointer and check cockpit, each a file the harness sends through Eval followed by one
# call of the function it declares (gnome-shell/tests/cockpitCheck.test.js runs the same texts under plain gjs against
# a fake shell), and the Gtk 4 window `window` opens, which refuses outside a nested run.
# check cockpit's requests are in two files, each sent after the file both use (COCKPIT_CHECK_TOOLS_PATH), so that
# one Eval carries the code: the layout file holds COCKPIT_LAYOUT_CHECK_REQUESTS, and cockpit-check.js every other.
# Each declares the same function.
readonly COCKPIT_CHECK_TOOLS_PATH="$NESTED_FILES_DIR/cockpit-check-tools.js"
readonly COCKPIT_CHECK_PATH="$NESTED_FILES_DIR/cockpit-check.js"
readonly COCKPIT_LAYOUT_CHECK_PATH="$NESTED_FILES_DIR/cockpit-layout-check.js"
readonly COCKPIT_LAYOUT_CHECK_REQUESTS='layer-placement composition-geometry layer-note composition-kept-arm
composition-kept-read apps-rows layer-removed dropdown-order dropdown-open dropdown-close dropdown-tile dropdown-closed
text-scaling dropdown-spacer captions-room lock-path'
readonly COCKPIT_CHECK_FUNCTION_NAME='resourcePulseCockpitCheck'
readonly POINTER_SCRIPT_PATH="$NESTED_FILES_DIR/pointer.js"
readonly POINTER_FUNCTION_NAME='resourcePulseNestedPointer'
# perf --pointer's count of the draws the moment under the pointer on the monitor tile's plots makes at the pointer
# (each call of its draw outside a Sample's refresh): attached before a plot state's window, read after it, and ended by
# perf's exit while one may be attached.
readonly MOMENT_PROBE_PATH="$NESTED_FILES_DIR/moment-probe.js"
readonly MOMENT_PROBE_FUNCTION_NAME='resourcePulseMomentProbe'
readonly MOMENT_PROBE_ATTACH_REQUEST='attach-moment'
readonly MOMENT_PROBE_READ_REQUEST='read-moment'
readonly MOMENT_PROBE_DETACH_REQUEST='detach-moment'
readonly PROBE_WINDOW_SCRIPT_PATH="$NESTED_FILES_DIR/probe-window.js"
# window: a title is a plain name; the run records each window it opened by pid and start time, under its title.
readonly WINDOW_TITLE_PATTERN='^[A-Za-z0-9][A-Za-z0-9._-]*$'
readonly WINDOWS_RELATIVE_DIR='state/windows'
readonly WINDOW_PID_SUFFIX='.pid'
readonly WINDOW_STARTTIME_SUFFIX='.starttime'
readonly PROBE_WINDOW_GDK_BACKEND='wayland'
# shellcheck disable=SC2016  # jq programs: jq binds the $ names.
readonly WINDOW_FOCUS_REPLY_JQ='.focusReply = {focused: true, windowPid: null, error: null, windowPidCandidates: [$pid]}'
# pointer: a coordinate in stage pixels (written as JSON writes a number: no leading zero), and the word for a click.
readonly POINTER_COORDINATE_PATTERN='^(0|[1-9][0-9]*)([.][0-9]+)?$'
readonly POINTER_CLICK_WORD='click'
# Where check cockpit rests the pointer before its screenshot, so that no hover or tooltip an earlier step left is in
# the picture: this many stage pixels in from the left edge, at half the stage's height, the monitor's height over its
# scale (pointer_rest_point).
# The composition keeps a margin between the work area's edges and every plate and tile
# (lib/cockpitCompositionSizes.js marginPx, 24 px, which no text size changes), and the work area lies inside the
# stage, so no part of the cockpit starts left of 24 px: the point is off it at any monitor size.
readonly POINTER_REST_INSET_X_PX=4
# The check's windows close right before its screenshot, and GNOME Shell's effect on a closing window (windowManager.js
# DESTROY_WINDOW_ANIMATION_TIME, 150 ms; a minimize's MINIMIZE_WINDOW_ANIMATION_TIME, 400 ms) can outlast the window
# leaving the session's list: a first shot once held a window mid-effect. After the pointer's rest the
# screenshot waits this long, so that no window effect is in the picture.
readonly SCREENSHOT_WINDOW_EFFECT_WAIT_SECONDS=2
readonly CHECK_COCKPIT_WORD='cockpit'
# check cockpit's one option: its steps without the last, which measures.
readonly CHECK_NO_BUDGETS_OPTION='--no-budgets'
# The verdicts the in-shell answers carry.
readonly CHECK_OK_VERDICT='ok'
readonly CHECK_BAD_VERDICT='bad'
readonly CHECK_PENDING_VERDICT='pending'
readonly CHECK_COULD_NOT_JUDGE_VERDICT='could-not-judge'
# A request is asked again every CHECK_POLL_INTERVAL_SECONDS while its answer is bad or pending, at most this often:
readonly CHECK_POLL_INTERVAL_SECONDS=0.25
readonly WINDOW_APPEAR_ATTEMPTS=120   # 30 s for a window to appear
readonly POINTER_SETTLE_ATTEMPTS=20   # 5 s for the shell to move the pointer
readonly TOOLTIP_APPEAR_ATTEMPTS=12   # 3 s: the hover delay is 300 ms, the fade-in 150 ms
readonly FOCUS_ANSWER_ATTEMPTS=20     # 5 s: a FocusSession call times out at 2 s
readonly STATE_SETTLE_ATTEMPTS=20     # 5 s for a cover, a reveal, the menu or the layer's first placement to be read
readonly REVEAL_DRAW_ATTEMPTS=8       # 2 s, one Sample's interval: a reveal's read draws at once
readonly DRAW_WATCH_ATTEMPTS=60       # 15 s for a change to reach the shell, and the next Sample
readonly STALE_ATTEMPTS=120           # 30 s: going stale takes a change, a pull and its answer, each on a Sample
readonly KEPT_WATCH_ATTEMPTS=60       # 15 s: the kept composition's watch waits a Changed and three Samples
# How many Samples the composition-kept step lets pass before it judges, and how many events of the cockpit client:
# the Changed its own rename of a session makes the cockpit service tell.
readonly KEPT_WATCH_SAMPLES=3
readonly KEPT_WATCH_EVENTS=1
# The theme's changed the plate-closed step emits with every part of the cockpit covered: a burst, as the stylesheets
# loaded at an unlock give, that must read nothing.
readonly PLATE_CLOSED_THEME_CHANGE_COUNT=5
# The text size plate-return sets with every part of the cockpit covered: smaller than the run's first, so a work area
# that holds the cockpit at the first size holds it at this one, and the lengths move.
readonly PLATE_COVERED_TEXT_SCALING_FACTOR=0.9
# extension.js SessionsColumnCountMoment.LAID_OUT: the moment plate-return's count is decided at, both times. The
# smaller size shrinks the top bar, so the work area moves under cover and the cockpit is laid out there once, from
# the last read; the lengths read again at the return lay it out anew.
readonly LAID_OUT_MOMENT_NAME='laid-out'
readonly PLATE_COVERED_DECISION_COUNT=1
readonly PLATE_RETURN_DECISION_COUNT=2
# Fixed waits: a rewritten fixture is read again by the cockpit service 200 ms after the first change event, and by the
# sampler, whose sessions the extension draws, only when it looks at the file's time at its next 2 s tick, so up to 2 s
# later, and then a SessionsChanged to reach the extension; a click that must activate nothing has had its chance once
# its answer is in; three Samples pass while the tiles are covered.
readonly FIXTURE_RELOAD_WAIT_SECONDS=4
readonly NO_ACTIVATION_WAIT_SECONDS=3
readonly COVERED_SAMPLES_WAIT_SECONDS=6
readonly LOCK_PATH_TIMEOUT_MS=10000
# The windows check cockpit opens, in this order: a decoy that holds the focus, then the window the fixture's
# focusReply names, as herdr's terminal.
readonly DECOY_WINDOW_TITLE='rp-decoy'
readonly HERDR_PROBE_WINDOW_TITLE='herdr-probe'
# A pid above the kernel's largest (2^22): a candidate that matches no window.
readonly NO_WINDOW_PID=4194305
readonly HERDR_UNREACHABLE_CODE='herdr-unreachable'
# lib/sessionOrder.js SESSION_GROUP_ORDER, as JSON: the sessions' groups from the most urgent, the waiting group
# (WAITING_GROUP_KEY) first.
readonly SESSION_GROUP_ORDER_JSON='["blocked", "working", "done", "idle", "unknown"]'
# The fixture's sessions in the order a Sessions tile draws them, as lib/sessionOrder.js orders them: by group (a
# session waiting on you in the first group whatever its state, by its isWaitingOnYou or, without that fact, by
# herdr's blocked state; any other in its state's group; a state no group lists after the last), then within it by
# its wait (the longest first while waiting: waitedSeconds, else the idle age), its idle age (the shortest first in
# done, idle and unknown) or its memory (the largest first, working), a session missing that value last, then by
# name, then as published. session_entries_by_urgency keeps each row's place in the list as its key.
# shellcheck disable=SC2016  # A jq program: jq binds the $ names.
readonly SESSIONS_BY_URGENCY_JQ_DEFS='def known_number: if type == "number" and isinfinite == false and isnan == false
        then . else null end;
    def waiting_group_key: '"$SESSION_GROUP_ORDER_JSON"'[0];
    def herdr_blocked_state: "blocked";
    def is_waiting_on_you: if (.isWaitingOnYou | type) == "boolean" then .isWaitingOnYou
        else .state == herdr_blocked_state end;
    def session_group_key: if is_waiting_on_you then waiting_group_key else .state end;
    def wait_seconds: (.waitedSeconds | known_number) // (.idleSeconds | known_number);
    def session_entries_by_urgency: .state.sources.sessions.rows | to_entries
    | sort_by((.value | session_group_key) as $group_key
        | ('"$SESSION_GROUP_ORDER_JSON"' as $groups | ($groups | index($group_key)) // ($groups | length)) as $group
        | (if $group_key == waiting_group_key then (.value | wait_seconds | if . == null then null else -. end)
            elif $group_key == "working" then (.value.memoryBytes | known_number | if . == null then null else -. end)
            else (.value.idleSeconds | known_number) end) as $value
        | [$group, ($value == null), ($value // 0), (.value.name | tostring), .key]);
    def sessions_by_urgency: [session_entries_by_urgency[].value];'
# The fixture's rewrites check cockpit makes in the run's copy (never the checkout's).
# shellcheck disable=SC2016  # jq programs: jq binds the $ names.
readonly NOT_FOCUSED_REPLY_JQ='.focusReply = {focused: false, windowPid: null, error: $code, windowPidCandidates: []}'
# shellcheck disable=SC2016  # jq programs: jq binds the $ names.
# Renames the session a Sessions tile draws first, found by its place in the list; with no sessions, the fixture as it
# was.
readonly SESSION_RENAME_JQ="$SESSIONS_BY_URGENCY_JQ_DEFS"' (first(session_entries_by_urgency[]).key // null) as $index
    | if $index == null then . else .state.sources.sessions.rows[$index].name = $name end'
# covered-follows' rewrite: one session more waits on you. The fixture's first idle row not waiting, by its place in
# the list, turns blocked with no idle time and no dated wait, so it sorts last of the waiting (the
# longest wait first): with a session waiting before, the tile's first row stays the one cover-holds-changes renamed.
# The sessions' counts, and the waiting count where the fixture has one, move with it. With no such idle row, the
# fixture as it was, which covered-follows cannot judge.
# shellcheck disable=SC2016  # A jq program: jq binds the $ names.
readonly BLOCK_ONE_MORE_SESSION_JQ="$SESSIONS_BY_URGENCY_JQ_DEFS"' (.state.sources.sessions.rows | to_entries
        | map(select(.value.state == "idle" and (.value | is_waiting_on_you | not))) | first | .key // null) as $index
    | if $index == null then . else
        .state.sources.sessions.rows[$index] |= (.state = herdr_blocked_state | .idleSeconds = 0
            | if has("isWaitingOnYou") then .isWaitingOnYou = true | .waitedSeconds = null else . end)
        | .state.sources.sessions.counts.blocked += 1 | .state.sources.sessions.counts.idle -= 1
        | if (.state.sources.sessions.waitingCount | type) == "number"
            then .state.sources.sessions.waitingCount += 1 else . end end'
# The waiting-fades-in step's rewrite: every blocked session made idle, and every session's waiting facts cleared
# (none waits, for anything, and none asks), so nothing waits on you and "Waiting on you" goes out on the plates, in the
# Sessions tile and on the mark, until the fixture is put back.
readonly NO_SESSION_WAITING_JQ='.state.sources.sessions.rows
        |= map((if .state == "blocked" then .state = "idle" else . end)
            | if has("isWaitingOnYou") then .isWaitingOnYou = false | .waitedSeconds = null | .ask = null else . end
            | del(.waitingFor))
    | .state.sources.sessions.counts.idle += (.state.sources.sessions.counts.blocked // 0)
    | .state.sources.sessions.counts.blocked = 0
    | if (.state.sources.sessions | has("waitingCount")) then .state.sources.sessions.waitingCount = 0 else . end'
# The sessions' count of sessions waiting on you, as the extension reads it (lib/cockpitCaptions.js): the waiting count
# where it is a number, else (a fixture older than it) the count of blocked sessions; null when neither is a count.
# What the lock path says when the run's fixture holds no such count to expect on the disc.
readonly CHECK_NO_WAITING_COUNT_FOR_THE_MARK_NOTE="the run's fixture holds no count of sessions waiting: the second \
enable's mark is not judged"
readonly WAITING_COUNT_JQ='.state.sources.sessions
    | (if (.waitingCount | type) == "number" then .waitingCount else .counts.blocked end)
    | if type == "number" then . else null end'
# Where covered-follows keeps the run's fixture as it found it, relative to the run, and the program that puts that
# copy back (jq's --slurpfile kept).
readonly COCKPIT_FIXTURE_KEPT_RELATIVE_PATH='state/cockpit-fixture.covered-follows.json'
# shellcheck disable=SC2016  # A jq program: jq binds $kept.
readonly KEPT_FIXTURE_JQ='$kept[0]'
# shellcheck disable=SC2016  # jq programs: jq binds the $ names.
readonly STALE_NETWORK_JQ='.state.sources.network.sampledAtUsec -=
    ($intervals * .state.sources.network.intervalSeconds * 1000000)'
# Past lib/constants.js COCKPIT_SOURCE_STALE_INTERVALS (3), so the network source is stale.
readonly STALE_NETWORK_INTERVALS=4
# layer-readd's rewrite: the state the cockpit service serves for a cockpit.json it cannot read (service/cockpit.js
# COCKPIT_CONFIG_MISSING_ERROR, also what a file that is not there gives): no layout, and that configError.
readonly COCKPIT_CONFIG_MISSING_ERROR='missing'
# shellcheck disable=SC2016  # jq programs: jq binds the $ names.
readonly UNREADABLE_LAYOUT_JQ='.state.layout = null | .state.configError = $config_error'
# layer-rebuild's rewrite: the layout edited as an edit of cockpit.json would, still one the extension draws. The
# first group's caption loses its last letter: a plate reads another caption, and its legend is narrower, so a work
# area that held the cockpit holds it still. EDITABLE_LAYOUT_JQ is true where the fixture has such a caption to
# shorten, of two letters or more.
readonly EDITED_LAYOUT_JQ='.state.layout.groups[0].caption |= .[:-1]'
readonly EDITABLE_LAYOUT_JQ='.state.layout.groups[0].caption | type == "string" and length > 1'
# apps-rows reads the replay's snapshot as the extension's client does, from GetState of the sampler's name on the
# run's bus (lib/protocol.js RESOURCE_PULSE_OBJECT_PATH, RESOURCE_PULSE_INTERFACE_NAME, GET_STATE_METHOD_NAME), and
# never through the extension, whose reading of it is what the step judges: the names of its two rankings.
readonly SERVICE_OBJECT_PATH='/io/github/zvibaratz/ResourcePulse1'
readonly SERVICE_INTERFACE_NAME="$SERVICE_BUS_NAME"
readonly GET_STATE_METHOD_NAME='GetState'
readonly REPLAY_APPS_OPTIONS_JQ='.data[0] | fromjson | .snapshot.apps
    | {cpuNames: [(.cpuRanking // error("no cpuRanking"))[].name],
        memoryNames: [(.memoryRanking // error("no memoryRanking"))[].name]}'
readonly STALE_CARD_ID='connections'
readonly KEPT_NAME_SUFFIX='-kept'
readonly COVERED_NAME_SUFFIX='-covered'
readonly VISIBLE_NAME_SUFFIX='-visible'
readonly DROPDOWN_NAME_SUFFIX='-dropdown'
readonly LAYER_SURFACE='layer'
readonly DROPDOWN_SURFACE='dropdown'
# The layer's part that is Heaviest's row of a window's app (cockpit-check.js pointer-part, given the window's pid).
readonly APP_ROW_PART='app-row'
# lib/constants.js COCKPIT_DRAWN_CARD_IDS: the card ids this release draws, in its order; the fixture names others too.
readonly COCKPIT_KNOWN_CARD_IDS_JSON='["system","apps","connections","sessions","checks"]'
# composition-geometry's options, from the run's fixture as it was when the check started: its groups' captions, and
# its cards this release draws and does not. What the composition is computed from, the check reads in the shell
# itself.
# shellcheck disable=SC2016  # jq programs: jq binds the $ names.
readonly COMPOSITION_OPTIONS_JQ='{expectedCaptions: [.state.layout.groups[].caption],
    expectedCardIds: ([.state.layout.groups[].cards[] | select(IN($known[]))] | unique),
    unknownCardIds: ([.state.layout.groups[].cards[] | select(IN($known[]) | not)] | unique)}'
# The fixture's sessions as the dropdown's Sessions tile groups them: each group in lib/sessionOrder.js's order, with
# its sessions' names by urgency, against which dropdown-open judges the tile's headings, rows and "+N more" lines.
# shellcheck disable=SC2016  # A jq program: jq binds $session.
readonly DROPDOWN_GROUPS_JQ="$SESSIONS_BY_URGENCY_JQ_DEFS"' reduce sessions_by_urgency[] as $session ([];
    ($session | session_group_key) as $group_key
    | if length > 0 and .[-1].state == $group_key then .[-1].names += [$session.name]
    else . + [{state: $group_key, names: [$session.name]}] end)'
readonly FIRST_SESSION_NAME_JQ="$SESSIONS_BY_URGENCY_JQ_DEFS"' first(sessions_by_urgency[]).name'
# The dropdown-header step's rewrite: the last session, by urgency, of the fixture's largest group (which the tile cuts
# short, so it never lists that session) holds memory enough to make the header's total too wide to show with the
# rest, so the header's rule must leave a part out.
readonly OVERFULL_HEADER_MEMORY_BYTES=100000000000000000000
# shellcheck disable=SC2016  # A jq program: jq binds $memory_bytes.
readonly OVERFULL_HEADER_JQ="$SESSIONS_BY_URGENCY_JQ_DEFS"' ([session_entries_by_urgency[]]
    | group_by(.value | session_group_key)
    | max_by(length) | last.key) as $index | .state.sources.sessions.rows[$index].memoryBytes = $memory_bytes
    | .state.sources.sessions.totalMemoryBytes = ([.state.sources.sessions.rows[].memoryBytes | numbers] | add)'
# The dropdown-short-list step's rewrite: the fixture keeps the first session by urgency of each of three groups (the
# waiting, working and idle ones), and its counts and total memory follow, so the dropdown's tile lists them in less
# than its room and more than its floor: 241 px at the default lengths, between the floor's 200 and the 384 the menu
# leaves it in the isolated nested shell at 1280 x 800.
readonly SHORT_LIST_STATES_JSON='["blocked","working","idle"]'
# shellcheck disable=SC2016  # A jq program: jq binds $states and $kept.
readonly SHORT_LIST_JQ="$SESSIONS_BY_URGENCY_JQ_DEFS"' ([session_entries_by_urgency[]]
    | group_by(.value | session_group_key)
    | map(first | select(.value | session_group_key | IN($states[]))) | map(.key)) as $kept
    | .state.sources.sessions.rows |= [to_entries[] | select(.key | IN($kept[])) | .value]
    | .state.sources.sessions.counts |= with_entries(.value = 0)
    | reduce .state.sources.sessions.rows[].state as $state (.; .state.sources.sessions.counts[$state] += 1)
    | if (.state.sources.sessions | has("waitingCount"))
        then .state.sources.sessions.waitingCount = ([.state.sources.sessions.rows[] | select(is_waiting_on_you)]
            | length) else . end
    | .state.sources.sessions.totalMemoryBytes = ([.state.sources.sessions.rows[].memoryBytes | numbers] | add)'
# The text size the dropdown-text-size step sets while the dropdown is closed, and the one it puts back where the
# shell did not say which it replaced: the nested shell's first, its own dconf's default.
readonly CLOSED_CHANGE_TEXT_SCALING_FACTOR=1.25
readonly NESTED_FIRST_TEXT_SCALING_FACTOR=1
# The dropdown-captions step's rewrite: the fixture's network has no connectivity, so Offline lights beside the
# fixture's own captions (lib/cockpitCaptions.js: the waiting caption and Mount); and what dropdown-tile then waits
# for, by the caption's id (CockpitCaption.OFFLINE), lit and then gone out once the fixture is put back.
readonly OFFLINE_NETWORK_JQ='.state.sources.network.uplink.connectivity = "none"'
readonly OFFLINE_LIT_OPTIONS='{"litCaptions": ["Offline"]}'
readonly OFFLINE_OUT_OPTIONS='{"unlitCaptions": ["Offline"]}'
# Why a part of the dropdown-captions step could not be judged: an ok dropdown-tile gave no figures to follow from.
readonly FOLLOWED_FIGURES_MISSING_NOTE="dropdown-tile was ok and gave no captionsRowCount and tileHeightPx to follow \
from"
# Each pass of check cockpit in a run keeps its own screenshot: shots/cockpit-<pass number>.png.
readonly CHECK_SCREENSHOT_NAME_PREFIX='cockpit-'
# check cockpit's passes in a run, counted in state/run.values (the last value is the latest pass's number).
readonly CHECK_PASS_RUN_VALUE_NAME='check-cockpit-pass'
# Where a pass's log step read the shell log to (the log's size just before that read): the next pass's log steps
# judge from there, so that what is logged after it (that pass's own perf run, a perf run alone, the time between
# passes) is judged by the next pass, at worst twice, never by none. With none recorded, from the log's start.
readonly CHECK_LOG_READ_OFFSET_RUN_VALUE_NAME='check-log-read-offset'
# The extension's log limiter (lib/errorLog.js, lib/constants.js ERROR_LOG_REPEAT_INTERVAL_USEC): one line per reason
# at most once per interval, by the nested shell's monotonic clock, kept across disable() and enable(); it restarts
# only when it lets a line through. click-no-window and click-not-focused each wait for one such line: a pass about
# to judge one records first, by that clock, the end of the step's wait (by when its line is logged), and a later
# pass of the run within the interval of that time cannot judge that step.
readonly EXTENSION_LOG_REPEAT_INTERVAL_USEC=600000000
readonly USEC_PER_SECOND=1000000
readonly MS_PER_SECOND=1000
readonly NO_WINDOW_LOGGED_RUN_VALUE_NAME='check-no-window-logged-usec'
readonly NOT_FOCUSED_LOGGED_RUN_VALUE_NAME='check-not-focused-logged-usec'
# What a pass records when the nested shell's clock could not be read: a later pass then cannot judge the step.
readonly UNKNOWN_TIME_WORD='unknown'
# Where check cockpit's perf pass writes its lines (perf runs in the background, so a signal ends the check promptly).
readonly CHECK_PERF_OUTPUT_RELATIVE_PATH='log/check-cockpit-perf.log'
# The shell log: the focus lines the click steps provoke (the extension's console.warn), and what shell_log_faults
# reports: an error line of the extension (its prefixes beside a CRITICAL or ERROR mark: console.error is GLib's
# CRITICAL), a stack header (a JS ERROR, an unhandled promise rejection, a GLib critical) whose stack names the
# extension within JS_ERROR_STACK_LINES lines, Clutter's warnings from a reparenting, Mutter's from an activation
# with no timestamp, and, as UNATTRIBUTED_LOG_LINE_KIND, a toolkit critical no stack ties to the extension (a step
# cannot judge it: it may be the extension's or another's), of which a step shows the first
# SHOWN_UNATTRIBUTED_LOG_LINES_LIMIT.
readonly EXTENSION_LOG_PREFIX='resource-pulse:'
readonly COCKPIT_LOG_PREFIX='cockpit:'
readonly FOCUS_LOG_PREFIX="$EXTENSION_LOG_PREFIX $COCKPIT_LOG_PREFIX focus:"
readonly NO_WINDOW_LOG_NEEDLE="$FOCUS_LOG_PREFIX no window for pids"
readonly NOT_FOCUSED_LOG_NEEDLE="$FOCUS_LOG_PREFIX $HERDR_UNREACHABLE_CODE"
readonly JS_ERROR_STACK_LINES=30
readonly EXTENSION_LOG_FAULT_KIND='extension'
readonly CLUTTER_LOG_FAULT_KIND='clutter'
readonly MUTTER_LOG_FAULT_KIND='mutter'
readonly UNATTRIBUTED_LOG_LINE_KIND='unattributed'
readonly SHOWN_LOG_FAULTS_LIMIT=5
readonly SHOWN_UNATTRIBUTED_LOG_LINES_LIMIT=3

readonly EXIT_REQUEST_FAILED=1
readonly EXIT_REFUSED=2

readonly RUN_DIR_PREFIX='rpn.'
readonly RUN_DIR_MARKER_FILE='.resource-pulse-nested'
readonly RUN_DIR_MODE='700'
readonly PRIVATE_UMASK='077'
# A mode (as `stat -c %a` prints it) with no group or other bits.
readonly PRIVATE_MODE_PATTERN='^[0-7]*00$'
readonly RUN_SUFFIX_PATTERN='^[A-Za-z0-9]+$'
# Only characters that are safe in a sed replacement, a D-Bus address and an unquoted XML text node.
readonly RUN_DIR_SAFE_PATH_PATTERN='^/[A-Za-z0-9/._-]+$'
# The nested shell makes sockets under <run>/run, and the buses listen under <run>/bus; a Unix socket path is at
# most 108 bytes.
readonly MAX_RUN_DIR_PATH_CHARS=48
readonly SESSION_BUS_SOCKET_RELATIVE_PATH='bus/session.sock'
readonly SYSTEM_BUS_SOCKET_RELATIVE_PATH='bus/system.sock'
readonly NESTED_WAYLAND_DISPLAY='rp-nested-0'
readonly NESTED_PATH='/usr/local/bin:/usr/bin:/bin'
readonly NESTED_LOCALE='C.UTF-8'
readonly NESTED_LOGIN_SHELL='/bin/bash'
readonly NESTED_CURRENT_DESKTOP='ubuntu:GNOME'
readonly SYSTEM_XDG_DATA_DIRS='/usr/share/ubuntu:/usr/local/share:/usr/share:/var/lib/snapd/desktop'
readonly SYSTEM_XDG_CONFIG_DIRS='/etc/xdg/xdg-ubuntu:/etc/xdg'
# A closed local port: anything that honours the proxy settings reaches nothing.
readonly DEAD_PROXY_HOST='127.0.0.1'
readonly DEAD_PROXY_PORT=9

readonly DEFAULT_LIFETIME_SECONDS=1200
readonly KILL_AFTER_SECONDS=10
readonly STARTUP_TIMEOUT_SECONDS=120
# Once the shell answers on its bus, how long the unsafe-mode helper gets to turn unsafe mode on (it loads with
# the other extensions, about a second after the shell does) before start reports that it did not load.
readonly HELPER_ENABLE_GRACE_SECONDS=15
readonly FAKE_SYSTEM_BUS_TIMEOUT_SECONDS=10
# How long each service gets to own its bus name before the run refuses to go on.
readonly SERVICE_START_TIMEOUT_SECONDS=15
readonly STOP_GRACE_SECONDS=15
readonly SWEEP_GRACE_SECONDS=3
readonly POLL_INTERVAL_SECONDS=0.2
readonly EVAL_TIMEOUT_SECONDS=60
# The longest code an Eval can carry: busctl takes it as one argument, and Linux passes no argument longer than
# MAX_ARG_STRLEN (32 pages of 4 KiB) with its closing NUL, failing the exec with "Argument list too long".
readonly EVAL_CODE_MAX_BYTES=131071
# Prints an in-shell file without its whole-line comments: a line that is a `//` comment, a `/* … */` on one line, and
# every line of one over several. A comment after code, or code after a comment, is kept with its line. The in-shell
# files hold no string over several lines (a template literal, or a string continued with a backslash), so no such
# line is a string's: scripts/test-resource-pulse-nested-check.sh holds every file ask_nested hands Eval to that.
# shellcheck disable=SC2016  # An awk program: awk binds $0.
readonly WHOLE_LINE_COMMENTS_STRIPPER_AWK='
    is_in_block_comment { if (index($0, "*/")) is_in_block_comment = 0; next }
    /^[[:space:]]*\/\// { next }
    /^[[:space:]]*\/\*/ {
        rest_of_line = substr($0, index($0, "/*") + 2)
        if (!index(rest_of_line, "*/")) { is_in_block_comment = 1; next }
        if (rest_of_line ~ /\*\/[[:space:]]*$/) next
    }
    { print }
'
readonly SCREENSHOT_NAME_PATTERN='^[A-Za-z0-9][A-Za-z0-9._-]*$'
readonly WHOLE_NUMBER_PATTERN='^[0-9]+$'
readonly POSITIVE_WHOLE_NUMBER_PATTERN='^[1-9][0-9]*$'
readonly DBUS_GUID_SUFFIX_PATTERN=',guid=[0-9a-f]+'
readonly PNG_SUFFIX='.png'
# What start's probe asks the nested shell: whether its startup is complete. Eval evaluates it only with unsafe
# mode on, so any answer at all says the helper loaded. Until startup completes, the shell's startup animation
# scales the stage and the extension has not placed its layer for good (DisplayConfig's answer places it again), so
# a request made then would read a placement in passing.
readonly STARTUP_COMPLETE_PROBE_SCRIPT='!Main.layoutManager._startingUp'
# busctl --json=short replies to that Eval: startup complete, still starting up (unsafe mode on both times), and
# Eval refused because unsafe mode is off (GNOME 50's Eval answers (false, '') then).
readonly STARTUP_COMPLETE_REPLY='{"type":"bs","data":[true,"true"]}'
readonly STARTING_UP_REPLY='{"type":"bs","data":[true,"false"]}'
readonly EVAL_REFUSED_REPLY_PREFIX='{"type":"bs","data":[false,'
# /proc/<pid>/stat after the last ") ": state (field 3), ppid, pgrp, session (field 6).
readonly STAT_STATE_INDEX_AFTER_COMM=0
readonly STAT_SESSION_INDEX_AFTER_COMM=3
# The parent's pid (field 4), counted the same way.
readonly STAT_PARENT_INDEX_AFTER_COMM=1
# Field 22, the start time in clock ticks after boot: with the pid it names one process, even after a reuse.
readonly STAT_STARTTIME_INDEX_AFTER_COMM=19
readonly DEAD_PROCESS_STATES='ZX'
# A run's launcher: `setsid timeout ...` makes timeout the leader of the run's session.
readonly LAUNCHER_COMM='timeout'
# Markers in a run's state/: `stop` ran on it; its supervisor exited (the run ended, stopped or not).
readonly RUN_STOPPED_MARKER='state/stopped'
readonly RUN_ENDED_MARKER='state/ended'

# The one environment every nested process gets, filled by build_isolated_env_command.
ISOLATED_ENV_COMMAND=()
# The fields of the last stat line read_stat_fields read, from the state (field 3) on.
STAT_FIELDS_AFTER_COMM=()
# The pids collect_session_pids found, and how many of them count_remaining_session_pids left in.
SESSION_PIDS=()
REMAINING_SESSION_PID_COUNT=0
# The run values start's options ask for (gc-log, replay), in the order given, filled by parse_start_options.
REQUESTED_START_RUN_VALUE_NAMES=()
# The monitor size start's --monitor-size asks for, checked; empty when the option was not given.
REQUESTED_START_MONITOR_SIZE=""
# The monitor scale start's --monitor-scale asks for, checked; empty when the option was not given.
REQUESTED_START_MONITOR_SCALE=""
# The checks mode start's --checks asks for (CHECKS_FIXTURE_MODE or CHECKS_GATE_MODE); empty when not given.
REQUESTED_START_CHECKS_MODE=""
# What start_nested_service adds to the environment of the one service it starts next (NAME=value words), set and
# cleared by start_nested_cockpit around its call: the fixture's variable reaches the cockpit service alone.
NEXT_SERVICE_ENVIRONMENT_ASSIGNMENTS=()
# window, pointer and check cockpit: the run's verified private bus they ask over, the run and the gjs check cockpit
# opens windows with; what ask_nested kept of the last answer; the window open_probe_window started last; the row
# point_at_session_row pointed at; check cockpit's two windows; and its step counts and the step being collected.
CHECK_ADDRESS=""
CHECK_RUN_DIR=""
CHECK_GJS_PATH=""
# composition-geometry's options from the run's fixture as check cockpit found it (read_check_composition_options).
CHECK_COMPOSITION_BASE_OPTIONS=""
CHECK_ANSWER=""
CHECK_VERDICT=""
CHECK_DETAIL=""
OPENED_WINDOW_PID=""
CHECK_ROW_TOOLTIP_TEXT=""
# The part point_at_part pointed at last: "true" while it shows; the session a click on it goes to; its middle on
# the stage, where the pointer went (empty while it does not show); and whether click_waiting_and_expect_probe_focused
# made its click (1, else empty).
CHECK_PART_IS_SHOWN=""
CHECK_PART_SESSION_ID=""
CHECK_PART_X=""
CHECK_PART_Y=""
CHECK_WAITING_CLICK_MADE=""
CHECK_PROBE_PID=""
CHECK_DECOY_PID=""
# The card the cover-by-two steps' seam crosses (tile_check_windows_at_card), empty while none.
CHECK_SEAM_CARD_ID=""
# The cards the column open at that seam crosses, a JSON array (tile_check_windows_at_card), empty while none.
CHECK_SEAM_OPEN_CARD_IDS_JSON=""
# The caption plates that column crosses, a JSON array (tile_check_windows_at_card), empty while none.
CHECK_SEAM_OPEN_PLATE_IDS_JSON=""
# The caption plates the plate steps' windows leave open, a JSON array (peek_check_windows), empty while not placed.
CHECK_PEEK_OPEN_PLATE_IDS_JSON=""
CHECK_OK_STEP_COUNT=0
CHECK_BAD_STEP_COUNT=0
CHECK_UNJUDGED_STEP_COUNT=0
STEP_BAD_DETAILS=()
STEP_UNJUDGED_DETAILS=()
# This pass of check cockpit in its run (begin_check_pass): its number, and the shell log's byte offset its log steps
# judge from; both empty when the run's state could not tell them (CHECK_PASS_STATE_NOTE says why, and the steps that
# need them could not be judged). CHECK_PASS_NUMBER_NOTE says why the number could not be recorded, when it could not.
CHECK_PASS_NUMBER=""
CHECK_LOG_START_OFFSET=""
CHECK_PASS_STATE_NOTE=""
CHECK_PASS_NUMBER_NOTE=""
# Set when the run's fixture could not be put back: the next step (or the one under way) could not be judged.
CHECK_FIXTURE_NOT_RESTORED_NOTE=""
# Set when layer-readd or layer-rebuild could not put the layout back: the later steps that need the fixture's own
# layer (layer-rebuild after layer-readd, dropdown-text-size for its composition, lock-path, count-budgets) could not
# be judged, since the layer may not be drawn, or may draw an edited layout.
CHECK_LAYER_NOT_BACK_NOTE=""
# check cockpit's perf pass while it runs in the background (end_check_perf ends it on a signal).
CHECK_PERF_PID=""
# While hold_term_and_int holds TERM and INT across a fork and the recording of its pid: the first of them that
# arrived (its name, TERM or INT; empty while none did), and the handler of each that the hold put aside, as
# `trap -p` prints it (empty for the default action), which take_held_signal puts back.
HELD_SIGNAL_NAME=""
HELD_SIGNAL_SAVED_TERM_TRAP=""
HELD_SIGNAL_SAVED_INT_TRAP=""
# The window perf opened over the card, by pid and start time (end_perf_window ends only that process, and only
# while it is still perf's own child); the start time stays empty when it could not be read.
PERF_WINDOW_PID=""
PERF_WINDOW_STARTTIME=""
# The run's verified private bus, once perf has it: what end_perf_run restores the run over.
PERF_ADDRESS=""
# The window's --cpu-percent job, while it runs in the background of a measurement (end_perf_cost_job ends it).
PERF_COST_JOB_PID=""
# What measure_perf_window read of the window just measured.
PERF_WINDOW_CPU_PERCENT=""
PERF_WINDOW_TICK_MEDIAN_MS=""
PERF_WINDOW_MAJOR_COLLECTIONS=""
# The disabled state's readings, which every enabled state is judged and reported against.
PERF_DISABLED_MAJOR_COLLECTIONS=""
PERF_DISABLED_FRAMES=""
PERF_DISABLED_CPU_PERCENT=""
# Each enabled state's record for perf_count_verdict, in PERF_ENABLED_STATE_NAMES's order.
PERF_ENABLED_STATE_RECORDS=()
# Each enabled state's cockpit record for perf_cockpit_verdict, "<redirects> <armed fallbacks>", in the same order.
PERF_COCKPIT_STATE_RECORDS=()
# Whether perf measures the card alone: true in a run started with --no-cockpit, where no state draws a layer and the
# layer's budgets are not judged.
PERF_IS_CARD_ALONE=false
# In a card-alone run, each enabled state's armed fallbacks, one word each (PERF_NONE_WORD or the names joined with
# commas), in PERF_ENABLED_STATE_NAMES' order, for perf_card_alone_fallback_verdict: the cover check's fallback is the
# card's own, so it is judged with no layer too.
PERF_CARD_ALONE_FALLBACK_RECORDS=()
# Whether perf measures the pointer states too (perf --pointer).
PERF_IS_POINTER_RUN=false
# Whether check cockpit leaves its count budgets out (CHECK_NO_BUDGETS_OPTION).
CHECK_LEAVES_BUDGETS_OUT=false
# The run's checks fixture, in a run with a cockpit started with --checks fixture; empty otherwise. A state found not
# set up while it names no gate is the extension drawing no checks tile, which the refusal says
# (print_perf_no_gate_note).
PERF_CHECKS_FIXTURE_PATH=""
# Each pointer state's count record, cockpit record and motion record ("<steps made> <slots crossed> <moment draws>"),
# in PERF_POINTER_STATE_NAMES' order, for perf_pointer_verdict.
PERF_POINTER_COUNT_RECORDS=()
PERF_POINTER_COCKPIT_RECORDS=()
PERF_POINTER_MOTION_RECORDS=()
# The control's CPU (pointer-sweep-control's window), which pointer-sweep's line reports its own over.
PERF_POINTER_CONTROL_CPU_PERCENT=""
# Where perf's exit rests the pointer (restore_perf_pointer), as "<x> <y>": set just before perf first moves it, so it
# is empty while perf has not.
PERF_POINTER_REST_POINT=""
# Whether a count of the moment's draws may be attached in the nested shell, for perf's exit to end
# (end_perf_moment_count): true from just before an attach is asked until a read has answered.
PERF_IS_MOMENT_ATTACHED=false
# The pointer state under way: where its pointer was put ("<x> <y>"), the parked point on the CPU plot
# (perf_parked_point, "<x> <y>"), the plot's rectangle ("<x> <y> <width> <height>"), its sweep's path ("<start x> <start
# y> <step px> <end x> <end y>": perf_sweep_path, or perf_control_sweep_path for the control) and direction, the steps
# its pointer made and the slots of the plot it crossed, and the draws of the moment under it at the pointer
# (PERF_MOMENT_NOT_COUNTED_WORD off the cockpit).
PERF_STATE_POINTER_POINT=""
PERF_STATE_PARKED_POINT=""
PERF_STATE_PLOT_RECT=""
PERF_STATE_SWEEP_PATH=""
PERF_STATE_SWEEP_DIRECTION=""
PERF_STATE_STEPS_MADE=""
PERF_STATE_SLOTS_CROSSED=""
PERF_STATE_MOMENT_DRAWS=""

#######################################
# Print a message to stderr.
# Arguments:
#   $@ - message
#######################################
note() {
    printf 'resource-pulse-nested: %s\n' "$*" >&2
}

#######################################
# Print a message to stderr and exit 2: refused, or could not run.
# Arguments:
#   $@ - message
#######################################
die() {
    note "$*"
    exit "$EXIT_REFUSED"
}

#######################################
# A signal's exit for a subcommand whose EXIT trap puts the run back (perf,
# check cockpit): ignore TERM and INT first, then exit, so that no second
# signal can cut that put-back short, however soon after the first it comes
# (one landing before the EXIT trap's own first statement included: bash runs
# a pending trap before each command, and its `exit` would end the EXIT trap).
# Then, when given, a function says on stderr what the put-back waits for, so
# that a wait of minutes is not taken for a hang and ended with KILL.
# Arguments:
#   $1 - exit status
#   $2 - optional: the function that says so (it runs with both ignored)
#######################################
exit_with_signals_ignored() {
    trap '' TERM INT
    [[ -n "${2:-}" ]] && "$2"
    exit "$1"
}

#######################################
# Hold TERM and INT from a background job's fork until its pid is recorded
# where the caller's exit finds it (take_held_signal ends the hold). Bash runs
# a pending trap before the next command, so one arriving between the `&` and
# the recording would run the caller's exit with nothing recorded to end, and
# leave the job running. Held, not ignored: an ignored signal would be lost,
# and a background job keeps a signal its parent ignores, which it then could
# never trap. The handlers in place are put aside, the first signal's name kept.
# A job forked meanwhile holds this handler too until it has reset its own, so
# a signal to the whole process group just then may not end it: this shell
# holds that signal too, and takes it once the hold ends. Where the handlers
# put back are an exit's (perf, check cockpit), that exit ends the job by what
# was recorded; where they are the default actions (`window`), the shell dies
# with the job recorded, for stop to end.
# One hold at a time: its state is global, so a second before
# take_held_signal would lose the handlers the first put aside.
#######################################
hold_term_and_int() {
    HELD_SIGNAL_SAVED_TERM_TRAP="$(trap -p TERM)"
    HELD_SIGNAL_SAVED_INT_TRAP="$(trap -p INT)"
    HELD_SIGNAL_NAME=""
    trap '[[ -n "$HELD_SIGNAL_NAME" ]] || HELD_SIGNAL_NAME=TERM' TERM
    trap '[[ -n "$HELD_SIGNAL_NAME" ]] || HELD_SIGNAL_NAME=INT' INT
}

#######################################
# End the hold of hold_term_and_int: put back the handlers it put aside (none:
# the default actions), then send this shell the first signal held, if one
# was, which those handlers take as if it had arrived just now. Each signal
# goes from the hold straight to its own handler, never through the default
# action, and the held one is read once both are back: a signal arriving
# meanwhile is either held or taken by its handler, never lost.
#######################################
take_held_signal() {
    local held_signal_name
    restore_held_signal_trap TERM "$HELD_SIGNAL_SAVED_TERM_TRAP"
    restore_held_signal_trap INT "$HELD_SIGNAL_SAVED_INT_TRAP"
    held_signal_name="$HELD_SIGNAL_NAME"
    HELD_SIGNAL_NAME=""
    HELD_SIGNAL_SAVED_TERM_TRAP=""
    HELD_SIGNAL_SAVED_INT_TRAP=""
    [[ -z "$held_signal_name" ]] || kill -s "$held_signal_name" "$BASHPID"
}

#######################################
# Put back one signal's handler as hold_term_and_int saved it, in one trap
# command: the default action when it saved none.
# Arguments:
#   $1 - signal name
#   $2 - its saved handler, as `trap -p` printed it (empty: the default)
#######################################
restore_held_signal_trap() {
    if [[ -z "$2" ]]; then
        trap - "$1"
    else
        eval "$2"
    fi
}

#######################################
# Print the usage block.
#######################################
print_usage() {
    cat <<'USAGE'
usage: scripts/resource-pulse-nested.sh start [--gc-log] [--replay] [--monitor-size <width>x<height>]
           [--monitor-scale <scale>] [--no-cockpit] [--checks <fixture|gate>]
       scripts/resource-pulse-nested.sh eval <javascript>|-
       scripts/resource-pulse-nested.sh screenshot <name.png> [x y width height]
       scripts/resource-pulse-nested.sh scenario <idle|light|busy|strained>
       scripts/resource-pulse-nested.sh checks <state>
       scripts/resource-pulse-nested.sh perf [--pointer]
       scripts/resource-pulse-nested.sh window <title>
       scripts/resource-pulse-nested.sh pointer <x> <y> [click]
       scripts/resource-pulse-nested.sh check cockpit [--no-budgets]
       scripts/resource-pulse-nested.sh stop
USAGE
}

#######################################
# Print a usage error and the usage to stderr, then exit 2.
# Arguments:
#   $1 - what was wrong
#######################################
usage_error() {
    note "$1"
    print_usage >&2
    exit "$EXIT_REFUSED"
}

#######################################
# Fill REQUESTED_START_RUN_VALUE_NAMES, REQUESTED_START_MONITOR_SIZE,
# REQUESTED_START_MONITOR_SCALE and REQUESTED_START_CHECKS_MODE from start's
# options: --gc-log, --replay, --no-cockpit, --monitor-size <width>x<height>,
# --monitor-scale <scale> and --checks <fixture|gate>, in any order, each at
# most once. The word after --monitor-size, --monitor-scale or --checks is its
# value, whatever it is. Anything else, a size or scale that is not one, a
# checks mode that is neither, --checks with --no-cockpit, and --checks gate
# with --replay, is a usage error (exit 2), before anything is looked at or
# made.
# Arguments:
#   $@ - the arguments after `start`
#######################################
parse_start_options() {
    local -a start_options=("$@")
    local option_index=0 start_option
    local start_options_taken="$GC_LOG_OPTION, $REPLAY_OPTION, $NO_COCKPIT_OPTION, $MONITOR_SIZE_OPTION"
    start_options_taken+=" $MONITOR_SIZE_SYNTAX, $MONITOR_SCALE_OPTION $MONITOR_SCALE_SYNTAX"
    start_options_taken+=" and $CHECKS_OPTION $CHECKS_MODE_SYNTAX"
    REQUESTED_START_RUN_VALUE_NAMES=()
    REQUESTED_START_MONITOR_SIZE=""
    REQUESTED_START_MONITOR_SCALE=""
    REQUESTED_START_CHECKS_MODE=""
    while (( option_index < ${#start_options[@]} )); do
        start_option="${start_options[option_index]}"
        case "$start_option" in
            "$GC_LOG_OPTION") add_requested_start_run_value "$GC_LOG_RUN_VALUE_NAME" "$start_option" ;;
            "$REPLAY_OPTION") add_requested_start_run_value "$REPLAY_RUN_VALUE_NAME" "$start_option" ;;
            "$NO_COCKPIT_OPTION") add_requested_start_run_value "$NO_COCKPIT_RUN_VALUE_NAME" "$start_option" ;;
            "$MONITOR_SIZE_OPTION")
                [[ -z "$REQUESTED_START_MONITOR_SIZE" ]] || usage_error "start takes $MONITOR_SIZE_OPTION at most once"
                (( option_index + 1 < ${#start_options[@]} )) \
                    || usage_error "$MONITOR_SIZE_OPTION takes $MONITOR_SIZE_SYNTAX, got nothing"
                option_index=$((option_index + 1))
                require_monitor_size_option_value "${start_options[option_index]}"
                REQUESTED_START_MONITOR_SIZE="${start_options[option_index]}" ;;
            "$MONITOR_SCALE_OPTION")
                [[ -z "$REQUESTED_START_MONITOR_SCALE" ]] \
                    || usage_error "start takes $MONITOR_SCALE_OPTION at most once"
                (( option_index + 1 < ${#start_options[@]} )) \
                    || usage_error "$MONITOR_SCALE_OPTION takes $MONITOR_SCALE_SYNTAX, got nothing"
                option_index=$((option_index + 1))
                require_monitor_scale_option_value "${start_options[option_index]}"
                REQUESTED_START_MONITOR_SCALE="${start_options[option_index]}" ;;
            "$CHECKS_OPTION")
                [[ -z "$REQUESTED_START_CHECKS_MODE" ]] || usage_error "start takes $CHECKS_OPTION at most once"
                (( option_index + 1 < ${#start_options[@]} )) \
                    || usage_error "$CHECKS_OPTION takes $CHECKS_MODE_SYNTAX, got nothing"
                option_index=$((option_index + 1))
                is_checks_mode "${start_options[option_index]}" \
                    || usage_error "$CHECKS_OPTION takes $CHECKS_MODE_SYNTAX, got: '${start_options[option_index]}'"
                REQUESTED_START_CHECKS_MODE="${start_options[option_index]}" ;;
            *) usage_error "start takes only $start_options_taken, got: '$start_option'" ;;
        esac
        option_index=$((option_index + 1))
    done
    require_start_checks_combination
}

#######################################
# Succeed when a word is one of --checks's modes (CHECKS_FIXTURE_MODE,
# CHECKS_GATE_MODE).
# Arguments:
#   $1 - word
#######################################
is_checks_mode() {
    [[ "$1" == "$CHECKS_FIXTURE_MODE" || "$1" == "$CHECKS_GATE_MODE" ]]
}

#######################################
# A usage error (exit 2) when start's parsed options ask for --checks with
# --no-cockpit (no cockpit draws no tile), or for --checks gate with --replay
# (the replay service reads no gate: its checks come from the run's fixture).
#######################################
require_start_checks_combination() {
    [[ -n "$REQUESTED_START_CHECKS_MODE" ]] || return 0
    local requested_name
    for requested_name in "${REQUESTED_START_RUN_VALUE_NAMES[@]}"; do
        [[ "$requested_name" == "$NO_COCKPIT_RUN_VALUE_NAME" ]] \
            && usage_error "start takes $CHECKS_OPTION only with a cockpit, not with $NO_COCKPIT_OPTION"
        if [[ "$requested_name" == "$REPLAY_RUN_VALUE_NAME" && "$REQUESTED_START_CHECKS_MODE" == "$CHECKS_GATE_MODE" ]]
        then
            usage_error "start takes $CHECKS_OPTION $CHECKS_GATE_MODE only without $REPLAY_OPTION, whose service" \
                "reads no gate: use $CHECKS_OPTION $CHECKS_FIXTURE_MODE"
        fi
    done
    return 0
}

#######################################
# Succeed when a text is a monitor size the nested shell is started at:
# <width>x<height> in whole pixels (MONITOR_SIZE_PATTERN), the width from
# MIN_MONITOR_WIDTH_PX to MAX_MONITOR_WIDTH_PX and the height from
# MIN_MONITOR_HEIGHT_PX to MAX_MONITOR_HEIGHT_PX.
# Arguments:
#   $1 - the text
#######################################
is_monitor_size() {
    [[ "$1" =~ $MONITOR_SIZE_PATTERN ]] || return 1
    local width_px="${BASH_REMATCH[1]}" height_px="${BASH_REMATCH[2]}"
    (( width_px >= MIN_MONITOR_WIDTH_PX && width_px <= MAX_MONITOR_WIDTH_PX \
        && height_px >= MIN_MONITOR_HEIGHT_PX && height_px <= MAX_MONITOR_HEIGHT_PX ))
}

#######################################
# A usage error (exit 2) unless --monitor-size's value is a monitor size,
# naming which of its two rules the value breaks.
# Arguments:
#   $1 - the value given
#######################################
require_monitor_size_option_value() {
    local size_value="$1"
    local least_size="${MIN_MONITOR_WIDTH_PX}x${MIN_MONITOR_HEIGHT_PX}"
    local most_size="${MAX_MONITOR_WIDTH_PX}x${MAX_MONITOR_HEIGHT_PX}"
    [[ "$size_value" =~ $MONITOR_SIZE_PATTERN ]] \
        || usage_error "$MONITOR_SIZE_OPTION takes $MONITOR_SIZE_SYNTAX in whole pixels, got: '$size_value'"
    is_monitor_size "$size_value" \
        || usage_error "$MONITOR_SIZE_OPTION takes a size from $least_size to $most_size, got: '$size_value'"
}

#######################################
# Succeed when a text is a monitor scale the nested shell can be asked for: a
# decimal (MONITOR_SCALE_PATTERN) from 1 to MAX_MONITOR_SCALE.
# Arguments:
#   $1 - the text
#######################################
is_monitor_scale() {
    [[ "$1" =~ $MONITOR_SCALE_PATTERN ]] || return 1
    awk -v scale="$1" -v most_scale="$MAX_MONITOR_SCALE" 'BEGIN { exit !(scale + 0 <= most_scale) }'
}

#######################################
# A usage error (exit 2) unless --monitor-scale's value is a monitor scale
# (is_monitor_scale).
# Arguments:
#   $1 - the value given
#######################################
require_monitor_scale_option_value() {
    local scale_value="$1" scale_rule
    scale_rule="$MONITOR_SCALE_OPTION takes a decimal from 1 to $MAX_MONITOR_SCALE with at most 7 decimal places"
    is_monitor_scale "$scale_value" || usage_error "$scale_rule, got: '$scale_value'"
}

#######################################
# Add one run value to REQUESTED_START_RUN_VALUE_NAMES; a usage error (exit 2)
# when its option was already given.
# Arguments:
#   $1 - run value name
#   $2 - the option that asks for it
#######################################
add_requested_start_run_value() {
    local run_value_name="$1" start_option="$2" requested_name
    for requested_name in "${REQUESTED_START_RUN_VALUE_NAMES[@]}"; do
        [[ "$requested_name" == "$run_value_name" ]] && usage_error "start takes $start_option at most once"
    done
    REQUESTED_START_RUN_VALUE_NAMES+=("$run_value_name")
}

#######################################
# Record each run value start's options asked for as name=1 in the run's
# state/run.values, then the monitor size as monitor-size=<size>, the scale
# as monitor-scale=<scale> and the checks mode as checks=<mode> when each was
# asked for, where the in-bus stage, `scenario` and `checks` read them: an
# option crosses the `env -i` launch only through the run directory, so the
# isolated environment never grows for it.
# Arguments:
#   $1 - run directory
#######################################
record_requested_start_options() {
    local run_value_name
    for run_value_name in "${REQUESTED_START_RUN_VALUE_NAMES[@]}"; do
        record_run_value "$1" "$run_value_name" "$REQUESTED_RUN_VALUE" || return 1
    done
    if [[ -n "$REQUESTED_START_MONITOR_SIZE" ]]; then
        record_run_value "$1" "$MONITOR_SIZE_RUN_VALUE_NAME" "$REQUESTED_START_MONITOR_SIZE" || return 1
    fi
    if [[ -n "$REQUESTED_START_MONITOR_SCALE" ]]; then
        record_run_value "$1" "$MONITOR_SCALE_RUN_VALUE_NAME" "$REQUESTED_START_MONITOR_SCALE" || return 1
    fi
    [[ -z "$REQUESTED_START_CHECKS_MODE" ]] \
        || record_run_value "$1" "$CHECKS_RUN_VALUE_NAME" "$REQUESTED_START_CHECKS_MODE"
}

#######################################
# Print the run's monitor size: the one recorded as monitor-size=, or
# DEFAULT_NESTED_MONITOR_SIZE when none is. Fail, printing nothing, when the
# recorded text is not a size (is_monitor_size): state/run.values can be
# written by hand, or by an older start.
# Arguments:
#   $1 - run directory
#######################################
run_monitor_size() {
    local recorded_size
    recorded_size="$(recorded_run_value "$1" "$MONITOR_SIZE_RUN_VALUE_NAME")"
    [[ -n "$recorded_size" ]] || { printf '%s' "$DEFAULT_NESTED_MONITOR_SIZE"; return 0; }
    is_monitor_size "$recorded_size" || return 1
    printf '%s' "$recorded_size"
}

#######################################
# Print the run's monitor scale: the one recorded as monitor-scale=, or
# DEFAULT_NESTED_MONITOR_SCALE when none is. Fail, printing nothing, when the
# recorded text is not a scale (is_monitor_scale).
# Arguments:
#   $1 - run directory
#######################################
run_monitor_scale() {
    local recorded_scale
    recorded_scale="$(recorded_run_value "$1" "$MONITOR_SCALE_RUN_VALUE_NAME")"
    [[ -n "$recorded_scale" ]] || { printf '%s' "$DEFAULT_NESTED_MONITOR_SCALE"; return 0; }
    is_monitor_scale "$recorded_scale" || return 1
    printf '%s' "$recorded_scale"
}

#######################################
# Print a Mutter monitor config (monitors.xml, version 2) that puts the nested
# shell's one virtual monitor at a size and scale, as its one logical monitor,
# primary, at the origin. Pure. Fail, printing nothing, unless the size is a
# monitor size and the scale a monitor scale: both are written into the XML.
# Arguments:
#   $1 - monitor size, <width>x<height>
#   $2 - monitor scale
#######################################
monitors_config_xml() {
    local monitor_size="$1" monitor_scale="$2"
    is_monitor_size "$monitor_size" && is_monitor_scale "$monitor_scale" || return 1
    cat <<MONITORS_XML
<monitors version="2">
  <configuration>
    <layoutmode>logical</layoutmode>
    <logicalmonitor>
      <x>0</x>
      <y>0</y>
      <scale>$monitor_scale</scale>
      <primary>yes</primary>
      <monitor>
        <monitorspec>
          <connector>$VIRTUAL_MONITOR_CONNECTOR</connector>
          <vendor>$VIRTUAL_MONITOR_VENDOR</vendor>
          <product>$VIRTUAL_MONITOR_PRODUCT</product>
          <serial>$VIRTUAL_MONITOR_SERIAL</serial>
        </monitorspec>
        <mode>
          <width>${monitor_size%x*}</width>
          <height>${monitor_size#*x}</height>
          <rate>$VIRTUAL_MONITOR_REFRESH_RATE</rate>
        </mode>
      </monitor>
    </logicalmonitor>
  </configuration>
</monitors>
MONITORS_XML
}

#######################################
# Print where check cockpit rests the pointer, as "<x> <y>" in stage pixels:
# POINTER_REST_INSET_X_PX in from the left edge, at half the stage's height
# (the run's monitor height over its scale, rounded down). Fail, printing
# nothing, when run_monitor_size or run_monitor_scale does.
# Arguments:
#   $1 - run directory
#######################################
pointer_rest_point() {
    local monitor_size monitor_scale rest_y
    monitor_size="$(run_monitor_size "$1")" || return 1
    monitor_scale="$(run_monitor_scale "$1")" || return 1
    rest_y="$(awk -v height_px="${monitor_size#*x}" -v scale="$monitor_scale" \
        'BEGIN { printf "%d", height_px / scale / 2 }')" || return 1
    printf '%s %s' "$POINTER_REST_INSET_X_PX" "$rest_y"
}

#######################################
# Succeed when the run recorded a run value as requested (name=1).
# Arguments:
#   $1 - run directory
#   $2 - run value name (gc-log, replay)
#######################################
is_requested_in_run() {
    [[ "$(recorded_run_value "$1" "$2")" == "$REQUESTED_RUN_VALUE" ]]
}

#######################################
# Exit 2 unless every named command exists.
# Arguments:
#   $@ - command names
#######################################
require_tools() {
    local tool_name
    for tool_name in "$@"; do
        command -v "$tool_name" >/dev/null || die "$tool_name is required"
    done
}

#######################################
# Print the directory run directories are made in.
#######################################
nested_base_dir() {
    printf '%s' "${RESOURCE_PULSE_NESTED_BASE:-${XDG_RUNTIME_DIR:-${TMPDIR:-/tmp}}}"
}

#######################################
# Succeed when a directory is this user's and nobody else can enter or list it.
# Arguments:
#   $1 - directory
#######################################
is_private_directory() {
    [[ -d "$1" && -O "$1" && "$(stat -c %a "$1")" =~ $PRIVATE_MODE_PATTERN ]]
}

#######################################
# Read a process's stat line into STAT_FIELDS_AFTER_COMM; fail when the
# process is gone, unreadable, or a zombie. comm may hold spaces and ") ", so
# the fields are counted after the LAST ") ". Reads only <pid>/stat: never an
# argument list or an environment.
# Arguments:
#   $1 - proc root (/proc, or a fixture)
#   $2 - pid
#######################################
read_stat_fields() {
    local stat_line
    STAT_FIELDS_AFTER_COMM=()
    read -r stat_line 2>/dev/null <"$1/$2/stat" || return 1
    read -r -a STAT_FIELDS_AFTER_COMM <<<"${stat_line##*) }"
    [[ "$DEAD_PROCESS_STATES" != *"${STAT_FIELDS_AFTER_COMM[$STAT_STATE_INDEX_AFTER_COMM]:-Z}"* ]] || return 1
    [[ "${STAT_FIELDS_AFTER_COMM[$STAT_SESSION_INDEX_AFTER_COMM]:-}" =~ $WHOLE_NUMBER_PATTERN ]]
}

#######################################
# Print the session id of a running process; fail when it is not running.
# Arguments:
#   $1 - proc root
#   $2 - pid
#######################################
session_id_of_process() {
    read_stat_fields "$1" "$2" || return 1
    printf '%s' "${STAT_FIELDS_AFTER_COMM[$STAT_SESSION_INDEX_AFTER_COMM]}"
}

#######################################
# Print a running process's start time (stat field 22); fail when it is not
# running.
# Arguments:
#   $1 - proc root
#   $2 - pid
#######################################
starttime_of_process() {
    read_stat_fields "$1" "$2" || return 1
    [[ "${STAT_FIELDS_AFTER_COMM[$STAT_STARTTIME_INDEX_AFTER_COMM]:-}" =~ $WHOLE_NUMBER_PATTERN ]] || return 1
    printf '%s' "${STAT_FIELDS_AFTER_COMM[$STAT_STARTTIME_INDEX_AFTER_COMM]}"
}

#######################################
# Fill SESSION_PIDS with every running pid under a proc root whose session is
# the given one. It runs in the calling shell and never in a subshell: a
# subshell of a process inside that session is itself a member, so a sweep
# run from inside the session would always find itself left over.
# Arguments:
#   $1 - proc root
#   $2 - session id
#######################################
collect_session_pids() {
    local proc_root="$1" session_id="$2" process_dir pid
    SESSION_PIDS=()
    for process_dir in "$proc_root"/[0-9]*; do
        pid="${process_dir##*/}"
        read_stat_fields "$proc_root" "$pid" || continue
        if [[ "${STAT_FIELDS_AFTER_COMM[$STAT_SESSION_INDEX_AFTER_COMM]}" == "$session_id" ]]; then
            SESSION_PIDS+=("$pid")
        fi
    done
    return 0
}

#######################################
# Print, one per line, every running pid under a proc root whose session is
# the given one (for a caller outside that session, and the hermetic rows).
# Arguments:
#   $1 - proc root
#   $2 - session id
#######################################
pids_in_session() {
    collect_session_pids "$1" "$2"
    if (( ${#SESSION_PIDS[@]} > 0 )); then
        printf '%s\n' "${SESSION_PIDS[@]}"
    fi
}

#######################################
# Succeed when no process is left in a session.
# Arguments:
#   $1 - session id
#######################################
is_session_empty() {
    collect_session_pids /proc "$1"
    (( ${#SESSION_PIDS[@]} == 0 ))
}

#######################################
# Append name=value to the run's record of what it started; fails when it
# cannot be written.
# Arguments:
#   $1 - run directory
#   $2 - name
#   $3 - value
#######################################
record_run_value() {
    printf '%s=%s\n' "$2" "$3" >>"$1/state/run.values"
}

#######################################
# Record one of the run's processes by pid and start time (<name> and
# <name>-starttime), so a later check can tell it from a process that reused
# its pid.
# Arguments:
#   $1 - run directory
#   $2 - name (launcher, supervisor, service, cockpit, gnome-shell)
#   $3 - pid
#######################################
record_running_process() {
    local run_dir="$1" process_name="$2" pid="$3" starttime
    starttime="$(starttime_of_process /proc "$pid")" || starttime=""
    record_run_value "$run_dir" "$process_name" "$pid"
    record_run_value "$run_dir" "$process_name-starttime" "$starttime"
}

#######################################
# Print the last value recorded under a name, or nothing.
# Arguments:
#   $1 - run directory
#   $2 - name
#######################################
recorded_run_value() {
    local values_path="$1/state/run.values" values_line recorded_value=""
    [[ -r "$values_path" ]] || return 0
    while IFS= read -r values_line; do
        [[ "$values_line" == "$2="* ]] && recorded_value="${values_line#"$2="}"
    done <"$values_path"
    printf '%s' "$recorded_value"
}

#######################################
# Print the last value recorded under a name, or nothing when none was; fail
# when the run's state/run.values cannot be read, so that a state it could not
# read is never taken for one where nothing was recorded (check cockpit's pass
# number, log offset and limiter times).
# Arguments:
#   $1 - run directory
#   $2 - name
#######################################
read_recorded_run_value() {
    local values_text values_line recorded_value=""
    # cat, not $(<…): bash reads a directory there as empty, with status 0.
    values_text="$(cat -- "$1/state/run.values" 2>/dev/null)" || return 1
    while IFS= read -r values_line; do
        [[ "$values_line" == "$2="* ]] && recorded_value="${values_line#"$2="}"
    done <<<"$values_text"
    printf '%s' "$recorded_value"
}

#######################################
# Record why a run refused to go on, where `start` reads it, then exit 2.
# Arguments:
#   $1 - run directory
#   $2 - reason
#######################################
refuse_run() {
    printf '%s\n' "$2" >>"$1/state/refused"
    die "refusing: $2"
}

#######################################
# Print a run directory's suffix (the part after "rpn."); fail unless the
# directory is a run directory of this script: ours, private, and marked with
# the same suffix as its name.
# Arguments:
#   $1 - run directory
#######################################
verified_run_suffix() {
    local run_dir="$1" run_suffix marker_suffix
    [[ "$run_dir" =~ $RUN_DIR_SAFE_PATH_PATTERN && -d "$run_dir" && -O "$run_dir" ]] || return 1
    [[ "$(stat -c %a "$run_dir")" == "$RUN_DIR_MODE" ]] || return 1
    [[ -f "$run_dir/$RUN_DIR_MARKER_FILE" && -O "$run_dir/$RUN_DIR_MARKER_FILE" ]] || return 1
    run_suffix="${run_dir##*/"$RUN_DIR_PREFIX"}"
    read -r marker_suffix <"$run_dir/$RUN_DIR_MARKER_FILE" || return 1
    [[ "$run_suffix" =~ $RUN_SUFFIX_PATTERN && "$run_suffix" == "$marker_suffix" ]] || return 1
    printf '%s' "$run_suffix"
}

#######################################
# Print the address of a run's fake system bus (its path socket).
# Arguments:
#   $1 - run directory
#######################################
fake_system_bus_address() {
    printf 'unix:path=%s/%s' "$1" "$SYSTEM_BUS_SOCKET_RELATIVE_PATH"
}

#######################################
# Fill ISOLATED_ENV_COMMAND with `env -i` and the allowlist: a command run
# through it inherits nothing from the caller.
# Arguments:
#   $1 - run directory
#######################################
build_isolated_env_command() {
    local -a assignments
    mapfile -t assignments < <(nested_environment_assignments "$1")
    (( ${#assignments[@]} > 0 )) || return 1
    ISOLATED_ENV_COMMAND=(env -i "${assignments[@]}")
}

#######################################
# Print, one NAME=value per line, the whole environment of every nested
# process. Nothing is passed through from the caller: no token, no live
# display, no live bus.
# Arguments:
#   $1 - run directory
#######################################
nested_environment_assignments() {
    local run_dir="$1" user_name
    user_name="$(id -un)" || return 1
    printf '%s\n' \
        "HOME=$run_dir/home" \
        "USER=$user_name" \
        "LOGNAME=$user_name" \
        "SHELL=$NESTED_LOGIN_SHELL" \
        "PATH=$NESTED_PATH" \
        "LANG=$NESTED_LOCALE" \
        "LC_ALL=$NESTED_LOCALE" \
        "TMPDIR=$run_dir/tmp" \
        "XDG_CONFIG_HOME=$run_dir/config" \
        "XDG_DATA_HOME=$run_dir/data" \
        "XDG_CACHE_HOME=$run_dir/cache" \
        "XDG_RUNTIME_DIR=$run_dir/run" \
        "XDG_DATA_DIRS=$run_dir/sysdata:$SYSTEM_XDG_DATA_DIRS" \
        "XDG_CONFIG_DIRS=$SYSTEM_XDG_CONFIG_DIRS" \
        "XDG_CURRENT_DESKTOP=$NESTED_CURRENT_DESKTOP" \
        "XDG_SESSION_TYPE=wayland" \
        "DBUS_SYSTEM_BUS_ADDRESS=$(fake_system_bus_address "$run_dir")" \
        "GIO_USE_VFS=local" \
        "GIO_USE_VOLUME_MONITOR=unix" \
        "NO_AT_BRIDGE=1" \
        "GTK_A11Y=none" \
        "RESOURCE_PULSE_NESTED_DIR=$run_dir"
}

#######################################
# Run a command with only the nested environment (used by the hermetic rows;
# the launch itself uses ISOLATED_ENV_COMMAND directly, so env execs in place).
# Arguments:
#   $1 - run directory
#   $@ - command
#######################################
run_isolated() {
    build_isolated_env_command "$1" || return "$EXIT_REFUSED"
    shift
    "${ISOLATED_ENV_COMMAND[@]}" "$@"
}

#######################################
# Print a bus config template with the run directory and its session service
# dir filled in.
# Arguments:
#   $1 - template path
#   $2 - run directory
#######################################
render_bus_config() {
    local template_path="$1" run_dir="$2"
    [[ "$run_dir" =~ $RUN_DIR_SAFE_PATH_PATTERN ]] || return 1
    sed -e "s|@RUN_DIR@|$run_dir|g" -e "s|@SESSION_SERVICE_DIR@|$run_dir/bus/session-services|g" "$template_path"
}

#######################################
# Lay out a fresh run directory: the private homes and runtime dir, the bus
# configs, the one dconf service, the session mode, the app masks, the
# unsafe-mode helper, a copy of the checkout's extension, a copy of the replay
# service (which only --replay starts), a copy of systemd's stand-in (which
# only --no-cockpit starts), the cockpit's config template in the
# run's config home, and the cockpit's fixture (write_run_cockpit_fixture), its
# interval the run's lifetime.
# Arguments:
#   $1 - run directory (exists, empty, 0700)
#   $2 - run suffix
#   $3 - the run's lifetime, in seconds (DEFAULT_LIFETIME_SECONDS when not given)
#######################################
prepare_run_directory() {
    local run_dir="$1" run_suffix="$2" lifetime_seconds="${3:-$DEFAULT_LIFETIME_SECONDS}" replay_file_name now_usec
    local stand_in_file_name
    local cockpit_config_dir="config/${COCKPIT_CONFIG_RELATIVE_PATH%/*}"
    local -a subdirectories=(run config "$cockpit_config_dir" cache home tmp data/applications
        data/gnome-shell/extensions sysdata/gnome-shell/modes bus/session-services state log shots
        "$REPLAY_RELATIVE_DIR" "$SYSTEMD_STAND_IN_RELATIVE_DIR")
    # Every directory private to the user, intermediate ones included (the runtime dir must be 0700).
    (umask "$PRIVATE_UMASK" && mkdir -p "${subdirectories[@]/#/$run_dir/}") || return 1
    for replay_file_name in "${REPLAY_FILE_NAMES[@]}"; do
        cp -- "$NESTED_FILES_DIR/$replay_file_name" "$run_dir/$REPLAY_RELATIVE_DIR/" || return 1
    done
    for stand_in_file_name in "${SYSTEMD_STAND_IN_FILE_NAMES[@]}"; do
        cp -- "$NESTED_FILES_DIR/$stand_in_file_name" "$run_dir/$SYSTEMD_STAND_IN_RELATIVE_DIR/" || return 1
    done
    printf '%s\n' "$run_suffix" >"$run_dir/$RUN_DIR_MARKER_FILE" || return 1
    render_bus_config "$NESTED_FILES_DIR/session-bus.conf.in" "$run_dir" >"$run_dir/bus/session-bus.conf" || return 1
    render_bus_config "$NESTED_FILES_DIR/system-bus.conf.in" "$run_dir" >"$run_dir/bus/system-bus.conf" || return 1
    cp -- "$NESTED_FILES_DIR/session-services/$DCONF_SERVICE_FILE" "$run_dir/bus/session-services/" || return 1
    cp -- "$NESTED_FILES_DIR/$NESTED_SESSION_MODE.json" "$run_dir/sysdata/gnome-shell/modes/" || return 1
    cp -- "$NESTED_FILES_DIR"/applications/*.desktop "$run_dir/data/applications/" || return 1
    cp -R -- "$NESTED_FILES_DIR/$UNSAFE_MODE_HELPER_UUID" "$run_dir/data/gnome-shell/extensions/" || return 1
    cp -R -- "$EXTENSION_SOURCE_DIR" "$run_dir/data/gnome-shell/extensions/" || return 1
    cp -- "$COCKPIT_CONFIG_TEMPLATE" "$run_dir/config/$COCKPIT_CONFIG_RELATIVE_PATH" || return 1
    now_usec="$(current_time_usec)" || return 1
    write_run_cockpit_fixture "$run_dir" "$lifetime_seconds" "$now_usec"
}

#######################################
# Succeed only when a session bus config can activate dconf and nothing else:
# one service dir, the run's own, holding only the dconf service file, and no
# standard service dirs, included configs or activation helper.
# Arguments:
#   $1 - config path
#   $2 - the run's session service dir
#######################################
session_bus_config_permits_only_dconf() {
    local config_path="$1" services_dir="$2" config_line service_dir_count=0 service_file_names service_line
    local has_dconf_name=false has_dconf_executable=false
    [[ -r "$config_path" ]] || return 1
    while IFS= read -r config_line; do
        case "$config_line" in
            *'<standard_session_servicedirs'* | *'<standard_system_servicedirs'* | *'<include'* | *'<servicehelper'*)
                return 1 ;;
            *'<servicedir>'*)
                service_dir_count=$((service_dir_count + 1))
                [[ "$config_line" == *"<servicedir>$services_dir</servicedir>"* ]] || return 1 ;;
        esac
    done <"$config_path"
    (( service_dir_count == 1 )) || return 1
    service_file_names="$(shopt -s dotglob nullglob && cd "$services_dir" && printf '%s\n' *)" || return 1
    [[ "$service_file_names" == "$DCONF_SERVICE_FILE" ]] || return 1
    while IFS= read -r service_line; do
        case "$service_line" in
            "Name=$DCONF_SERVICE_NAME") has_dconf_name=true ;;
            "Exec=$DCONF_SERVICE_EXECUTABLE") has_dconf_executable=true ;;
            Name=* | Exec=* | SystemdService=*) return 1 ;;
        esac
    done <"$services_dir/$DCONF_SERVICE_FILE"
    [[ "$has_dconf_name" == true && "$has_dconf_executable" == true ]]
}

#######################################
# Succeed only when a bus config can activate nothing at all: no service dir of
# any kind, no included config, no activation helper.
# Arguments:
#   $1 - config path
#######################################
system_bus_config_activates_nothing() {
    local config_path="$1" config_line
    [[ -r "$config_path" ]] || return 1
    while IFS= read -r config_line; do
        case "$config_line" in
            *'<servicedir'* | *'_servicedirs'* | *'<include'* | *'<servicehelper'*) return 1 ;;
        esac
    done <"$config_path"
    return 0
}

#######################################
# Succeed only inside a nested run's own environment: the run directory named,
# every home and the runtime dir inside it, the fake system bus, no display.
# Arguments:
#   $1 - run directory
#######################################
is_isolated_environment() {
    local run_dir="$1" variable_name
    [[ "${RESOURCE_PULSE_NESTED_DIR:-}" == "$run_dir" ]] || { note "RESOURCE_PULSE_NESTED_DIR is not $run_dir"; return 1; }
    for variable_name in HOME TMPDIR XDG_CONFIG_HOME XDG_DATA_HOME XDG_CACHE_HOME XDG_RUNTIME_DIR; do
        if [[ "${!variable_name:-}" != "$run_dir/"* ]]; then
            note "$variable_name is outside the run directory: '${!variable_name:-}'"
            return 1
        fi
    done
    if [[ "${DBUS_SYSTEM_BUS_ADDRESS:-}" != "$(fake_system_bus_address "$run_dir")" ]]; then
        note "the system bus is not the fake one: '${DBUS_SYSTEM_BUS_ADDRESS:-}'"
        return 1
    fi
    [[ -z "${WAYLAND_DISPLAY:-}" && -z "${DISPLAY:-}" ]] || { note "a display is set"; return 1; }
}

#######################################
# Print the wall clock now in microseconds since the epoch, from bash's own
# EPOCHREALTIME (its decimal separator, whatever the locale's, dropped); fail
# unless that is sixteen digits.
#######################################
current_time_usec() {
    local time_usec="${EPOCHREALTIME//[!0-9]/}"
    [[ "$time_usec" =~ $TIME_USEC_PATTERN ]] || return 1
    printf '%s' "$time_usec"
}

#######################################
# Write the run's cockpit fixture, which the cockpit service serves in fixture
# mode, and whose sessions the sampler serves (--sessions-fixture): the
# checkout's nested-state.json with every source's stamp set to now and its
# interval to the run's lifetime (a source is stale only past three
# intervals, so none goes stale within the run), and no window candidates
# (`window` names its window there). A copy of it as written stays beside it,
# for the check's steps to restore; the checkout's file is never written. The
# fixture's path is recorded in state/run.values (cockpit-fixture=).
# Arguments:
#   $1 - run directory
#   $2 - the run's lifetime, in seconds
#   $3 - now, in microseconds since the epoch
#######################################
write_run_cockpit_fixture() {
    local run_dir="$1" lifetime_seconds="$2" now_usec="$3"
    local fixture_path="$run_dir/$COCKPIT_FIXTURE_RELATIVE_PATH"
    local start_copy_path="$run_dir/$COCKPIT_FIXTURE_START_RELATIVE_PATH"
    (umask "$PRIVATE_UMASK" && jq --argjson now_usec "$now_usec" --argjson interval_seconds "$lifetime_seconds" \
        "$COCKPIT_FIXTURE_FRESH_JQ" "$COCKPIT_FIXTURE_TEMPLATE" >"$start_copy_path") || return 1
    cp -- "$start_copy_path" "$fixture_path" || return 1
    record_run_value "$run_dir" "$COCKPIT_FIXTURE_RUN_VALUE_NAME" "$fixture_path"
}

#######################################
# Replace a file of the run with a command's output, in one rename, so a
# reader never finds it half written; a command that fails leaves it as it
# was, with no staging file left. The file is private to the user.
# Arguments:
#   $1 - the file's path
#   $@ - the command whose output it gets
#######################################
replace_run_file_with_output() {
    local file_path="$1" staging_path
    shift
    staging_path="$(mktemp "$file_path.XXXXXX")" || return 1
    if ! "$@" >"$staging_path" || ! mv -f -- "$staging_path" "$file_path"; then
        rm -f -- "$staging_path"
        return 1
    fi
}

#######################################
# Print the run's checks mode, as start recorded it (checks=<mode>), or
# nothing for a run started with no --checks. Fail, printing nothing, when the
# recorded text is not a mode (is_checks_mode).
# Arguments:
#   $1 - run directory
#######################################
run_checks_mode() {
    local recorded_mode
    recorded_mode="$(recorded_run_value "$1" "$CHECKS_RUN_VALUE_NAME")"
    [[ -z "$recorded_mode" ]] && return 0
    is_checks_mode "$recorded_mode" || return 1
    printf '%s' "$recorded_mode"
}

#######################################
# Succeed when a word names a state of the checks states file
# (CHECKS_STATES_PATH): a plain word (CHECKS_STATE_NAME_PATTERN) the file
# holds as a key.
# Arguments:
#   $1 - word
#######################################
is_checks_state_name() {
    [[ "$1" =~ $CHECKS_STATE_NAME_PATTERN ]] || return 1
    jq -e --arg state "$1" 'has($state)' "$CHECKS_STATES_PATH" >/dev/null 2>&1
}

#######################################
# Print the checks states file's state names, in its order, joined with
# spaces.
#######################################
checks_state_names() {
    jq -r 'keys_unsorted | join(" ")' "$CHECKS_STATES_PATH"
}

#######################################
# Print one state of the checks states file with its times stamped from a
# time (CHECKS_FIXTURE_STAMP_JQ): a checks object as lib/checksProtocol.js
# reads it, or null.
# Arguments:
#   $1 - state name
#   $2 - now, in microseconds since the epoch
#######################################
stamped_checks_state() {
    jq --arg state "$1" --argjson now_usec "$2" --arg ago_suffix "$SECONDS_AGO_KEY_SUFFIX" \
        --arg usec_suffix "$USEC_KEY_SUFFIX" --arg minute_key_stem "$CHECKS_MINUTE_START_KEY_STEM" \
        --argjson minute_usec "$MICROSECONDS_PER_MINUTE" "$CHECKS_FIXTURE_STAMP_JQ" "$CHECKS_STATES_PATH"
}

#######################################
# Write the run's checks fixture (CHECKS_FIXTURE_RELATIVE_PATH) from a state of
# the checks states file stamped from a time, in one rename, so neither the
# sampler nor the replay service ever reads it half written. Fails, leaving it
# as it was, for a name the file does not hold.
# Arguments:
#   $1 - run directory
#   $2 - state name
#   $3 - now, in microseconds since the epoch
#######################################
write_run_checks_fixture() {
    local run_dir="$1" state_name="$2" now_usec="$3"
    is_checks_state_name "$state_name" || return 1
    replace_run_file_with_output "$run_dir/$CHECKS_FIXTURE_RELATIVE_PATH" stamped_checks_state "$state_name" "$now_usec"
}

#######################################
# Lay the checks tile out in the run's cockpit fixture, both the copy start
# keeps and the one the services serve (CHECKS_CARD_LAYOUT_JQ: right after the
# sessions card, in its group). Called by start before either service starts,
# while the two copies are the same. Fails when the layout has no single such
# group.
# Arguments:
#   $1 - run directory
#######################################
add_checks_card_to_run_cockpit_fixture() {
    local run_dir="$1"
    local start_copy_path="$run_dir/$COCKPIT_FIXTURE_START_RELATIVE_PATH"
    replace_run_file_with_output "$start_copy_path" jq --arg group_id "$COCKPIT_AGENTS_GROUP_ID" \
        --arg after_id "$COCKPIT_SESSIONS_CARD_ID" --arg card_id "$COCKPIT_CHECKS_CARD_ID" "$CHECKS_CARD_LAYOUT_JQ" \
        "$start_copy_path" || return 1
    replace_run_file_with_output "$run_dir/$COCKPIT_FIXTURE_RELATIVE_PATH" cat -- "$start_copy_path"
}

#######################################
# Make checks-gate's two folders in the run, empty and private (0700): the
# runtime one and the state home's (CHECKS_GATE_RUNTIME_RELATIVE_DIR,
# CHECKS_GATE_STATE_RELATIVE_DIR), recorded in state/run.values, where a
# caller may copy a gate's files, or make a folder unreadable; and name them
# on stderr. The sampler finds them as checks-gate's own, from the run's
# environment.
# Arguments:
#   $1 - run directory
#######################################
make_run_checks_gate_dirs() {
    local run_dir="$1"
    local runtime_dir="$run_dir/$CHECKS_GATE_RUNTIME_RELATIVE_DIR" state_dir="$run_dir/$CHECKS_GATE_STATE_RELATIVE_DIR"
    (umask "$PRIVATE_UMASK" && mkdir -p -- "$runtime_dir" "$state_dir") || return 1
    chmod 700 -- "$runtime_dir" "$state_dir" || return 1
    record_run_value "$run_dir" "$CHECKS_GATE_RUNTIME_DIR_RUN_VALUE_NAME" "$runtime_dir" || return 1
    record_run_value "$run_dir" "$CHECKS_GATE_STATE_DIR_RUN_VALUE_NAME" "$state_dir" || return 1
    note "checks-gate's folders for the sampler to read, empty: $runtime_dir and $state_dir"
}

#######################################
# Prepare the run's checks tile for the checks mode start recorded (nothing
# for a run started with no --checks): the tile laid out in the cockpit
# fixture (add_checks_card_to_run_cockpit_fixture), then with fixture the
# run's checks fixture written from CHECKS_FIXTURE_START_STATE, stamped now,
# or with gate checks-gate's folders made (make_run_checks_gate_dirs). Called
# by start after it records the options, before any service starts.
# Arguments:
#   $1 - run directory
#######################################
prepare_run_checks() {
    local run_dir="$1" checks_mode now_usec
    checks_mode="$(run_checks_mode "$run_dir")" || return 1
    [[ -n "$checks_mode" ]] || return 0
    add_checks_card_to_run_cockpit_fixture "$run_dir" || return 1
    if [[ "$checks_mode" == "$CHECKS_FIXTURE_MODE" ]]; then
        now_usec="$(current_time_usec)" || return 1
        write_run_checks_fixture "$run_dir" "$CHECKS_FIXTURE_START_STATE" "$now_usec"
    else
        make_run_checks_gate_dirs "$run_dir"
    fi
}

#######################################
# Succeed when the run's checks are served from the run's checks fixture: the
# run started with --checks fixture, and the file is there.
# Arguments:
#   $1 - run directory
#######################################
is_checks_fixture_run() {
    [[ "$(run_checks_mode "$1")" == "$CHECKS_FIXTURE_MODE" && -f "$1/$CHECKS_FIXTURE_RELATIVE_PATH" ]]
}

#######################################
# Succeed when the run's cockpit service serves the run's own fixture: the
# fixture recorded is the run's, and it exists. In fixture mode the service
# never asks herdr (service/cockpit.js _startFixture builds no herdr client),
# and neither does the sampler given the same file (--sessions-fixture), whose
# FocusSession a session row's click goes to, so the click can move no pane.
# Arguments:
#   $1 - run directory
#######################################
is_cockpit_fixture_run() {
    local run_dir="$1"
    [[ "$(recorded_run_value "$run_dir" "$COCKPIT_FIXTURE_RUN_VALUE_NAME")" == "$run_dir/$COCKPIT_FIXTURE_RELATIVE_PATH" &&
        -f "$run_dir/$COCKPIT_FIXTURE_RELATIVE_PATH" ]]
}

#######################################
# Replace the run's cockpit fixture with a jq program's output, in one rename,
# so the cockpit service (which reads it again on change) and the sampler
# (which reads it again at its next tick) never read it half written. A
# program that fails leaves it as it was.
# Arguments:
#   $1 - run directory
#   $2 - jq program
#   $@ - jq's own arguments (--argjson name value ...)
#######################################
replace_run_cockpit_fixture() {
    local run_dir="$1" jq_program="$2" fixture_path staging_path
    shift 2
    fixture_path="$run_dir/$COCKPIT_FIXTURE_RELATIVE_PATH"
    staging_path="$(mktemp "$fixture_path.XXXXXX")" || return 1
    if ! jq "$@" "$jq_program" "$fixture_path" >"$staging_path" || ! mv -f -- "$staging_path" "$fixture_path"; then
        rm -f -- "$staging_path"
        return 1
    fi
}

#######################################
# Put the run's cockpit fixture back as start wrote it, in one rename.
# Arguments:
#   $1 - run directory
#######################################
restore_run_cockpit_fixture() {
    local run_dir="$1" staging_path
    staging_path="$(mktemp "$run_dir/$COCKPIT_FIXTURE_RELATIVE_PATH.XXXXXX")" || return 1
    if ! cp -- "$run_dir/$COCKPIT_FIXTURE_START_RELATIVE_PATH" "$staging_path" ||
        ! mv -f -- "$staging_path" "$run_dir/$COCKPIT_FIXTURE_RELATIVE_PATH"; then
        rm -f -- "$staging_path"
        return 1
    fi
}

#######################################
# Succeed when an address is exactly a bus socket of this run (as dbus-daemon
# prints it, with or without its guid).
# Arguments:
#   $1 - address
#   $2 - run directory
#   $3 - the socket's path relative to the run directory
#######################################
is_run_bus_address() {
    local run_bus_address="unix:path=$2/$3"
    [[ "$1" == "$run_bus_address" || "$1" =~ ^"$run_bus_address"$DBUS_GUID_SUFFIX_PATTERN$ ]]
}

#######################################
# Succeed when an address is exactly this run's private session bus.
# Arguments:
#   $1 - address
#   $2 - run directory
#######################################
is_private_session_bus_address() {
    is_run_bus_address "$1" "$2" "$SESSION_BUS_SOCKET_RELATIVE_PATH"
}

#######################################
# Print the run's recorded session bus address; refuse (exit 2) unless it is
# this run's private bus, so nothing below can ever reach the live one.
# Arguments:
#   $1 - run directory
#######################################
verified_session_address() {
    local recorded_address=""
    [[ -r "$1/state/session.addr" ]] && read -r recorded_address <"$1/state/session.addr"
    is_private_session_bus_address "$recorded_address" "$1" \
        || die "refusing: '$recorded_address' is not this run's private session bus"
    printf '%s' "$recorded_address"
}

#######################################
# Succeed while a recorded process of the run is still the process recorded:
# its pid runs, with the start time recorded for it. A process recorded with
# no start time never counts.
# Arguments:
#   $1 - run directory
#   $2 - name (launcher, supervisor, service, gnome-shell)
#######################################
is_recorded_process_running() {
    local run_dir="$1" process_name="$2" pid recorded_starttime
    pid="$(recorded_run_value "$run_dir" "$process_name")"
    recorded_starttime="$(recorded_run_value "$run_dir" "$process_name-starttime")"
    [[ -n "$pid" && -n "$recorded_starttime" ]] || return 1
    [[ "$(starttime_of_process /proc "$pid")" == "$recorded_starttime" ]]
}

#######################################
# Succeed while the run's supervisor, or before it has recorded itself the
# launcher, is still running: either is alive for the whole run.
# Arguments:
#   $1 - run directory
#######################################
is_run_alive() {
    is_recorded_process_running "$1" supervisor || is_recorded_process_running "$1" launcher
}

#######################################
# Succeed only when the run is alive and its recorded gnome-shell is running,
# under that name, in the run's own session: the bus it recorded is then still
# the one that shell owns, not a socket left from an ended run.
# Arguments:
#   $1 - run directory
#######################################
is_nested_shell_live() {
    local run_dir="$1" session_id shell_pid shell_comm=""
    is_run_alive "$run_dir" || { note "the run's supervisor is not running"; return 1; }
    session_id="$(recorded_run_value "$run_dir" session)"
    shell_pid="$(recorded_run_value "$run_dir" gnome-shell)"
    if ! [[ "$session_id" =~ $POSITIVE_WHOLE_NUMBER_PATTERN && "$shell_pid" =~ $POSITIVE_WHOLE_NUMBER_PATTERN ]]; then
        note "the run has no recorded session or gnome-shell"
        return 1
    fi
    if ! is_recorded_process_running "$run_dir" gnome-shell; then
        note "the recorded gnome-shell ($shell_pid) is not running, or its pid now belongs to another process"
        return 1
    fi
    if [[ "$(session_id_of_process /proc "$shell_pid")" != "$session_id" ]]; then
        note "the recorded gnome-shell ($shell_pid) is not running in the run's session ($session_id)"
        return 1
    fi
    read -r shell_comm 2>/dev/null <"/proc/$shell_pid/comm"
    [[ "$shell_comm" == "$NESTED_SHELL_COMM" ]] || { note "process $shell_pid is '$shell_comm', not $NESTED_SHELL_COMM"; return 1; }
}

#######################################
# Print the run directory eval, screenshot, scenario, perf and stop act on:
# RESOURCE_PULSE_NESTED_DIR, else the one run under the base that is live: not
# stopped, not ended, and with its supervisor or launcher still running (a run
# whose lifetime ran out, or that crashed, is skipped). Exit 2 when there is
# none, or more than one.
#######################################
resolve_run_directory() {
    local base_dir marker_path run_dir
    local -a live_run_dirs=()
    if [[ -n "${RESOURCE_PULSE_NESTED_DIR:-}" ]]; then
        verified_run_suffix "$RESOURCE_PULSE_NESTED_DIR" >/dev/null \
            || die "RESOURCE_PULSE_NESTED_DIR is not a run directory of this script: $RESOURCE_PULSE_NESTED_DIR"
        printf '%s' "$RESOURCE_PULSE_NESTED_DIR"
        return 0
    fi
    base_dir="$(nested_base_dir)"
    for marker_path in "$base_dir/$RUN_DIR_PREFIX"*/"$RUN_DIR_MARKER_FILE"; do
        run_dir="${marker_path%/*}"
        [[ -e "$marker_path" && ! -e "$run_dir/$RUN_STOPPED_MARKER" && ! -e "$run_dir/$RUN_ENDED_MARKER" ]] || continue
        verified_run_suffix "$run_dir" >/dev/null && is_run_alive "$run_dir" && live_run_dirs+=("$run_dir")
    done
    case "${#live_run_dirs[@]}" in
        0) die "no live run under $base_dir: start one with: $0 start" ;;
        1) printf '%s' "${live_run_dirs[0]}" ;;
        *) die "several live runs; set RESOURCE_PULSE_NESTED_DIR to one of: ${live_run_dirs[*]}" ;;
    esac
}

#######################################
# Print a run's private bus address for eval and screenshot; exit 2 unless the
# directory is a run directory, the address is the run's own and the run is
# live.
# Arguments:
#   $1 - run directory (from resolve_run_directory)
#######################################
live_run_session_address() {
    local run_dir="$1" address
    verified_run_suffix "$run_dir" >/dev/null || die "not a run directory of this script: $run_dir"
    address="$(verified_session_address "$run_dir")" || exit "$EXIT_REFUSED"
    is_nested_shell_live "$run_dir" || die "refusing: the run in $run_dir is not live"
    printf '%s' "$address"
}

#######################################
# Run JavaScript in the nested shell over its private bus and print the JSON
# result. Returns 0 on success, 1 when the code threw, 2 when the call failed,
# or when the code is longer than one Eval carries (EVAL_CODE_MAX_BYTES), which
# is said in a note, with no call made.
# Arguments:
#   $1 - verified private bus address
#   $2 - JavaScript
#######################################
eval_in_nested_shell() {
    local address="$1" code="$2" reply has_succeeded result code_byte_count
    code_byte_count="$(LC_ALL=C; printf '%s' "${#code}")"
    if (( code_byte_count > EVAL_CODE_MAX_BYTES )); then
        note "the Eval's code is $code_byte_count bytes, over the $EVAL_CODE_MAX_BYTES one argument may be"
        return "$EXIT_REFUSED"
    fi
    reply="$(busctl --address="$address" --json=short --timeout="$EVAL_TIMEOUT_SECONDS" \
        call org.gnome.Shell /org/gnome/Shell org.gnome.Shell Eval s "$code" 2>&1)" \
        || { note "the Eval call failed: $reply"; return "$EXIT_REFUSED"; }
    has_succeeded="$(jq -r '.data[0]' <<<"$reply")" || return "$EXIT_REFUSED"
    result="$(jq -r '.data[1]' <<<"$reply")" || return "$EXIT_REFUSED"
    if [[ "$has_succeeded" != true ]]; then
        note "the nested shell reported: $result"
        return "$EXIT_REQUEST_FAILED"
    fi
    printf '%s\n' "$result"
}

#######################################
# Succeed when a session is still led by this run's launcher: its leader (the
# process whose pid is the session id) is the launcher the run recorded (same
# pid and start time), leads that session, and is `timeout`. A session id is a
# pid: once a run's processes are all gone, another session can take the same
# id, and that session must never be signalled as the run's.
# Arguments:
#   $1 - run directory
#   $2 - session id
#######################################
is_session_led_by_run_launcher() {
    local run_dir="$1" session_id="$2" leader_comm=""
    [[ "$(recorded_run_value "$run_dir" launcher)" == "$session_id" ]] || return 1
    is_recorded_process_running "$run_dir" launcher || return 1
    [[ "$(session_id_of_process /proc "$session_id")" == "$session_id" ]] || return 1
    read -r leader_comm 2>/dev/null <"/proc/$session_id/comm"
    [[ "$leader_comm" == "$LAUNCHER_COMM" ]]
}

#######################################
# Succeed when a pid is one of the given ones.
# Arguments:
#   $1 - pid
#   $@ - the pids to look in
#######################################
is_excluded_pid() {
    local candidate_pid="$1" excluded_pid
    shift
    for excluded_pid in "$@"; do
        [[ "$candidate_pid" == "$excluded_pid" ]] && return 0
    done
    return 1
}

#######################################
# Set REMAINING_SESSION_PID_COUNT to how many of the session's pids are not
# excluded, in the calling shell (see collect_session_pids).
# Arguments:
#   $1 - session id
#   $@ - pids to leave out
#######################################
count_remaining_session_pids() {
    local session_id="$1" session_pid
    shift
    REMAINING_SESSION_PID_COUNT=0
    collect_session_pids /proc "$session_id"
    for session_pid in "${SESSION_PIDS[@]}"; do
        is_excluded_pid "$session_pid" "$@" || REMAINING_SESSION_PID_COUNT=$((REMAINING_SESSION_PID_COUNT + 1))
    done
}

#######################################
# Send a signal to every process in a session but the excluded ones, then wait
# up to a grace period for them to go. Only pids read from /proc as members of
# that session are ever signalled, and the scan runs in the calling shell, so
# a caller inside the session sees it empty once only it is left.
# Arguments:
#   $1 - session id
#   $2 - signal name
#   $3 - grace seconds
#   $@ - pids to leave alone
#######################################
signal_session() {
    local session_id="$1" signal_name="$2" grace_seconds="$3" session_pid deadline
    shift 3
    local -a excluded_pids=("$@")
    collect_session_pids /proc "$session_id"
    for session_pid in "${SESSION_PIDS[@]}"; do
        is_excluded_pid "$session_pid" "${excluded_pids[@]}" && continue
        kill "-$signal_name" "$session_pid" 2>/dev/null
    done
    deadline=$((SECONDS + grace_seconds))
    while true; do
        count_remaining_session_pids "$session_id" "${excluded_pids[@]}"
        (( REMAINING_SESSION_PID_COUNT == 0 )) && return 0
        (( SECONDS < deadline )) || return 1
        sleep "$POLL_INTERVAL_SECONDS"
    done
}

#######################################
# The supervisor's exit: end the windows `window` opened, then every process
# left in its session (SIGTERM, then SIGKILL after a grace), whatever ended the
# run, and mark the run ended, so looking for a live run never finds it. No
# TERM or INT can cut it short: when a run's time is up, `timeout` sends TERM
# to the supervisor and then to its whole process group, so a second one can
# land during the sweep. On a signal's path and at the supervisor's own end
# they are ignored before the exit (exit_with_signals_ignored), and on any other
# (a refusal) here first. Only the supervisor itself sweeps, never a child just
# forked that still holds the EXIT trap (see end_perf_run).
# Arguments:
#   $1 - run directory
#   $2 - session id
#######################################
end_supervised_session() {
    trap '' TERM INT
    (( BASHPID == $$ )) || return 0
    local run_dir="$1" session_id="$2" ended_at
    end_recorded_windows "$run_dir"
    signal_session "$session_id" TERM "$SWEEP_GRACE_SECONDS" "$$" "$PPID" \
        || signal_session "$session_id" KILL "$SWEEP_GRACE_SECONDS" "$$" "$PPID" \
        || note "processes outlived SIGKILL in session $session_id"
    ended_at="$(date -Is)"
    record_run_value "$run_dir" supervisor-exited "$ended_at"
    : >"$run_dir/$RUN_ENDED_MARKER"
}

#######################################
# From here the supervisor has a session to sweep: install its exit
# (end_supervised_session, the EXIT trap), which every exit runs; a signal's
# exit ignores further ones first, so a second TERM from `timeout` as a run's
# time is up cannot cut the sweep short.
# Arguments:
#   $1 - run directory (checked by the caller to hold no quote or space)
#   $2 - session id
#######################################
install_supervisor_exit_traps() {
    # Both arguments are checked by the caller to hold no quote or space, so expanding them now is safe.
    # shellcheck disable=SC2064
    trap "end_supervised_session '$1' '$2'" EXIT
    trap 'exit_with_signals_ignored 143' TERM
    trap 'exit_with_signals_ignored 130' INT
}

#######################################
# Wait until a condition command succeeds, up to a number of seconds.
# Arguments:
#   $1 - seconds
#   $@ - condition command
#######################################
wait_until() {
    local deadline=$((SECONDS + $1))
    shift
    while (( SECONDS < deadline )); do
        "$@" && return 0
        sleep "$POLL_INTERVAL_SECONDS"
    done
    "$@"
}

#######################################
# Succeed once the fake system bus has printed this run's address.
# Arguments:
#   $1 - run directory
#######################################
has_fake_system_bus_address() {
    local printed_address=""
    [[ -s "$1/state/system.addr" ]] && read -r printed_address <"$1/state/system.addr"
    is_run_bus_address "$printed_address" "$1" "$SYSTEM_BUS_SOCKET_RELATIVE_PATH"
}

#######################################
# Succeed once fake-gdm owns its name on the fake system bus.
#######################################
does_fake_display_manager_own_its_name() {
    [[ "$(busctl --address="$DBUS_SYSTEM_BUS_ADDRESS" call org.freedesktop.DBus /org/freedesktop/DBus \
        org.freedesktop.DBus NameHasOwner s "$FAKE_DISPLAY_MANAGER_NAME" 2>/dev/null)" == 'b true' ]]
}

#######################################
# Stage 2, inside `setsid timeout` with the isolated environment: start the
# fake system bus, fake-gdm on it, then the private session bus with stage 3
# inside it, and wait. Its exit ends every process left in its session.
# Arguments:
#   $1 - run directory
#######################################
supervise_run() {
    local run_dir="$1" own_session_id shell_session_pid shell_session_status
    verified_run_suffix "$run_dir" >/dev/null || die "not a run directory of this script: $run_dir"
    is_isolated_environment "$run_dir" || refuse_run "$run_dir" "the supervisor is not isolated"
    [[ -z "${DBUS_SESSION_BUS_ADDRESS:-}" ]] || refuse_run "$run_dir" "the supervisor inherited a session bus"
    own_session_id="$(session_id_of_process /proc "$$")" || refuse_run "$run_dir" "cannot read the supervisor's session"
    [[ "$own_session_id" == "$PPID" ]] || refuse_run "$run_dir" "the supervisor is not in the session setsid made"
    record_running_process "$run_dir" supervisor "$$"
    record_run_value "$run_dir" session "$own_session_id"
    install_supervisor_exit_traps "$run_dir" "$own_session_id"

    dbus-daemon --config-file="$run_dir/bus/system-bus.conf" --nofork --print-address=1 \
        >"$run_dir/state/system.addr" 2>"$run_dir/log/system-bus.log" &
    record_run_value "$run_dir" fake-system-bus "$!"
    wait_until "$FAKE_SYSTEM_BUS_TIMEOUT_SECONDS" has_fake_system_bus_address "$run_dir" \
        || refuse_run "$run_dir" "the fake system bus did not start (log/system-bus.log)"

    gjs -m "$NESTED_FILES_DIR/fake-gdm.js" "$DBUS_SYSTEM_BUS_ADDRESS" >"$run_dir/log/fake-gdm.log" 2>&1 &
    record_run_value "$run_dir" fake-gdm "$!"
    wait_until "$FAKE_SYSTEM_BUS_TIMEOUT_SECONDS" does_fake_display_manager_own_its_name \
        || refuse_run "$run_dir" "fake-gdm did not take $FAKE_DISPLAY_MANAGER_NAME (log/fake-gdm.log)"

    dbus-run-session --config-file="$run_dir/bus/session-bus.conf" -- \
        bash "$SCRIPT_PATH" __inside-session-bus "$run_dir" >"$run_dir/log/shell.log" 2>&1 &
    shell_session_pid=$!
    record_run_value "$run_dir" dbus-run-session "$shell_session_pid"
    wait "$shell_session_pid"
    shell_session_status=$?
    record_run_value "$run_dir" dbus-run-session-exit "$shell_session_status"
    # The supervisor's own end ignores TERM and INT before its exit too: `timeout`'s TERM at the end of a run's
    # lifetime can land just as the run ends by itself, before the exit's first statement.
    exit_with_signals_ignored "$?"
}

#######################################
# Set one key in the NESTED dconf database (only ever called inside the
# private session bus, after is_isolated_environment).
# Arguments:
#   $1 - schema
#   $2 - key
#   $3 - value
#######################################
set_nested_key() {
    gsettings set "$1" "$2" "$3" || { note "gsettings set $1 $2 $3 failed"; return 1; }
}

#######################################
# Write the nested shell's settings: the two extensions, and what keeps it from
# locking, blanking or reaching the network. Nothing else: the look (theme,
# accent, fonts, wallpaper) stays the system's stock one, so the card is judged
# against what a fresh session shows. allow-extension-installation is left on:
# GNOME 50 scans the user extension dir, where both extensions are, only while
# it is on. The update check stays off through the app masks (see the header).
#######################################
write_nested_settings() {
    set_nested_key org.gnome.shell enabled-extensions "['$UNSAFE_MODE_HELPER_UUID', '$EXTENSION_UUID']" &&
    set_nested_key org.gnome.desktop.screensaver lock-enabled false &&
    set_nested_key org.gnome.desktop.screensaver ubuntu-lock-on-suspend false &&
    set_nested_key org.gnome.desktop.lockdown disable-lock-screen true &&
    set_nested_key org.gnome.desktop.session idle-delay 0 &&
    set_nested_key org.gnome.system.location enabled false &&
    set_nested_key org.gnome.system.proxy mode "'manual'" &&
    set_nested_key org.gnome.system.proxy.http host "'$DEAD_PROXY_HOST'" &&
    set_nested_key org.gnome.system.proxy.http port "$DEAD_PROXY_PORT" &&
    set_nested_key org.gnome.system.proxy.https host "'$DEAD_PROXY_HOST'" &&
    set_nested_key org.gnome.system.proxy.https port "$DEAD_PROXY_PORT"
}

#######################################
# Succeed once a service owns its name on the private session bus (only ever
# called inside it, after is_private_session_bus_address).
# Arguments:
#   $1 - bus name
#######################################
does_nested_service_own_its_name() {
    [[ "$(busctl --address="$DBUS_SESSION_BUS_ADDRESS" call org.freedesktop.DBus /org/freedesktop/DBus \
        org.freedesktop.DBus NameHasOwner s "$1" 2>/dev/null)" == 'b true' ]]
}

#######################################
# Wait until a service owns its name. Fail as soon as its recorded process is
# gone (it exited), or after SERVICE_START_TIMEOUT_SECONDS.
# Arguments:
#   $1 - run directory
#   $2 - the name the service is recorded under (service, cockpit)
#   $3 - bus name
#######################################
wait_for_nested_service() {
    local run_dir="$1" process_name="$2" bus_name="$3" deadline=$((SECONDS + SERVICE_START_TIMEOUT_SECONDS))
    while (( SECONDS < deadline )); do
        does_nested_service_own_its_name "$bus_name" && return 0
        is_recorded_process_running "$run_dir" "$process_name" || return 1
        sleep "$POLL_INTERVAL_SECONDS"
    done
    does_nested_service_own_its_name "$bus_name"
}

#######################################
# Start one of the run's own services (the sampler program, the replay service
# or the cockpit) on the private session bus, and wait until it owns its name:
# the extension then finds the sampler at its first enable. The extension's
# StartUnit has no systemd to reach here (with --no-cockpit, systemd's stand-in
# answers it), and it draws from the Samples whatever StartUnit answered. The service inherits this stage's environment,
# which is the isolated allowlist plus the private bus address and nothing
# else. Recorded by pid and start time, for `stop`, and logged to
# log/<recorded name>.log. Refuses the run when the service exits before owning
# its name (as gjs does at once with a module it cannot load, and env with a
# program that is not there), or does not own it in time.
# It gets NEXT_SERVICE_ENVIRONMENT_ASSIGNMENTS on top (env execs the command in
# place, so the pid recorded is the service's).
# Arguments:
#   $1 - run directory
#   $2 - the name to record it under (service, cockpit)
#   $3 - the run's file it runs (its program or entry module), relative to the run directory, for the refusal
#   $4 - the bus name it owns
#   $@ - the command that runs it
#######################################
start_nested_service() {
    local run_dir="$1" process_name="$2" service_relative_path="$3" bus_name="$4"
    local log_relative_path="log/$process_name.log"
    shift 4
    env "${NEXT_SERVICE_ENVIRONMENT_ASSIGNMENTS[@]}" "$@" >"$run_dir/$log_relative_path" 2>&1 &
    record_running_process "$run_dir" "$process_name" "$!"
    wait_for_nested_service "$run_dir" "$process_name" "$bus_name" \
        || refuse_run "$run_dir" "the service at $service_relative_path did not take $bus_name ($log_relative_path)"
}

#######################################
# Start one of the run's gjs modules as a service (start_nested_service).
# Arguments:
#   $1 - run directory
#   $2 - the name to record it under (service, cockpit, systemd)
#   $3 - its entry module, relative to the run directory
#   $4 - the bus name it owns
#   $@ - the entry module's own arguments, if any
#######################################
start_nested_gjs_service() {
    local run_dir="$1" process_name="$2" main_relative_path="$3" bus_name="$4"
    shift 4
    start_nested_service "$run_dir" "$process_name" "$main_relative_path" "$bus_name" \
        gjs -m "$run_dir/$main_relative_path" "$@"
}

#######################################
# Start what publishes the Samples, recorded as the run's `service`: the run's
# copy of the sampler program (start built and copied it), given
# SAMPLER_SESSIONS_FIXTURE_OPTION and the run's cockpit fixture, which start
# wrote while laying out the run, before any service starts, so that it serves
# the fixture's sessions and never asks herdr; with no-cockpit recorded, no
# argument (no cockpit is drawn, so no sessions are). With checks=fixture
# recorded it is given SAMPLER_CHECKS_FIXTURE_OPTION and the run's checks
# fixture too; with checks=gate nothing more, so it reads checks-gate's
# folders in the run. Refuses the run when the fixture is not the run's own
# (is_cockpit_fixture_run), or a checks fixture recorded is not there
# (is_checks_fixture_run), or the recorded checks mode is not one, before the
# sampler starts. With --replay (replay=1 recorded) the run's copy of the replay
# service starts in its place, given the run's copy of the extension, whose
# protocol it speaks, and no fixture (it serves no sessions), and with
# checks=fixture the run's checks fixture, which it serves as Checks1.
# Arguments:
#   $1 - run directory
#######################################
start_nested_sampler() {
    local run_dir="$1" checks_mode
    local -a sampler_arguments=() checks_fixture_arguments=()
    checks_mode="$(run_checks_mode "$run_dir")" \
        || refuse_run "$run_dir" "the run's recorded checks mode is not one: '$(recorded_run_value "$run_dir" \
            "$CHECKS_RUN_VALUE_NAME")'"
    if [[ "$checks_mode" == "$CHECKS_FIXTURE_MODE" ]]; then
        is_checks_fixture_run "$run_dir" || refuse_run "$run_dir" "no checks fixture was written for the run"
        checks_fixture_arguments=("$run_dir/$CHECKS_FIXTURE_RELATIVE_PATH")
    fi
    if is_requested_in_run "$run_dir" "$REPLAY_RUN_VALUE_NAME"; then
        start_nested_gjs_service "$run_dir" service "$REPLAY_MAIN_RELATIVE_PATH" "$SERVICE_BUS_NAME" \
            "$run_dir/$RUN_EXTENSION_RELATIVE_PATH" "${checks_fixture_arguments[@]}"
        return
    fi
    if ! is_requested_in_run "$run_dir" "$NO_COCKPIT_RUN_VALUE_NAME"; then
        is_cockpit_fixture_run "$run_dir" || refuse_run "$run_dir" "no cockpit fixture was written for the run"
        sampler_arguments=("$SAMPLER_SESSIONS_FIXTURE_OPTION" "$run_dir/$COCKPIT_FIXTURE_RELATIVE_PATH")
    fi
    if (( ${#checks_fixture_arguments[@]} > 0 )); then
        sampler_arguments+=("$SAMPLER_CHECKS_FIXTURE_OPTION" "${checks_fixture_arguments[@]}")
    fi
    start_nested_service "$run_dir" service "$RUN_SAMPLER_PROGRAM_RELATIVE_PATH" "$SERVICE_BUS_NAME" \
        "$run_dir/$RUN_SAMPLER_PROGRAM_RELATIVE_PATH" "${sampler_arguments[@]}"
}

#######################################
# Start the run's copy of the cockpit service in fixture mode: with
# COCKPIT_FIXTURE_ENVIRONMENT_VARIABLE naming the run's fixture, which only
# this service's environment gets (never this stage's, which becomes
# gnome-shell). Refuses the run when start wrote no fixture.
# Arguments:
#   $1 - run directory
#######################################
start_nested_cockpit() {
    local run_dir="$1"
    is_cockpit_fixture_run "$run_dir" || refuse_run "$run_dir" "no cockpit fixture was written for the run"
    NEXT_SERVICE_ENVIRONMENT_ASSIGNMENTS=("$COCKPIT_FIXTURE_ENVIRONMENT_VARIABLE=$run_dir/$COCKPIT_FIXTURE_RELATIVE_PATH")
    start_nested_gjs_service "$run_dir" cockpit "$COCKPIT_MAIN_RELATIVE_PATH" "$COCKPIT_BUS_NAME"
    NEXT_SERVICE_ENVIRONMENT_ASSIGNMENTS=()
}

#######################################
# In a run started with --no-cockpit, start the run's copy of systemd's
# stand-in in the cockpit service's place, recorded as
# SYSTEMD_STAND_IN_PROCESS_NAME: the run's private bus has no systemd, so
# without it the cockpit client's StartUnit fails and it retries, where a
# default install with no cockpit answers it once and the client is skipped
# (gnome-shell/tests/nested/systemdStandIn.js).
# Arguments:
#   $1 - run directory
#######################################
start_nested_systemd_stand_in() {
    start_nested_gjs_service "$1" "$SYSTEMD_STAND_IN_PROCESS_NAME" "$SYSTEMD_STAND_IN_MAIN_RELATIVE_PATH" \
        "$SYSTEMD_BUS_NAME"
}

#######################################
# With --gc-log (gc-log=1 recorded), export the two collection-log variables
# and nothing else. Called last before `exec gnome-shell`, after both services
# started, so the shell alone gets them.
# Arguments:
#   $1 - run directory
#######################################
export_gc_log_variables_when_requested() {
    is_requested_in_run "$1" "$GC_LOG_RUN_VALUE_NAME" || return 0
    export "${GC_LOG_ENVIRONMENT_ASSIGNMENTS[@]}"
}

#######################################
# Write the nested shell's monitor config to $XDG_CONFIG_HOME (the run's own
# config home) when the scale is not DEFAULT_NESTED_MONITOR_SCALE; at the
# default, write none, so the monitor is as --virtual-monitor alone makes it.
# Arguments:
#   $1 - monitor size
#   $2 - monitor scale
#######################################
write_run_monitors_config() {
    local monitor_size="$1" monitor_scale="$2" monitors_config
    [[ "$monitor_scale" == "$DEFAULT_NESTED_MONITOR_SCALE" ]] && return 0
    monitors_config="$(monitors_config_xml "$monitor_size" "$monitor_scale")" || return 1
    printf '%s\n' "$monitors_config" >"$XDG_CONFIG_HOME/$MONITORS_CONFIG_FILE_NAME"
}

#######################################
# Stage 3, inside the private session bus: refuse unless isolated, write the
# nested settings, refuse a recorded monitor size or scale that is not one,
# write the monitor config when a scale other than the default is recorded
# (write_run_monitors_config), start the
# sampler service (or the replay service) and then the cockpit service in
# fixture mode, or with no-cockpit recorded systemd's stand-in in its place
# (start_nested_systemd_stand_in), record the bus, then become gnome-shell (same pid) at the run's
# monitor size, with the collection log's two variables when asked for.
# Arguments:
#   $1 - run directory
#######################################
run_inside_private_session_bus() {
    local run_dir="$1" monitor_size monitor_scale
    verified_run_suffix "$run_dir" >/dev/null || die "not a run directory of this script: $run_dir"
    is_isolated_environment "$run_dir" || refuse_run "$run_dir" "the in-bus stage is not isolated"
    is_private_session_bus_address "${DBUS_SESSION_BUS_ADDRESS:-}" "$run_dir" \
        || refuse_run "$run_dir" "the session bus is not this run's private one: '${DBUS_SESSION_BUS_ADDRESS:-}'"
    write_nested_settings || refuse_run "$run_dir" "a nested setting could not be written"
    [[ -s "$XDG_CONFIG_HOME/dconf/user" ]] || refuse_run "$run_dir" "the settings did not land in the nested dconf"
    monitor_size="$(run_monitor_size "$run_dir")" \
        || refuse_run "$run_dir" "the run's recorded monitor size is not one: '$(recorded_run_value "$run_dir" \
            "$MONITOR_SIZE_RUN_VALUE_NAME")'"
    monitor_scale="$(run_monitor_scale "$run_dir")" \
        || refuse_run "$run_dir" "the run's recorded monitor scale is not one: '$(recorded_run_value "$run_dir" \
            "$MONITOR_SCALE_RUN_VALUE_NAME")'"
    write_run_monitors_config "$monitor_size" "$monitor_scale" \
        || refuse_run "$run_dir" "the monitor config could not be written"
    start_nested_sampler "$run_dir"
    if is_requested_in_run "$run_dir" "$NO_COCKPIT_RUN_VALUE_NAME"; then
        start_nested_systemd_stand_in "$run_dir"
    else
        start_nested_cockpit "$run_dir"
    fi
    record_running_process "$run_dir" gnome-shell "$$"
    printf '%s\n' "$DBUS_SESSION_BUS_ADDRESS" >"$run_dir/state/session.addr"
    export_gc_log_variables_when_requested "$run_dir"
    exec gnome-shell --headless --wayland --no-x11 --virtual-monitor "$monitor_size" \
        --wayland-display "$NESTED_WAYLAND_DISPLAY" --mode "$NESTED_SESSION_MODE"
}

#######################################
# Print what the nested shell's answer to start's probe means: "ready" (unsafe
# mode on, startup complete), "starting-up" (unsafe mode on, startup not yet
# complete), "unsafe-mode-off" (the shell answered, but Eval is refused) or
# "not-answering" (no shell on the bus yet, or a reply of any other shape).
# Pure: it reads only busctl's exit status and its --json=short reply.
# Arguments:
#   $1 - busctl's exit status
#   $2 - busctl's reply
#######################################
classify_unsafe_mode_probe() {
    local busctl_status="$1" reply="$2"
    if (( busctl_status != 0 )); then
        printf 'not-answering'
    elif [[ "$reply" == "$STARTUP_COMPLETE_REPLY" ]]; then
        printf 'ready'
    elif [[ "$reply" == "$STARTING_UP_REPLY" ]]; then
        printf 'starting-up'
    elif [[ "$reply" == "$EVAL_REFUSED_REPLY_PREFIX"* ]]; then
        printf 'unsafe-mode-off'
    else
        printf 'not-answering'
    fi
}

#######################################
# Print the state of a starting nested shell, as classify_unsafe_mode_probe
# names it; "not-answering" until the run is live and its address recorded.
# Arguments:
#   $1 - run directory
#######################################
probe_nested_shell() {
    local run_dir="$1" recorded_address="" reply busctl_status
    [[ -r "$run_dir/state/session.addr" ]] && read -r recorded_address <"$run_dir/state/session.addr"
    if ! is_private_session_bus_address "$recorded_address" "$run_dir" || ! is_nested_shell_live "$run_dir" 2>/dev/null
    then
        printf 'not-answering'
        return 0
    fi
    reply="$(busctl --address="$recorded_address" --json=short --timeout="$EVAL_TIMEOUT_SECONDS" \
        call org.gnome.Shell /org/gnome/Shell org.gnome.Shell Eval s "$STARTUP_COMPLETE_PROBE_SCRIPT" 2>&1)"
    busctl_status=$?
    classify_unsafe_mode_probe "$busctl_status" "$reply"
}

#######################################
# Wait for the nested shell to answer with unsafe mode on and its startup
# complete. Fail as soon as the run refused or died; HELPER_ENABLE_GRACE_SECONDS
# after the shell first answered with unsafe mode still off (the helper did not
# load); or after STARTUP_TIMEOUT_SECONDS, saying whether the shell was still
# starting up or had not answered at all.
# Arguments:
#   $1 - run directory
#######################################
wait_for_nested_shell() {
    local run_dir="$1" deadline=$((SECONDS + STARTUP_TIMEOUT_SECONDS)) probe_state first_answer_seconds=""
    while (( SECONDS < deadline )); do
        probe_state="$(probe_nested_shell "$run_dir")"
        [[ "$probe_state" == ready ]] && return 0
        if [[ "$probe_state" == unsafe-mode-off ]]; then
            [[ -n "$first_answer_seconds" ]] || first_answer_seconds=$SECONDS
            if (( SECONDS - first_answer_seconds >= HELPER_ENABLE_GRACE_SECONDS )); then
                note "the nested shell answers on its bus, but unsafe mode is still off $HELPER_ENABLE_GRACE_SECONDS s" \
                    "later: the unsafe-mode helper did not load from $run_dir/data/gnome-shell/extensions" \
                    "(see $run_dir/log/shell.log)"
                return 1
            fi
        fi
        if [[ -s "$run_dir/state/refused" ]]; then
            note "the run refused: $(<"$run_dir/state/refused")"
            return 1
        fi
        if ! is_run_alive "$run_dir"; then
            note "the nested session ended before the shell answered; see $run_dir/log/"
            return 1
        fi
        sleep "$POLL_INTERVAL_SECONDS"
    done
    if [[ "$probe_state" == starting-up ]]; then
        note "the nested shell answers with unsafe mode on, but its startup did not complete within" \
            "$STARTUP_TIMEOUT_SECONDS s; see $run_dir/log/shell.log"
    else
        note "the nested shell did not answer within $STARTUP_TIMEOUT_SECONDS s; see $run_dir/log/shell.log"
    fi
    return 1
}

#######################################
# Ask the running nested shell to confirm its own isolation: unsafe mode on
# (only the helper sets it), its runtime dir the run's, and extension updates
# unsupported (so it never contacts extensions.gnome.org). Prints Resource
# Pulse's state on stderr.
# Arguments:
#   $1 - run directory
#   $2 - verified private bus address
#######################################
confirm_nested_shell_isolation() {
    local run_dir="$1" address="$2" isolation_report is_isolated
    local isolation_probe_js
    isolation_probe_js="(() => ({
        unsafeMode: global.context.unsafe_mode,
        runtimeDir: imports.gi.GLib.get_user_runtime_dir(),
        updatesSupported: Main.extensionManager.updatesSupported,
        resourcePulseState: Main.extensionManager.lookup('$EXTENSION_UUID')?.state ?? null,
    }))()"
    isolation_report="$(eval_in_nested_shell "$address" "$isolation_probe_js")" || return 1
    is_isolated="$(jq -r --arg runtime_dir "$run_dir/run" \
        '.unsafeMode == true and .runtimeDir == $runtime_dir and .updatesSupported == false' \
        <<<"$isolation_report")" || return 1
    note "nested shell: $isolation_report"
    [[ "$is_isolated" == true ]] || { note "the nested shell is not isolated as required"; return 1; }
}

#######################################
# Succeed when start's options (already parsed into
# REQUESTED_START_RUN_VALUE_NAMES) ask for --replay: the replay service then
# stands in for the sampler, and no program is built.
#######################################
is_replay_requested_at_start() {
    local requested_name
    for requested_name in "${REQUESTED_START_RUN_VALUE_NAMES[@]}"; do
        [[ "$requested_name" == "$REPLAY_RUN_VALUE_NAME" ]] && return 0
    done
    return 1
}

#######################################
# Build the sampler program from the checkout's crate, with
# `cargo build --release --locked` into this checkout's own build directory
# (CARGO_TARGET_DIR_HELPER_PATH's answer; a caller's CARGO_TARGET_DIR is not
# used) and CARGO_BUILD_JOBS (the caller's, else FALLBACK_CARGO_BUILD_JOBS), its
# output in the run's SAMPLER_BUILD_LOG_RELATIVE_PATH; then copy the program to
# the run's RUN_SAMPLER_PROGRAM_RELATIVE_PATH, private to the user, which is what
# the in-bus stage starts. Called by start before any bus or shell starts.
# Refuses the run (exit 2, the run directory kept for its log) when the build
# directory cannot be worked out, the job cap is not a positive whole number,
# the build fails (naming its log), it leaves no program, or the copy fails.
# Arguments:
#   $1 - run directory (laid out)
#######################################
build_run_sampler_program() {
    local run_dir="$1" target_dir build_job_count built_program_path
    local build_log_path="$run_dir/$SAMPLER_BUILD_LOG_RELATIVE_PATH"
    local run_program_path="$run_dir/$RUN_SAMPLER_PROGRAM_RELATIVE_PATH"
    target_dir="$(bash "$CARGO_TARGET_DIR_HELPER_PATH")" \
        || refuse_run "$run_dir" "cannot work out this checkout's cargo build directory ($CARGO_TARGET_DIR_HELPER_PATH)"
    build_job_count="${CARGO_BUILD_JOBS:-$FALLBACK_CARGO_BUILD_JOBS}"
    [[ "$build_job_count" =~ $POSITIVE_WHOLE_NUMBER_PATTERN ]] \
        || refuse_run "$run_dir" "CARGO_BUILD_JOBS is not a positive whole number: '$build_job_count'"
    note "building the sampler program into $target_dir ($build_job_count jobs; log: $build_log_path)"
    CARGO_BUILD_JOBS="$build_job_count" CARGO_TARGET_DIR="$target_dir" \
        cargo build --release --locked --manifest-path "$SAMPLER_CRATE_MANIFEST_PATH" >"$build_log_path" 2>&1 \
        || refuse_run "$run_dir" "the sampler program did not build; see $build_log_path"
    built_program_path="$target_dir/$CARGO_RELEASE_PROFILE_DIR_NAME/$SAMPLER_PROGRAM_NAME"
    [[ -f "$built_program_path" && -x "$built_program_path" ]] \
        || refuse_run "$run_dir" "the build left no program at $built_program_path; see $build_log_path"
    # cargo replaces the built file by a new link, never in place, so the copy is the program as it was built now.
    (umask "$PRIVATE_UMASK" && mkdir -p "${run_program_path%/*}" && cp -- "$built_program_path" "$run_program_path") \
        || refuse_run "$run_dir" "could not copy the sampler program into the run at $run_program_path"
}

#######################################
# Succeed when two scales are the same within MONITOR_SCALE_TOLERANCE. Pure.
# Arguments:
#   $1 - a scale
#   $2 - another scale
#######################################
is_same_monitor_scale() {
    awk -v first_scale="$1" -v second_scale="$2" -v tolerance="$MONITOR_SCALE_TOLERANCE" \
        'BEGIN { difference = first_scale - second_scale; exit !(difference <= tolerance && -difference <= tolerance) }'
}

#######################################
# Print the scales the first monitor's current mode lists in a GetCurrentState
# reply (busctl --json=short), comma-separated, each to
# MONITOR_SCALE_SIGNIFICANT_DIGITS significant digits; "unknown" when the
# reply names none. Pure.
# Arguments:
#   $1 - the reply
#######################################
supported_scales_of_state() {
    local supported_scales
    supported_scales="$(jq -r "$SUPPORTED_SCALES_JQ" <<<"$1" 2>/dev/null \
        | awk -v digits="$MONITOR_SCALE_SIGNIFICANT_DIGITS" '{ printf "%s%.*g", (NR > 1 ? ", " : ""), digits, $1 }')"
    printf '%s' "${supported_scales:-unknown}"
}

#######################################
# Print the scales the nested monitor's current mode lists (as
# supported_scales_of_state), from DisplayConfig's GetCurrentState on the run's
# private bus; "unknown" when it cannot be read.
# Arguments:
#   $1 - verified private bus address
#######################################
supported_monitor_scales() {
    local address="$1" current_state
    current_state="$(busctl --address="$address" --json=short --timeout="$EVAL_TIMEOUT_SECONDS" \
        call org.gnome.Mutter.DisplayConfig /org/gnome/Mutter/DisplayConfig org.gnome.Mutter.DisplayConfig \
        GetCurrentState 2>/dev/null)" || { printf 'unknown'; return 0; }
    supported_scales_of_state "$current_state"
}

#######################################
# Check that the nested shell's primary monitor is at the run's scale: Mutter
# leaves a scale its mode does not list at 1, with a warning in the shell's log
# and no failure. On a mismatch, say which scales the mode lists, and fail.
# Arguments:
#   $1 - run directory
#   $2 - verified private bus address
#######################################
confirm_nested_monitor_scale() {
    local run_dir="$1" address="$2" asked_scale shell_scale
    asked_scale="$(run_monitor_scale "$run_dir")" || { note "the run's recorded monitor scale is not one"; return 1; }
    shell_scale="$(eval_in_nested_shell "$address" "$MONITOR_SCALE_PROBE_SCRIPT")" || return 1
    is_same_monitor_scale "$shell_scale" "$asked_scale" && return 0
    note "the nested monitor is at scale $shell_scale, not the $asked_scale asked for: at $(run_monitor_size \
        "$run_dir") it takes the scales $(supported_monitor_scales "$address")"
    return 1
}

#######################################
# `start [--gc-log] [--replay] [--monitor-size <width>x<height>]
# [--monitor-scale <scale>]` (the options already parsed into
# REQUESTED_START_RUN_VALUE_NAMES, REQUESTED_START_MONITOR_SIZE and
# REQUESTED_START_MONITOR_SCALE): make and lay out a run directory under a
# private base, check the bus configs, record the options, build and copy the
# sampler program (not with --replay), launch the
# supervisor under setsid + timeout with the isolated environment, wait for the
# shell, confirm its isolation and its monitor's scale, and print its private
# bus address.
#######################################
start_subcommand() {
    local base_dir run_dir run_suffix lifetime_seconds address
    base_dir="$(nested_base_dir)"
    # Checked first: nothing is made, and no tool is looked for, under a base others can read.
    is_private_directory "$base_dir" \
        || die "the base directory $base_dir is not private (it must be yours, with no group or other access):" \
            "set RESOURCE_PULSE_NESTED_BASE to one that is"
    require_tools gnome-shell dbus-daemon dbus-run-session gjs gsettings busctl jq setsid timeout mktemp stat sed
    # The real-service mode builds the sampler program; the replay mode needs no tool for it.
    is_replay_requested_at_start || require_tools cargo
    [[ -x "$DCONF_SERVICE_EXECUTABLE" ]] || die "$DCONF_SERVICE_EXECUTABLE is required"
    lifetime_seconds="${RESOURCE_PULSE_NESTED_LIFETIME_SECONDS:-$DEFAULT_LIFETIME_SECONDS}"
    [[ "$lifetime_seconds" =~ $POSITIVE_WHOLE_NUMBER_PATTERN ]] \
        || die "RESOURCE_PULSE_NESTED_LIFETIME_SECONDS is not a whole number of seconds: $lifetime_seconds"
    run_dir="$(mktemp -d "$base_dir/${RUN_DIR_PREFIX}XXXXXXXX")" || die "cannot make a run directory under $base_dir"
    run_suffix="${run_dir##*/"$RUN_DIR_PREFIX"}"
    if (( ${#run_dir} > MAX_RUN_DIR_PATH_CHARS )) || ! [[ "$run_dir" =~ $RUN_DIR_SAFE_PATH_PATTERN ]]; then
        rm -rf -- "$run_dir"
        die "the run directory must be at most $MAX_RUN_DIR_PATH_CHARS plain characters (sockets live in it):" \
            "set RESOURCE_PULSE_NESTED_BASE to a shorter directory than $base_dir"
    fi
    if ! prepare_run_directory "$run_dir" "$run_suffix" "$lifetime_seconds" ||
        ! verified_run_suffix "$run_dir" >/dev/null; then
        rm -rf -- "$run_dir"
        die "could not lay out the run directory (its cockpit fixture included)"
    fi
    if ! session_bus_config_permits_only_dconf "$run_dir/bus/session-bus.conf" "$run_dir/bus/session-services" ||
        ! system_bus_config_activates_nothing "$run_dir/bus/system-bus.conf"; then
        rm -rf -- "$run_dir"
        die "refusing: a rendered bus config could activate more than dconf"
    fi
    if ! record_requested_start_options "$run_dir"; then
        rm -rf -- "$run_dir"
        die "could not record start's options in $run_dir/state/run.values"
    fi
    if ! prepare_run_checks "$run_dir"; then
        rm -rf -- "$run_dir"
        die "could not lay out the run's checks tile ($CHECKS_OPTION): its layout, checks fixture or gate folders"
    fi
    # Before any bus or shell starts; a refusal here keeps the run directory, for the build's log.
    # No time limit: run by hand, in start's foreground so Ctrl-C reaches cargo; a bound would kill a slow build.
    is_replay_requested_at_start || build_run_sampler_program "$run_dir"
    build_isolated_env_command "$run_dir" || die "cannot build the isolated environment"

    "${ISOLATED_ENV_COMMAND[@]}" setsid timeout --kill-after="$KILL_AFTER_SECONDS" "$lifetime_seconds" \
        bash "$SCRIPT_PATH" __supervise "$run_dir" </dev/null >"$run_dir/log/supervisor.log" 2>&1 &
    record_running_process "$run_dir" launcher "$!"
    if ! wait_for_nested_shell "$run_dir"; then
        stop_run "$run_dir"
        exit "$EXIT_REFUSED"
    fi
    address="$(verified_session_address "$run_dir")" || { stop_run "$run_dir"; exit "$EXIT_REFUSED"; }
    if ! confirm_nested_shell_isolation "$run_dir" "$address" || ! confirm_nested_monitor_scale "$run_dir" "$address"
    then
        stop_run "$run_dir"
        exit "$EXIT_REFUSED"
    fi
    note "running for at most $lifetime_seconds s; run directory: $run_dir"
    note "with more than one run live: export RESOURCE_PULSE_NESTED_DIR=$run_dir"
    printf '%s\n' "$address"
}

#######################################
# Exit 2 unless a session id may be stopped at all: a whole number above 1, and
# not the caller's own session.
# Arguments:
#   $1 - session id
#######################################
refuse_unstoppable_session() {
    local session_id="$1" own_session_id
    [[ "$session_id" =~ $POSITIVE_WHOLE_NUMBER_PATTERN ]] || die "refusing to stop session '$session_id': not a session id"
    (( session_id > 1 )) || die "refusing to stop session '$session_id': a session id must be above 1"
    own_session_id="$(session_id_of_process /proc "$$")"
    [[ "$session_id" != "$own_session_id" ]] \
        || die "refusing to stop session '$session_id': it is the caller's own session"
}

#######################################
# Send SIGTERM to one of the run's recorded processes, only while it is still
# the process recorded (same pid and start time) and runs in the run's session.
# Arguments:
#   $1 - run directory
#   $2 - name (gnome-shell, service, cockpit)
#   $3 - the run's session id
#######################################
terminate_recorded_process_in_session() {
    local run_dir="$1" process_name="$2" session_id="$3" pid
    pid="$(recorded_run_value "$run_dir" "$process_name")"
    if is_recorded_process_running "$run_dir" "$process_name" &&
        [[ "$(session_id_of_process /proc "$pid")" == "$session_id" ]]; then
        kill -TERM "$pid" 2>/dev/null
    fi
}

#######################################
# Stop a run: end the windows `window` opened (end_recorded_windows: they run
# outside the run's session), SIGTERM the nested gnome-shell and the services
# (the sampler's or the replay's, then the cockpit's or systemd's stand-in in
# its place) by their recorded pids, wait for the session to empty (the
# supervisor's exit sweeps it), then signal whatever is left in that session. It signals only while the
# session is still led by the run's own launcher
# (is_session_led_by_run_launcher), never the caller's session, and never one
# numbered 1 or below; a run whose session is gone is only cleaned up. Removes
# the runtime dir and the bus sockets; keeps logs and shots.
# Arguments:
#   $1 - run directory
#######################################
stop_run() {
    local run_dir="$1" session_id
    end_recorded_windows "$run_dir"
    session_id="$(recorded_run_value "$run_dir" session)"
    [[ -n "$session_id" ]] || session_id="$(recorded_run_value "$run_dir" launcher)"
    if [[ -n "$session_id" ]]; then
        refuse_unstoppable_session "$session_id"
        if is_session_led_by_run_launcher "$run_dir" "$session_id"; then
            terminate_recorded_process_in_session "$run_dir" gnome-shell "$session_id"
            terminate_recorded_process_in_session "$run_dir" service "$session_id"
            terminate_recorded_process_in_session "$run_dir" cockpit "$session_id"
            terminate_recorded_process_in_session "$run_dir" "$SYSTEMD_STAND_IN_PROCESS_NAME" "$session_id"
            if ! wait_until "$STOP_GRACE_SECONDS" is_session_empty "$session_id"; then
                signal_session "$session_id" TERM "$SWEEP_GRACE_SECONDS" ||
                    signal_session "$session_id" KILL "$SWEEP_GRACE_SECONDS"
            fi
            if ! is_session_empty "$session_id"; then
                note "processes are still running in session $session_id; the run directory is kept: $run_dir"
                return 1
            fi
        else
            note "session $session_id is no longer led by this run's launcher ($LAUNCHER_COMM): nothing is signalled"
        fi
    fi
    rm -rf -- "${run_dir:?}/run" "${run_dir:?}/$SESSION_BUS_SOCKET_RELATIVE_PATH" \
        "${run_dir:?}/$SYSTEM_BUS_SOCKET_RELATIVE_PATH"
    : >"$run_dir/$RUN_STOPPED_MARKER"
    note "stopped; logs and screenshots stay in $run_dir"
}

#######################################
# `eval <javascript>|-`
# Arguments:
#   $1 - JavaScript, or '-' to read it from stdin
#######################################
eval_subcommand() {
    local code="$1" run_dir address
    [[ "$code" == - ]] && code="$(cat)"
    [[ -n "$code" ]] || usage_error "eval needs JavaScript"
    require_tools stat
    run_dir="$(resolve_run_directory)" || exit "$EXIT_REFUSED"
    address="$(live_run_session_address "$run_dir")" || exit "$EXIT_REFUSED"
    # Looked for only now: a refusal above never depends on which tools are installed.
    require_tools busctl jq
    eval_in_nested_shell "$address" "$code"
}

#######################################
# `screenshot <name.png> [x y width height]`: the nested shell writes the PNG
# into the run's shots/ (never anywhere else); prints its path.
# Arguments:
#   $1 - file name
#   $2..$5 - optional area, in logical pixels
#######################################
screenshot_subcommand() {
    local shot_name="${1:-}" run_dir address shot_path reply has_succeeded
    [[ "$shot_name" =~ $SCREENSHOT_NAME_PATTERN ]] \
        || usage_error "a screenshot name is a plain file name (letters, digits, . _ -), got: '$shot_name'"
    [[ "$shot_name" == *"$PNG_SUFFIX" ]] || shot_name+="$PNG_SUFFIX"
    shift
    local -a area=("$@")
    local area_value
    case "${#area[@]}" in
        0) ;;
        4)
            for area_value in "${area[@]}"; do
                [[ "$area_value" =~ $WHOLE_NUMBER_PATTERN ]] || usage_error "an area is four whole numbers: x y width height"
            done
            [[ "${area[2]}" =~ $POSITIVE_WHOLE_NUMBER_PATTERN && "${area[3]}" =~ $POSITIVE_WHOLE_NUMBER_PATTERN ]] \
                || usage_error "an area's width and height must be above 0" ;;
        *) usage_error "screenshot takes a name, then either no area or x y width height" ;;
    esac
    require_tools stat
    run_dir="$(resolve_run_directory)" || exit "$EXIT_REFUSED"
    address="$(live_run_session_address "$run_dir")" || exit "$EXIT_REFUSED"
    # Looked for only now: a refusal above never depends on which tools are installed.
    require_tools busctl jq
    shot_path="$run_dir/shots/$shot_name"
    if (( ${#area[@]} == 0 )); then
        reply="$(busctl --address="$address" --json=short call org.gnome.Shell.Screenshot \
            /org/gnome/Shell/Screenshot org.gnome.Shell.Screenshot Screenshot bbs false false "$shot_path" 2>&1)"
    else
        reply="$(busctl --address="$address" --json=short call org.gnome.Shell.Screenshot \
            /org/gnome/Shell/Screenshot org.gnome.Shell.Screenshot ScreenshotArea iiiibs "${area[@]}" false \
            "$shot_path" 2>&1)"
    fi || die "the Screenshot call failed: $reply"
    has_succeeded="$(jq -r '.data[0]' <<<"$reply")" || die "unreadable Screenshot reply: $reply"
    [[ "$has_succeeded" == true ]] || { note "the nested shell could not take the screenshot"; exit "$EXIT_REQUEST_FAILED"; }
    printf '%s\n' "$shot_path"
}

#######################################
# Succeed when a word is one of the replay service's scenarios.
# Arguments:
#   $1 - word
#######################################
is_replay_scenario_name() {
    local scenario_name
    for scenario_name in "${REPLAY_SCENARIO_NAMES[@]}"; do
        [[ "$1" == "$scenario_name" ]] && return 0
    done
    return 1
}

#######################################
# Replace a run's scenario file with one request, in one rename, so the replay
# service never reads it half written: the word, then a token new to this
# request (request_id: the random suffix of the staging file's mktemp name).
# The replay service restarts whenever the request it reads is not the one it
# read last, so asking again for the word already playing restarts it too. The
# run directory is the user's own and 0700 (verified_run_suffix), so nothing
# else can have placed a link there.
# Arguments:
#   $1 - run directory
#   $2 - scenario word
#######################################
write_scenario_word() {
    local run_dir="$1" scenario_name="$2" scenario_path staging_path request_id
    scenario_path="$run_dir/$REPLAY_SCENARIO_RELATIVE_PATH"
    [[ -d "${scenario_path%/*}" && ! -L "${scenario_path%/*}" ]] || return 1
    staging_path="$(mktemp "$scenario_path.XXXXXX")" || return 1
    request_id="${staging_path##*.}"
    if ! printf '%s %s\n' "$scenario_name" "$request_id" >"$staging_path" ||
        ! mv -f -- "$staging_path" "$scenario_path"; then
        rm -f -- "$staging_path"
        return 1
    fi
}

#######################################
# `scenario <idle|light|busy|strained>`: write the word and a new request token to
# <run dir>/run/rp-scenario of a live run started with --replay. From its next
# tick the replay service plays that scenario from the start of its sequence,
# even when it is the one playing. Any other word is a usage error, refused
# before a run is looked for; a run not started with --replay, not live, or
# whose replay service is not running is refused (exit 2), and nothing is
# written.
# Arguments:
#   $1 - scenario word
#######################################
scenario_subcommand() {
    local scenario_name="$1" run_dir
    is_replay_scenario_name "$scenario_name" \
        || usage_error "not a scenario: '$scenario_name' (one of: ${REPLAY_SCENARIO_NAMES[*]})"
    require_tools stat mktemp mv
    run_dir="$(resolve_run_directory)" || exit "$EXIT_REFUSED"
    verified_run_suffix "$run_dir" >/dev/null || die "not a run directory of this script: $run_dir"
    is_requested_in_run "$run_dir" "$REPLAY_RUN_VALUE_NAME" \
        || die "refusing: the run in $run_dir was not started with $REPLAY_OPTION"
    is_nested_shell_live "$run_dir" || die "refusing: the run in $run_dir is not live"
    is_recorded_process_running "$run_dir" service \
        || die "refusing: the run's replay service is not running (see $run_dir/log/service.log)"
    write_scenario_word "$run_dir" "$scenario_name" \
        || die "could not write $run_dir/$REPLAY_SCENARIO_RELATIVE_PATH"
    note "scenario $scenario_name: the replay service takes it at its next tick, from the start of its sequence"
}

#######################################
# `checks <state>`: rewrite the run's checks fixture
# (CHECKS_FIXTURE_RELATIVE_PATH) of a live run started with --checks fixture,
# in one rename, from the named state of the checks states file, its times
# stamped now, and print what it wrote. Like `scenario`, it takes effect at the
# service's next tick: while a watch is held, the sampler (or the replay
# service) looks at the file's time after each Sample and sends one
# ChecksChanged when the checks differ. A word the states file does not name is
# a usage error, refused before a run is looked for; a run not started with
# --checks fixture, not live, or whose service is not running is refused (exit
# 2), and nothing is written.
# Arguments:
#   $1 - state name
#######################################
checks_subcommand() {
    local state_name="$1" run_dir now_usec
    require_tools jq stat mktemp mv
    is_checks_state_name "$state_name" \
        || usage_error "not a checks state: '$state_name' (one of: $(checks_state_names))"
    run_dir="$(resolve_run_directory)" || exit "$EXIT_REFUSED"
    verified_run_suffix "$run_dir" >/dev/null || die "not a run directory of this script: $run_dir"
    [[ "$(run_checks_mode "$run_dir")" == "$CHECKS_FIXTURE_MODE" ]] \
        || die "refusing: the run in $run_dir was not started with $CHECKS_OPTION $CHECKS_FIXTURE_MODE"
    is_nested_shell_live "$run_dir" || die "refusing: the run in $run_dir is not live"
    is_recorded_process_running "$run_dir" service \
        || die "refusing: the run's service is not running (see $run_dir/log/service.log)"
    now_usec="$(current_time_usec)" || die "cannot read the clock"
    write_run_checks_fixture "$run_dir" "$state_name" "$now_usec" \
        || die "could not write $run_dir/$CHECKS_FIXTURE_RELATIVE_PATH"
    cat -- "$run_dir/$CHECKS_FIXTURE_RELATIVE_PATH"
    note "checks $state_name: written to $run_dir/$CHECKS_FIXTURE_RELATIVE_PATH; the service takes it at its next tick"
}

#######################################
# `stop`
#######################################
stop_subcommand() {
    require_tools stat
    local run_dir
    run_dir="$(resolve_run_directory)" || exit "$EXIT_REFUSED"
    verified_run_suffix "$run_dir" >/dev/null || die "not a run directory of this script: $run_dir"
    stop_run "$run_dir" || exit "$EXIT_REFUSED"
}

#######################################
# Print how many major collections the nested shell logged past a byte offset
# of its log: the MajorGC: lines whose pid column is the shell's. The column
# header, MinorGC: lines, another process's lines and a line that only mentions
# MajorGC: are not counted. Fails when the log cannot be read: never a count of
# 0 that would pass for one.
# Arguments:
#   $1 - log path
#   $2 - the byte offset the window began at
#   $3 - the nested shell's pid
#######################################
count_major_collections_since() {
    local log_path="$1" window_start_offset="$2" shell_pid="$3" first_window_byte
    first_window_byte=$(( window_start_offset + 1 ))
    tail -c "+$first_window_byte" "$log_path" \
        | awk -v line_prefix="$MAJOR_COLLECTION_LINE_PREFIX" -v shell_pid="$shell_pid" \
            '$1 == line_prefix && $2 == shell_pid { major_collection_count++ }
            END { print major_collection_count + 0 }'
}

#######################################
# Succeed when the shell's log holds a collection line (MajorGC: or MinorGC:)
# of the given pid: SpiderMonkey logs that shell's collections. Without one,
# every count of collections would read 0.
# Arguments:
#   $1 - log path
#   $2 - the nested shell's pid
#######################################
has_collection_lines_of() {
    awk -v major_prefix="$MAJOR_COLLECTION_LINE_PREFIX" -v minor_prefix="$MINOR_COLLECTION_LINE_PREFIX" \
        -v shell_pid="$2" \
        '($1 == major_prefix || $1 == minor_prefix) && $2 == shell_pid { has_collection_line = 1; exit }
        END { exit !has_collection_line }' "$1"
}

#######################################
# Print the line perf_count_verdict prints for counts it cannot judge.
# Arguments:
#   $1 - why
#######################################
print_unjudgeable_counts() {
    printf 'perf: could not judge the counts: %s\n' "$1"
}

#######################################
# Succeed when every argument is a count: a whole number written with no
# leading zero (PERF_COUNT_PATTERN).
# Arguments:
#   $@ - words
#######################################
are_counts() {
    local word
    for word in "$@"; do
        [[ "$word" =~ $PERF_COUNT_PATTERN ]] || return 1
    done
    return 0
}

#######################################
# Print one kind's three fade words from a record's fade words: its fades, its
# fading changes and the most frames one of its fades drew. Pure.
# Arguments:
#   $1 - the kind's index in PERF_FADE_KIND_NOUNS
#   $2.. - the record's fade words, in PERF_FADE_ANSWER_FIELDS's order
#######################################
perf_kind_fade_words() {
    local kind_index="$1"
    local -a fade_words=("${@:2}")
    local first_word_index=$(( kind_index * PERF_WORDS_PER_FADE_KIND ))
    printf '%s' "${fade_words[*]:first_word_index:PERF_WORDS_PER_FADE_KIND}"
}

#######################################
# Print how many fades a record's fade words count, of every kind. Pure.
# Arguments:
#   $1.. - the record's fade words, in PERF_FADE_ANSWER_FIELDS's order
#######################################
perf_all_fades() {
    local kind_index kind_fades all_fades=0
    for kind_index in "${!PERF_FADE_KIND_NOUNS[@]}"; do
        read -r kind_fades _ <<<"$(perf_kind_fade_words "$kind_index" "$@")"
        all_fades=$(( all_fades + kind_fades ))
    done
    printf '%s' "$all_fades"
}

#######################################
# Print the clause a frame bound's breach gives the fades a record counts: the
# allowance for each, how many in all, and how many of each kind that faded;
# nothing with no fade. Pure.
# Arguments:
#   $1.. - the record's fade words, in PERF_FADE_ANSWER_FIELDS's order
#######################################
perf_fades_clause() {
    local kind_index kind_fades all_fades=0 fades_by_kind=''
    for kind_index in "${!PERF_FADE_KIND_NOUNS[@]}"; do
        read -r kind_fades _ <<<"$(perf_kind_fade_words "$kind_index" "$@")"
        (( kind_fades == 0 )) && continue
        all_fades=$(( all_fades + kind_fades ))
        [[ -n "$fades_by_kind" ]] && fades_by_kind+=', '
        fades_by_kind+="$kind_fades of ${PERF_FADE_KIND_NOUNS[kind_index]}"
    done
    (( all_fades > 0 )) || return 0
    printf ' plus %s for each of its %s fades (%s)' "$PERF_FADE_FRAMES_ALLOWANCE" "$all_fades" "$fades_by_kind"
}

#######################################
# Print each fade budget an enabled state's record breaks, one a line, and
# nothing when it breaks none. For each kind, judged on its own: no more fades
# than changes of that kind the extension's rule says fade, and no one fade
# over PERF_FADE_FRAMES_ALLOWANCE frames. With the top bar hidden, no fade of
# the mark; and no fade of a plate or the bay that started while it was
# frozen. Pure.
# Arguments:
#   $1 - state name
#   $2.. - the record's fade words, in PERF_FADE_ANSWER_FIELDS's order
#######################################
perf_fade_breaches() {
    local state_name="$1" kind_index kind_noun fades fading_changes most_fade_frames mark_fades frozen_fades breach
    local -a fade_words=("${@:2}")
    for kind_index in "${!PERF_FADE_KIND_NOUNS[@]}"; do
        kind_noun="${PERF_FADE_KIND_NOUNS[kind_index]}"
        read -r fades fading_changes most_fade_frames <<<"$(perf_kind_fade_words "$kind_index" "${fade_words[@]}")"
        if (( fades > fading_changes )); then
            breach="unmatched-fades: $state_name counted $fades fades of $kind_noun, more than its $fading_changes"
            breach+=" ${PERF_FADE_CHANGE_NOUNS[kind_index]} that fade: a fade the extension's rule does not make"
            printf '%s\n' "$breach"
        fi
        if (( most_fade_frames > PERF_FADE_FRAMES_ALLOWANCE )); then
            breach="fade-frames: one fade of $kind_noun in $state_name drew $most_fade_frames frames,"
            breach+=" more than $PERF_FADE_FRAMES_ALLOWANCE"
            printf '%s\n' "$breach"
        fi
    done
    read -r mark_fades _ <<<"$(perf_kind_fade_words "$PERF_MARK_FADE_KIND_INDEX" "${fade_words[@]}")"
    if [[ "$state_name" == "$PERF_TOPBAR_HIDDEN_STATE" ]] && (( mark_fades > PERF_HIDDEN_TOPBAR_FADES_ALLOWED )); then
        breach="hidden-topbar-fades: $state_name faded the top bar's mark while the top bar was hidden"
        breach+=" (fades $mark_fades, allowed $PERF_HIDDEN_TOPBAR_FADES_ALLOWED)"
        printf '%s\n' "$breach"
    fi
    frozen_fades="${fade_words[PERF_FROZEN_FADES_WORD_INDEX]}"
    if (( frozen_fades > PERF_FROZEN_FADES_ALLOWED )); then
        breach="frozen-fades: $state_name started $frozen_fades fades of a caption plate or the waiting bay while"
        breach+=" it was frozen, where a frozen part draws only at its reveal (allowed $PERF_FROZEN_FADES_ALLOWED)"
        printf '%s\n' "$breach"
    fi
}

#######################################
# Print why an enabled state's count record cannot be judged, and succeed; print
# nothing and fail when it can be: four whole numbers, the card's redirect and
# PERF_FADE_ANSWER_FIELDS' whole numbers, and, in a state measured with the
# card visible (is_perf_visible_state), a frame, a Sample and a top-bar paint
# counted, since each must happen there (a probe that is not counting would
# make every budget pass). Pure.
# Arguments:
#   $1 - state name
#   $2 - its record, as perf_count_verdict takes one
#######################################
why_count_record_unjudgeable() {
    local state_name="$1" state_record="$2" unjudgeable_reason
    local -a record_words
    read -r -a record_words <<<"$state_record"
    if (( ${#record_words[@]} != PERF_ENABLED_RECORD_WORD_COUNT )) || ! are_counts "${record_words[@]:0:4}" ||
        ! are_counts "${record_words[@]:PERF_RECORD_WORDS_BEFORE_FADES}"; then
        unjudgeable_reason="$state_name's record is not four whole numbers, the card's redirect and"
        unjudgeable_reason+=" ${#PERF_FADE_ANSWER_FIELDS[@]} whole numbers"
        printf '%s' "$unjudgeable_reason: '$state_record'"
        return 0
    fi
    if is_perf_visible_state "$state_name" &&
        (( record_words[1] == 0 || record_words[2] == 0 || record_words[3] == 0 )); then
        unjudgeable_reason="the probe counted no frame, Sample or top-bar paint in $state_name,"
        printf '%s' "$unjudgeable_reason where each must happen: it is not counting"
        return 0
    fi
    return 1
}

#######################################
# Print each count budget an enabled state's record breaks, one a line, and
# nothing when it breaks none: its major collections, at most the disabled
# state's plus PERF_MAJOR_COLLECTIONS_ALLOWANCE; its frames, at most its Samples
# plus the disabled state's frames plus PERF_FRAMES_OVER_SAMPLES_ALLOWANCE plus
# the extra frames given; covered and idle, its frames at most the disabled
# state's plus PERF_COVERED_IDLE_FRAMES_ALLOWANCE; either frame bound plus
# PERF_FADE_FRAMES_ALLOWANCE for each fade counted; the fade budgets
# (perf_fade_breaches); with the top bar hidden, no top-bar paint; and the
# card's offscreen redirect ALWAYS. Pure; the record is one that
# why_count_record_unjudgeable passes.
# Arguments:
#   $1 - state name
#   $2 - the disabled state's major collections
#   $3 - the disabled state's frames
#   $4 - the frames the state may draw over its Samples' bound for what it does
#        beyond the others (0 for none: a pointer state's slots crossed)
#   $5 - the clause naming them in a frames breach (empty for none)
#   $6 - its record, as perf_count_verdict takes one
#######################################
perf_enabled_state_count_breaches() {
    local state_name="$1" disabled_major_collections="$2" disabled_frames="$3" extra_frames_allowed="$4"
    local extra_frames_clause="$5" state_record="$6" breach major_collections frames samples topbar_paints
    local card_redirect fade_words_text all_fades fade_frames_allowed fades_clause major_collections_limit
    local frames_limit covered_idle_frames_limit
    local -a fade_words
    read -r major_collections frames samples topbar_paints card_redirect fade_words_text <<<"$state_record"
    read -r -a fade_words <<<"$fade_words_text"
    all_fades="$(perf_all_fades "${fade_words[@]}")"
    fade_frames_allowed=$(( all_fades * PERF_FADE_FRAMES_ALLOWANCE ))
    fades_clause="$(perf_fades_clause "${fade_words[@]}")"
    major_collections_limit=$(( disabled_major_collections + PERF_MAJOR_COLLECTIONS_ALLOWANCE ))
    frames_limit=$(( samples + disabled_frames + PERF_FRAMES_OVER_SAMPLES_ALLOWANCE + fade_frames_allowed ))
    frames_limit=$(( frames_limit + extra_frames_allowed ))
    covered_idle_frames_limit=$(( disabled_frames + PERF_COVERED_IDLE_FRAMES_ALLOWANCE + fade_frames_allowed ))
    if (( major_collections > major_collections_limit )); then
        breach="collections: $state_name had $major_collections major collections,"
        breach+=" more than the disabled state's $disabled_major_collections plus $PERF_MAJOR_COLLECTIONS_ALLOWANCE"
        printf '%s\n' "$breach"
    fi
    if (( frames > frames_limit )); then
        breach="$PERF_FRAMES_PER_SAMPLE_BREACH_NAME: $state_name drew $frames frames, more than its $samples Samples"
        breach+=" plus the disabled state's $disabled_frames frames plus $PERF_FRAMES_OVER_SAMPLES_ALLOWANCE"
        breach+="$fades_clause$extra_frames_clause"
        printf '%s\n' "$breach"
    fi
    if [[ "$state_name" == "$PERF_COVERED_IDLE_STATE" ]] && (( frames > covered_idle_frames_limit )); then
        breach="covered-idle-frames: $state_name drew $frames frames,"
        breach+=" more than the disabled state's $disabled_frames frames plus $PERF_COVERED_IDLE_FRAMES_ALLOWANCE"
        breach+="$fades_clause"
        printf '%s\n' "$breach"
    fi
    perf_fade_breaches "$state_name" "${fade_words[@]}"
    if [[ "$state_name" == "$PERF_TOPBAR_HIDDEN_STATE" ]] &&
        (( topbar_paints > PERF_HIDDEN_TOPBAR_PAINTS_ALLOWED )); then
        breach="hidden-topbar-paints: $state_name painted the top bar while it was hidden"
        breach+=" (top-bar paints $topbar_paints, allowed $PERF_HIDDEN_TOPBAR_PAINTS_ALLOWED)"
        printf '%s\n' "$breach"
    fi
    if [[ "$card_redirect" != "$PERF_WANTED_CARD_REDIRECT" ]]; then
        breach="card-redirect: $state_name found the card's offscreen redirect $card_redirect,"
        breach+=" not $PERF_WANTED_CARD_REDIRECT"
        printf '%s\n' "$breach"
    fi
}

#######################################
# Judge a perf run's counts against the count budgets and print one line: the
# pass, each broken budget by name, or why the counts cannot be judged. Pure:
# it reads no file and starts nothing. Every enabled state is judged against
# the disabled state of the same run (perf_enabled_state_count_breaches): its
# major collections, at most the
# disabled state's plus PERF_MAJOR_COLLECTIONS_ALLOWANCE; its frames, at most
# its Samples plus the disabled state's frames plus
# PERF_FRAMES_OVER_SAMPLES_ALLOWANCE; covered and idle, its frames at most the
# disabled state's plus PERF_COVERED_IDLE_FRAMES_ALLOWANCE; either frame bound
# plus PERF_FADE_FRAMES_ALLOWANCE for each fade counted, of every kind; the
# fade budgets (perf_fade_breaches); with the top bar hidden, no top-bar
# paint; and the card's offscreen redirect ALWAYS. The
# disabled state itself has one absolute bound: at most
# PERF_MAX_DISABLED_MAJOR_COLLECTIONS major collections, so that a defect that
# outlives disable() cannot hide in the state the others are measured against.
# Arguments:
#   $1 - the disabled state's major collections
#   $2 - the disabled state's frames
#   $3.. - each enabled state, in PERF_ENABLED_STATE_NAMES's order, as one word
#          list: "<major collections> <frames> <Samples> <top-bar paints>
#          <card redirect>" and then its fade words, in
#          PERF_FADE_ANSWER_FIELDS's order
# Returns:
#   0 every count within its budget; 1 a budget broken; 2 the counts cannot be
#   judged: a state missing, a record of the wrong length, a count that is not
#   a whole number, or a visible-busy window in which the probe counted no
#   frame, no Sample or no paint, where each must happen (a probe that is not
#   counting would make every budget pass)
#######################################
perf_count_verdict() {
    local disabled_major_collections="${1:-}" disabled_frames="${2:-}" state_index breach listed_breach
    local joined_breaches budget_noun unjudgeable_reason
    local expected_argument_count=$(( 2 + ${#PERF_ENABLED_STATE_NAMES[@]} ))
    local -a enabled_records=("${@:3}") state_breaches breaches=()
    if (( $# != expected_argument_count )); then
        unjudgeable_reason="wanted the disabled state's two counts and a record per enabled state"
        print_unjudgeable_counts "$unjudgeable_reason ($expected_argument_count arguments), got $#"
        return "$EXIT_REFUSED"
    fi
    if ! are_counts "$disabled_major_collections" "$disabled_frames"; then
        unjudgeable_reason="the disabled state's counts are not whole numbers"
        print_unjudgeable_counts "$unjudgeable_reason: '$disabled_major_collections' '$disabled_frames'"
        return "$EXIT_REFUSED"
    fi
    # Every record is checked before any is judged: a count that cannot be trusted voids the run, breaches included.
    for state_index in "${!PERF_ENABLED_STATE_NAMES[@]}"; do
        if unjudgeable_reason="$(why_count_record_unjudgeable "${PERF_ENABLED_STATE_NAMES[state_index]}" \
            "${enabled_records[state_index]}")"; then
            print_unjudgeable_counts "$unjudgeable_reason"
            return "$EXIT_REFUSED"
        fi
    done
    if (( disabled_major_collections > PERF_MAX_DISABLED_MAJOR_COLLECTIONS )); then
        breach="disabled-collections: $PERF_DISABLED_STATE had $disabled_major_collections major collections,"
        breach+=" more than $PERF_MAX_DISABLED_MAJOR_COLLECTIONS: something outlives disable(), or the run is not idle"
        breaches+=("$breach")
    fi
    for state_index in "${!PERF_ENABLED_STATE_NAMES[@]}"; do
        mapfile -t state_breaches < <(perf_enabled_state_count_breaches "${PERF_ENABLED_STATE_NAMES[state_index]}" \
            "$disabled_major_collections" "$disabled_frames" 0 '' "${enabled_records[state_index]}")
        breaches+=("${state_breaches[@]}")
    done
    if (( ${#breaches[@]} == 0 )); then
        printf 'perf: PASS: every count within its budget\n'
        return 0
    fi
    joined_breaches="${breaches[0]}"
    for listed_breach in "${breaches[@]:1}"; do
        joined_breaches+="; $listed_breach"
    done
    budget_noun='budgets'
    (( ${#breaches[@]} == 1 )) && budget_noun='budget'
    printf 'perf: FAIL: %s count %s broken: %s\n' "${#breaches[@]}" "$budget_noun" "$joined_breaches"
    return "$EXIT_REQUEST_FAILED"
}

#######################################
# Succeed for a state perf measures with the card and every tile of the cockpit
# visible and the top bar shown: visible-busy, and each pointer state.
# Arguments:
#   $1 - state name
#######################################
is_perf_visible_state() {
    [[ "$1" == "$PERF_VISIBLE_BUSY_STATE" ]] || is_perf_pointer_state "$1"
}

#######################################
# Succeed for one of perf --pointer's states (PERF_POINTER_STATE_NAMES).
# Arguments:
#   $1 - state name
#######################################
is_perf_pointer_state() {
    local pointer_state_name
    for pointer_state_name in "${PERF_POINTER_STATE_NAMES[@]}"; do
        [[ "$1" == "$pointer_state_name" ]] && return 0
    done
    return 1
}

#######################################
# Succeed when an enabled state was set up as it is named, from the probe's two
# facts read at the end of its window: the card covered (not visible) in the
# covered states and visible in visible-busy and the pointer states
# (is_perf_visible_state); the top bar indicator unmapped
# in topbar-hidden-covered and mapped in every other. Otherwise print why,
# naming the state and what was expected, and return 2: a window that did not
# maximize or minimize, or a top bar not hidden or not shown again, would
# report its counts under the wrong name, so the state could not be measured,
# which is neither a pass nor a breach. Pure: it reads no file and starts
# nothing.
# Arguments:
#   $1 - state name (one of PERF_ENABLED_STATE_NAMES or PERF_POINTER_STATE_NAMES)
#   $2 - whether the card counts as visible: true or false
#   $3 - whether the indicator is mapped: true or false
# Returns:
#   0 set up as named; 2 not, a fact that is not true or false, or a name that
#   is not an enabled state's or a pointer state's
#######################################
check_perf_state_setup() {
    local state_name="$1" is_card_visible="$2" is_indicator_mapped="$3" expected_indicator_mapped=true
    local indicator_mismatch='expected the top bar indicator mapped (shown), and it is unmapped'
    local joined_mismatches listed_mismatch
    local not_set_up_lead="perf: could not measure $state_name: it was not set up as named:"
    local facts_text="card visible '$is_card_visible', indicator mapped '$is_indicator_mapped'"
    local -a mismatches=()
    case "$state_name" in
        "$PERF_COVERED_IDLE_STATE" | "$PERF_COVERED_BUSY_STATE" | "$PERF_TOPBAR_HIDDEN_STATE" | \
            "$PERF_VISIBLE_BUSY_STATE") ;;
        *)
            if ! is_perf_pointer_state "$state_name"; then
                printf "perf: could not measure '%s': not an enabled state\n" "$state_name"
                return "$EXIT_REFUSED"
            fi ;;
    esac
    if [[ ! "$is_card_visible" =~ $PERF_FACT_PATTERN || ! "$is_indicator_mapped" =~ $PERF_FACT_PATTERN ]]; then
        printf "perf: could not measure %s: the probe's facts are not true or false: %s\n" "$state_name" "$facts_text"
        return "$EXIT_REFUSED"
    fi
    # The covered states: perf's window, maximized, covers the card.
    if ! is_perf_visible_state "$state_name" && [[ "$is_card_visible" != false ]]; then
        mismatches+=("expected the card covered (not visible), and it counts as visible")
    fi
    # visible-busy and the pointer states: that window minimized, the card can be seen.
    if is_perf_visible_state "$state_name" && [[ "$is_card_visible" != true ]]; then
        mismatches+=("expected the card visible, and it counts as covered")
    fi
    # The top bar: hidden only in topbar-hidden-covered, and shown again before visible-busy.
    if [[ "$state_name" == "$PERF_TOPBAR_HIDDEN_STATE" ]]; then
        expected_indicator_mapped=false
        indicator_mismatch='expected the top bar indicator unmapped (hidden), and it is mapped'
    fi
    if [[ "$is_indicator_mapped" != "$expected_indicator_mapped" ]]; then
        mismatches+=("$indicator_mismatch")
    fi
    (( ${#mismatches[@]} == 0 )) && return 0
    joined_mismatches="${mismatches[0]}"
    for listed_mismatch in "${mismatches[@]:1}"; do
        joined_mismatches+="; $listed_mismatch"
    done
    printf '%s %s\n' "$not_set_up_lead" "$joined_mismatches"
    return "$EXIT_REFUSED"
}

#######################################
# Run one of perf's steps in the nested shell; exit 2 when it did not run or
# threw, since the state it was setting up is then unknown.
# Arguments:
#   $1 - verified private bus address
#   $2 - what the step does, for the message
#   $3 - JavaScript
#######################################
run_perf_step() {
    eval_in_nested_shell "$1" "$3" >/dev/null || die "perf could not $2 in the nested shell"
}

#######################################
# Succeed only when the probe's answer shows that the request ran: a JSON
# object, no refusal, and the mode it attached in (attach-disabled,
# attach-enabled: .attached) or read in (read, read-cockpit: .mode) the one
# expected. An empty answer, null, an object without that sign or with another
# mode (a completion value lost on the way, or a probe that did not run as
# asked) is not taken for success, so it fails here and not nine minutes later
# at the verdict. Says why on stderr.
# Arguments:
#   $1 - request (attach-disabled, attach-enabled, read, read-cockpit)
#   $2 - the mode the answer must show (disabled, enabled)
#   $3 - the probe's answer
#######################################
is_successful_perf_probe_answer() {
    local probe_request="$1" expected_mode="$2" probe_answer="$3" probe_refusal answered_mode
    local success_key="$PERF_PROBE_ATTACHED_KEY"
    if [[ "$probe_request" == "$PERF_PROBE_READ_REQUEST" || "$probe_request" == "$PERF_PROBE_READ_COCKPIT_REQUEST" ]]
    then
        success_key="$PERF_PROBE_MODE_KEY"
    fi
    if ! probe_refusal="$(jq -r '.refused // empty' <<<"$probe_answer" 2>/dev/null)"; then
        note "the in-shell probe's answer to $probe_request is not a JSON object: '$probe_answer'"
        return 1
    fi
    if [[ -n "$probe_refusal" ]]; then
        note "the in-shell probe refused $probe_request: $probe_refusal"
        return 1
    fi
    answered_mode="$(jq -r --arg success_key "$success_key" '.[$success_key] // empty' <<<"$probe_answer")"
    if [[ "$answered_mode" != "$expected_mode" ]]; then
        note "the in-shell probe's answer to $probe_request shows no sign that it ran" \
            "($success_key is '$answered_mode', not '$expected_mode'): '$probe_answer'"
        return 1
    fi
}

#######################################
# Print the in-shell probe's JSON answer to one request: perf-probe.js's text,
# then one call of its function, through Eval. Exit 2 when the call fails, the
# probe throws or refuses, or its answer shows no sign that it ran in the mode
# expected (is_successful_perf_probe_answer): it never attaches to nothing.
# Arguments:
#   $1 - verified private bus address
#   $2 - request (attach-disabled, attach-enabled, read)
#   $3 - the mode the answer must show (disabled, enabled)
#######################################
run_perf_probe() {
    local address="$1" probe_request="$2" expected_mode="$3" probe_source probe_call probe_code probe_answer
    probe_source="$(<"$PERF_PROBE_PATH")" || die "cannot read $PERF_PROBE_PATH"
    probe_call="$PERF_PROBE_FUNCTION_NAME('$probe_request');"
    probe_code="$probe_source"$'\n'"$probe_call"
    probe_answer="$(eval_in_nested_shell "$address" "$probe_code")" \
        || die "the in-shell probe's $probe_request did not run"
    is_successful_perf_probe_answer "$probe_request" "$expected_mode" "$probe_answer" || exit "$EXIT_REFUSED"
    printf '%s\n' "$probe_answer"
}

#######################################
# Print one field of the probe's JSON answer, or nothing when it has none
# (perf_count_verdict then refuses to judge the record).
# Arguments:
#   $1 - the probe's answer
#   $2 - field name
#######################################
perf_probe_answer_field() {
    jq -r --arg field_name "$2" '.[$field_name] // empty' <<<"$1"
}

#######################################
# Print one true-or-false field of the probe's JSON answer, or nothing when it
# has none or it is not a boolean (jq's // would print nothing for false, so
# perf_probe_answer_field cannot read one).
# Arguments:
#   $1 - the probe's answer
#   $2 - field name
#######################################
perf_probe_answer_boolean() {
    jq -r --arg field_name "$2" '.[$field_name] | select(type == "boolean")' <<<"$1"
}

#######################################
# Start the window perf covers the card with: gnome-calculator, as a client of
# the nested shell only, through the run's isolated environment plus its
# Wayland display (a socket in the run's runtime dir), the Wayland backend and
# the run's private bus; logged to log/gnome-calculator.log. Records it in
# PERF_WINDOW_PID and PERF_WINDOW_STARTTIME for end_perf_window, with TERM
# and INT held until the pid is (hold_term_and_int).
# Arguments:
#   $1 - run directory
#   $2 - verified private bus address
#   $3 - gnome-calculator's path
#######################################
start_perf_window() {
    local run_dir="$1" address="$2" window_command_path="$3"
    local window_log_path="$run_dir/log/$PERF_WINDOW_COMMAND_NAME.log"
    build_isolated_env_command "$run_dir" || die "cannot build the isolated environment"
    hold_term_and_int
    "${ISOLATED_ENV_COMMAND[@]}" "WAYLAND_DISPLAY=$NESTED_WAYLAND_DISPLAY" "GDK_BACKEND=$PERF_WINDOW_GDK_BACKEND" \
        "DBUS_SESSION_BUS_ADDRESS=$address" "$window_command_path" </dev/null >"$window_log_path" 2>&1 &
    PERF_WINDOW_PID=$!
    take_held_signal
    PERF_WINDOW_STARTTIME="$(starttime_of_process /proc "$PERF_WINDOW_PID")" || PERF_WINDOW_STARTTIME=""
}

#######################################
# Succeed while a pid is a running child of this shell: what perf started in
# the background and has not reaped. A pid reused by any other process has
# another parent.
# Arguments:
#   $1 - pid
#######################################
is_own_child_process() {
    [[ "$1" =~ $POSITIVE_WHOLE_NUMBER_PATTERN ]] || return 1
    read_stat_fields /proc "$1" || return 1
    [[ "${STAT_FIELDS_AFTER_COMM[$STAT_PARENT_INDEX_AFTER_COMM]:-}" == "$$" ]]
}

#######################################
# Succeed while the window perf started is still the process it recorded: its
# own child, with the start time recorded at launch (when that could be read).
#######################################
is_perf_window_running() {
    is_own_child_process "$PERF_WINDOW_PID" || return 1
    [[ -z "$PERF_WINDOW_STARTTIME" ||
        "$(starttime_of_process /proc "$PERF_WINDOW_PID")" == "$PERF_WINDOW_STARTTIME" ]]
}

#######################################
# End the window perf started, only while it is still that process (also when
# its start time could not be read: then by the pid recorded at launch, which
# must still be perf's own child).
#######################################
end_perf_window() {
    is_perf_window_running && kill -TERM "$PERF_WINDOW_PID" 2>/dev/null
    return 0
}

#######################################
# End a window's background --cpu-percent job, only while it is still perf's
# own child.
#######################################
end_perf_cost_job() {
    is_own_child_process "$PERF_COST_JOB_PID" && kill -TERM "$PERF_COST_JOB_PID" 2>/dev/null
    return 0
}

#######################################
# Put the nested run's extension back as perf found it, over the run's verified
# private bus (nothing before perf has one): enabled, then its indicator shown.
# Each step runs whatever the one before did, and a failure is only reported.
#######################################
restore_perf_extension() {
    [[ -n "$PERF_ADDRESS" ]] || return 0
    eval_in_nested_shell "$PERF_ADDRESS" "$PERF_RESTORE_EXTENSION_JS" >/dev/null \
        || note "perf could not enable the extension again in the nested shell"
    eval_in_nested_shell "$PERF_ADDRESS" "$PERF_RESTORE_TOPBAR_JS" >/dev/null \
        || note "perf could not show the top bar again in the nested shell"
    return 0
}

#######################################
# Rest the nested shell's pointer off the cockpit again, at
# PERF_POINTER_REST_POINT, once perf --pointer has moved it (the variable is
# set just before the first move, so while it is empty nothing is asked): one
# move (tests/nested/pointer.js), which also ends a sweep still running. A
# failure is only reported.
#######################################
restore_perf_pointer() {
    local rest_x rest_y rest_options
    [[ -n "$PERF_ADDRESS" && -n "$PERF_POINTER_REST_POINT" ]] || return 0
    if [[ ! "$PERF_POINTER_REST_POINT" =~ $PERF_POINTER_REST_POINT_PATTERN ]]; then
        note "perf could not rest the pointer: its rest point is not two whole numbers: '$PERF_POINTER_REST_POINT'"
        return 0
    fi
    read -r rest_x rest_y <<<"$PERF_POINTER_REST_POINT"
    # Two whole numbers, checked above, so built without jq.
    rest_options="{\"x\":$rest_x,\"y\":$rest_y}"
    run_nested_request "$PERF_ADDRESS" "$POINTER_SCRIPT_PATH" "$POINTER_FUNCTION_NAME" move "$rest_options" \
        >/dev/null || note "perf could not rest the pointer off the cockpit in the nested shell"
    return 0
}

#######################################
# End the count of the moment's draws (tests/nested/moment-probe.js), while one
# may be attached in the nested shell (PERF_IS_MOMENT_ATTACHED): one detach,
# which deletes its wrappers, so that _draw, refresh and dismiss are the
# class's again, and does nothing where none is attached. A failure is only
# reported.
#######################################
end_perf_moment_count() {
    [[ -n "$PERF_ADDRESS" && "$PERF_IS_MOMENT_ATTACHED" == true ]] || return 0
    run_nested_request "$PERF_ADDRESS" "$MOMENT_PROBE_PATH" "$MOMENT_PROBE_FUNCTION_NAME" \
        "$MOMENT_PROBE_DETACH_REQUEST" '{}' >/dev/null \
        || note "perf could not end the count of the moment's draws in the nested shell"
    PERF_IS_MOMENT_ATTACHED=false
    return 0
}

#######################################
# perf's exit, on every path once it has started acting on the run (the EXIT
# trap): end the window it opened and its background measurement job, then the
# count of the moment's draws while one may be attached, then enable the
# extension and show the top bar again, then rest the pointer once perf
# --pointer has moved it. Each step is guarded, so one
# that fails never skips the others, and none exits: it acts on the nested run
# and perf's own children only. No TERM or INT can cut it short: on a signal's
# path they are ignored before the exit (exit_with_signals_ignored), and on any
# other (a failure, a breach, the end) here first. Only perf itself puts the run
# back: a child bash forks for a background job or a pipeline holds the EXIT trap
# for a moment, and a signal that ends it just then runs the trap there too.
#######################################
end_perf_run() {
    trap '' TERM INT
    (( BASHPID == $$ )) || return 0
    end_perf_window
    end_perf_cost_job
    end_perf_moment_count
    restore_perf_extension
    restore_perf_pointer
    return 0
}

#######################################
# Say on stderr, as a signal stops perf, that it is putting the run back and
# how long that can take (its two requests to the nested shell, a third once
# perf --pointer has moved the pointer, a fourth while a count of the moment's
# steps may be attached, up to EVAL_TIMEOUT_SECONDS each).
#######################################
note_perf_stopping() {
    note "perf is stopping: putting the run back first (its window and measurement ended, the moment's count ended," \
        "the extension enabled, the top bar shown, the pointer rested once --pointer has moved it): seconds while the" \
        "nested shell answers, up to about two minutes (three once the pointer has moved, four while the moment's" \
        "steps are counted) when it does not;" \
        "until then it ignores TERM and INT (a HUP or a QUIT still ends it, so start it under nohup), and a KILL" \
        "would leave the run changed"
}

#######################################
# From here perf acts on the run: install its exit (end_perf_run, the EXIT
# trap), which every exit runs, a failure, a breach or a signal included; a
# signal's exit ignores further ones first (a TERM to check cockpit's process
# group reaches perf, and the check's exit sends it one more), then says so.
#######################################
install_perf_exit_traps() {
    trap end_perf_run EXIT
    trap 'exit_with_signals_ignored 143 note_perf_stopping' TERM
    trap 'exit_with_signals_ignored 130 note_perf_stopping' INT
}

#######################################
# Wait until the nested session holds exactly one window (the one perf
# started); fail as soon as that process is gone, or after
# PERF_WINDOW_APPEAR_TIMEOUT_SECONDS.
# Arguments:
#   $1 - verified private bus address
#######################################
wait_for_perf_window() {
    local address="$1" deadline=$((SECONDS + PERF_WINDOW_APPEAR_TIMEOUT_SECONDS)) window_count
    while (( SECONDS < deadline )); do
        window_count="$(eval_in_nested_shell "$address" "$PERF_COUNT_WINDOWS_JS")" || return 1
        [[ "$window_count" == 1 ]] && return 0
        is_perf_window_running || { note "$PERF_WINDOW_COMMAND_NAME exited before its window appeared"; return 1; }
        sleep "$PERF_WINDOW_POLL_INTERVAL_SECONDS"
    done
    note "no single window appeared within $PERF_WINDOW_APPEAR_TIMEOUT_SECONDS s"
    return 1
}

#######################################
# Write a scenario request for the run's replay service, after checking it
# still runs; exit 2 otherwise.
# Arguments:
#   $1 - run directory
#   $2 - scenario word
#######################################
request_perf_scenario() {
    local run_dir="$1" scenario_name="$2"
    is_recorded_process_running "$run_dir" service \
        || die "refusing: the run's replay service is not running (see $run_dir/log/service.log)"
    write_scenario_word "$run_dir" "$scenario_name" || die "could not write $run_dir/$REPLAY_SCENARIO_RELATIVE_PATH"
}

#######################################
# Measure one window of PERF_WINDOW_SECONDS with no eval running: the nested
# shell's CPU % and its main thread's median per tick (the cost script, both at
# once, given the nested shell's pid and the real /proc, never left to look for
# a gnome-shell), and the major collections it logged meanwhile. Sets
# PERF_WINDOW_CPU_PERCENT, PERF_WINDOW_TICK_MEDIAN_MS and
# PERF_WINDOW_MAJOR_COLLECTIONS; exit 2 when any of them cannot be read.
# Arguments:
#   $1 - run directory
#   $2 - the nested shell's pid
#######################################
measure_perf_window() {
    local run_dir="$1" shell_pid="$2" window_start_offset
    local shell_log_path="$run_dir/log/shell.log" cpu_percent_path="$run_dir/$PERF_CPU_PERCENT_RELATIVE_PATH"
    local -a cost_command=(env "GNOME_SHELL_PID=$shell_pid" PROC_ROOT=/proc bash "$COST_SCRIPT_PATH")
    window_start_offset="$(stat -c %s "$shell_log_path")" || die "cannot read the size of $shell_log_path"
    # Kept where perf's exit finds it: a failure below, or a signal, ends the job (end_perf_cost_job). A signal
    # before then is held until it is.
    hold_term_and_int
    "${cost_command[@]}" --cpu-percent "$PERF_WINDOW_SECONDS" >"$cpu_percent_path" &
    PERF_COST_JOB_PID=$!
    take_held_signal
    if ! PERF_WINDOW_TICK_MEDIAN_MS="$("${cost_command[@]}" --tick-median "$PERF_WINDOW_SECONDS")"; then
        die "the cost script could not read the nested shell's main thread"
    fi
    wait "$PERF_COST_JOB_PID" || die "the cost script could not read the nested shell's CPU"
    PERF_COST_JOB_PID=""
    PERF_WINDOW_CPU_PERCENT="$(<"$cpu_percent_path")"
    PERF_WINDOW_MAJOR_COLLECTIONS="$(count_major_collections_since "$shell_log_path" "$window_start_offset" \
        "$shell_pid")" || die "cannot count the collections in $shell_log_path"
}

#######################################
# Keep and print one state's readings: the window's (measure_perf_window) and
# the probe's read. The disabled state's are kept for the others, with its
# Samples counted by time (no client); an enabled state's record is appended to
# PERF_ENABLED_STATE_RECORDS (a pointer state's to PERF_POINTER_COUNT_RECORDS),
# and its CPU reported over the disabled state's,
# once the probe's facts show it set up as it is named (check_perf_state_setup):
# exit 2 otherwise, with nothing kept or printed under its name.
# Arguments:
#   $1 - state name
#   $2 - the probe's answer to read
#######################################
record_perf_state() {
    local state_name="$1" probe_answer="$2" frames samples topbar_paints card_redirect cpu_over_disabled
    local samples_by_time cpu_report is_card_visible is_indicator_mapped mark_face fade_field state_record
    local -a fade_words=()
    local state_line_format='%s: cpu=%s tick-median=%sms major-collections=%s'
    state_line_format+=' frames=%s samples=%s top-bar-paints=%s card-redirect=%s mark=%s'
    state_line_format+=' mark-fades=%s mark-fading-changes=%s mark-most-fade-frames=%s'
    state_line_format+=' plate-fades=%s plate-fading-changes=%s plate-most-fade-frames=%s'
    state_line_format+=' bay-fades=%s bay-fading-changes=%s bay-most-fade-frames=%s frozen-fades=%s\n'
    frames="$(perf_probe_answer_field "$probe_answer" frames)"
    if [[ "$state_name" == "$PERF_DISABLED_STATE" ]]; then
        PERF_DISABLED_MAJOR_COLLECTIONS="$PERF_WINDOW_MAJOR_COLLECTIONS"
        PERF_DISABLED_FRAMES="$frames"
        PERF_DISABLED_CPU_PERCENT="$PERF_WINDOW_CPU_PERCENT"
        samples_by_time=$(( PERF_WINDOW_SECONDS / PERF_SAMPLE_INTERVAL_SECONDS ))
        # No top-bar paint, redirect, mark face or fade is read while disabled.
        for fade_field in "${PERF_FADE_ANSWER_FIELDS[@]}"; do
            fade_words+=(-)
        done
        # shellcheck disable=SC2059  # The format is the literals above, split only for the line's length.
        printf "$state_line_format" "$state_name" "$PERF_WINDOW_CPU_PERCENT%" "$PERF_WINDOW_TICK_MEDIAN_MS" \
            "$PERF_WINDOW_MAJOR_COLLECTIONS" "$frames" "$samples_by_time (by time: no client while disabled)" \
            - - - "${fade_words[@]}"
        return 0
    fi
    is_card_visible="$(perf_probe_answer_boolean "$probe_answer" "$PERF_CARD_VISIBLE_FIELD")"
    is_indicator_mapped="$(perf_probe_answer_boolean "$probe_answer" "$PERF_INDICATOR_MAPPED_FIELD")"
    check_perf_state_setup "$state_name" "$is_card_visible" "$is_indicator_mapped" || exit "$EXIT_REFUSED"
    samples="$(perf_probe_answer_field "$probe_answer" samples)"
    topbar_paints="$(perf_probe_answer_field "$probe_answer" topbarPaints)"
    card_redirect="$(perf_probe_answer_field "$probe_answer" cardRedirect)"
    mark_face="$(perf_probe_answer_field "$probe_answer" markFace)"
    for fade_field in "${PERF_FADE_ANSWER_FIELDS[@]}"; do
        fade_words+=("$(perf_probe_answer_field "$probe_answer" "$fade_field")")
    done
    state_record="$PERF_WINDOW_MAJOR_COLLECTIONS $frames $samples $topbar_paints $card_redirect ${fade_words[*]}"
    if is_perf_pointer_state "$state_name"; then
        PERF_POINTER_COUNT_RECORDS+=("$state_record")
    else
        PERF_ENABLED_STATE_RECORDS+=("$state_record")
    fi
    cpu_over_disabled="$(awk -v state_percent="$PERF_WINDOW_CPU_PERCENT" \
        -v disabled_percent="$PERF_DISABLED_CPU_PERCENT" 'BEGIN { printf "%+.3f", state_percent - disabled_percent }')"
    cpu_report="$PERF_WINDOW_CPU_PERCENT% ($cpu_over_disabled over disabled)"
    # shellcheck disable=SC2059  # The format is the literals above, split only for the line's length.
    printf "$state_line_format" "$state_name" "$cpu_report" "$PERF_WINDOW_TICK_MEDIAN_MS" \
        "$PERF_WINDOW_MAJOR_COLLECTIONS" "$frames" "$samples" "$topbar_paints" "$card_redirect" "$mark_face" \
        "${fade_words[@]}"
}

#######################################
# Set what this perf pass expects the layer to draw from the run's cockpit
# fixture as it is now (PERF_FIXTURE_CARDS_JQ over COCKPIT_FIXTURE_RELATIVE_PATH,
# the copy the services serve): PERF_FIXTURE_DRAWN_CARD_IDS_WORD, the tiles
# (PERF_TILE_CARD_IDS), the plates (PERF_FIXTURE_PLATE_PART_NAMES) and every
# part the redirect rule covers (PERF_REDIRECT_PART_NAMES). So a caller that
# edits the run's fixture between two passes, to drop the checks tile say, has
# the second pass judged by the layout it then serves. Fails, leaving them as
# they were, when the fixture cannot be read, has no layout, or draws no card.
# Arguments:
#   $1 - run directory
#######################################
load_perf_fixture_cards() {
    local fixture_path="$1/$COCKPIT_FIXTURE_RELATIVE_PATH" cards_text drawn_word tiles_line plates_line
    local -a tile_card_ids plate_part_names
    cards_text="$(jq -r --argjson known "$COCKPIT_KNOWN_CARD_IDS_JSON" --arg plate_prefix "$PERF_PLATE_PART_PREFIX" \
        "$PERF_FIXTURE_CARDS_JQ" "$fixture_path" 2>/dev/null)" || return 1
    { IFS= read -r drawn_word && IFS= read -r tiles_line && IFS= read -r plates_line; } <<<"$cards_text" || return 1
    read -r -a tile_card_ids <<<"$tiles_line"
    read -r -a plate_part_names <<<"$plates_line"
    (( ${#tile_card_ids[@]} > 0 && ${#plate_part_names[@]} > 0 )) || return 1
    PERF_FIXTURE_DRAWN_CARD_IDS_WORD="$drawn_word"
    PERF_TILE_CARD_IDS=("${tile_card_ids[@]}")
    PERF_FIXTURE_PLATE_PART_NAMES=("${plate_part_names[@]}")
    PERF_REDIRECT_PART_NAMES=("$PERF_LAYER_REDIRECT_PART" "${PERF_TILE_CARD_IDS[@]}"
        "${PERF_FIXTURE_PLATE_PART_NAMES[@]}")
}

#######################################
# Succeed when an enabled state's cockpit was set up as it is named, from the
# probe's read-cockpit words: in every enabled state the layer draws the cards
# the run's fixture lays out (PERF_FIXTURE_DRAWN_CARD_IDS_WORD: no layer is no
# cockpit drawn, never one that passes); in the covered states no tile of it
# can be seen; in visible-busy and the pointer states every one can. Otherwise
# print why, naming the state and what was expected, and return 2, as
# check_perf_state_setup does. Pure.
# Arguments:
#   $1 - state name (one of PERF_ENABLED_STATE_NAMES or PERF_POINTER_STATE_NAMES)
#   $2 - the ids that can be seen, as one word (PERF_NONE_WORD for none)
#   $3 - the ids the layer draws, as one word, or PERF_NO_LAYER_WORD
# Returns:
#   0 set up as named; 2 not, or a name that is not an enabled state's
#######################################
check_perf_cockpit_setup() {
    local state_name="$1" visible_word="$2" drawn_word="$3" mismatch
    local not_set_up_lead="perf: could not measure $state_name: it was not set up as named:"
    case "$state_name" in
        "$PERF_COVERED_IDLE_STATE" | "$PERF_COVERED_BUSY_STATE" | "$PERF_TOPBAR_HIDDEN_STATE" | \
            "$PERF_VISIBLE_BUSY_STATE") ;;
        *)
            if ! is_perf_pointer_state "$state_name"; then
                printf "perf: could not measure '%s': not an enabled state\n" "$state_name"
                return "$EXIT_REFUSED"
            fi ;;
    esac
    if [[ "$drawn_word" != "$PERF_FIXTURE_DRAWN_CARD_IDS_WORD" ]]; then
        mismatch="expected the layer to draw the fixture's cards ($PERF_FIXTURE_DRAWN_CARD_IDS_WORD), and"
        if [[ "$drawn_word" == "$PERF_NO_LAYER_WORD" ]]; then
            mismatch+=" there is no layer: the cockpit is not drawn"
        else
            mismatch+=" it draws $drawn_word"
        fi
    elif ! is_perf_visible_state "$state_name"; then
        # The covered states: perf's window, maximized over the work area the cockpit is drawn in, covers every tile.
        [[ "$visible_word" == "$PERF_NONE_WORD" ]] && return 0
        mismatch="expected no tile of the cockpit visible, and $visible_word can be seen"
    else
        [[ "$visible_word" == "$drawn_word" ]] && return 0
        mismatch="expected every tile of the cockpit visible ($drawn_word), and"
        if [[ "$visible_word" == "$PERF_NONE_WORD" ]]; then
            mismatch+=" none can be seen"
        else
            mismatch+=" only $visible_word can be seen"
        fi
    fi
    printf '%s %s\n' "$not_set_up_lead" "$mismatch"
    return "$EXIT_REFUSED"
}

#######################################
# After an enabled state was found not set up, print why that may be when the
# run's checks fixture (PERF_CHECKS_FIXTURE_PATH) names no gate
# (CHECKS_NAMES_NO_GATE_JQ): the extension then lays the cockpit out without
# the checks tile that the run's fixture names. Prints nothing in any other
# run, or when the file cannot be read.
#######################################
print_perf_no_gate_note() {
    [[ -n "$PERF_CHECKS_FIXTURE_PATH" ]] || return 0
    jq -e "$CHECKS_NAMES_NO_GATE_JQ" "$PERF_CHECKS_FIXTURE_PATH" >/dev/null 2>&1 || return 0
    printf "perf: the run's checks fixture names no gate (checks %s), so the cockpit is laid out without the checks" \
        "$CHECKS_NO_GATE_STATE"
    printf ' tile its fixture names: serve a state whose gate is installed, or drop the tile from %s' \
        "$COCKPIT_FIXTURE_RELATIVE_PATH"
    printf ' to judge without it\n'
}

#######################################
# Succeed when an enabled state of a card-alone run (--no-cockpit) was set up
# as it is named: no layer is drawn (PERF_NO_LAYER_WORD). Otherwise print
# why, naming the state and what it draws, and return 2, as
# check_perf_state_setup does: a layer there is a cockpit run's, never the card
# alone's. Pure.
# Arguments:
#   $1 - state name
#   $2 - the ids the layer draws, as one word, or PERF_NO_LAYER_WORD
# Returns:
#   0 no layer; 2 a layer, or no word at all
#######################################
check_perf_card_alone_setup() {
    local state_name="$1" drawn_word="$2"
    local not_set_up_lead="perf: could not measure $state_name: it was not set up as named:"
    [[ "$drawn_word" == "$PERF_NO_LAYER_WORD" ]] && return 0
    printf "%s expected no layer, since the run started no cockpit service (%s), and it draws '%s'\n" \
        "$not_set_up_lead" "$NO_COCKPIT_OPTION" "$drawn_word"
    return "$EXIT_REFUSED"
}

#######################################
# In a card-alone run, check one enabled state's cockpit facts from the probe's
# read-cockpit answer (check_perf_card_alone_setup), and keep its armed
# fallbacks in PERF_CARD_ALONE_FALLBACK_RECORDS: exit 2 when the facts are not
# of their types or show a layer. Nothing is printed for a state with none.
# Arguments:
#   $1 - state name (one of PERF_ENABLED_STATE_NAMES)
#   $2 - the probe's read-cockpit answer
#######################################
record_perf_card_alone_state() {
    local state_name="$1" probe_answer="$2" cockpit_words visible_word drawn_word redirects_word timers_word
    cockpit_words="$(jq -r "$PERF_COCKPIT_WORDS_JQ" <<<"$probe_answer" 2>/dev/null)" || cockpit_words=""
    read -r visible_word drawn_word redirects_word timers_word <<<"$cockpit_words"
    if [[ -z "$timers_word" ]]; then
        printf "perf: could not measure %s: the probe's cockpit facts are not of their types: '%s'\n" \
            "$state_name" "$probe_answer"
        exit "$EXIT_REFUSED"
    fi
    check_perf_card_alone_setup "$state_name" "$drawn_word" || exit "$EXIT_REFUSED"
    PERF_CARD_ALONE_FALLBACK_RECORDS+=("$timers_word")
}

#######################################
# Keep and print one enabled state's cockpit facts, from the probe's
# read-cockpit answer, once they show the cockpit set up as the state is named
# (check_perf_cockpit_setup): its record is appended to
# PERF_COCKPIT_STATE_RECORDS (a pointer state's to
# PERF_POINTER_COCKPIT_RECORDS). Exit 2 when the facts are not of their types (or
# a name is not one plain word), or the cockpit was not set up as named, with
# nothing kept or printed under the state's name.
# Arguments:
#   $1 - state name (one of PERF_ENABLED_STATE_NAMES or PERF_POINTER_STATE_NAMES)
#   $2 - the probe's read-cockpit answer
#######################################
record_perf_cockpit_state() {
    local state_name="$1" probe_answer="$2" cockpit_words visible_word drawn_word redirects_word timers_word
    cockpit_words="$(jq -r "$PERF_COCKPIT_WORDS_JQ" <<<"$probe_answer" 2>/dev/null)" || cockpit_words=""
    read -r visible_word drawn_word redirects_word timers_word <<<"$cockpit_words"
    if [[ -z "$timers_word" ]]; then
        printf "perf: could not measure %s: the probe's cockpit facts are not of their types: '%s'\n" \
            "$state_name" "$probe_answer"
        exit "$EXIT_REFUSED"
    fi
    if ! check_perf_cockpit_setup "$state_name" "$visible_word" "$drawn_word"; then
        print_perf_no_gate_note
        exit "$EXIT_REFUSED"
    fi
    if is_perf_pointer_state "$state_name"; then
        PERF_POINTER_COCKPIT_RECORDS+=("$redirects_word $timers_word")
    else
        PERF_COCKPIT_STATE_RECORDS+=("$redirects_word $timers_word")
    fi
    printf '%s: cockpit visible-cards=%s drawn-cards=%s redirects=%s armed-fallbacks=%s\n' "$state_name" \
        "$visible_word" "$drawn_word" "$redirects_word" "$timers_word"
}

#######################################
# Print the offscreen redirect wanted for one part of the cockpit: none
# on the layer, ALWAYS on each tile and on each caption plate; fail
# for a part it does not know.
# Arguments:
#   $1 - part (PERF_LAYER_REDIRECT_PART, a card id, or a plate as
#        PERF_PLATE_PART_PATTERN names one)
#######################################
wanted_cockpit_redirect() {
    local part_name="$1" tile_card_id
    if [[ "$part_name" == "$PERF_LAYER_REDIRECT_PART" ]]; then
        printf '%s' "$PERF_WANTED_LAYER_REDIRECT"
        return 0
    fi
    if [[ "$part_name" =~ $PERF_PLATE_PART_PATTERN ]]; then
        printf '%s' "$PERF_WANTED_PLATE_REDIRECT"
        return 0
    fi
    for tile_card_id in "${PERF_TILE_CARD_IDS[@]}"; do
        [[ "$part_name" == "$tile_card_id" ]] && { printf '%s' "$PERF_WANTED_TILE_REDIRECT"; return 0; }
    done
    return 1
}

#######################################
# Print the line perf_cockpit_verdict prints for records it cannot judge.
# Arguments:
#   $1 - why
#######################################
print_unjudgeable_cockpit() {
    printf 'perf: could not judge the cockpit: %s\n' "$1"
}

#######################################
# Succeed when an enabled state's cockpit record can be judged: two words, the
# redirects "<part>:<name>" pairs of known parts that read every part of
# PERF_REDIRECT_PART_NAMES (no layer, PERF_NO_LAYER_WORD, reads none). Otherwise
# print why (print_unjudgeable_cockpit, or the function given) and fail.
# Arguments:
#   $1 - state name
#   $2 - its record
#   $3 - optional: the function that prints why (default print_unjudgeable_cockpit)
#######################################
is_judgeable_cockpit_record() {
    local state_name="$1" cockpit_record="$2" print_unjudgeable="${3:-print_unjudgeable_cockpit}" redirect_pair
    local part_name
    local -a record_words redirect_pairs
    local -A is_part_read=()
    read -r -a record_words <<<"$cockpit_record"
    if (( ${#record_words[@]} != PERF_COCKPIT_RECORD_WORD_COUNT )); then
        "$print_unjudgeable" "$state_name's record is not the redirects and the armed fallbacks: '$cockpit_record'"
        return 1
    fi
    if [[ "${record_words[0]}" == "$PERF_NO_LAYER_WORD" ]]; then
        "$print_unjudgeable" "$state_name drew no layer: there is no redirect to judge"
        return 1
    fi
    IFS=, read -r -a redirect_pairs <<<"${record_words[0]}"
    for redirect_pair in "${redirect_pairs[@]}"; do
        if [[ ! "$redirect_pair" =~ $PERF_REDIRECT_PAIR_PATTERN ]] ||
            ! wanted_cockpit_redirect "${redirect_pair%%:*}" >/dev/null; then
            "$print_unjudgeable" "$state_name's redirect '$redirect_pair' is not a known part and its redirect"
            return 1
        fi
        is_part_read["${redirect_pair%%:*}"]=1
    done
    for part_name in "${PERF_REDIRECT_PART_NAMES[@]}"; do
        if [[ -z "${is_part_read[$part_name]:-}" ]]; then
            "$print_unjudgeable" "$state_name's record reads no redirect for $part_name"
            return 1
        fi
    done
}

#######################################
# Print each cockpit budget an enabled state's cockpit record breaks, one a
# line, and nothing when it breaks none: each part's offscreen redirect as
# wanted (wanted_cockpit_redirect), and no fallback armed. Pure; the record is
# one that is_judgeable_cockpit_record passes.
# Arguments:
#   $1 - state name
#   $2 - its cockpit record, "<redirects> <armed fallbacks>"
#######################################
perf_cockpit_state_breaches() {
    local state_name="$1" redirects_word timers_word redirect_pair part_name redirect_name wanted_redirect breach
    local -a redirect_pairs
    read -r redirects_word timers_word <<<"$2"
    IFS=, read -r -a redirect_pairs <<<"$redirects_word"
    for redirect_pair in "${redirect_pairs[@]}"; do
        part_name="${redirect_pair%%:*}"
        redirect_name="${redirect_pair#*:}"
        wanted_redirect="$(wanted_cockpit_redirect "$part_name")"
        if [[ "$redirect_name" != "$wanted_redirect" ]]; then
            breach="cockpit-redirect: $state_name found $part_name's offscreen redirect $redirect_name,"
            breach+=" not $wanted_redirect"
            printf '%s\n' "$breach"
        fi
    done
    if [[ "$timers_word" != "$PERF_NONE_WORD" ]]; then
        printf '%s\n' "$(fallback_timers_breach "$state_name" "$timers_word")"
    fi
}

#######################################
# Judge a perf run's cockpit records and print one line: the pass, each broken
# budget by name, or why the records cannot be judged. Pure. In every enabled
# state the layer draws through no texture of its own, and each tile and each
# caption plate through its own (a texture per part,
# none nested), and no fallback timeout is armed: each is one-shot, armed only
# while a Changed waits with the sampler silent, or every tile is covered with
# the service silent, and perf's Samples flow in every state.
# Arguments:
#   $@ - each enabled state's record, in PERF_ENABLED_STATE_NAMES's order:
#        "<redirects> <armed fallbacks>"
# Returns:
#   0 every budget held; 1 a budget broken; 2 the records cannot be judged: a
#   state missing, or a record it cannot read
#######################################
perf_cockpit_verdict() {
    local expected_record_count=${#PERF_ENABLED_STATE_NAMES[@]} state_index joined_breaches listed_breach budget_noun
    local -a cockpit_records=("$@") state_breaches breaches=()
    if (( $# != expected_record_count )); then
        print_unjudgeable_cockpit "wanted a cockpit record per enabled state ($expected_record_count), got $#"
        return "$EXIT_REFUSED"
    fi
    # Every record is checked before any is judged, as perf_count_verdict does.
    for state_index in "${!PERF_ENABLED_STATE_NAMES[@]}"; do
        is_judgeable_cockpit_record "${PERF_ENABLED_STATE_NAMES[state_index]}" "${cockpit_records[state_index]}" \
            || return "$EXIT_REFUSED"
    done
    for state_index in "${!PERF_ENABLED_STATE_NAMES[@]}"; do
        mapfile -t state_breaches < <(perf_cockpit_state_breaches "${PERF_ENABLED_STATE_NAMES[state_index]}" \
            "${cockpit_records[state_index]}")
        breaches+=("${state_breaches[@]}")
    done
    if (( ${#breaches[@]} == 0 )); then
        printf "perf: cockpit: PASS: the cockpit's offscreen redirects are as wanted, and no fallback armed\n"
        return 0
    fi
    joined_breaches="${breaches[0]}"
    for listed_breach in "${breaches[@]:1}"; do
        joined_breaches+="; $listed_breach"
    done
    budget_noun='budgets'
    (( ${#breaches[@]} == 1 )) && budget_noun='budget'
    printf 'perf: cockpit: FAIL: %s cockpit %s broken: %s\n' "${#breaches[@]}" "$budget_noun" "$joined_breaches"
    return "$EXIT_REQUEST_FAILED"
}

#######################################
# Print the fallback-timers budget's breach for one state: the fallbacks found
# armed while Samples flowed, though each is one-shot and armed only with the
# sampler silent. Pure; perf_cockpit_verdict and
# perf_card_alone_fallback_verdict word it alike.
# Arguments:
#   $1 - state name
#   $2 - the armed fallbacks, one word (names joined with commas)
#######################################
fallback_timers_breach() {
    printf 'fallback-timers: %s found %s armed while Samples flowed: each is one-shot, %s' \
        "$1" "$2" 'armed only with the sampler silent'
}

#######################################
# perf's fallback verdict for a card-alone run (--no-cockpit), a pure function
# of each enabled state's armed fallbacks: the same fallback-timers budget the
# cockpit verdict judges, since the cover check's fallback is the card's own.
# Prints one line: PASS, FAIL naming each breach, or that it could not judge.
# Arguments:
#   $@ - one word per enabled state, in PERF_ENABLED_STATE_NAMES' order:
#        PERF_NONE_WORD, or the armed fallbacks' names joined with commas
# Returns:
#   0 none armed; 1 one armed in some state; 2 the records are not one plain
#   word per enabled state
#######################################
perf_card_alone_fallback_verdict() {
    local expected_record_count=${#PERF_ENABLED_STATE_NAMES[@]} state_index fallbacks_word joined_breaches budget_noun
    local -a fallback_records=("$@") breaches=()
    if (( $# != expected_record_count )); then
        printf 'perf: could not judge the fallbacks: wanted a record per enabled state (%s), got %s\n' \
            "$expected_record_count" "$#"
        return "$EXIT_REFUSED"
    fi
    for state_index in "${!PERF_ENABLED_STATE_NAMES[@]}"; do
        fallbacks_word="${fallback_records[state_index]}"
        if ! [[ "$fallbacks_word" =~ $PERF_FALLBACKS_WORD_PATTERN ]]; then
            printf "perf: could not judge the fallbacks: %s's record is not one plain word: '%s'\n" \
                "${PERF_ENABLED_STATE_NAMES[state_index]}" "$fallbacks_word"
            return "$EXIT_REFUSED"
        fi
        [[ "$fallbacks_word" == "$PERF_NONE_WORD" ]] && continue
        breaches+=("$(fallback_timers_breach "${PERF_ENABLED_STATE_NAMES[state_index]}" "$fallbacks_word")")
    done
    if (( ${#breaches[@]} == 0 )); then
        printf 'perf: fallbacks: PASS: no fallback armed while Samples flowed\n'
        return 0
    fi
    joined_breaches="$(IFS=';'; printf '%s' "${breaches[*]}")"
    budget_noun='budgets'
    (( ${#breaches[@]} == 1 )) && budget_noun='budget'
    printf 'perf: fallbacks: FAIL: %s %s broken: %s\n' "${#breaches[@]}" "$budget_noun" "${joined_breaches//;/; }"
    return "$EXIT_REQUEST_FAILED"
}

#######################################
# Print the line perf_pointer_verdict prints for records it cannot judge.
# Arguments:
#   $1 - why
#######################################
print_unjudgeable_pointer() {
    printf 'perf: pointer: could not judge: %s\n' "$1"
}

#######################################
# Check one pointer state's record before perf_pointer_verdict judges any:
# PERF_POINTER_RECORD_WORD_COUNT words, a count record and a cockpit record the
# other verdicts can judge (why_count_record_unjudgeable,
# is_judgeable_cockpit_record), and a motion record of two whole numbers that
# moves as the state names: no step and no slot crossed for a still pointer
# (pointer-away, pointer-parked), steps and no slot for the control, steps and
# slots for the sweep; then the moment's draws at the pointer, a whole number
# on the plot (is_perf_plot_pointer_state) and PERF_MOMENT_NOT_COUNTED_WORD off
# it, and on the sweep no more than PERF_SWEEP_MOMENT_MISSED_DRAWS_ALLOWANCE
# fewer than the slots crossed (why_moment_draws_unjudgeable). Print why it
# cannot be judged (print_unjudgeable_pointer) and fail; succeed, printing
# nothing, when it can. Pure.
# Arguments:
#   $1 - state name (one of PERF_POINTER_STATE_NAMES)
#   $2 - its record, as perf_pointer_verdict takes one
#######################################
is_judgeable_pointer_record() {
    local state_name="$1" pointer_record="$2" count_record cockpit_record steps_made slots_crossed moment_draws
    local motion_word_index=$(( PERF_ENABLED_RECORD_WORD_COUNT + PERF_COCKPIT_RECORD_WORD_COUNT ))
    local unjudgeable_reason motion_words
    local -a record_words
    read -r -a record_words <<<"$pointer_record"
    if (( ${#record_words[@]} != PERF_POINTER_RECORD_WORD_COUNT )); then
        unjudgeable_reason="$state_name's record is not its counts, its cockpit record, the steps and the slots of its"
        unjudgeable_reason+=" pointer and its moment's draws ($PERF_POINTER_RECORD_WORD_COUNT words)"
        print_unjudgeable_pointer "$unjudgeable_reason: '$pointer_record'"
        return 1
    fi
    count_record="${record_words[*]:0:PERF_ENABLED_RECORD_WORD_COUNT}"
    cockpit_record="${record_words[*]:PERF_ENABLED_RECORD_WORD_COUNT:PERF_COCKPIT_RECORD_WORD_COUNT}"
    steps_made="${record_words[motion_word_index]}"
    slots_crossed="${record_words[motion_word_index + 1]}"
    moment_draws="${record_words[motion_word_index + 2]}"
    if unjudgeable_reason="$(why_count_record_unjudgeable "$state_name" "$count_record")"; then
        print_unjudgeable_pointer "$unjudgeable_reason"
        return 1
    fi
    is_judgeable_cockpit_record "$state_name" "$cockpit_record" print_unjudgeable_pointer || return 1
    if ! are_counts "$steps_made" "$slots_crossed"; then
        unjudgeable_reason="the steps and the slots of $state_name's pointer are not whole numbers"
        print_unjudgeable_pointer "$unjudgeable_reason: '$steps_made' '$slots_crossed'"
        return 1
    fi
    motion_words="$state_name's pointer made $steps_made steps and crossed $slots_crossed slots of the CPU plot,"
    unjudgeable_reason=""
    case "$state_name" in
        "$PERF_POINTER_SWEEP_STATE")
            (( steps_made > 0 && slots_crossed > 0 )) || unjudgeable_reason="$motion_words where it sweeps the plot" ;;
        "$PERF_POINTER_SWEEP_CONTROL_STATE")
            (( steps_made > 0 && slots_crossed == 0 )) \
                || unjudgeable_reason="$motion_words where it sweeps a column off the cockpit" ;;
        *)
            (( steps_made == 0 && slots_crossed == 0 )) || unjudgeable_reason="$motion_words where it stays still" ;;
    esac
    if [[ -z "$unjudgeable_reason" ]]; then
        unjudgeable_reason="$(why_moment_draws_unjudgeable "$state_name" "$moment_draws" "$slots_crossed")"
    fi
    if [[ -n "$unjudgeable_reason" ]]; then
        print_unjudgeable_pointer "$unjudgeable_reason"
        return 1
    fi
}

#######################################
# Print why a pointer state's moment draws at the pointer cannot be judged, and
# nothing when they can: on the plot (is_perf_plot_pointer_state) a whole
# number, and on the sweep no more than
# PERF_SWEEP_MOMENT_MISSED_DRAWS_ALLOWANCE fewer than the slots its pointer
# crossed (fewer means the moment did not draw at each slot, or the shell
# merged more of the pointer's motions than the allowance covers: the draws
# then do not show one a slot); off the cockpit PERF_MOMENT_NOT_COUNTED_WORD,
# the moment not counted there. Pure.
# Arguments:
#   $1 - state name
#   $2 - its moment draws, as its record holds them
#   $3 - the slots of the CPU plot its pointer crossed (a whole number)
#######################################
why_moment_draws_unjudgeable() {
    local state_name="$1" moment_draws="$2" slots_crossed="$3"
    if ! is_perf_plot_pointer_state "$state_name"; then
        [[ "$moment_draws" == "$PERF_MOMENT_NOT_COUNTED_WORD" ]] && return 0
        printf "%s's moment draws are '%s', where its pointer is off the cockpit and they are not counted" \
            "$state_name" "$moment_draws"
        return 0
    fi
    if [[ ! "$moment_draws" =~ $WHOLE_NUMBER_PATTERN ]]; then
        printf "%s's moment draws are not a whole number: '%s'" "$state_name" "$moment_draws"
    elif [[ "$state_name" == "$PERF_POINTER_SWEEP_STATE" ]] &&
        (( moment_draws < slots_crossed - PERF_SWEEP_MOMENT_MISSED_DRAWS_ALLOWANCE )); then
        printf "%s's moment drew %s times at the pointer while its pointer crossed %s slots of the CPU plot, more" \
            "$state_name" "$moment_draws" "$slots_crossed"
        printf ' than %s fewer, so its draws do not show one a slot' "$PERF_SWEEP_MOMENT_MISSED_DRAWS_ALLOWANCE"
    fi
}

#######################################
# Print the breach of a pointer state's frame bound against a reference state
# of the same run, and nothing within it: the frames the state drew beyond its
# Samples, at most the reference's beyond its own plus an allowance, plus
# PERF_FADE_FRAMES_ALLOWANCE for each fade the state counted beyond the
# reference's (whose own fades are in its frames already). Pure; both records
# are ones why_count_record_unjudgeable passes.
# Arguments:
#   $1 - state name
#   $2 - its count record
#   $3 - the reference state's name
#   $4 - its count record
#   $5 - the allowance, in frames
#   $6 - the clause naming what the allowance is for (empty for none)
#######################################
perf_frames_over_reference_breach() {
    local state_name="$1" state_record="$2" reference_name="$3" reference_record="$4" allowance_frames="$5"
    local allowance_clause="$6" frames samples reference_frames reference_samples fade_words_text fade_frames_allowed
    local reference_fade_words_text state_fades reference_fades fades_beyond_reference
    local frames_beyond_samples reference_frames_beyond_samples frames_beyond_limit breach
    local -a fade_words reference_fade_words
    read -r _ frames samples _ _ fade_words_text <<<"$state_record"
    read -r -a fade_words <<<"$fade_words_text"
    read -r _ reference_frames reference_samples _ _ reference_fade_words_text <<<"$reference_record"
    read -r -a reference_fade_words <<<"$reference_fade_words_text"
    frames_beyond_samples=$(( frames - samples ))
    reference_frames_beyond_samples=$(( reference_frames - reference_samples ))
    state_fades="$(perf_all_fades "${fade_words[@]}")"
    reference_fades="$(perf_all_fades "${reference_fade_words[@]}")"
    fades_beyond_reference=$(( state_fades > reference_fades ? state_fades - reference_fades : 0 ))
    fade_frames_allowed=$(( fades_beyond_reference * PERF_FADE_FRAMES_ALLOWANCE ))
    frames_beyond_limit=$(( reference_frames_beyond_samples + allowance_frames + fade_frames_allowed ))
    (( frames_beyond_samples > frames_beyond_limit )) || return 0
    breach="frames-over-$reference_name: $state_name drew $frames_beyond_samples frames beyond its $samples Samples,"
    breach+=" more than $reference_name's $reference_frames_beyond_samples plus $allowance_frames$allowance_clause"
    if (( reference_fades == 0 )); then
        breach+="$(perf_fades_clause "${fade_words[@]}")"
    elif (( fades_beyond_reference > 0 )); then
        breach+=" plus $PERF_FADE_FRAMES_ALLOWANCE for each of its $fades_beyond_reference fades beyond"
        breach+=" $reference_name's $reference_fades"
    fi
    printf '%s\n' "$breach"
}

#######################################
# Judge perf --pointer's states and print one line: the pass, each broken
# budget by name, or why the records cannot be judged. Pure. Each pointer state
# is held to every count budget of an enabled state
# (perf_enabled_state_count_breaches) and every cockpit budget
# (perf_cockpit_state_breaches), and three to a frame bound against a
# reference state of the same run (perf_frames_over_reference_breach), on the
# frames each drew beyond its Samples: pointer-away's at most visible-busy's
# plus PERF_POINTER_AWAY_FRAMES_OVER_VISIBLE_ALLOWANCE, pointer-parked's at
# most pointer-away's plus PERF_POINTER_PARKED_FRAMES_OVER_AWAY_ALLOWANCE, and
# pointer-sweep's at most the control's plus one for each slot of the CPU plot
# its pointer crossed, since the plot's moment changes as the pointer crosses
# into a slot. The control's own frame bound is raised by one frame for each
# step its pointer made, since a headless monitor may draw the cursor at every
# motion; the sweep's is the one against the control alone, the cursor's frames
# being in both. Those frames cannot tell a moment that draws once a slot from
# one that draws at every motion, so the moment's own draws at the pointer are
# held too (perf_moment_draws_breach): none for pointer-parked, whose pointer
# stays on one slot (a Sample's refresh draws through refresh, and is not
# counted), and for pointer-sweep at most one for each slot its pointer crossed
# (a window in which the moment was dismissed, after which it may draw a slot
# again, is one perf does not judge: read_perf_moment_draws).
# Arguments:
#   $1 - the disabled state's major collections
#   $2 - the disabled state's frames
#   $3 - visible-busy's count record (as perf_count_verdict takes one)
#   $4.. - each pointer state's record, in PERF_POINTER_STATE_NAMES' order:
#          its count record, its cockpit record (as perf_cockpit_verdict takes
#          one), then the steps its pointer made within the window, the slots
#          of the CPU plot it crossed and the draws of the moment under it
#          at the pointer
#          (PERF_MOMENT_NOT_COUNTED_WORD off the cockpit)
# Returns:
#   0 every budget held; 1 a budget broken; 2 the records cannot be judged: a
#   state missing, the disabled state's counts not whole numbers, visible-busy's
#   record one the count verdict cannot judge, or a record
#   is_judgeable_pointer_record does not pass
#######################################
perf_pointer_verdict() {
    local disabled_major_collections="${1:-}" disabled_frames="${2:-}" visible_busy_record="${3:-}" state_index
    local state_name steps_made slots_crossed moment_draws extra_frames_allowed extra_frames_clause reference_name
    local reference_allowance reference_clause listed_breach joined_breaches budget_noun unjudgeable_reason
    local motion_word_index=$(( PERF_ENABLED_RECORD_WORD_COUNT + PERF_COCKPIT_RECORD_WORD_COUNT ))
    local expected_argument_count=$(( 3 + ${#PERF_POINTER_STATE_NAMES[@]} ))
    local -a pointer_records=("${@:4}") record_words state_breaches breaches=()
    local -A count_record_by_state=()
    if (( $# != expected_argument_count )); then
        unjudgeable_reason="wanted the disabled state's two counts, visible-busy's record and a record per pointer"
        print_unjudgeable_pointer "$unjudgeable_reason state ($expected_argument_count arguments), got $#"
        return "$EXIT_REFUSED"
    fi
    if ! are_counts "$disabled_major_collections" "$disabled_frames"; then
        unjudgeable_reason="the disabled state's counts are not whole numbers"
        print_unjudgeable_pointer "$unjudgeable_reason: '$disabled_major_collections' '$disabled_frames'"
        return "$EXIT_REFUSED"
    fi
    if unjudgeable_reason="$(why_count_record_unjudgeable "$PERF_VISIBLE_BUSY_STATE" "$visible_busy_record")"; then
        print_unjudgeable_pointer "$unjudgeable_reason"
        return "$EXIT_REFUSED"
    fi
    # Every record is checked before any is judged, as the other verdicts do.
    for state_index in "${!PERF_POINTER_STATE_NAMES[@]}"; do
        is_judgeable_pointer_record "${PERF_POINTER_STATE_NAMES[state_index]}" "${pointer_records[state_index]}" \
            || return "$EXIT_REFUSED"
        state_name="${PERF_POINTER_STATE_NAMES[state_index]}"
        read -r -a record_words <<<"${pointer_records[state_index]}"
        count_record_by_state["$state_name"]="${record_words[*]:0:PERF_ENABLED_RECORD_WORD_COUNT}"
    done
    count_record_by_state["$PERF_VISIBLE_BUSY_STATE"]="$visible_busy_record"
    for state_index in "${!PERF_POINTER_STATE_NAMES[@]}"; do
        state_name="${PERF_POINTER_STATE_NAMES[state_index]}"
        read -r -a record_words <<<"${pointer_records[state_index]}"
        steps_made="${record_words[motion_word_index]}"
        slots_crossed="${record_words[motion_word_index + 1]}"
        moment_draws="${record_words[motion_word_index + 2]}"
        extra_frames_allowed=0
        extra_frames_clause=""
        reference_clause=""
        case "$state_name" in
            "$PERF_POINTER_AWAY_STATE")
                reference_name="$PERF_VISIBLE_BUSY_STATE"
                reference_allowance="$PERF_POINTER_AWAY_FRAMES_OVER_VISIBLE_ALLOWANCE" ;;
            "$PERF_POINTER_PARKED_STATE")
                reference_name="$PERF_POINTER_AWAY_STATE"
                reference_allowance="$PERF_POINTER_PARKED_FRAMES_OVER_AWAY_ALLOWANCE" ;;
            "$PERF_POINTER_SWEEP_CONTROL_STATE")
                reference_name=""
                extra_frames_allowed="$steps_made"
                extra_frames_clause=" plus $steps_made for the $steps_made steps its pointer made" ;;
            *)
                reference_name="$PERF_POINTER_SWEEP_CONTROL_STATE"
                reference_allowance="$slots_crossed"
                reference_clause=" for the $slots_crossed slots of the CPU plot its pointer crossed" ;;
        esac
        mapfile -t state_breaches < <(perf_enabled_state_count_breaches "$state_name" "$disabled_major_collections" \
            "$disabled_frames" "$extra_frames_allowed" "$extra_frames_clause" \
            "${count_record_by_state["$state_name"]}")
        for listed_breach in "${state_breaches[@]}"; do
            # The sweep's frame bound is the one against its control alone.
            if [[ "$state_name" == "$PERF_POINTER_SWEEP_STATE" &&
                "$listed_breach" == "$PERF_FRAMES_PER_SAMPLE_BREACH_NAME: "* ]]; then
                continue
            fi
            breaches+=("$listed_breach")
        done
        if [[ -n "$reference_name" ]]; then
            mapfile -t state_breaches < <(perf_frames_over_reference_breach "$state_name" \
                "${count_record_by_state["$state_name"]}" "$reference_name" \
                "${count_record_by_state["$reference_name"]}" "$reference_allowance" "$reference_clause")
            breaches+=("${state_breaches[@]}")
        fi
        mapfile -t state_breaches < <(perf_cockpit_state_breaches "$state_name" \
            "${record_words[*]:PERF_ENABLED_RECORD_WORD_COUNT:PERF_COCKPIT_RECORD_WORD_COUNT}")
        breaches+=("${state_breaches[@]}")
        mapfile -t state_breaches < <(perf_moment_draws_breach "$state_name" "$moment_draws" "$slots_crossed")
        breaches+=("${state_breaches[@]}")
    done
    if (( ${#breaches[@]} == 0 )); then
        printf 'perf: pointer: PASS: every budget held with the pointer away, parked, sweeping off the cockpit and'
        printf ' sweeping the CPU plot\n'
        return 0
    fi
    joined_breaches="${breaches[0]}"
    for listed_breach in "${breaches[@]:1}"; do
        joined_breaches+="; $listed_breach"
    done
    budget_noun='budgets'
    (( ${#breaches[@]} == 1 )) && budget_noun='budget'
    printf 'perf: pointer: FAIL: %s pointer %s broken: %s\n' "${#breaches[@]}" "$budget_noun" "$joined_breaches"
    return "$EXIT_REQUEST_FAILED"
}

#######################################
# Print the breach of a pointer state's moment draws at the pointer, and
# nothing within them: pointer-parked's moment never draws at the pointer, its
# pointer staying on one slot, and pointer-sweep's draws at most once for each
# slot its pointer crossed, the moment never dismissed in between. The states
# off the cockpit count none. Pure; the draws are ones
# why_moment_draws_unjudgeable passes.
# Arguments:
#   $1 - state name
#   $2 - its moment draws
#   $3 - the slots of the CPU plot its pointer crossed
#######################################
perf_moment_draws_breach() {
    local state_name="$1" moment_draws="$2" slots_crossed="$3"
    case "$state_name" in
        "$PERF_POINTER_PARKED_STATE")
            (( moment_draws == 0 )) && return 0
            printf "moment-draws: %s's moment drew %s times at the pointer, where its pointer stayed on one slot" \
                "$state_name" "$moment_draws"
            printf ' of the CPU plot\n' ;;
        "$PERF_POINTER_SWEEP_STATE")
            (( moment_draws <= slots_crossed )) && return 0
            printf "moment-draws: %s's moment drew %s times at the pointer, more than once for each of the %s slots" \
                "$state_name" "$moment_draws" "$slots_crossed"
            printf ' of the CPU plot its pointer crossed\n' ;;
    esac
    return 0
}

#######################################
# perf --pointer's verdict line (perf_pointer_verdict), on the disabled state's
# counts, visible-busy's record and each pointer state's records as perf kept
# them; returns its status.
#######################################
judge_perf_pointer_states() {
    local state_index pointer_record visible_busy_record=""
    local -a pointer_records=()
    for state_index in "${!PERF_ENABLED_STATE_NAMES[@]}"; do
        if [[ "${PERF_ENABLED_STATE_NAMES[state_index]}" == "$PERF_VISIBLE_BUSY_STATE" ]]; then
            visible_busy_record="${PERF_ENABLED_STATE_RECORDS[state_index]:-}"
        fi
    done
    for state_index in "${!PERF_POINTER_COUNT_RECORDS[@]}"; do
        pointer_record="${PERF_POINTER_COUNT_RECORDS[state_index]} ${PERF_POINTER_COCKPIT_RECORDS[state_index]:-}"
        pointer_record+=" ${PERF_POINTER_MOTION_RECORDS[state_index]:-}"
        pointer_records+=("$pointer_record")
    done
    perf_pointer_verdict "$PERF_DISABLED_MAJOR_COLLECTIONS" "$PERF_DISABLED_FRAMES" "$visible_busy_record" \
        "${pointer_records[@]}"
}

#######################################
# Print the worse of two verdicts' statuses: a broken budget (1) before a
# verdict that could not judge (2), either before a pass (0). A breach found is
# a breach, whatever else could not be judged.
# Arguments:
#   $1 - one verdict's status
#   $2 - the other's
#######################################
worse_verdict_status() {
    if (( $1 == EXIT_REQUEST_FAILED || $2 == EXIT_REQUEST_FAILED )); then
        printf '%s' "$EXIT_REQUEST_FAILED"
    elif (( $1 != 0 || $2 != 0 )); then
        printf '%s' "$EXIT_REFUSED"
    else
        printf '0'
    fi
}

#######################################
# perf's end: the count verdict, then the cockpit verdict, each its own line,
# from the readings perf kept; returns the worse status (worse_verdict_status).
# In a card-alone run (PERF_IS_CARD_ALONE) the cockpit line says the layer's
# budgets were not judged, and the fallback verdict judges the one cockpit
# budget the card has without a layer, the fallback timers
# (perf_card_alone_fallback_verdict). In a --pointer run (PERF_IS_POINTER_RUN)
# the pointer verdict follows, its own line, and the worst of the three is
# returned.
#######################################
judge_perf_run() {
    local count_status cockpit_status pointer_status run_status
    perf_count_verdict "$PERF_DISABLED_MAJOR_COLLECTIONS" "$PERF_DISABLED_FRAMES" "${PERF_ENABLED_STATE_RECORDS[@]}"
    count_status=$?
    if [[ "$PERF_IS_CARD_ALONE" == true ]]; then
        printf "perf: cockpit: the layer's budgets not judged: the run started no cockpit service (%s), so no state" \
            "$NO_COCKPIT_OPTION"
        printf ' drew a layer\n'
        perf_card_alone_fallback_verdict "${PERF_CARD_ALONE_FALLBACK_RECORDS[@]}"
        cockpit_status=$?
    else
        perf_cockpit_verdict "${PERF_COCKPIT_STATE_RECORDS[@]}"
        cockpit_status=$?
    fi
    run_status="$(worse_verdict_status "$count_status" "$cockpit_status")"
    if [[ "$PERF_IS_POINTER_RUN" == true ]]; then
        judge_perf_pointer_states
        pointer_status=$?
        run_status="$(worse_verdict_status "$run_status" "$pointer_status")"
    fi
    return "$run_status"
}

#######################################
# Measure one state: request its scenario (so every run sees the same input),
# run its setup steps, wait PERF_WARM_UP_SECONDS, attach or reset the probe for
# it, measure one window with no eval running, read the probe, then keep and
# print the readings; for an enabled state, then read and keep the cockpit's
# facts too (read-cockpit), still after the window, or in a card-alone run
# check that there is no layer.
# Arguments:
#   $1 - run directory
#   $2 - verified private bus address
#   $3 - the nested shell's pid
#   $4 - state name
#   $5 - its scenario
#   $@ - its setup steps' JavaScript, in order
#######################################
measure_perf_state() {
    local run_dir="$1" address="$2" shell_pid="$3" state_name="$4" scenario_name="$5" setup_js cockpit_answer
    local attach_request="$PERF_PROBE_ATTACH_ENABLED_REQUEST" probe_mode="$PERF_PROBE_ENABLED_MODE" probe_answer
    local settling_note="$scenario_name input, $PERF_WARM_UP_SECONDS s to settle, then a $PERF_WINDOW_SECONDS s window"
    shift 5
    note "perf: $state_name: $settling_note"
    request_perf_scenario "$run_dir" "$scenario_name"
    for setup_js in "$@"; do
        run_perf_step "$address" "set up $state_name" "$setup_js"
    done
    sleep "$PERF_WARM_UP_SECONDS"
    if [[ "$state_name" == "$PERF_DISABLED_STATE" ]]; then
        attach_request="$PERF_PROBE_ATTACH_DISABLED_REQUEST"
        probe_mode="$PERF_PROBE_DISABLED_MODE"
    fi
    run_perf_probe "$address" "$attach_request" "$probe_mode" >/dev/null
    measure_perf_window "$run_dir" "$shell_pid"
    probe_answer="$(run_perf_probe "$address" "$PERF_PROBE_READ_REQUEST" "$probe_mode")" || exit "$EXIT_REFUSED"
    record_perf_state "$state_name" "$probe_answer"
    [[ "$state_name" == "$PERF_DISABLED_STATE" ]] && return 0
    cockpit_answer="$(run_perf_probe "$address" "$PERF_PROBE_READ_COCKPIT_REQUEST" "$probe_mode")" \
        || exit "$EXIT_REFUSED"
    if [[ "$PERF_IS_CARD_ALONE" == true ]]; then
        record_perf_card_alone_state "$state_name" "$cockpit_answer"
    else
        record_perf_cockpit_state "$state_name" "$cockpit_answer"
    fi
}

#######################################
# Print the sweep's path over the CPU plot, as "<start x> <y> <step px> <end x>
# <y>", the step to PERF_SWEEP_STEP_DECIMALS decimals and the rest to a
# thousandth of a pixel, trailing zeros dropped: a third of a slot a step
# (PERF_SWEEP_STEPS_PER_SLOT; a slot is the Samples' spacing, the plot's width
# over PERF_PLOT_SLOT_COUNT - 1), PERF_SWEEP_STEP_COUNT steps from a third of a
# slot in from the plot's left edge, at mid-height. The shell puts point k at
# the start plus k steps, so each point is the plot's left edge plus k + 1
# thirds of a slot, rounded once with the start: the step's own rounding,
# multiplied by k, stays under a millionth of a pixel. By the slot rule the
# extension reads the pointer with (the Sample nearest the pointer's x,
# round(x / width * (PERF_PLOT_SLOT_COUNT - 1)) from the left edge), each step
# crosses at most one slot, no point lies on a slot's edge, and the last point,
# a third of a slot in from the right edge, is in the last slot. The end is the
# start plus the steps, as the shell's sweep goes, to a thousandth. Fail,
# printing nothing, for a word that is not a number,
# a plot with no height, or one narrower than a pixel a slot (its width under
# PERF_PLOT_SLOT_COUNT - 1: the moment's places at its slots could not all be
# told apart). Pure.
# Arguments:
#   $1 - the plot's left edge, in stage pixels
#   $2 - its top edge
#   $3 - its width
#   $4 - its height
#######################################
perf_sweep_path() {
    local plot_number
    (( $# == 4 )) || return 1
    for plot_number in "$@"; do
        [[ "$plot_number" =~ $PERF_PLOT_NUMBER_PATTERN ]] || return 1
    done
    awk -v plot_x="$1" -v plot_y="$2" -v plot_width="$3" -v plot_height="$4" \
        -v slot_count="$PERF_PLOT_SLOT_COUNT" -v steps_per_slot="$PERF_SWEEP_STEPS_PER_SLOT" \
        -v step_count="$PERF_SWEEP_STEP_COUNT" -v step_decimals="$PERF_SWEEP_STEP_DECIMALS" '
        function rounded_pixels(pixels, decimals) {
            return sprintf("%." decimals "f", pixels) + 0
        }
        function trimmed_pixels(pixels, decimals, pixels_text) {
            pixels_text = sprintf("%." decimals "f", pixels)
            sub(/\.?0+$/, "", pixels_text)
            return pixels_text
        }
        BEGIN {
            if (plot_width < slot_count - 1 || plot_height <= 0)
                exit 1
            step_px = rounded_pixels(plot_width / (slot_count - 1) / steps_per_slot, step_decimals)
            start_x = rounded_pixels(plot_x + plot_width / (slot_count - 1) / steps_per_slot, 3)
            sweep_y = trimmed_pixels(plot_y + plot_height / 2, 3)
            printf "%s %s %s %s %s", trimmed_pixels(start_x, 3), sweep_y, trimmed_pixels(step_px, step_decimals),
                trimmed_pixels(start_x + step_count * step_px, 3), sweep_y
        }'
}

#######################################
# Print the slots of the CPU plot a sweep from one point to another crosses,
# going right: the slot of its last point less that of its first, each by the
# slot rule (perf_sweep_path), round(x / width * (PERF_PLOT_SLOT_COUNT - 1))
# from the plot's left edge, within 0 and PERF_PLOT_SLOT_COUNT - 1 as the
# extension keeps it. Fail, printing nothing, for a word that is not a number
# or a plot with no width. Pure.
# Arguments:
#   $1 - the plot's left edge, in stage pixels
#   $2 - its width
#   $3 - the sweep's first point's x
#   $4 - its last point's x
#######################################
perf_sweep_slots_crossed() {
    local sweep_number
    (( $# == 4 )) || return 1
    for sweep_number in "$@"; do
        [[ "$sweep_number" =~ $PERF_PLOT_NUMBER_PATTERN ]] || return 1
    done
    awk -v plot_x="$1" -v plot_width="$2" -v first_x="$3" -v last_x="$4" -v slot_count="$PERF_PLOT_SLOT_COUNT" '
        function slot_at(pixel_x, slot) {
            slot = int((pixel_x - plot_x) / plot_width * (slot_count - 1) + 0.5)
            if (slot < 0)
                return 0
            return slot > slot_count - 1 ? slot_count - 1 : slot
        }
        BEGIN {
            if (plot_width <= 0)
                exit 1
            printf "%d", slot_at(last_x) - slot_at(first_x)
        }'
}

#######################################
# Print the parked pointer's point on the CPU plot, as "<x> <y>", each to a
# thousandth of a pixel with trailing zeros dropped: the centre of slot
# PERF_PARKED_SLOT, PERF_PARKED_SLOT / (PERF_PLOT_SLOT_COUNT - 1) of the width
# in from the plot's left edge, half a slot from either of its edges by the
# slot rule (perf_sweep_path), at mid-height. Fail, printing nothing, for the
# plots perf_sweep_path has no path over. Pure.
# Arguments:
#   $1 - the plot's left edge, in stage pixels
#   $2 - its top edge
#   $3 - its width
#   $4 - its height
#######################################
perf_parked_point() {
    perf_sweep_path "$@" >/dev/null || return 1
    awk -v plot_x="$1" -v plot_y="$2" -v plot_width="$3" -v plot_height="$4" \
        -v slot_count="$PERF_PLOT_SLOT_COUNT" -v parked_slot="$PERF_PARKED_SLOT" '
        function trimmed_pixels(pixels, pixels_text) {
            pixels_text = sprintf("%.3f", pixels)
            sub(/\.?0+$/, "", pixels_text)
            return pixels_text
        }
        BEGIN {
            printf "%s %s", trimmed_pixels(plot_x + parked_slot * plot_width / (slot_count - 1)),
                trimmed_pixels(plot_y + plot_height / 2)
        }'
}

#######################################
# Print the control's path, as perf_sweep_path prints the sweep's: down the
# rest point's column, off the cockpit, PERF_SWEEP_STEP_COUNT steps of the
# sweep's own step, as given, centred on the rest point, the start to a
# thousandth of a pixel and the end the start plus the steps. Fail, printing
# nothing, for a
# word that is not a number, a step that is not positive, or a column whose
# start would be within PERF_CONTROL_SWEEP_TOP_CLEARANCE_PX of the stage's
# top, where the top bar is (the rest point is half way down the stage, so its
# end is then as far above the bottom). Pure.
# Arguments:
#   $1 - the rest point's x, in stage pixels
#   $2 - its y
#   $3 - the sweep's step, in pixels
#######################################
perf_control_sweep_path() {
    local control_number
    (( $# == 3 )) || return 1
    for control_number in "$@"; do
        [[ "$control_number" =~ $PERF_PLOT_NUMBER_PATTERN ]] || return 1
    done
    awk -v column_x="$1" -v rest_y="$2" -v step_px="$3" -v step_count="$PERF_SWEEP_STEP_COUNT" \
        -v top_clearance_px="$PERF_CONTROL_SWEEP_TOP_CLEARANCE_PX" '
        function trimmed_pixels(pixels, pixels_text) {
            pixels_text = sprintf("%.3f", pixels)
            sub(/\.?0+$/, "", pixels_text)
            return pixels_text
        }
        BEGIN {
            if (step_px <= 0)
                exit 1
            sweep_length_px = step_count * step_px
            start_y = sprintf("%.3f", rest_y - sweep_length_px / 2) + 0
            if (start_y < top_clearance_px)
                exit 1
            printf "%s %s %s %s %s", trimmed_pixels(column_x), trimmed_pixels(start_y), step_px,
                trimmed_pixels(column_x), trimmed_pixels(start_y + sweep_length_px)
        }'
}

#######################################
# Print the header's clause on the pointer states, for perf --pointer. Pure.
#######################################
perf_pointer_clause() {
    printf '; with %s, four more states with the cockpit visible and busy input: %s (the pointer off the cockpit),' \
        "$PERF_POINTER_OPTION" "$PERF_POINTER_AWAY_STATE"
    printf " %s (on the centre of the middle slot of the monitor tile's CPU plot), %s (down a column off the" \
        "$PERF_POINTER_PARKED_STATE" "$PERF_POINTER_SWEEP_CONTROL_STATE"
    printf " cockpit, in the sweep's"
    printf " steps) and %s (across that plot left to right through each of its %s slots, a third of a slot a step," \
        "$PERF_POINTER_SWEEP_STATE" "$PERF_PLOT_SLOT_COUNT"
    printf ' %s steps one every %s ms)' "$PERF_SWEEP_STEP_COUNT" "$PERF_SWEEP_STEP_INTERVAL_MS"
}

#######################################
# Succeed for a pointer state whose pointer sweeps: the control or the sweep.
# Arguments:
#   $1 - state name
#######################################
is_perf_sweep_state() {
    [[ "$1" == "$PERF_POINTER_SWEEP_CONTROL_STATE" || "$1" == "$PERF_POINTER_SWEEP_STATE" ]]
}

#######################################
# Succeed for a pointer state whose pointer is on the CPU plot, so that the
# plot's area is hovered and the moment under the pointer shows: the parked
# pointer or the sweep.
# Arguments:
#   $1 - state name
#######################################
is_perf_plot_pointer_state() {
    [[ "$1" == "$PERF_POINTER_PARKED_STATE" || "$1" == "$PERF_POINTER_SWEEP_STATE" ]]
}

#######################################
# Find the monitor tile's CPU plot as check cockpit finds a part
# (pointer-part's PERF_PLOT_PART, asked again while bad: a draw may still be
# on its way), and keep its rectangle (PERF_STATE_PLOT_RECT), the sweep's path
# over it (PERF_STATE_SWEEP_PATH) and the parked point on it
# (PERF_STATE_PARKED_POINT). Exit 2 when it cannot be found, or pointer-part
# gives no rectangle at least a pixel a slot wide and with a height. Needs
# CHECK_ADDRESS.
# Arguments:
#   $1 - state name, for the message
#######################################
find_perf_plot() {
    local state_name="$1" plot_options plot_rect_words sweep_path
    local -a plot_rect_numbers
    plot_options="$(part_options_json "$LAYER_SURFACE" "$PERF_PLOT_PART")"
    poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check pointer-part "$plot_options"
    [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]] \
        || die "perf could not find the CPU plot for $state_name: $CHECK_DETAIL"
    plot_rect_words="$(jq -r '.rect | [.x, .y, .width, .height] | map(tostring) | join(" ")' <<<"$CHECK_ANSWER" \
        2>/dev/null)"
    read -r -a plot_rect_numbers <<<"$plot_rect_words"
    sweep_path="$(perf_sweep_path "${plot_rect_numbers[@]}")" \
        || die "perf could not find the CPU plot for $state_name: pointer-part gave no rectangle at least a pixel a" \
            "slot wide ($(( PERF_PLOT_SLOT_COUNT - 1 )) px) and with a height: '$plot_rect_words'"
    PERF_STATE_PLOT_RECT="$plot_rect_words"
    PERF_STATE_SWEEP_PATH="$sweep_path"
    PERF_STATE_PARKED_POINT="$(perf_parked_point "${plot_rect_numbers[@]}")"
}

#######################################
# Put the pointer where a pointer state names, and wait until the shell has
# moved it there (drive_nested_pointer): pointer-away at the rest point
# (PERF_POINTER_REST_POINT); pointer-parked at the centre of the CPU plot's
# middle slot (perf_parked_point);
# the control at the top of its column (perf_control_sweep_path, its step the
# sweep's over the plot); pointer-sweep at its start, a third of a slot into
# the plot (find_perf_plot). Keeps the point in PERF_STATE_POINTER_POINT, and a
# sweep's path and direction in PERF_STATE_SWEEP_PATH and
# PERF_STATE_SWEEP_DIRECTION. Exit 2 when the plot cannot be found, the
# control's column does not fit below the top bar, or the pointer never
# arrives. Needs CHECK_ADDRESS.
# Arguments:
#   $1 - state name (one of PERF_POINTER_STATE_NAMES)
#######################################
place_perf_pointer() {
    local state_name="$1" pointer_x pointer_y rest_x rest_y step_px control_path
    PERF_STATE_PARKED_POINT=""
    PERF_STATE_PLOT_RECT=""
    PERF_STATE_SWEEP_PATH=""
    PERF_STATE_SWEEP_DIRECTION=""
    case "$state_name" in
        "$PERF_POINTER_AWAY_STATE")
            PERF_STATE_POINTER_POINT="$PERF_POINTER_REST_POINT" ;;
        "$PERF_POINTER_PARKED_STATE")
            find_perf_plot "$state_name"
            PERF_STATE_POINTER_POINT="$PERF_STATE_PARKED_POINT" ;;
        "$PERF_POINTER_SWEEP_CONTROL_STATE")
            find_perf_plot "$state_name"
            read -r rest_x rest_y <<<"$PERF_POINTER_REST_POINT"
            read -r _ _ step_px _ <<<"$PERF_STATE_SWEEP_PATH"
            control_path="$(perf_control_sweep_path "$rest_x" "$rest_y" "$step_px")" \
                || die "perf could not place the column of $state_name: $PERF_SWEEP_STEP_COUNT steps of $step_px px" \
                    "centred on ($rest_x, $rest_y) would start within $PERF_CONTROL_SWEEP_TOP_CLEARANCE_PX px of the" \
                    "stage's top, where the top bar is"
            PERF_STATE_SWEEP_PATH="$control_path"
            PERF_STATE_SWEEP_DIRECTION="$PERF_SWEEP_DOWN_DIRECTION"
            read -r pointer_x pointer_y _ <<<"$control_path"
            PERF_STATE_POINTER_POINT="$pointer_x $pointer_y" ;;
        *)
            find_perf_plot "$state_name"
            PERF_STATE_SWEEP_DIRECTION="$PERF_SWEEP_RIGHT_DIRECTION"
            read -r pointer_x pointer_y _ <<<"$PERF_STATE_SWEEP_PATH"
            PERF_STATE_POINTER_POINT="$pointer_x $pointer_y" ;;
    esac
    read -r pointer_x pointer_y <<<"$PERF_STATE_POINTER_POINT"
    drive_nested_pointer "$pointer_x" "$pointer_y" 0
    [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]] \
        || die "perf could not put the pointer where $state_name names: $CHECK_DETAIL"
}

#######################################
# Check that the CPU plot's hover is as a pointer state names (check cockpit's
# part-hover, the plot area's own hover): hovered with the pointer on the plot
# (is_perf_plot_pointer_state), not hovered with it off the cockpit. Otherwise
# print why, naming the state and when, and exit 2: a hover read otherwise
# (bad) as a state not set up as named, and one that could not be read (the
# shell not answering, the plot's area missing) as a hover it could not judge.
# Needs CHECK_ADDRESS.
# Arguments:
#   $1 - state name (one of PERF_POINTER_STATE_NAMES)
#   $2 - when it is read: PERF_BEFORE_WINDOW_WORDS or PERF_AFTER_WINDOW_WORDS
#######################################
check_perf_pointer_hover() {
    local state_name="$1" when_words="$2" is_hover_wanted=false hover_options
    is_perf_plot_pointer_state "$state_name" && is_hover_wanted=true
    hover_options="$(jq -cn --arg surface "$LAYER_SURFACE" --arg part "$PERF_PLOT_PART" \
        --argjson is_hovered "$is_hover_wanted" '{surface: $surface, part: $part, isHovered: $is_hovered}')"
    ask_check part-hover "$hover_options"
    case "$CHECK_VERDICT" in
        "$CHECK_OK_VERDICT") return 0 ;;
        "$CHECK_BAD_VERDICT")
            printf 'perf: could not measure %s: it was not set up as named: %s, %s\n' "$state_name" "$when_words" \
                "$CHECK_DETAIL" ;;
        *)
            printf "perf: could not measure %s: could not judge the CPU plot's hover %s: %s\n" "$state_name" \
                "$when_words" "$CHECK_DETAIL" ;;
    esac
    exit "$EXIT_REFUSED"
}

#######################################
# Ask a request of moment-probe.js (ask_nested).
# Arguments:
#   $1 - request
#######################################
ask_moment_probe() {
    ask_nested "$MOMENT_PROBE_PATH" "$MOMENT_PROBE_FUNCTION_NAME" "$1" '{}'
}

#######################################
# Start counting the moment's draws at the pointer for a plot state
# (moment-probe.js attach-moment), PERF_IS_MOMENT_ATTACHED set first, so that
# perf's exit ends the count whatever the answer. A moment the probe cannot
# find, or one not shown (isShown not true: a hidden moment draws nothing at
# the pointer, so its count would say nothing), is a count perf cannot take:
# print why, naming the state, and exit 2. Needs CHECK_ADDRESS.
# Arguments:
#   $1 - state name (pointer-parked or pointer-sweep)
#######################################
attach_perf_moment_count() {
    local state_name="$1"
    PERF_IS_MOMENT_ATTACHED=true
    ask_moment_probe "$MOMENT_PROBE_ATTACH_REQUEST"
    if [[ "$CHECK_VERDICT" != "$CHECK_OK_VERDICT" ]]; then
        printf "perf: could not measure %s: could not count its moment's draws: %s\n" "$state_name" "$CHECK_DETAIL"
        exit "$EXIT_REFUSED"
    fi
    if [[ "$(check_answer_field isShown)" != true ]]; then
        printf "perf: could not measure %s: could not count its moment's draws: the moment is not shown at the" \
            "$state_name"
        printf ' attach: %s\n' "$CHECK_DETAIL"
        exit "$EXIT_REFUSED"
    fi
}

#######################################
# Read the moment's draws at the pointer counted for a plot state
# (moment-probe.js read-moment), which ends the count, into
# PERF_STATE_MOMENT_DRAWS. A read that does not answer a whole count with the
# moment shown and no dismiss of it counted (no count attached, the moment
# gone or hidden by the read, the shell not answering) is a count perf cannot
# take, and a dismiss during the window one it cannot judge: a dismissed moment
# forgets its slot, so the next motion draws that slot again, shown again or
# not. Print why, naming the state, and exit 2; until a read answers, perf's
# exit is left to end the count. Needs CHECK_ADDRESS.
# Arguments:
#   $1 - state name (pointer-parked or pointer-sweep)
#######################################
read_perf_moment_draws() {
    local state_name="$1" moment_draws moment_dismisses
    local cannot_count_lead="perf: could not measure $state_name: could not count its moment's draws:"
    ask_moment_probe "$MOMENT_PROBE_READ_REQUEST"
    if [[ "$CHECK_VERDICT" != "$CHECK_OK_VERDICT" ]]; then
        printf '%s %s\n' "$cannot_count_lead" "$CHECK_DETAIL"
        exit "$EXIT_REFUSED"
    fi
    # The read answered, so it ended the count.
    PERF_IS_MOMENT_ATTACHED=false
    if [[ "$(check_answer_field isShown)" != true ]]; then
        printf '%s the moment is not shown at the read: %s\n' "$cannot_count_lead" "$CHECK_DETAIL"
        exit "$EXIT_REFUSED"
    fi
    moment_draws="$(check_answer_field pointerDraws)"
    if [[ ! "$moment_draws" =~ $WHOLE_NUMBER_PATTERN ]]; then
        printf "%s the count read is not a whole number: '%s'\n" "$cannot_count_lead" "$moment_draws"
        exit "$EXIT_REFUSED"
    fi
    moment_dismisses="$(check_answer_field dismisses)"
    if [[ ! "$moment_dismisses" =~ $WHOLE_NUMBER_PATTERN ]]; then
        printf "%s the dismisses read are not a whole number: '%s'\n" "$cannot_count_lead" "$moment_dismisses"
        exit "$EXIT_REFUSED"
    fi
    if (( moment_dismisses > 0 )); then
        printf '%s the moment was dismissed %s times during the window, so its %s draws' "$cannot_count_lead" \
            "$moment_dismisses" "$moment_draws"
        printf ' may hold a slot drawn again\n'
        exit "$EXIT_REFUSED"
    fi
    PERF_STATE_MOMENT_DRAWS="$moment_draws"
}

#######################################
# Start a sweeping state's sweep (pointer.js 'sweep'), from where the pointer
# was put, PERF_SWEEP_STEP_COUNT steps of its path's step, one every
# PERF_SWEEP_STEP_INTERVAL_MS, in its direction, on a timer of the nested
# shell's own, so that no Eval runs in the window; exit 2 when the shell does
# not start it.
# Arguments:
#   $1 - state name (the control or the sweep)
#######################################
start_perf_sweep() {
    local state_name="$1" start_x start_y step_px sweep_options
    read -r start_x start_y step_px _ <<<"$PERF_STATE_SWEEP_PATH"
    sweep_options="$(jq -cn --argjson x "$start_x" --argjson y "$start_y" --argjson step_px "$step_px" \
        --argjson step_count "$PERF_SWEEP_STEP_COUNT" --argjson step_interval_ms "$PERF_SWEEP_STEP_INTERVAL_MS" \
        --arg direction "$PERF_STATE_SWEEP_DIRECTION" \
        '{x: $x, y: $y, stepPx: $step_px, stepCount: $step_count, stepIntervalMs: $step_interval_ms,
          direction: $direction}')" \
        || die "perf could not start the sweep of $state_name: its path is not numbers: '$PERF_STATE_SWEEP_PATH'"
    ask_pointer sweep "$sweep_options"
    [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]] || die "perf could not start the sweep of $state_name: $CHECK_DETAIL"
}

#######################################
# After a pointer state's window, check that its pointer did as the state
# names, and keep the steps it made and the slots of the CPU plot it crossed
# in PERF_STATE_STEPS_MADE and PERF_STATE_SLOTS_CROSSED: a still pointer
# (pointer-away, pointer-parked) still at its point, no step and none crossed;
# a sweep done, every step made, its last no more than the window's length
# after the sweep began (the window starts after it, so the step came within
# the window, where the probe counted its frames), and the pointer at its last
# point: PERF_SWEEP_STEP_COUNT steps, and for pointer-sweep the slots its
# path's first and last points lie apart (perf_sweep_slots_crossed). Then the
# CPU plot's hover, as the
# state names (check_perf_pointer_hover). Otherwise print why, naming the
# state, and exit 2, as a state not set up as named. Needs CHECK_ADDRESS.
# Arguments:
#   $1 - state name (one of PERF_POINTER_STATE_NAMES)
#######################################
check_perf_pointer_end() {
    local state_name="$1" end_x end_y steps_made is_sweep_done last_step_after_start_ms start_x plot_x plot_width
    local window_ms=$(( PERF_WINDOW_SECONDS * MS_PER_SECOND ))
    local not_set_up_lead="perf: could not measure $state_name: it was not set up as named:"
    read -r end_x end_y <<<"$PERF_STATE_POINTER_POINT"
    PERF_STATE_STEPS_MADE=0
    PERF_STATE_SLOTS_CROSSED=0
    if is_perf_sweep_state "$state_name"; then
        ask_pointer sweep-read
        if [[ "$CHECK_VERDICT" != "$CHECK_OK_VERDICT" ]]; then
            printf '%s its sweep could not be read: %s\n' "$not_set_up_lead" "$CHECK_DETAIL"
            exit "$EXIT_REFUSED"
        fi
        steps_made="$(check_answer_field stepsMade)"
        is_sweep_done="$(check_answer_field isDone)"
        last_step_after_start_ms="$(check_answer_field lastStepAfterStartMs)"
        if [[ "$is_sweep_done" != true || "$steps_made" != "$PERF_SWEEP_STEP_COUNT" ]]; then
            printf '%s its sweep made %s of its %s steps by the end of the window\n' "$not_set_up_lead" \
                "$steps_made" "$PERF_SWEEP_STEP_COUNT"
            exit "$EXIT_REFUSED"
        fi
        if [[ ! "$last_step_after_start_ms" =~ $WHOLE_NUMBER_PATTERN ]] ||
            (( last_step_after_start_ms > window_ms )); then
            printf '%s its sweep made its last step %s ms after it started, more than the window'"'"'s %s s, so a' \
                "$not_set_up_lead" "$last_step_after_start_ms" "$PERF_WINDOW_SECONDS"
            printf ' step may have come after the window\n'
            exit "$EXIT_REFUSED"
        fi
        PERF_STATE_STEPS_MADE="$steps_made"
        read -r start_x _ _ end_x end_y <<<"$PERF_STATE_SWEEP_PATH"
        if [[ "$state_name" == "$PERF_POINTER_SWEEP_STATE" ]]; then
            read -r plot_x _ plot_width _ <<<"$PERF_STATE_PLOT_RECT"
            PERF_STATE_SLOTS_CROSSED="$(perf_sweep_slots_crossed "$plot_x" "$plot_width" "$start_x" "$end_x")" \
                || die "perf could not count the slots $state_name's path crosses: '$PERF_STATE_SWEEP_PATH' over" \
                    "'$PERF_STATE_PLOT_RECT'"
        fi
    fi
    ask_pointer at "$(jq -cn --argjson x "$end_x" --argjson y "$end_y" '{x: $x, y: $y}')"
    if [[ "$CHECK_VERDICT" != "$CHECK_OK_VERDICT" ]]; then
        printf '%s %s\n' "$not_set_up_lead" "$CHECK_DETAIL"
        exit "$EXIT_REFUSED"
    fi
    check_perf_pointer_hover "$state_name" "$PERF_AFTER_WINDOW_WORDS"
}

#######################################
# Print a pointer state's own line: where its pointer was, the CPU plot it
# pointed at (none off the cockpit) or the path it swept, the steps it made
# and the slots of the plot it crossed, on the plot the moment's draws at the
# pointer, and for pointer-sweep its CPU over the control's
# (PERF_POINTER_CONTROL_CPU_PERCENT; '-' when the control was not measured).
# Arguments:
#   $1 - state name (one of PERF_POINTER_STATE_NAMES)
#######################################
print_perf_pointer_line() {
    local state_name="$1" pointer_x pointer_y plot_x plot_y plot_width plot_height plot_words start_x start_y
    local step_px end_x end_y path_words steps_words motion_words cpu_over_control='-'
    read -r pointer_x pointer_y <<<"$PERF_STATE_POINTER_POINT"
    read -r plot_x plot_y plot_width plot_height <<<"$PERF_STATE_PLOT_RECT"
    read -r start_x start_y step_px end_x end_y <<<"$PERF_STATE_SWEEP_PATH"
    plot_words="the monitor tile's CPU plot, ${plot_width}x${plot_height} at ($plot_x, $plot_y)"
    path_words="from ($start_x, $start_y) to ($end_x, $end_y)"
    steps_words="$PERF_SWEEP_STEP_COUNT steps of $step_px px"
    motion_words="steps=$PERF_STATE_STEPS_MADE slots-crossed=$PERF_STATE_SLOTS_CROSSED"
    is_perf_plot_pointer_state "$state_name" && motion_words+=" moment-draws=$PERF_STATE_MOMENT_DRAWS"
    case "$state_name" in
        "$PERF_POINTER_AWAY_STATE")
            printf '%s: pointer at (%s, %s), off the cockpit; %s\n' "$state_name" "$pointer_x" "$pointer_y" \
                "$motion_words" ;;
        "$PERF_POINTER_PARKED_STATE")
            printf '%s: pointer at (%s, %s), the centre of slot %s of %s; %s\n' "$state_name" "$pointer_x" \
                "$pointer_y" "$PERF_PARKED_SLOT" "$plot_words" "$motion_words" ;;
        "$PERF_POINTER_SWEEP_CONTROL_STATE")
            printf "%s: pointer swept down %s, off the cockpit, %s one every %s ms, as %s's; %s\n" "$state_name" \
                "$path_words" "$steps_words" "$PERF_SWEEP_STEP_INTERVAL_MS" "$PERF_POINTER_SWEEP_STATE" \
                "$motion_words" ;;
        *)
            if [[ -n "$PERF_POINTER_CONTROL_CPU_PERCENT" ]]; then
                cpu_over_control="$(awk -v state_percent="$PERF_WINDOW_CPU_PERCENT" \
                    -v control_percent="$PERF_POINTER_CONTROL_CPU_PERCENT" \
                    'BEGIN { printf "%+.3f", state_percent - control_percent }')"
            fi
            printf '%s: pointer swept %s, left to right %s, %s (a third of a slot) one every %s ms; %s' \
                "$state_name" "$plot_words" "$path_words" "$steps_words" "$PERF_SWEEP_STEP_INTERVAL_MS" \
                "$motion_words"
            printf ' cpu-over-control=%s\n' "$cpu_over_control" ;;
    esac
}

#######################################
# Measure one pointer state as measure_perf_state measures visible-busy, which
# it follows: request its busy scenario, put the pointer where the state names
# (place_perf_pointer), wait PERF_WARM_UP_SECONDS, check the CPU plot's hover
# (check_perf_pointer_hover), on the plot start counting the moment's draws
# (attach_perf_moment_count, before the probe, so that no Eval of its own
# falls in the probe's count), attach the probe, start the sweep for the
# control and pointer-sweep alone, measure one window with no eval running,
# read the probe and the cockpit's facts, on the plot read the moment's draws
# (read_perf_moment_draws), check that the pointer stayed or swept as named and
# the plot's hover again (check_perf_pointer_end), then keep and print the
# readings, the cockpit's facts and a line of the pointer's own, its motion in
# PERF_POINTER_MOTION_RECORDS, and for the control its CPU in
# PERF_POINTER_CONTROL_CPU_PERCENT. Exit 2 at the first step that fails, with
# nothing kept under its name.
# Arguments:
#   $1 - run directory
#   $2 - verified private bus address
#   $3 - the nested shell's pid
#   $4 - state name (one of PERF_POINTER_STATE_NAMES)
#######################################
measure_perf_pointer_state() {
    local run_dir="$1" address="$2" shell_pid="$3" state_name="$4" probe_answer cockpit_answer
    local settling_note="$BUSY_SCENARIO_NAME input, the pointer put where it names, $PERF_WARM_UP_SECONDS s to settle,"
    settling_note+=" then a $PERF_WINDOW_SECONDS s window"
    note "perf: $state_name: $settling_note"
    request_perf_scenario "$run_dir" "$BUSY_SCENARIO_NAME"
    CHECK_ADDRESS="$address"
    place_perf_pointer "$state_name"
    sleep "$PERF_WARM_UP_SECONDS"
    check_perf_pointer_hover "$state_name" "$PERF_BEFORE_WINDOW_WORDS"
    PERF_STATE_MOMENT_DRAWS="$PERF_MOMENT_NOT_COUNTED_WORD"
    if is_perf_plot_pointer_state "$state_name"; then
        attach_perf_moment_count "$state_name"
    fi
    run_perf_probe "$address" "$PERF_PROBE_ATTACH_ENABLED_REQUEST" "$PERF_PROBE_ENABLED_MODE" >/dev/null
    # Started once the probe is attached, so the probe counts every frame of the sweep.
    if is_perf_sweep_state "$state_name"; then
        start_perf_sweep "$state_name"
    fi
    measure_perf_window "$run_dir" "$shell_pid"
    probe_answer="$(run_perf_probe "$address" "$PERF_PROBE_READ_REQUEST" "$PERF_PROBE_ENABLED_MODE")" \
        || exit "$EXIT_REFUSED"
    cockpit_answer="$(run_perf_probe "$address" "$PERF_PROBE_READ_COCKPIT_REQUEST" "$PERF_PROBE_ENABLED_MODE")" \
        || exit "$EXIT_REFUSED"
    if is_perf_plot_pointer_state "$state_name"; then
        read_perf_moment_draws "$state_name"
    fi
    check_perf_pointer_end "$state_name"
    record_perf_state "$state_name" "$probe_answer"
    record_perf_cockpit_state "$state_name" "$cockpit_answer"
    PERF_POINTER_MOTION_RECORDS+=("$PERF_STATE_STEPS_MADE $PERF_STATE_SLOTS_CROSSED $PERF_STATE_MOMENT_DRAWS")
    if [[ "$state_name" == "$PERF_POINTER_SWEEP_CONTROL_STATE" ]]; then
        PERF_POINTER_CONTROL_CPU_PERCENT="$PERF_WINDOW_CPU_PERCENT"
    fi
    print_perf_pointer_line "$state_name"
}

#######################################
# Measure perf's states in order: with --pointer (PERF_IS_POINTER_RUN), first
# rest the pointer off the cockpit at the rest point, kept from then for perf's
# exit to rest it again (restore_perf_pointer), so that every state from the
# disabled one on is measured with the pointer away; then the disabled state
# and the four enabled ones; then, with --pointer, the pointer states. Exit 2
# when the pointer cannot be rested, before any state is measured.
# Arguments:
#   $1 - run directory
#   $2 - verified private bus address
#   $3 - the nested shell's pid
#   $4 - the rest point, "<x> <y>" (pointer_rest_point; unused without --pointer)
#######################################
measure_perf_states() {
    local run_dir="$1" address="$2" shell_pid="$3" rest_point="$4" rest_x rest_y pointer_state_name
    if [[ "$PERF_IS_POINTER_RUN" == true ]]; then
        # From here, perf's exit rests the pointer at this point again (restore_perf_pointer).
        PERF_POINTER_REST_POINT="$rest_point"
        CHECK_ADDRESS="$address"
        read -r rest_x rest_y <<<"$rest_point"
        drive_nested_pointer "$rest_x" "$rest_y" 0
        [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]] \
            || die "perf could not rest the pointer off the cockpit, at ($rest_x, $rest_y), before the" \
                "$PERF_DISABLED_STATE state: $CHECK_DETAIL"
    fi
    measure_perf_state "$run_dir" "$address" "$shell_pid" "$PERF_DISABLED_STATE" "$IDLE_SCENARIO_NAME" \
        "$PERF_DISABLE_EXTENSION_JS"
    measure_perf_state "$run_dir" "$address" "$shell_pid" "$PERF_COVERED_IDLE_STATE" "$IDLE_SCENARIO_NAME" \
        "$PERF_ENABLE_EXTENSION_JS" "$PERF_COVER_CARD_JS"
    measure_perf_state "$run_dir" "$address" "$shell_pid" "$PERF_COVERED_BUSY_STATE" "$BUSY_SCENARIO_NAME"
    measure_perf_state "$run_dir" "$address" "$shell_pid" "$PERF_TOPBAR_HIDDEN_STATE" "$BUSY_SCENARIO_NAME" \
        "$PERF_HIDE_TOPBAR_JS"
    measure_perf_state "$run_dir" "$address" "$shell_pid" "$PERF_VISIBLE_BUSY_STATE" "$BUSY_SCENARIO_NAME" \
        "$PERF_SHOW_TOPBAR_JS" "$PERF_UNCOVER_CARD_JS"
    if [[ "$PERF_IS_POINTER_RUN" == true ]]; then
        for pointer_state_name in "${PERF_POINTER_STATE_NAMES[@]}"; do
            measure_perf_pointer_state "$run_dir" "$address" "$shell_pid" "$pointer_state_name"
        done
    fi
}

#######################################
# Print perf's header line: the measured shell, its run and the run's monitor
# size and scale (the guide's figures are for the default size at scale 1), and
# for a run started with --no-cockpit that it measures the card alone, then
# how each state is measured. Fail, printing nothing, when run_monitor_size or
# run_monitor_scale does.
# Arguments:
#   $1 - run directory
#   $2 - the nested gnome-shell's pid
#######################################
perf_header_line() {
    local run_dir="$1" shell_pid="$2" monitor_size monitor_scale header_line
    monitor_size="$(run_monitor_size "$run_dir")" || return 1
    monitor_scale="$(run_monitor_scale "$run_dir")" || return 1
    header_line="perf: nested gnome-shell $shell_pid of $run_dir, monitor $monitor_size at scale $monitor_scale;"
    if is_requested_in_run "$run_dir" "$NO_COCKPIT_RUN_VALUE_NAME"; then
        header_line+=" the card alone, no cockpit service ($NO_COCKPIT_OPTION);"
    fi
    header_line+=" each state: its scenario,"
    header_line+=" $PERF_WARM_UP_SECONDS s to settle, one $PERF_WINDOW_SECONDS s window with no eval running;"
    header_line+=" cpu is % of one core for the whole nested shell, the probe's own per-frame counting included,"
    header_line+=" reported and not gated; the counts are gated"
    printf '%s' "$header_line"
}

#######################################
# Print the header's clause on St's animations in the run. Pure.
# Arguments:
#   $1 - whether they are on: 'true' or 'false'
#######################################
perf_animations_clause() {
    if [[ "$1" == true ]]; then
        printf "; St's animations are on, so the fades of the mark, the plates and the bay are drawn and counted"
    else
        printf "; St's animations are off, so no fade of the mark, a plate or the bay is drawn or counted"
    fi
}

#######################################
# Print the header's clause naming the cards this pass expects the layer to
# draw (load_perf_fixture_cards). Pure.
#######################################
perf_fixture_cards_clause() {
    printf "; the cockpit is judged by the cards the run's fixture lays out as this pass starts: %s" \
        "$PERF_FIXTURE_DRAWN_CARD_IDS_WORD"
}

#######################################
# `perf`: measure a live run started with --gc-log --replay against the count
# budgets (see the header). Refuses (exit 2) before anything runs in the nested
# shell unless the run is a verified, live run of this script started with
# both options, its replay service runs, gnome-calculator is on PATH and the
# shell's log holds a collection line of the recorded gnome-shell. Exits 2 at
# an enabled state the probe does not find set up as it is named, the cockpit's
# included (in a run started with --no-cockpit: no layer at all). Returns
# judge_perf_run's status, the worse of the count verdict's and the cockpit
# verdict's (with --no-cockpit, the fallback verdict's in the cockpit's
# place; with --pointer, the pointer verdict's too): 0 within every
# budget, 1 a budget broken, 2 what could not be judged. With --pointer
# (PERF_IS_POINTER_RUN), refuses a run started with --no-cockpit before it acts,
# rests the pointer off the cockpit before the disabled state, and measures the
# pointer states after visible-busy (measure_perf_states).
#######################################
perf_subcommand() {
    local run_dir address shell_pid window_command_path window_count verdict_status header_line are_animations_on
    local rest_point=""
    require_tools stat
    run_dir="$(resolve_run_directory)" || exit "$EXIT_REFUSED"
    verified_run_suffix "$run_dir" >/dev/null || die "not a run directory of this script: $run_dir"
    is_requested_in_run "$run_dir" "$GC_LOG_RUN_VALUE_NAME" \
        || die "refusing: the run in $run_dir was not started with $GC_LOG_OPTION"
    is_requested_in_run "$run_dir" "$REPLAY_RUN_VALUE_NAME" \
        || die "refusing: the run in $run_dir was not started with $REPLAY_OPTION"
    address="$(live_run_session_address "$run_dir")" || exit "$EXIT_REFUSED"
    is_recorded_process_running "$run_dir" service \
        || die "refusing: the run's replay service is not running (see $run_dir/log/service.log)"
    # Looked for only now: a refusal above never depends on which tools are installed.
    require_tools "$PERF_WINDOW_COMMAND_NAME"
    require_tools busctl jq awk tail sort env mktemp mv
    window_command_path="$(command -v "$PERF_WINDOW_COMMAND_NAME")"
    # The pid is_nested_shell_live just verified as the run's gnome-shell (same start time, in the run's session).
    shell_pid="$(recorded_run_value "$run_dir" gnome-shell)"
    [[ "$shell_pid" =~ $POSITIVE_WHOLE_NUMBER_PATTERN ]] || die "refusing: the run has no recorded gnome-shell pid"
    has_collection_lines_of "$run_dir/log/shell.log" "$shell_pid" \
        || die "refusing: $run_dir/log/shell.log holds no collection line of the nested shell ($shell_pid):" \
            "is the GC log on?"

    header_line="$(perf_header_line "$run_dir" "$shell_pid")" \
        || die "refusing: the run's recorded monitor size or scale is not one (see $run_dir/state/run.values)"
    is_requested_in_run "$run_dir" "$NO_COCKPIT_RUN_VALUE_NAME" && PERF_IS_CARD_ALONE=true
    if [[ "$PERF_IS_CARD_ALONE" != true ]]; then
        load_perf_fixture_cards "$run_dir" \
            || die "refusing: cannot read the cards the run's fixture lays out ($run_dir/$COCKPIT_FIXTURE_RELATIVE_PATH)"
        header_line+="$(perf_fixture_cards_clause)"
        if is_checks_fixture_run "$run_dir"; then
            PERF_CHECKS_FIXTURE_PATH="$run_dir/$CHECKS_FIXTURE_RELATIVE_PATH"
        fi
    fi
    if [[ "$PERF_IS_POINTER_RUN" == true ]]; then
        [[ "$PERF_IS_CARD_ALONE" != true ]] \
            || die "refusing: perf $PERF_POINTER_OPTION points at the cockpit's monitor tile, and the run started no" \
                "cockpit service ($NO_COCKPIT_OPTION)"
        rest_point="$(pointer_rest_point "$run_dir")" \
            || die "refusing: the run's recorded monitor size or scale gives no rest point for the pointer"
    fi

    window_count="$(eval_in_nested_shell "$address" "$PERF_COUNT_WINDOWS_JS")" || exit "$EXIT_REFUSED"
    [[ "$window_count" == 0 ]] \
        || die "refusing: the nested session already has $window_count window(s); perf covers the card with its own"
    are_animations_on="$(eval_in_nested_shell "$address" "$PERF_ANIMATIONS_ENABLED_JS")" || exit "$EXIT_REFUSED"
    [[ "$are_animations_on" =~ $PERF_FACT_PATTERN ]] \
        || die "refusing: the nested shell's St animations setting reads '$are_animations_on', not true or false"
    header_line+="$(perf_animations_clause "$are_animations_on")"
    [[ "$PERF_IS_POINTER_RUN" == true ]] && header_line+="$(perf_pointer_clause)"
    # From here perf acts on the run: every exit, a failure, a breach or a signal included, puts it back.
    PERF_ADDRESS="$address"
    install_perf_exit_traps
    start_perf_window "$run_dir" "$address" "$window_command_path"
    wait_for_perf_window "$address" || die "the $PERF_WINDOW_COMMAND_NAME window did not open (see $run_dir/log/)"

    printf '%s\n' "$header_line"
    measure_perf_states "$run_dir" "$address" "$shell_pid" "$rest_point"
    judge_perf_run
    verdict_status=$?
    return "$verdict_status"
}

#######################################
# Print the shell log's faults past a byte offset, one per line, each led by
# its kind: an extension error (a line with the extension's or the cockpit's
# prefix and a CRITICAL or ERROR mark, or a stack header whose stack names the
# extension), a Clutter warning from a reparenting ("already has a parent",
# "needs an allocation"), or a Mutter warning from an activation with no
# timestamp ("timestamp of 0", "META_CURRENT_TIME used to choose focus
# window", "last_user_time" with "more recent" or "greater than comparison
# timestamp", "last_focus_time" with "greater than comparison timestamp").
# A stack header is a line holding "JS ERROR", "Unhandled promise rejection"
# or a GLib "-CRITICAL **" mark; its stack is the lines after it up to the next
# header or log record, at most JS_ERROR_STACK_LINES. Where the extension's
# faults are asked for, a Gjs, GLib, GLib-GObject, Clutter or St critical that
# no stack ties to the extension is printed as UNATTRIBUTED_LOG_LINE_KIND: it
# may be the extension's or another's. The shell's own startup criticals and
# its own rejection name no uuid, so they are neither. Only the kinds asked
# for. Fails when the log cannot be read: never no faults for a log it did not
# read.
# Arguments:
#   $1 - log path
#   $2 - the byte offset to read from
#   $3 - the kinds, comma-separated (extension, clutter, mutter)
#######################################
shell_log_faults() {
    local log_path="$1" start_offset="$2" fault_kinds="$3"
    [[ -r "$log_path" ]] || return 1
    tail -c "+$(( start_offset + 1 ))" "$log_path" | awk -v fault_kinds=",$fault_kinds," \
        -v extension_prefix="$EXTENSION_LOG_PREFIX" -v cockpit_prefix="$COCKPIT_LOG_PREFIX" \
        -v extension_uuid="$EXTENSION_UUID" -v stack_lines="$JS_ERROR_STACK_LINES" \
        -v unattributed_kind="$UNATTRIBUTED_LOG_LINE_KIND" '
        function wants(kind) { return index(fault_kinds, "," kind ",") > 0 }
        function is_extension_error_line() {
            return (index($0, extension_prefix) || index($0, cockpit_prefix)) &&
                (index($0, "CRITICAL") || index($0, "ERROR"))
        }
        function is_clutter_warning_line() {
            return index($0, "already has a parent") || index($0, "needs an allocation")
        }
        function is_mutter_warning_line() {
            return index($0, "timestamp of 0") ||
                index($0, "META_CURRENT_TIME used to choose focus window") ||
                (index($0, "last_user_time") &&
                    (index($0, "more recent") || index($0, "greater than comparison timestamp"))) ||
                (index($0, "last_focus_time") && index($0, "greater than comparison timestamp"))
        }
        # A line that may open a stack: a JS error, a rejected promise, a critical of any GLib domain.
        function is_stack_header_line() {
            return index($0, "JS ERROR") || index($0, "Unhandled promise rejection") || index($0, "-CRITICAL **")
        }
        # A critical of the toolkit: only a stack that names the extension makes it a fault of the extension.
        function is_toolkit_critical_line() {
            return $0 ~ /(^|[ :])(Gjs|GLib|GLib-GObject|Clutter|St)-CRITICAL \*\*/
        }
        # A line that begins another log record ("(prgname:pid): " from GLib, a message of a domain, a warning of
        # Mutter), which ends the stack before it: a line of the extension after a stack is not of that stack.
        function is_log_record_line() {
            return $0 ~ /^\([^()]*:[0-9]+\): / || $0 ~ /^[A-Za-z][A-Za-z0-9 _.-]*-(Message|INFO|DEBUG): / ||
                $0 ~ /^\*\* (Message|INFO|DEBUG): / || index($0, "Window manager warning:") == 1
        }
        # Ends the stack under way: a toolkit critical none of its lines tied to the extension is unattributed.
        function close_stack() {
            if (pending_header != "" && pending_is_toolkit_critical && wants("extension"))
                print unattributed_kind ": " pending_header
            pending_header = ""
            stack_lines_left = 0
        }
        is_stack_header_line() {
            close_stack()
            if (wants("extension") && (is_extension_error_line() || index($0, extension_uuid))) {
                print "extension: " $0
                next
            }
            if (is_clutter_warning_line()) {
                if (wants("clutter"))
                    print "clutter: " $0
                next
            }
            pending_header = $0
            pending_is_toolkit_critical = is_toolkit_critical_line()
            stack_lines_left = stack_lines
            next
        }
        stack_lines_left > 0 && is_log_record_line() { close_stack() }
        stack_lines_left > 0 {
            stack_lines_left--
            if (index($0, extension_uuid)) {
                if (wants("extension"))
                    print "extension: " pending_header
                pending_header = ""
                stack_lines_left = 0
            } else if (stack_lines_left == 0) {
                close_stack()
            }
        }
        wants("extension") && is_extension_error_line() { print "extension: " $0; next }
        wants("clutter") && is_clutter_warning_line() { print "clutter: " $0; next }
        wants("mutter") && is_mutter_warning_line() { print "mutter: " $0; next }
        END { close_stack() }'
}

#######################################
# Print how many lines of the shell log past a byte offset hold a text.
# Arguments:
#   $1 - log path
#   $2 - the byte offset to read from
#   $3 - the text
#######################################
count_log_lines_since() {
    [[ -r "$1" ]] || return 1
    tail -c "+$(( $2 + 1 ))" "$1" | awk -v needle="$3" 'index($0, needle) { line_count++ } END { print line_count + 0 }'
}

#######################################
# Print the shell log's size in bytes: the offset a later read starts from.
#######################################
check_shell_log_offset() {
    stat -c %s "$CHECK_RUN_DIR/log/shell.log" 2>/dev/null || printf '0'
}

#######################################
# Run one request of an in-shell file in the nested shell and print its JSON
# answer: the shared file's code where one is given, the file's code, then one
# call of its function with the request and its options, through Eval. The code
# is sent without its whole-line comments (WHOLE_LINE_COMMENTS_STRIPPER_AWK), so
# the check's files, mostly their own documentation, stay well inside what one
# Eval carries (EVAL_CODE_MAX_BYTES).
# Arguments:
#   $1 - verified private bus address
#   $2 - the file (COCKPIT_CHECK_PATH, COCKPIT_LAYOUT_CHECK_PATH or POINTER_SCRIPT_PATH)
#   $3 - the function it declares
#   $4 - request
#   $5 - options, as one JSON object
#   $6 - a file sent before it (COCKPIT_CHECK_TOOLS_PATH), or empty for none
#######################################
run_nested_request() {
    local address="$1" script_path="$2" function_name="$3" request="$4" options_json="$5" shared_path="${6:-}"
    local script_code shared_code=""
    if [[ -n "$shared_path" ]]; then
        shared_code="$(awk "$WHOLE_LINE_COMMENTS_STRIPPER_AWK" "$shared_path")"$'\n' \
            || { note "cannot read $shared_path"; return "$EXIT_REFUSED"; }
    fi
    script_code="$(awk "$WHOLE_LINE_COMMENTS_STRIPPER_AWK" "$script_path")" \
        || { note "cannot read $script_path"; return "$EXIT_REFUSED"; }
    eval_in_nested_shell "$address" "$shared_code$script_code"$'\n'"$function_name('$request', $options_json);"
}

#######################################
# Ask the nested shell one request of an in-shell file, on the run check
# cockpit, window or pointer acts on (CHECK_ADDRESS), and keep its answer:
# CHECK_ANSWER, CHECK_VERDICT and CHECK_DETAIL. An Eval that failed, or an
# answer with no verdict it knows, is could-not-judge.
# Arguments:
#   $1 - the file
#   $2 - the function it declares
#   $3 - request
#   $4 - options, as one JSON object (default {})
#   $5 - a file sent before it (COCKPIT_CHECK_TOOLS_PATH), or empty for none
#######################################
ask_nested() {
    local script_path="$1" function_name="$2" request="$3" options_json="${4:-}" shared_path="${5:-}"
    [[ -n "$options_json" ]] || options_json='{}'
    if ! CHECK_ANSWER="$(run_nested_request "$CHECK_ADDRESS" "$script_path" "$function_name" "$request" \
        "$options_json" "$shared_path")"; then
        CHECK_VERDICT="$CHECK_COULD_NOT_JUDGE_VERDICT"
        CHECK_DETAIL="the nested shell did not answer $request (see above)"
        return 0
    fi
    CHECK_VERDICT="$(jq -r '.verdict // empty' <<<"$CHECK_ANSWER" 2>/dev/null)"
    CHECK_DETAIL="$(jq -r '.detail // empty' <<<"$CHECK_ANSWER" 2>/dev/null)"
    case "$CHECK_VERDICT" in
        "$CHECK_OK_VERDICT" | "$CHECK_BAD_VERDICT" | "$CHECK_PENDING_VERDICT" | "$CHECK_COULD_NOT_JUDGE_VERDICT") ;;
        *)
            CHECK_VERDICT="$CHECK_COULD_NOT_JUDGE_VERDICT"
            CHECK_DETAIL="no verdict in the answer to $request: '$CHECK_ANSWER'" ;;
    esac
}

#######################################
# Succeed when a request of check cockpit is one the layout file holds
# (COCKPIT_LAYOUT_CHECK_REQUESTS).
# Arguments:
#   $1 - request
#######################################
is_layout_check_request() {
    local layout_requests=" ${COCKPIT_LAYOUT_CHECK_REQUESTS//$'\n'/ } "
    [[ -n "$1" && "$layout_requests" == *" $1 "* ]]
}

#######################################
# Ask a request of check cockpit (ask_nested): of the layout file where it holds
# the request, else of cockpit-check.js, each after the file both use.
# Arguments:
#   $1 - request
#   $2 - options, as one JSON object (default {})
#######################################
ask_check() {
    if is_layout_check_request "$1"; then
        ask_nested "$COCKPIT_LAYOUT_CHECK_PATH" "$COCKPIT_CHECK_FUNCTION_NAME" "$1" "${2:-}" "$COCKPIT_CHECK_TOOLS_PATH"
    else
        ask_nested "$COCKPIT_CHECK_PATH" "$COCKPIT_CHECK_FUNCTION_NAME" "$1" "${2:-}" "$COCKPIT_CHECK_TOOLS_PATH"
    fi
}

#######################################
# Ask a request of pointer.js (ask_nested).
# Arguments:
#   $1 - request
#   $2 - options, as one JSON object (default {})
#######################################
ask_pointer() {
    ask_nested "$POINTER_SCRIPT_PATH" "$POINTER_FUNCTION_NAME" "$@"
}

#######################################
# Ask a request again, every CHECK_POLL_INTERVAL_SECONDS, while its answer is
# bad or pending, at most a number of times; keeps the last answer. One still
# pending at the end is could-not-judge: what it waited for never came.
# Arguments:
#   $1 - how many times at most
#   $2 - ask_check or ask_pointer
#   $3 - request
#   $4 - options, as one JSON object (default {})
#######################################
poll_nested() {
    local attempt_limit="$1" ask_function="$2" attempt
    shift 2
    for (( attempt = 1; attempt <= attempt_limit; attempt++ )); do
        "$ask_function" "$@"
        [[ "$CHECK_VERDICT" == "$CHECK_BAD_VERDICT" || "$CHECK_VERDICT" == "$CHECK_PENDING_VERDICT" ]] || return 0
        (( attempt < attempt_limit )) && sleep "$CHECK_POLL_INTERVAL_SECONDS"
    done
    if [[ "$CHECK_VERDICT" == "$CHECK_PENDING_VERDICT" ]]; then
        CHECK_VERDICT="$CHECK_COULD_NOT_JUDGE_VERDICT"
        CHECK_DETAIL="still waiting after $attempt_limit tries: $CHECK_DETAIL"
    fi
}

#######################################
# Print one field of the last answer.
# Arguments:
#   $1 - field name
#######################################
check_answer_field() {
    jq -r --arg field_name "$1" '.[$field_name] // empty' <<<"$CHECK_ANSWER"
}

#######################################
# Start collecting one step's parts (note_answer, note_bad, note_unjudged).
#######################################
begin_check_step() {
    STEP_BAD_DETAILS=()
    STEP_UNJUDGED_DETAILS=()
}

#######################################
# Note, once, that the run's fixture could not be put back (restore_check_fixture),
# as a part of the step under way that could not be judged.
#######################################
note_fixture_not_restored() {
    [[ -n "$CHECK_FIXTURE_NOT_RESTORED_NOTE" ]] || return 0
    note_unjudged "$CHECK_FIXTURE_NOT_RESTORED_NOTE"
    CHECK_FIXTURE_NOT_RESTORED_NOTE=""
}

#######################################
# Count the last answer toward the step: bad and could-not-judge are kept.
#######################################
note_answer() {
    case "$CHECK_VERDICT" in
        "$CHECK_OK_VERDICT") ;;
        "$CHECK_BAD_VERDICT") STEP_BAD_DETAILS+=("$CHECK_DETAIL") ;;
        *) STEP_UNJUDGED_DETAILS+=("$CHECK_DETAIL") ;;
    esac
}

#######################################
# Keep a fault of the step.
# Arguments:
#   $1 - the fault
#######################################
note_bad() {
    STEP_BAD_DETAILS+=("$1")
}

#######################################
# Keep why a part of the step could not be judged.
# Arguments:
#   $1 - why
#######################################
note_unjudged() {
    STEP_UNJUDGED_DETAILS+=("$1")
}

#######################################
# Print one step's line and count it: bad when any part was, else could not
# judge when any part could not be, else ok. A restore of the run's fixture
# that failed since the last step's line (in this step, or before it began)
# is a part of this step that could not be judged: it ran on a rewritten
# fixture.
# Arguments:
#   $1 - step name
#   $2 - what an ok line says
#######################################
end_check_step() {
    local step_name="$1" ok_detail="$2" joined_details
    note_fixture_not_restored
    if (( ${#STEP_BAD_DETAILS[@]} > 0 )); then
        joined_details="$(printf '%s; ' "${STEP_BAD_DETAILS[@]}")"
        CHECK_BAD_STEP_COUNT=$((CHECK_BAD_STEP_COUNT + 1))
        printf 'bad %s: %s\n' "$step_name" "${joined_details%; }"
    elif (( ${#STEP_UNJUDGED_DETAILS[@]} > 0 )); then
        joined_details="$(printf '%s; ' "${STEP_UNJUDGED_DETAILS[@]}")"
        CHECK_UNJUDGED_STEP_COUNT=$((CHECK_UNJUDGED_STEP_COUNT + 1))
        printf 'could not judge %s: %s\n' "$step_name" "${joined_details%; }"
    else
        CHECK_OK_STEP_COUNT=$((CHECK_OK_STEP_COUNT + 1))
        printf 'ok %s: %s\n' "$step_name" "$ok_detail"
    fi
}

#######################################
# A step of one request: ask it (polled when a number of tries is given) and
# print its line from the answer.
# Arguments:
#   $1 - step name
#   $2 - how many times at most (1 asks once)
#   $3 - request
#   $4 - options, as one JSON object (default {})
#######################################
check_step_of_request() {
    local step_name="$1" attempt_limit="$2"
    shift 2
    begin_check_step
    poll_nested "$attempt_limit" ask_check "$@"
    note_answer
    end_check_step "$step_name" "$CHECK_DETAIL"
}

#######################################
# Count the last answer toward a step that sets up the harness's own windows:
# anything but ok could not be judged, since it is no fault of the extension.
#######################################
note_setup_answer() {
    [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]] || STEP_UNJUDGED_DETAILS+=("$CHECK_DETAIL")
}

#######################################
# Print a could-not-judge line for each of several steps whose precondition is
# missing, so that every step has its line and the summary counts them all.
# Arguments:
#   $1 - why
#   $@ - the step names
#######################################
print_unjudged_steps() {
    local unjudged_reason="$1" step_name
    shift
    for step_name in "$@"; do
        begin_check_step
        note_unjudged "$unjudged_reason"
        end_check_step "$step_name" ''
    done
}

#######################################
# Note the faults of the shell log past an offset, of the kinds asked for, as a
# bad part of the step (how many, and the first SHOWN_LOG_FAULTS_LIMIT), and
# its toolkit criticals that no stack ties to the extension as a part that
# could not be judged (how many, and the first
# SHOWN_UNATTRIBUTED_LOG_LINES_LIMIT); a log it cannot read could not be
# judged, and it then fails.
# Arguments:
#   $1 - the byte offset to read from
#   $2 - the kinds, comma-separated
#######################################
note_shell_log_faults() {
    local fault_text fault_line shown_fault_lines shown_unattributed_lines unattributed_note
    local -a fault_lines=() unattributed_lines=()
    # Captured with its status: a read that failed (the log unreadable, tail or awk failing) is never "no faults".
    if ! fault_text="$(shell_log_faults "$CHECK_RUN_DIR/log/shell.log" "$1" "$2")"; then
        note_unjudged "cannot read $CHECK_RUN_DIR/log/shell.log past byte $1"
        return 1
    fi
    [[ -n "$fault_text" ]] || return 0
    while IFS= read -r fault_line; do
        if [[ "$fault_line" == "$UNATTRIBUTED_LOG_LINE_KIND: "* ]]; then
            unattributed_lines+=("${fault_line#"$UNATTRIBUTED_LOG_LINE_KIND: "}")
        else
            fault_lines+=("$fault_line")
        fi
    done <<<"$fault_text"
    if (( ${#fault_lines[@]} > 0 )); then
        shown_fault_lines="$(printf '%s | ' "${fault_lines[@]:0:SHOWN_LOG_FAULTS_LIMIT}")"
        note_bad "${#fault_lines[@]} line(s) in log/shell.log: $shown_fault_lines"
    fi
    if (( ${#unattributed_lines[@]} > 0 )); then
        shown_unattributed_lines="$(printf '%s | ' "${unattributed_lines[@]:0:SHOWN_UNATTRIBUTED_LOG_LINES_LIMIT}")"
        unattributed_note="${#unattributed_lines[@]} critical line(s) of the toolkit (Gjs, GLib, Clutter, St) in"
        unattributed_note+=" log/shell.log that no stack ties to the extension, so they may be its own:"
        note_unjudged "$unattributed_note $shown_unattributed_lines"
    fi
    return 0
}

#######################################
# Note the shell log's faults of some kinds since where this pass's log steps
# judge from (note_shell_log_faults); could not be judged when the run's state
# could not tell where that is. Fails when it read nothing.
# Arguments:
#   $1 - the kinds, comma-separated
#######################################
note_pass_log_faults() {
    if [[ -z "$CHECK_LOG_START_OFFSET" ]]; then
        note_unjudged "$CHECK_PASS_STATE_NOTE"
        return 1
    fi
    note_shell_log_faults "$CHECK_LOG_START_OFFSET" "$1"
}

#######################################
# Note a mismatch when the shell log past an offset holds a text other than a
# number of times.
# Arguments:
#   $1 - the byte offset to read from
#   $2 - the text
#   $3 - how many lines must hold it
#######################################
note_log_line_count() {
    local seen_count
    if ! seen_count="$(count_log_lines_since "$CHECK_RUN_DIR/log/shell.log" "$1" "$2")"; then
        note_unjudged "cannot read $CHECK_RUN_DIR/log/shell.log"
        return 0
    fi
    (( seen_count == $3 )) || note_bad "log/shell.log gained $seen_count line(s) with '$2', not $3"
}

#######################################
# Path of one of a run's window records.
# Arguments:
#   $1 - run directory
#   $2 - window title
#   $3 - WINDOW_PID_SUFFIX or WINDOW_STARTTIME_SUFFIX
#######################################
window_record_path() {
    printf '%s/%s/%s%s' "$1" "$WINDOWS_RELATIVE_DIR" "$2" "$3"
}

#######################################
# Succeed while a window the run recorded is still the process recorded: its
# pid runs with the start time recorded for it.
# Arguments:
#   $1 - run directory
#   $2 - window title
#######################################
is_recorded_window_running() {
    local window_pid="" window_starttime=""
    read -r window_pid 2>/dev/null <"$(window_record_path "$1" "$2" "$WINDOW_PID_SUFFIX")"
    read -r window_starttime 2>/dev/null <"$(window_record_path "$1" "$2" "$WINDOW_STARTTIME_SUFFIX")"
    [[ "$window_pid" =~ $POSITIVE_WHOLE_NUMBER_PATTERN && -n "$window_starttime" ]] || return 1
    [[ "$(starttime_of_process /proc "$window_pid")" == "$window_starttime" ]]
}

#######################################
# End a window the run recorded, only while it is still the process recorded,
# and forget it.
# Arguments:
#   $1 - run directory
#   $2 - window title
#######################################
end_recorded_window() {
    local window_pid=""
    if is_recorded_window_running "$1" "$2"; then
        read -r window_pid <"$(window_record_path "$1" "$2" "$WINDOW_PID_SUFFIX")"
        kill -TERM "$window_pid" 2>/dev/null
    fi
    rm -f -- "$(window_record_path "$1" "$2" "$WINDOW_PID_SUFFIX")" \
        "$(window_record_path "$1" "$2" "$WINDOW_STARTTIME_SUFFIX")"
}

#######################################
# End every window the run recorded (stop, and the supervisor's exit): they
# run outside the run's session, so its sweep never reaches them.
# Arguments:
#   $1 - run directory
#######################################
end_recorded_windows() {
    local pid_path window_title
    for pid_path in "$1/$WINDOWS_RELATIVE_DIR"/*"$WINDOW_PID_SUFFIX"; do
        [[ -e "$pid_path" ]] || continue
        window_title="${pid_path##*/}"
        end_recorded_window "$1" "${window_title%"$WINDOW_PID_SUFFIX"}"
    done
    return 0
}

#######################################
# Start a probe window (probe-window.js under gjs, which refuses outside a
# nested run) as a client of the nested shell only: the run's isolated
# environment plus its Wayland display, the Wayland backend and the run's
# private bus; in a session of its own, so the caller's terminal closing never
# ends it; logged to log/window-<title>.log. Records it by pid and start time
# under state/windows/, and sets OPENED_WINDOW_PID. TERM and INT are held
# until it is recorded, or ended for want of a record (hold_term_and_int):
# an exit finds a window only by its record.
# Arguments:
#   $1 - run directory
#   $2 - verified private bus address
#   $3 - window title
#   $4 - gjs's path
#######################################
start_probe_window() {
    local run_dir="$1" address="$2" window_title="$3" gjs_path="$4" window_starttime is_window_recorded=true
    build_isolated_env_command "$run_dir" || return 1
    (umask "$PRIVATE_UMASK" && mkdir -p "$run_dir/$WINDOWS_RELATIVE_DIR") || return 1
    hold_term_and_int
    "${ISOLATED_ENV_COMMAND[@]}" "WAYLAND_DISPLAY=$NESTED_WAYLAND_DISPLAY" "GDK_BACKEND=$PROBE_WINDOW_GDK_BACKEND" \
        "DBUS_SESSION_BUS_ADDRESS=$address" setsid "$gjs_path" -m "$PROBE_WINDOW_SCRIPT_PATH" "$window_title" \
        </dev/null >"$run_dir/log/window-$window_title.log" 2>&1 &
    OPENED_WINDOW_PID=$!
    window_starttime="$(starttime_of_process /proc "$OPENED_WINDOW_PID")" || window_starttime=""
    if ! printf '%s\n' "$OPENED_WINDOW_PID" >"$(window_record_path "$run_dir" "$window_title" "$WINDOW_PID_SUFFIX")" ||
        ! printf '%s\n' "$window_starttime" >"$(window_record_path "$run_dir" "$window_title" \
            "$WINDOW_STARTTIME_SUFFIX")"; then
        end_unrecorded_window "$window_starttime"
        is_window_recorded=false
    fi
    take_held_signal
    [[ "$is_window_recorded" == true ]]
}

#######################################
# End the window start_probe_window just started when it could not be
# recorded (no stop or exit could find it by its record): only while it is
# still this shell's own child with the start time read at its launch.
# Arguments:
#   $1 - its start time, as read at launch (empty when it could not be read)
#######################################
end_unrecorded_window() {
    local launch_starttime="$1"
    if is_own_child_process "$OPENED_WINDOW_PID" && [[ -z "$launch_starttime" ||
        "$(starttime_of_process /proc "$OPENED_WINDOW_PID")" == "$launch_starttime" ]]; then
        kill -TERM "$OPENED_WINDOW_PID" 2>/dev/null
    fi
    note "could not record the window of pid $OPENED_WINDOW_PID, so it was ended"
}

#######################################
# Open a probe window (start_probe_window), name it in the run's fixture's
# focusReply (its pid the one candidate), and wait until the nested shell
# shows it. Refuses (2) a title already open; a window that does not appear is
# ended and forgotten (2). Needs CHECK_ADDRESS.
# Arguments:
#   $1 - run directory
#   $2 - window title
#   $3 - gjs's path
#######################################
open_probe_window() {
    local run_dir="$1" window_title="$2" gjs_path="$3" pid_options
    if is_recorded_window_running "$run_dir" "$window_title"; then
        note "a window titled $window_title is open already; stop closes it"
        return "$EXIT_REFUSED"
    fi
    if ! start_probe_window "$run_dir" "$CHECK_ADDRESS" "$window_title" "$gjs_path" ||
        ! replace_run_cockpit_fixture "$run_dir" "$WINDOW_FOCUS_REPLY_JQ" --argjson pid "$OPENED_WINDOW_PID"; then
        end_recorded_window "$run_dir" "$window_title"
        note "could not open the $window_title window, or name it in the run's fixture"
        return "$EXIT_REFUSED"
    fi
    # The sampler answers FocusSession from the fixture, and reads a rewrite only at its next tick: a click before
    # then would be answered with the window named before.
    sleep "$FIXTURE_RELOAD_WAIT_SECONDS"
    pid_options="$(jq -cn --argjson pid "$OPENED_WINDOW_PID" '{pid: $pid}')"
    poll_nested "$WINDOW_APPEAR_ATTEMPTS" ask_check window-shown "$pid_options"
    if [[ "$CHECK_VERDICT" != "$CHECK_OK_VERDICT" ]]; then
        end_recorded_window "$run_dir" "$window_title"
        note "the $window_title window did not appear (see $run_dir/log/window-$window_title.log): $CHECK_DETAIL"
        return "$EXIT_REFUSED"
    fi
}

#######################################
# Move the nested shell's virtual pointer to a point, then click there a
# number of times (0 for none), and wait until the shell has moved it. Keeps
# the last answer (CHECK_VERDICT): could-not-judge when it never arrived, since
# the headless backend may not take a virtual pointer. Needs CHECK_ADDRESS.
# Arguments:
#   $1 - x, in stage pixels
#   $2 - y
#   $3 - click count (0, 1 or 2)
#######################################
drive_nested_pointer() {
    local pointer_x="$1" pointer_y="$2" click_count="$3" pointer_request=move point_options
    (( click_count > 0 )) && pointer_request=click
    point_options="$(jq -cn --argjson x "$pointer_x" --argjson y "$pointer_y" --argjson click_count "$click_count" \
        '{x: $x, y: $y, clickCount: $click_count}')" || {
        CHECK_VERDICT="$CHECK_COULD_NOT_JUDGE_VERDICT"
        CHECK_DETAIL="not a point: '$pointer_x' '$pointer_y'"
        return 0
    }
    ask_pointer "$pointer_request" "$point_options"
    [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]] || return 0
    poll_nested "$POINTER_SETTLE_ATTEMPTS" ask_pointer at "$point_options"
    if [[ "$CHECK_VERDICT" == "$CHECK_BAD_VERDICT" ]]; then
        CHECK_VERDICT="$CHECK_COULD_NOT_JUDGE_VERDICT"
        CHECK_DETAIL="the pointer never reached ($pointer_x, $pointer_y), so the headless backend may not take a"
        CHECK_DETAIL+=" virtual pointer: $(check_answer_field detail)"
    fi
}

#######################################
# Point at, and click a number of times on, the first session row of a surface
# (the layer's Sessions tile, or the dropdown's). Keeps the last
# answer, and the row's tooltip text in CHECK_ROW_TOOLTIP_TEXT.
# Arguments:
#   $1 - LAYER_SURFACE or DROPDOWN_SURFACE
#   $2 - click count (0 to point only)
#######################################
point_at_session_row() {
    local surface="$1" click_count="$2" row_x row_y
    ask_check session-row-point "$(jq -cn --arg surface "$surface" '{surface: $surface}')"
    [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]] || return 0
    row_x="$(check_answer_field x)"
    row_y="$(check_answer_field y)"
    CHECK_ROW_TOOLTIP_TEXT="$(check_answer_field tooltipText)"
    drive_nested_pointer "$row_x" "$row_y" "$click_count"
}

#######################################
# Print the options naming a part of a surface: {surface, part}, and {pid}
# when a pid is given.
# Arguments:
#   $1 - LAYER_SURFACE or DROPDOWN_SURFACE
#   $2 - the part (tests/nested/cockpit-check.js pointer-part)
#   $3 - optional: the pid of the window whose app's row APP_ROW_PART is
#######################################
part_options_json() {
    if [[ -z "${3:-}" ]]; then
        jq -cn --arg surface "$1" --arg part "$2" '{surface: $surface, part: $part}'
        return
    fi
    jq -cn --arg surface "$1" --arg part "$2" --argjson pid "$3" '{surface: $surface, part: $part, pid: $pid}'
}

#######################################
# Point at, and click a number of times on, a part of a surface (pointer-part,
# asked again while bad: a draw may still be on its way). Keeps the last
# answer; whether the part shows in CHECK_PART_IS_SHOWN ("true", else empty:
# no "+N more" line shows, and none is then pointed at); the session a click
# on it goes to in CHECK_PART_SESSION_ID (empty for none); and its middle, where
# the pointer went, in CHECK_PART_X and CHECK_PART_Y.
# Arguments:
#   $1 - LAYER_SURFACE or DROPDOWN_SURFACE
#   $2 - the part
#   $3 - click count (0 to point only)
#   $4 - optional: for APP_ROW_PART, the pid of the window whose app's row it is
#######################################
point_at_part() {
    local surface="$1" part="$2" click_count="$3" window_pid="${4:-}"
    CHECK_PART_IS_SHOWN=""
    CHECK_PART_SESSION_ID=""
    CHECK_PART_X=""
    CHECK_PART_Y=""
    poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check pointer-part "$(part_options_json "$surface" "$part" "$window_pid")"
    [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]] || return 0
    CHECK_PART_IS_SHOWN="$(check_answer_field isShown)"
    CHECK_PART_SESSION_ID="$(check_answer_field sessionId)"
    [[ "$CHECK_PART_IS_SHOWN" == true ]] || return 0
    CHECK_PART_X="$(check_answer_field x)"
    CHECK_PART_Y="$(check_answer_field y)"
    drive_nested_pointer "$CHECK_PART_X" "$CHECK_PART_Y" "$click_count"
}

#######################################
# One step of a part's tooltip: point at the part, then wait for its tooltip to
# show the extension's own words for it, above it, the part's look unchanged
# (part-tooltip). A part that does not show (no "+N more" line, the tile
# listing every session) has no tooltip: pointer-part's answer is the step's.
# Arguments:
#   $1 - step name
#   $2 - LAYER_SURFACE or DROPDOWN_SURFACE
#   $3 - the part
#   $4 - what an ok line says
#######################################
check_part_tooltip_step() {
    local step_name="$1" surface="$2" part="$3" ok_detail="$4"
    begin_check_step
    point_at_part "$surface" "$part" 0
    note_answer
    if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" && "$CHECK_PART_IS_SHOWN" != true ]]; then
        end_check_step "$step_name" "$CHECK_DETAIL"
        return 0
    fi
    if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]]; then
        poll_nested "$TOOLTIP_APPEAR_ATTEMPTS" ask_check part-tooltip "$(part_options_json "$surface" "$part")"
        note_answer
    fi
    end_check_step "$step_name" "$ok_detail"
}

#######################################
# Click a surface's "Waiting on you" once (the dropdown's closes its menu
# first), wait until the probe window has the focus, then read the FocusSession
# count armed before it: one call, for the session pointer-part named as the
# one waiting longest. Each answer is noted; the count is read even when the
# click was not made, so its wrap is always taken off. Sets
# CHECK_WAITING_CLICK_MADE to 1 once the click was made, else empty.
# Arguments:
#   $1 - LAYER_SURFACE or DROPDOWN_SURFACE
#######################################
click_waiting_and_expect_probe_focused() {
    local surface="$1" read_options
    CHECK_WAITING_CLICK_MADE=""
    point_at_part "$surface" waiting 1
    note_answer
    if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]]; then
        CHECK_WAITING_CLICK_MADE=1
        if [[ "$surface" == "$DROPDOWN_SURFACE" ]]; then
            poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check dropdown-closed
            note_answer
        fi
        poll_nested "$FOCUS_ANSWER_ATTEMPTS" ask_check focused-window "$(pid_options_json "$CHECK_PROBE_PID")"
        note_answer
    fi
    read_options="$(jq -cn --arg session_id "$CHECK_PART_SESSION_ID" \
        '{expectedCount: 1, expectedSessionId: $session_id}')"
    ask_check focus-calls-read "$read_options"
    note_answer
}

#######################################
# Print the options naming one window: {pid}.
# Arguments:
#   $1 - pid
#######################################
pid_options_json() {
    jq -cn --argjson pid "$1" '{pid: $pid}'
}

#######################################
# Rewrite the run's fixture, then give the cockpit service and the sampler time
# to read it again (FIXTURE_RELOAD_WAIT_SECONDS); a rewrite that fails is noted
# as could not be judged.
# Arguments:
#   $1 - jq program
#   $@ - jq's arguments
#######################################
rewrite_check_fixture() {
    if ! replace_run_cockpit_fixture "$CHECK_RUN_DIR" "$@"; then
        note_unjudged "could not rewrite the run's fixture"
        return 1
    fi
    sleep "$FIXTURE_RELOAD_WAIT_SECONDS"
}

#######################################
# Put the run's fixture back as start wrote it (window candidates empty) and
# give the cockpit service and the sampler time to read it.
#######################################
restore_check_fixture() {
    if ! restore_run_cockpit_fixture "$CHECK_RUN_DIR"; then
        note "could not restore the run's fixture"
        CHECK_FIXTURE_NOT_RESTORED_NOTE="the run's fixture could not be put back as start wrote it, so this step ran"
        CHECK_FIXTURE_NOT_RESTORED_NOTE+=" on a rewritten one"
    fi
    sleep "$FIXTURE_RELOAD_WAIT_SECONDS"
}

#######################################
# Begin this pass of check cockpit in its run: its number (one more than the
# run's last recorded pass, 1 with none recorded), recorded; and the shell
# log's offset its log steps judge from: where the last pass's log step read
# to (CHECK_LOG_READ_OFFSET_RUN_VALUE_NAME), 0 with none recorded (the enable's
# reparenting is at the run's start). A state that cannot be read, or holds no
# number where one is recorded, tells neither: never "the first pass"
# (CHECK_PASS_STATE_NOTE). A number that cannot be recorded is noted
# (CHECK_PASS_NUMBER_NOTE): a later pass could take it again.
#######################################
begin_check_pass() {
    local previous_pass_number="" log_read_offset=""
    CHECK_PASS_NUMBER=""
    CHECK_LOG_START_OFFSET=""
    CHECK_PASS_STATE_NOTE=""
    CHECK_PASS_NUMBER_NOTE=""
    if ! previous_pass_number="$(read_recorded_run_value "$CHECK_RUN_DIR" "$CHECK_PASS_RUN_VALUE_NAME")" ||
        ! log_read_offset="$(read_recorded_run_value "$CHECK_RUN_DIR" "$CHECK_LOG_READ_OFFSET_RUN_VALUE_NAME")"; then
        CHECK_PASS_STATE_NOTE="cannot read the run's state ($CHECK_RUN_DIR/state/run.values): which pass of the run"
        CHECK_PASS_STATE_NOTE+=" this is, and where an earlier pass's log step read the shell log to, cannot be told"
        return 0
    fi
    # Never recorded: the run's first pass, and no pass's log step has read the log yet.
    : "${previous_pass_number:=0}" "${log_read_offset:=0}"
    if [[ ! "$previous_pass_number" =~ $WHOLE_NUMBER_PATTERN || ! "$log_read_offset" =~ $WHOLE_NUMBER_PATTERN ]]; then
        CHECK_PASS_STATE_NOTE="the run's state holds '$previous_pass_number' as the last pass's number and"
        CHECK_PASS_STATE_NOTE+=" '$log_read_offset' as where its log step read to: which pass this is cannot be told"
        return 0
    fi
    CHECK_PASS_NUMBER=$((previous_pass_number + 1))
    CHECK_LOG_START_OFFSET="$log_read_offset"
    if ! record_run_value "$CHECK_RUN_DIR" "$CHECK_PASS_RUN_VALUE_NAME" "$CHECK_PASS_NUMBER"; then
        CHECK_PASS_NUMBER_NOTE="cannot record this pass's number ($CHECK_PASS_NUMBER) in the run's state: a later"
        CHECK_PASS_NUMBER_NOTE+=" pass would take it again"
    fi
}

#######################################
# Print the nested shell's monotonic clock in µs (GLib.get_monotonic_time, the
# clock the extension's log limiter keeps time by); fail when it cannot be read.
#######################################
nested_monotonic_usec() {
    local monotonic_usec
    ask_check monotonic-time
    monotonic_usec="$(check_answer_field monotonicUsec)"
    [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" && "$monotonic_usec" =~ $POSITIVE_WHOLE_NUMBER_PATTERN ]] || return 1
    printf '%s' "$monotonic_usec"
}

#######################################
# Print why a reason's log line cannot be judged in this pass: an earlier pass
# of this run had it logged (by the time it recorded) less than
# EXTENSION_LOG_REPEAT_INTERVAL_USEC ago, by the nested shell's clock, so the
# extension's limiter cannot have let it through again (naming how long is
# left); or that time, or the clock, cannot be read. Print nothing when it can
# be judged (no earlier pass judged it, or the interval has passed).
# Arguments:
#   $1 - the run value an earlier pass recorded the time under
#######################################
limiter_closed_reason() {
    local logged_usec now_usec reopen_usec left_seconds interval_seconds
    if ! logged_usec="$(read_recorded_run_value "$CHECK_RUN_DIR" "$1")"; then
        printf "cannot tell whether the extension's log limiter has let this line through again since an earlier pass"
        printf " of this run: the run's state (%s) cannot be read" "$CHECK_RUN_DIR/state/run.values"
        return 0
    fi
    [[ -n "$logged_usec" ]] || return 0
    if [[ ! "$logged_usec" =~ $POSITIVE_WHOLE_NUMBER_PATTERN ]] || ! now_usec="$(nested_monotonic_usec)"; then
        printf "cannot tell whether the extension's log limiter has let this line through again since an earlier pass"
        printf ' of this run: the time it was logged, or the nested shell'"'"'s clock, cannot be read'
        return 0
    fi
    reopen_usec=$((logged_usec + EXTENSION_LOG_REPEAT_INTERVAL_USEC))
    (( now_usec >= reopen_usec )) && return 0
    interval_seconds=$((EXTENSION_LOG_REPEAT_INTERVAL_USEC / USEC_PER_SECOND))
    left_seconds=$(( (reopen_usec - now_usec + USEC_PER_SECOND - 1) / USEC_PER_SECOND ))
    printf 'the extension logs this line at most once per %s s, across disable and enable, and an earlier pass' \
        "$interval_seconds"
    printf ' of this run had it logged: it can be judged again in %s s' "$left_seconds"
}

#######################################
# Record, under a run value, by when this pass's line for a reason will have
# been logged: the nested shell's clock now plus NO_ACTIVATION_WAIT_SECONDS,
# the step's wait. Recorded before the click, so that a pass ended in the
# middle of the step still holds a later pass to the limiter;
# UNKNOWN_TIME_WORD when the clock cannot be read. Fails when it cannot be
# recorded.
# Arguments:
#   $1 - the run value
#######################################
record_limited_line_time() {
    local now_usec logged_by_usec="$UNKNOWN_TIME_WORD"
    now_usec="$(nested_monotonic_usec)" && logged_by_usec=$((now_usec + NO_ACTIVATION_WAIT_SECONDS * USEC_PER_SECOND))
    record_run_value "$CHECK_RUN_DIR" "$1" "$logged_by_usec"
}

#######################################
# Print composition-geometry's options for a fixture's layout
# (COMPOSITION_OPTIONS_JQ: its captions, and its cards among
# COCKPIT_KNOWN_CARD_IDS_JSON and not), as one JSON object. Fails when the
# layout cannot be read.
# Arguments:
#   $1 - fixture path
#######################################
fixture_composition_options() {
    jq -c --argjson known "$COCKPIT_KNOWN_CARD_IDS_JSON" "$COMPOSITION_OPTIONS_JQ" "$1" 2>/dev/null
}

#######################################
# Read the composition options this pass of check cockpit judges by
# (CHECK_COMPOSITION_BASE_OPTIONS) from the run's fixture as the services serve
# it when the check starts, before any step rewrites it; and succeed only when
# its layout equals that of the start copy (COCKPIT_FIXTURE_START_RELATIVE_PATH)
# as it is now, which every step puts back: a caller judges another layout by
# editing both copies first. Fails, leaving the options empty, when the
# fixture's layout cannot be read or is another.
#######################################
read_check_composition_options() {
    local fixture_path="$CHECK_RUN_DIR/$COCKPIT_FIXTURE_RELATIVE_PATH"
    local start_copy_path="$CHECK_RUN_DIR/$COCKPIT_FIXTURE_START_RELATIVE_PATH" read_options
    CHECK_COMPOSITION_BASE_OPTIONS=""
    read_options="$(fixture_composition_options "$fixture_path")" || return 1
    [[ -n "$read_options" ]] || return 1
    jq -e -n --slurpfile served "$fixture_path" --slurpfile start "$start_copy_path" \
        '$served[0].state.layout == $start[0].state.layout' >/dev/null 2>&1 || return 1
    CHECK_COMPOSITION_BASE_OPTIONS="$read_options"
}

#######################################
# Print composition-geometry's options for the run's fixture as the check
# found it (CHECK_COMPOSITION_BASE_OPTIONS, read_check_composition_options),
# with more options added when given. Fails when they were not read.
# Arguments:
#   $1 - options to add, as one JSON object (default {})
#######################################
composition_options_of_run() {
    local added_options="${1:-}"
    [[ -n "$added_options" ]] || added_options='{}'
    [[ -n "$CHECK_COMPOSITION_BASE_OPTIONS" ]] || return 1
    # shellcheck disable=SC2016  # A jq program: jq binds $base and $added.
    jq -c -n --argjson base "$CHECK_COMPOSITION_BASE_OPTIONS" --argjson added "$added_options" '$base + $added'
}

#######################################
# Within a step: ask composition-geometry for the run's fixture, again while
# its answer is bad (a placement the step's change queued lands a frame
# later), and count the answer toward the step. A fixture whose layout cannot
# be read could not be judged, and nor could a layout layer-readd did not put
# back (CHECK_LAYER_NOT_BACK_NOTE): nothing is asked of a layer that may not be
# drawn.
# Arguments:
#   $1 - options to add to the fixture's, as one JSON object (default {})
#######################################
judge_composition_in_step() {
    local composition_options
    if [[ -n "$CHECK_LAYER_NOT_BACK_NOTE" ]]; then
        note_unjudged "$CHECK_LAYER_NOT_BACK_NOTE"
        return 0
    fi
    if composition_options="$(composition_options_of_run "${1:-}")"; then
        poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check composition-geometry "$composition_options"
        note_answer
    else
        note_unjudged "cannot read the layout of the run's fixture"
    fi
}

#######################################
# Steps 1 to 3: the extension ACTIVE and the shell log so far clean of its
# errors and of Clutter's reparenting warnings; the layer placed; every tile
# and caption plate of the fixture's layout at its rectangle of the composition
# the extension keeps, in the form it gives the tile. The layer and composition
# steps ask again while
# the answer is bad, as layer-readd's do: start waits for the shell's startup,
# but DisplayConfig's answer, which places the layer again, may come just after.
# Then Heaviest's rows, and the composition kept while nothing changes.
#######################################
check_cockpit_layout_steps() {
    check_step_of_request extension 1 extension-active
    begin_check_step
    note_pass_log_faults "$EXTENSION_LOG_FAULT_KIND,$CLUTTER_LOG_FAULT_KIND"
    end_check_step early-log "the shell log since the last pass's log step read it (the first pass: since the run began) holds no error of the extension and no reparenting warning"
    check_step_of_request layer "$STATE_SETTLE_ATTEMPTS" layer-placement
    begin_check_step
    judge_composition_in_step
    end_check_step composition "$CHECK_DETAIL"
    check_cockpit_apps_rows_step
    check_cockpit_composition_kept_step
}

#######################################
# Step 3c: the composition is kept (composition-kept-arm, then, across a
# Changed, composition-kept-read asked again while it waits). A Sample asks
# for no composition by itself: every event of the extension's cockpit client
# asks for the cockpit's placement. So the step renames the fixture's first
# session, which the cockpit service tells as a Changed of the sessions and
# which changes no input of a placement (the work area, the layout, the
# lengths, the count held). Over that event and KEPT_WATCH_SAMPLES Samples the
# extension keeps the composition it had, composing none again, the layer
# stays placed by it, and no count of the Sessions tile's columns is decided,
# which it may be only at a moment. None can come in this stretch: nothing
# covers the cockpit yet (the check's windows open later), so it cannot
# return from wholly unseen, and the sessions were known when the composition
# step judged the count held. A watch that cannot be armed is the step's
# answer, and nothing is rewritten or read; a fixture that cannot be rewritten
# could not be judged. The fixture is put back on every path, and the first
# row waited for until it reads its own name again, so the hover step finds
# its row at rest.
#######################################
check_cockpit_composition_kept_step() {
    local first_name kept_detail=""
    begin_check_step
    ask_check composition-kept-arm
    note_answer
    if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]]; then
        first_name="$(jq -r "$FIRST_SESSION_NAME_JQ" "$CHECK_RUN_DIR/$COCKPIT_FIXTURE_START_RELATIVE_PATH")"
        if rewrite_check_fixture "$SESSION_RENAME_JQ" --arg name "$first_name$KEPT_NAME_SUFFIX"; then
            poll_nested "$KEPT_WATCH_ATTEMPTS" ask_check composition-kept-read \
                "{\"samples\": $KEPT_WATCH_SAMPLES, \"events\": $KEPT_WATCH_EVENTS}"
            note_answer
            kept_detail="$CHECK_DETAIL"
        fi
        restore_check_fixture
        poll_nested "$DRAW_WATCH_ATTEMPTS" ask_check row-name \
            "$(jq -cn --arg name "$first_name" '{surface: "layer", name: $name}')"
        note_setup_answer
    fi
    end_check_step composition-kept "$kept_detail"
}

#######################################
# Print apps-rows' options, {cpuNames, memoryNames}: the names of the two
# rankings in the replay's snapshot, from GetState of the sampler's name on
# the run's bus. Fails, saying why on stderr, when the call fails or the
# snapshot holds no ranking.
#######################################
replay_apps_options() {
    local reply
    if ! reply="$(busctl --address="$CHECK_ADDRESS" --json=short --timeout="$EVAL_TIMEOUT_SECONDS" \
        call "$SERVICE_BUS_NAME" "$SERVICE_OBJECT_PATH" "$SERVICE_INTERFACE_NAME" "$GET_STATE_METHOD_NAME" 2>&1)"; then
        note "the $GET_STATE_METHOD_NAME call failed: $reply"
        return 1
    fi
    jq -c "$REPLAY_APPS_OPTIONS_JQ" <<<"$reply"
}

#######################################
# Step 3b: Heaviest shows the replay's rankings (apps-rows): of each, as
# many rows as its layout gives a ranking, each named, the first the replay's first entry.
# What the replay sent is read from its own snapshot (replay_apps_options),
# never through the extension; a snapshot that cannot be read, or holds no
# ranking, could not be judged.
#######################################
check_cockpit_apps_rows_step() {
    local apps_options
    begin_check_step
    if apps_options="$(replay_apps_options)"; then
        poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check apps-rows "$apps_options"
        note_answer
    else
        note_unjudged "cannot read the two rankings of the replay's snapshot ($GET_STATE_METHOD_NAME of $SERVICE_BUS_NAME)"
    fi
    end_check_step apps-rows "$CHECK_DETAIL"
}

#######################################
# Step 4: the layer takes the pointer (its rows, its plates' caption cells, the
# monitor tile's lanes, each "+N more" line shown), and a pointer over the
# first session row shows its tooltip after the hover delay, above the tile,
# in the extension's own words for its session.
#######################################
check_cockpit_hover_steps() {
    check_step_of_request interactive 1 layer-interactive
    begin_check_step
    point_at_session_row "$LAYER_SURFACE" 0
    note_answer
    if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]]; then
        poll_nested "$TOOLTIP_APPEAR_ATTEMPTS" ask_check tooltip-shown \
            "$(jq -cn --arg text "$CHECK_ROW_TOOLTIP_TEXT" '{surface: "layer", tooltipText: $text}')"
        note_answer
        poll_nested "$TOOLTIP_APPEAR_ATTEMPTS" ask_check part-tooltip "$(part_options_json "$LAYER_SURFACE" session-row)"
        note_answer
    fi
    end_check_step hover "the tooltip shows the row's text after the hover delay, above the tile, in the extension's \
own words for its session"
}

#######################################
# Step 4b: a pointer over each kind of part whose tooltip explains it shows the
# extension's own words for it after the hover delay, above it, and changes
# none of its look: the agents plate's "Waiting on you", the machine plate's
# CPU wait, the monitor tile's CPU lane (its present in the now column, where
# the lane's tooltip shows), and a "+N more" line where the Sessions tile shows
# one (none is ok only while the tile lists every session).
#######################################
check_cockpit_part_tooltip_steps() {
    check_part_tooltip_step plate-waiting-tooltip "$LAYER_SURFACE" waiting \
        "the plate's \"Waiting on you\" named the sessions waiting, above it, its look unchanged"
    check_part_tooltip_step plate-caption-tooltip "$LAYER_SURFACE" cpu-wait \
        "the plate's \"CPU wait\" gave its reading, above it, its look unchanged"
    check_part_tooltip_step lane-tooltip "$LAYER_SURFACE" cpu-lane \
        "the CPU lane gave its five-minute peak, above it, its look unchanged"
    check_part_tooltip_step more-tooltip "$LAYER_SURFACE" more \
        "the \"+N more\" line named the sessions it stands for, above it, its look unchanged"
}

#######################################
# Open the check's two windows (the decoy, then the probe the fixture's
# focusReply names), move both clear of the Sessions tile, wait until each has
# taken the focus as Mutter maps it, and give the decoy the focus. The wait is
# for the map: window-shown sees a window as soon as Mutter has one, which can
# be before its first map, and that map takes the focus back from a decoy
# activated before it (measured in a nested run). Sets
# CHECK_PROBE_PID and CHECK_DECOY_PID; prints the step's line.
# All of it is the harness's own setup, so what fails could not be judged,
# never bad. Returns 1 when the windows could not be set up.
#######################################
open_check_windows() {
    local window_title window_pid clear_options
    begin_check_step
    CHECK_PROBE_PID=""
    CHECK_DECOY_PID=""
    for window_title in "$DECOY_WINDOW_TITLE" "$HERDR_PROBE_WINDOW_TITLE"; do
        if ! open_probe_window "$CHECK_RUN_DIR" "$window_title" "$CHECK_GJS_PATH"; then
            note_unjudged "the $window_title window could not be opened"
            end_check_step windows ''
            return 1
        fi
        window_pid="$OPENED_WINDOW_PID"
        [[ "$window_title" == "$DECOY_WINDOW_TITLE" ]] && CHECK_DECOY_PID="$window_pid"
        [[ "$window_title" == "$HERDR_PROBE_WINDOW_TITLE" ]] && CHECK_PROBE_PID="$window_pid"
        clear_options="$(jq -cn --argjson pid "$window_pid" '{pid: $pid, cardId: "sessions"}')"
        ask_check place-window-clear "$clear_options"
        note_setup_answer
        poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check window-clear "$clear_options"
        note_setup_answer
        poll_nested "$FOCUS_ANSWER_ATTEMPTS" ask_check focused-window "$(pid_options_json "$window_pid")"
        note_setup_answer
    done
    ask_check activate-window "$(pid_options_json "$CHECK_DECOY_PID")"
    poll_nested "$FOCUS_ANSWER_ATTEMPTS" ask_check focused-window "$(pid_options_json "$CHECK_DECOY_PID")"
    note_setup_answer
    end_check_step windows "the decoy ($CHECK_DECOY_PID) holds the focus; the probe ($CHECK_PROBE_PID) is named"
    (( ${#STEP_BAD_DETAILS[@]} + ${#STEP_UNJUDGED_DETAILS[@]} == 0 ))
}

#######################################
# Minimize every window of the nested session: the harness's own setup, so a
# window that did not minimize makes the step under way could not be judged.
#######################################
minimize_check_windows() {
    ask_check minimize-all
    note_setup_answer
}

#######################################
# Click the layer's first session row a number of times, then wait until the
# probe window has the focus (or the wait ends): its answer is noted.
# Arguments:
#   $1 - click count
#######################################
click_and_expect_probe_focused() {
    point_at_session_row "$LAYER_SURFACE" "$1"
    note_answer
    [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]] || return 0
    poll_nested "$FOCUS_ANSWER_ATTEMPTS" ask_check focused-window "$(pid_options_json "$CHECK_PROBE_PID")"
    note_answer
}

#######################################
# A click that must bring no window forward: remembers the windows, clicks the
# layer's first session row once, waits NO_ACTIVATION_WAIT_SECONDS, and notes
# whether the windows are unchanged and the shell log gained a text a number
# of times. Given the run value of a reason the extension's log limiter holds,
# the line count could not be judged while an earlier pass of the run had that
# line logged within the limiter's interval (limiter_closed_reason), and the
# time is recorded before every click, for a later pass: a click whose time
# cannot be recorded is not made (its line would hold the limiter unrecorded,
# and a later pass would judge inside it).
# Arguments:
#   $1 - the text the click's log line holds
#   $2 - how many such lines it must add
#   $3 - optional: the run value of the limiter's reason
# Returns:
#   0 once the click was made and the pointer was at the row; 1 otherwise
#######################################
click_and_expect_nothing_activated() {
    local log_needle="$1" wanted_line_count="$2" limiter_run_value_name="${3:-}" log_offset limiter_reason=""
    if [[ -n "$limiter_run_value_name" ]]; then
        limiter_reason="$(limiter_closed_reason "$limiter_run_value_name")"
        if ! record_limited_line_time "$limiter_run_value_name"; then
            note_unjudged "cannot record in the run's state by when this click's line is logged, which a later pass needs to tell whether the extension's log limiter still holds it: not clicked"
            return 1
        fi
    fi
    ask_check remember-windows
    note_answer
    log_offset="$(check_shell_log_offset)"
    point_at_session_row "$LAYER_SURFACE" 1
    note_answer
    [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]] || return 1
    sleep "$NO_ACTIVATION_WAIT_SECONDS"
    ask_check windows-unchanged
    note_answer
    if [[ -n "$limiter_reason" ]]; then
        note_unjudged "$limiter_reason"
        return 0
    fi
    note_log_line_count "$log_offset" "$log_needle" "$wanted_line_count"
}

#######################################
# Step 5: a session row's click focuses the window the fixture names (from
# another window's focus, and from every window minimized), with no Mutter
# warning from the activation; a reply naming no window, or not focused,
# activates nothing and logs one line per reason; two quick clicks make one
# FocusSession; a click on a plate's "Waiting on you" makes one, for the
# session waiting longest.
#######################################
check_cockpit_click_steps() {
    local log_offset is_no_window_clicked=""
    if ! open_check_windows; then
        print_unjudged_steps "the check's windows could not be set up (see the windows step)" click click-log \
            click-show-desktop click-no-window click-no-window-again click-not-focused click-twice plate-waiting-click \
            heaviest-click
        return 0
    fi
    begin_check_step
    log_offset="$(check_shell_log_offset)"
    click_and_expect_probe_focused 1
    end_check_step click "the click brought the probe forward from the decoy's focus"
    begin_check_step
    note_shell_log_faults "$log_offset" "$MUTTER_LOG_FAULT_KIND"
    end_check_step click-log "the activation logged no Mutter warning (no timestamp, focus or user-time line)"
    begin_check_step
    minimize_check_windows
    click_and_expect_probe_focused 1
    end_check_step click-show-desktop "with every window minimized, the click unminimized and focused the probe"
    begin_check_step
    if rewrite_check_fixture "$WINDOW_FOCUS_REPLY_JQ" --argjson pid "$NO_WINDOW_PID"; then
        minimize_check_windows
        click_and_expect_nothing_activated "$NO_WINDOW_LOG_NEEDLE" 1 "$NO_WINDOW_LOGGED_RUN_VALUE_NAME" &&
            is_no_window_clicked=1
    fi
    end_check_step click-no-window "candidates matching no window activated nothing and logged one line"
    begin_check_step
    # Its line count is 0 only once click-no-window's click had the line logged (or the limiter holds it already).
    if [[ -n "$is_no_window_clicked" ]]; then
        click_and_expect_nothing_activated "$NO_WINDOW_LOG_NEEDLE" 0
    else
        note_unjudged "click-no-window's click was not made or not confirmed, so this one may be the first of its kind"
    fi
    end_check_step click-no-window-again "a second such click activated nothing and logged nothing more"
    begin_check_step
    if rewrite_check_fixture "$NOT_FOCUSED_REPLY_JQ" --arg code "$HERDR_UNREACHABLE_CODE"; then
        click_and_expect_nothing_activated "$NOT_FOCUSED_LOG_NEEDLE" 1 "$NOT_FOCUSED_LOGGED_RUN_VALUE_NAME"
    fi
    end_check_step click-not-focused "focused: false activated nothing and logged its code at once"
    begin_check_step
    if rewrite_check_fixture "$WINDOW_FOCUS_REPLY_JQ" --argjson pid "$CHECK_PROBE_PID"; then
        minimize_check_windows
        ask_check focus-calls-arm
        note_answer
        click_and_expect_probe_focused 2
        ask_check focus-calls-read '{"expectedCount": 1}'
        note_answer
    fi
    end_check_step click-twice "two quick clicks made one FocusSession, and the probe came forward"
    begin_check_step
    if rewrite_check_fixture "$WINDOW_FOCUS_REPLY_JQ" --argjson pid "$CHECK_PROBE_PID"; then
        minimize_check_windows
        ask_check focus-calls-arm
        note_answer
        click_waiting_and_expect_probe_focused "$LAYER_SURFACE"
    fi
    end_check_step plate-waiting-click "a click on the plate's \"Waiting on you\" made one FocusSession, for the \
session waiting longest, and the probe came forward"
    check_cockpit_heaviest_click_step
}

#######################################
# Step 5b: a click on Heaviest's row of the probe window's app (the replay
# ranks the app whose desktop file the run carries, and whose id the check's
# windows take) goes to that app's window, not to Resources: with the probe
# focused last and every window minimized, the click unminimizes and focuses
# the probe, the app's window used last. The pointer rests on the row until it
# takes a click, as a person's would: without a system monitor installed a row
# takes one only once the look for its app's window that the hover starts has
# found it, so a click sent with the move would land on a row that takes none.
#######################################
check_cockpit_heaviest_click_step() {
    local probe_options
    probe_options="$(pid_options_json "$CHECK_PROBE_PID")"
    begin_check_step
    ask_check activate-window "$probe_options"
    note_setup_answer
    poll_nested "$FOCUS_ANSWER_ATTEMPTS" ask_check focused-window "$probe_options"
    note_setup_answer
    minimize_check_windows
    point_at_part "$LAYER_SURFACE" "$APP_ROW_PART" 0 "$CHECK_PROBE_PID"
    note_answer
    if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]]; then
        poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check app-row-clickable "$probe_options"
        note_answer
    fi
    if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]]; then
        drive_nested_pointer "$CHECK_PART_X" "$CHECK_PART_Y" 1
        note_answer
    fi
    if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]]; then
        poll_nested "$FOCUS_ANSWER_ATTEMPTS" ask_check focused-window "$probe_options"
        note_answer
    fi
    end_check_step heaviest-click "with every window minimized, a click on Heaviest's row of the probe window's app, \
once it took one, brought the probe, that app's window used last, forward"
}

#######################################
# Step 6: the probe maximized freezes every tile and plate and drops the watch;
# a fixture change while covered is not drawn; minimizing it draws every tile
# again at once, with the change; a change while visible is drawn on the next
# Sample, not before.
#######################################
check_cockpit_cover_steps() {
    local first_name covered_name visible_name
    if [[ -z "$CHECK_PROBE_PID" ]]; then
        print_unjudged_steps 'no probe window to cover the cockpit with' cover cover-holds-changes covered-follows \
            reveal visible-change
        return 0
    fi
    first_name="$(jq -r "$FIRST_SESSION_NAME_JQ" "$CHECK_RUN_DIR/$COCKPIT_FIXTURE_START_RELATIVE_PATH")"
    covered_name="$first_name$COVERED_NAME_SUFFIX"
    visible_name="$first_name$VISIBLE_NAME_SUFFIX"
    begin_check_step
    minimize_check_windows
    ask_check maximize-window "$(pid_options_json "$CHECK_PROBE_PID")"
    note_answer
    poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check cover-state '{"expect": "covered"}'
    note_answer
    end_check_step cover "a maximized window froze every tile and plate and dropped the watch, the subscription held"
    begin_check_step
    if rewrite_check_fixture "$SESSION_RENAME_JQ" --arg name "$covered_name"; then
        sleep "$COVERED_SAMPLES_WAIT_SECONDS"
        ask_check row-name "$(jq -cn --arg name "$first_name" '{surface: "layer", name: $name}')"
        note_answer
    fi
    end_check_step cover-holds-changes "a fixture change while covered was not drawn"
    check_cockpit_covered_follows_step
    begin_check_step
    ask_check minimize-window "$(pid_options_json "$CHECK_PROBE_PID")"
    poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check cover-state '{"expect": "visible"}'
    note_answer
    poll_nested "$REVEAL_DRAW_ATTEMPTS" ask_check row-name \
        "$(jq -cn --arg name "$covered_name" '{surface: "layer", name: $name}')"
    note_answer
    end_check_step reveal "minimizing it drew every tile and plate again at once, the change included"
    begin_check_step
    ask_check draw-watch-arm "$(jq -cn --arg name "$visible_name" '{surface: "layer", name: $name}')"
    note_answer
    if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]] &&
        rewrite_check_fixture "$SESSION_RENAME_JQ" --arg name "$visible_name"; then
        poll_nested "$DRAW_WATCH_ATTEMPTS" ask_check draw-watch-read
        note_answer
    fi
    end_check_step visible-change "a change while visible was drawn on the next Sample, not before"
    restore_check_fixture
}

#######################################
# Step 6b, cover-by-two: the check's two windows tiled side by side over the
# work area (tile-at-card), their seam at the middle of the layer's first tile
# wide enough, so that neither window alone hides that tile: every tile and
# plate frozen, the watch dropped and both windows followed. Then the right
# window one pixel right (cover-by-two-sliver): the tiles that column crosses
# (that one, and any stacked above or below it, as tile-at-card names them by
# their cards) and the caption plates it crosses, each judged by its own
# cover, alone visible and drawn, the cockpit seen. Then the seam closed
# again (cover-by-two-closed): every tile and plate frozen again; both windows
# minimized, so the steps after see every tile. A layer with no tile to tile
# across could not be judged, and nor could windows that never landed where
# they were placed: the harness's own setup.
#######################################
check_cockpit_cover_by_two_steps() {
    if [[ -z "$CHECK_PROBE_PID" || -z "$CHECK_DECOY_PID" ]]; then
        print_unjudged_steps 'no two windows to tile over the cockpit' cover-by-two cover-by-two-sliver \
            cover-by-two-closed
        return 0
    fi
    local followed_pids_json
    followed_pids_json="$(jq -cn --argjson decoy "$CHECK_DECOY_PID" --argjson probe "$CHECK_PROBE_PID" \
        '[$decoy, $probe]')"
    CHECK_SEAM_CARD_ID=""
    begin_check_step
    tile_check_windows_at_card 0
    if [[ -n "$CHECK_SEAM_CARD_ID" ]]; then
        poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check cover-state \
            "$(jq -cn --argjson pids "$followed_pids_json" '{expect: "covered", followedPids: $pids}')"
        note_answer
    fi
    end_check_step cover-by-two "two windows tiled side by side, their seam across the $CHECK_SEAM_CARD_ID card,\
 froze every tile and plate and dropped the watch, both windows followed"
    begin_check_step
    tile_check_windows_at_card 1
    if [[ -n "$CHECK_SEAM_CARD_ID" ]]; then
        poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check cover-state \
            "$(jq -cn --argjson open_ids "$CHECK_SEAM_OPEN_CARD_IDS_JSON" \
                --argjson open_plate_ids "$CHECK_SEAM_OPEN_PLATE_IDS_JSON" \
                '{expect: "cards", visible: $open_ids, visiblePlates: $open_plate_ids}')"
        note_answer
    fi
    end_check_step cover-by-two-sliver "a one-pixel column opened at the seam showed the cards it crosses\
 ($(jq -r 'join(", ")' <<<"${CHECK_SEAM_OPEN_CARD_IDS_JSON:-[]}")) and the plates\
 ($(jq -r 'join(", ")' <<<"${CHECK_SEAM_OPEN_PLATE_IDS_JSON:-[]}")) alone, drawn, and took the watch"
    begin_check_step
    tile_check_windows_at_card 0
    if [[ -n "$CHECK_SEAM_CARD_ID" ]]; then
        poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check cover-state '{"expect": "covered"}'
        note_answer
    fi
    ask_check minimize-window "$(pid_options_json "$CHECK_DECOY_PID")"
    note_setup_answer
    ask_check minimize-window "$(pid_options_json "$CHECK_PROBE_PID")"
    note_setup_answer
    poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check cover-state '{"expect": "visible"}'
    note_setup_answer
    end_check_step cover-by-two-closed "the seam closed again froze every tile and plate; both windows minimized"
}

#######################################
# Step 6c, the plates: the check's two windows tiled side by side over every
# tile, the seam in a gap between two groups, their tops on the tiles' top
# line, so the band of caption plates above stays open (plate-peeks): every
# tile frozen, every plate seen and live, the watch held, both windows
# followed. The left window raised over its group's plate (plate-peeks-one):
# that plate frozen, the other still seen, the watch still held. Both raised
# (plate-closed): every part frozen, the watch dropped, a plate's frozen
# freeze stamped, and the layer's decision no reader of the text measurer, so
# a burst of the theme's changed reads nothing and leaves the read stale. Then
# (plate-return) the text size made smaller while still covered, which reads
# nothing either: the smaller top bar moves the work area, so the cockpit is
# laid out under cover from the last read, the count decided once. Then the
# left window lowered again: its plate seen, the measurer read once and the
# layer reading again, the cockpit composed at the new size by the time the
# check that revealed it is answered (asked once, not again while it is
# wrong), and the count of the Sessions tile's columns decided once more, as
# laid out anew, and not again for that one return. The windows leave a few
# pixels' room (plates-peek), so a placement at the return judges the read and
# the decision, not where the windows stand. The count is stopped on every
# path, the text size put back and the cockpit judged at it again, and both
# windows minimized, so the steps after see every tile at the first size. A
# layer with no gap between groups, or windows that never landed where they
# were placed, could not be judged: the harness's own setup.
#######################################
check_cockpit_plate_steps() {
    if [[ -z "$CHECK_PROBE_PID" || -z "$CHECK_DECOY_PID" ]]; then
        print_unjudged_steps 'no two windows to tile over the cockpit' plate-peeks plate-peeks-one plate-closed \
            plate-return
        return 0
    fi
    local followed_pids_json reads_json
    followed_pids_json="$(jq -cn --argjson decoy "$CHECK_DECOY_PID" --argjson probe "$CHECK_PROBE_PID" \
        '[$decoy, $probe]')"
    begin_check_step
    peek_check_windows false false
    ask_peeked_cover_state "$followed_pids_json"
    end_check_step plate-peeks "two windows over every tile, the band of plates open: every tile frozen, the plates\
 ($(jq -r 'join(", ")' <<<"${CHECK_PEEK_OPEN_PLATE_IDS_JSON:-[]}")) seen and live, the watch held, both followed"
    begin_check_step
    peek_check_windows true false
    ask_peeked_cover_state "$followed_pids_json"
    end_check_step plate-peeks-one "the left window raised over its plate froze it; the plates left open\
 ($(jq -r 'join(", ")' <<<"${CHECK_PEEK_OPEN_PLATE_IDS_JSON:-[]}")) still seen, the watch still held"
    begin_check_step
    ask_check reads-arm
    note_setup_answer
    peek_check_windows true true
    if [[ -n "$CHECK_PEEK_OPEN_PLATE_IDS_JSON" ]]; then
        poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check cover-state \
            "$(jq -cn --argjson pids "$followed_pids_json" '{expect: "covered", followedPids: $pids}')"
        note_answer
        ask_check theme-changed "$(jq -cn --argjson count "$PLATE_CLOSED_THEME_CHANGE_COUNT" '{count: $count}')"
        note_setup_answer
        ask_check reads-read '{"readCount": 0, "isLayerReading": false, "isStale": true, "isPlateStamped": true}'
        note_answer
    fi
    end_check_step plate-closed "both windows raised over the plates froze every part and dropped the watch;\
 $PLATE_CLOSED_THEME_CHANGE_COUNT theme changes read nothing and left the read stale"
    begin_check_step
    check_cockpit_plate_return_in_step
    ask_check minimize-window "$(pid_options_json "$CHECK_DECOY_PID")"
    note_setup_answer
    ask_check minimize-window "$(pid_options_json "$CHECK_PROBE_PID")"
    note_setup_answer
    poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check cover-state '{"expect": "visible"}'
    note_setup_answer
    end_check_step plate-return "the text size changed under cover read nothing and laid the cockpit out once from\
 the last read; the left window lowered showed its plate again: one read of the text sizes, the layer reading again,\
 the cockpit composed at the new size and the count decided once more, as laid out anew; the size put back and both\
 windows minimized"
}

#######################################
# Within plate-return: the text size made smaller with every part covered,
# which must read nothing and lay the cockpit out once (polled: that
# placement is queued); the left window lowered, then the cover, the
# composition at the new size, asked once, and the reads and the count's
# decision. The count of reads stopped on every path, then the text size put
# back and the cockpit judged at it again (polled: that placement is queued).
# Nothing of the return is asked where the size did not change or the windows
# were not placed.
#######################################
check_cockpit_plate_return_in_step() {
    local text_scaling_options previous_factor="" composition_options covered_reads_json reads_json
    text_scaling_options="$(jq -cn --argjson factor "$PLATE_COVERED_TEXT_SCALING_FACTOR" '{factor: $factor}')"
    ask_check text-scaling "$text_scaling_options"
    note_setup_answer
    if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]]; then
        previous_factor="$(check_answer_field previousFactor)"
        covered_reads_json="$(jq -cn --arg moment "$LAID_OUT_MOMENT_NAME" \
            --argjson decisions "$PLATE_COVERED_DECISION_COUNT" '{readCount: 0, isLayerReading: false, isStale: true,
            decisionCount: $decisions, lastMomentName: $moment}')"
        poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check reads-read "$covered_reads_json"
        note_answer
        peek_check_windows false true
    fi
    if [[ -n "$previous_factor" && -n "$CHECK_PEEK_OPEN_PLATE_IDS_JSON" ]]; then
        poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check cover-state \
            "$(jq -cn --argjson open_plate_ids "$CHECK_PEEK_OPEN_PLATE_IDS_JSON" \
                '{expect: "cards", visible: [], visiblePlates: $open_plate_ids}')"
        note_answer
        if composition_options="$(composition_options_of_run)"; then
            ask_check composition-geometry "$composition_options"
            note_answer
        else
            note_unjudged "cannot read the layout of the run's fixture"
        fi
        reads_json="$(jq -cn --arg moment "$LAID_OUT_MOMENT_NAME" --argjson decisions "$PLATE_RETURN_DECISION_COUNT" \
            '{readCount: 1, isLayerReading: true, isStale: false, decisionCount: $decisions, lastMomentName: $moment}')"
        ask_check reads-read "$reads_json"
        note_answer
    fi
    ask_check reads-disarm
    note_setup_answer
    text_scaling_options="$(jq -cn --argjson factor "${previous_factor:-$NESTED_FIRST_TEXT_SCALING_FACTOR}" \
        '{factor: $factor}')"
    ask_check text-scaling "$text_scaling_options"
    note_setup_answer
    if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]]; then
        judge_composition_in_step
    fi
}

#######################################
# Ask the cover after the plate steps' windows are placed: exactly the plates
# they leave open visible, every tile and every other plate frozen, the given
# windows followed. Nothing is asked where the windows were not placed.
# Globals:
#   CHECK_PEEK_OPEN_PLATE_IDS_JSON - the plates left open, or empty
# Arguments:
#   $1 - the pids whose windows must be the ones followed, a JSON array
#######################################
ask_peeked_cover_state() {
    [[ -n "$CHECK_PEEK_OPEN_PLATE_IDS_JSON" ]] || return 0
    poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check cover-state \
        "$(jq -cn --argjson open_plate_ids "$CHECK_PEEK_OPEN_PLATE_IDS_JSON" --argjson pids "$1" \
            '{expect: "cards", visible: [], visiblePlates: $open_plate_ids, followedPids: $pids}')"
    note_answer
}

#######################################
# Place the check's two windows for the plate steps (plates-peek), the decoy
# on the left and the probe on the right, each over the plates above it or
# not, and wait until both frames are where they were placed
# (windows-placed). The harness's own setup: anything but ok is a part of the
# step under way that could not be judged, and leaves
# CHECK_PEEK_OPEN_PLATE_IDS_JSON empty.
# Globals:
#   CHECK_PEEK_OPEN_PLATE_IDS_JSON - set to the plates left open, a JSON array, or emptied
# Arguments:
#   $1 - true where the left window covers the plates above it, else false
#   $2 - the same for the right window
#######################################
peek_check_windows() {
    local placements_json open_plate_ids_json
    CHECK_PEEK_OPEN_PLATE_IDS_JSON=""
    ask_check plates-peek "$(jq -cn --argjson left "$CHECK_DECOY_PID" --argjson right "$CHECK_PROBE_PID" \
        --argjson is_left_covered "$1" --argjson is_right_covered "$2" '{leftPid: $left, rightPid: $right,
        isLeftPlateCovered: $is_left_covered, isRightPlateCovered: $is_right_covered}')"
    note_setup_answer
    [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]] || return 0
    placements_json="$(jq -c '{placements: (.placements // [])}' <<<"$CHECK_ANSWER")"
    open_plate_ids_json="$(jq -c '[.openPlateIds // [] | .[] | strings]' <<<"$CHECK_ANSWER")"
    poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check windows-placed "$placements_json"
    note_setup_answer
    [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]] || return 0
    CHECK_PEEK_OPEN_PLATE_IDS_JSON="$open_plate_ids_json"
}

#######################################
# Tile the check's two windows at the seam card (tile-at-card), the decoy on
# the left and the probe on the right, with a column of the given width open,
# and wait until both frames are where they were placed (windows-placed). The
# harness's own setup: anything but ok is a part of the step under way that
# could not be judged, and leaves CHECK_SEAM_CARD_ID empty; so does a column
# open that tile-at-card says crosses no card.
# Globals:
#   CHECK_SEAM_CARD_ID - set to the card the seam crosses, or emptied
#   CHECK_SEAM_OPEN_CARD_IDS_JSON - set to the cards the open column crosses, a JSON array
#   CHECK_SEAM_OPEN_PLATE_IDS_JSON - set to the caption plates it crosses, a JSON array
# Arguments:
#   $1 - the open column's width, in stage pixels
#######################################
tile_check_windows_at_card() {
    local placements_json seam_card_id open_card_ids_json open_plate_ids_json
    CHECK_SEAM_CARD_ID=""
    CHECK_SEAM_OPEN_CARD_IDS_JSON=""
    CHECK_SEAM_OPEN_PLATE_IDS_JSON=""
    ask_check tile-at-card "$(jq -cn --argjson left "$CHECK_DECOY_PID" --argjson right "$CHECK_PROBE_PID" \
        --argjson sliver "$1" '{leftPid: $left, rightPid: $right, sliverPx: $sliver}')"
    note_setup_answer
    [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]] || return 0
    seam_card_id="$(check_answer_field cardId)"
    placements_json="$(jq -c '{placements: (.placements // [])}' <<<"$CHECK_ANSWER")"
    open_card_ids_json="$(jq -c '[.openCardIds // [] | .[] | strings]' <<<"$CHECK_ANSWER")"
    open_plate_ids_json="$(jq -c '[.openPlateIds // [] | .[] | strings]' <<<"$CHECK_ANSWER")"
    if [[ -z "$seam_card_id" ]]; then
        note_unjudged "tile-at-card named no card"
        return 0
    fi
    if (($1 > 0)) && [[ "$open_card_ids_json" == '[]' ]]; then
        note_unjudged "tile-at-card named no card the open column crosses"
        return 0
    fi
    poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check windows-placed "$placements_json"
    note_setup_answer
    [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]] || return 0
    CHECK_SEAM_CARD_ID="$seam_card_id"
    CHECK_SEAM_OPEN_CARD_IDS_JSON="$open_card_ids_json"
    CHECK_SEAM_OPEN_PLATE_IDS_JSON="$open_plate_ids_json"
}

#######################################
# The cover steps' third, covered-follows: covered, one session more blocked in
# the run's fixture is heard (the extension holds the Changed subscription
# whatever is seen) and followed by the top bar's mark, with nothing else seen:
# the disc's count one more than the fixture's count of sessions waiting, the
# dropdown's caption line led by it (top-bar-mark, asked again while bad, as the
# service reads the file), and still every tile and plate frozen and no watch
# held (cover-state). A fixture with no count of sessions waiting or no idle
# session not waiting to block, or one that could
# not be kept or rewritten, could not be judged. The fixture is then put back
# as the step found it, cover-holds-changes' rename kept, so the reveal judges
# the tile it would have: with no session blocked before, the one blocked here
# would lead it. A put-back that fails is said in its own words (could not
# judge), the kept copy stays in the run, and the reveal is told it runs on a
# fixture with a session more blocked (CHECK_FIXTURE_NOT_RESTORED_NOTE, set
# after this step's line so that the reveal's line carries it).
#######################################
check_cockpit_covered_follows_step() {
    local waiting_count waiting_count_now mark_options is_fixture_left_changed=0
    local kept_fixture_path="$CHECK_RUN_DIR/$COCKPIT_FIXTURE_KEPT_RELATIVE_PATH"
    local put_back_failure="could not put the run's fixture back as the step found it, so the copy it kept stays in"
    put_back_failure+=" the run ($COCKPIT_FIXTURE_KEPT_RELATIVE_PATH)"
    begin_check_step
    waiting_count="$(jq -r "$WAITING_COUNT_JQ" "$CHECK_RUN_DIR/$COCKPIT_FIXTURE_START_RELATIVE_PATH" 2>/dev/null)"
    if [[ ! "$waiting_count" =~ $WHOLE_NUMBER_PATTERN ]]; then
        note_unjudged "the run's fixture holds no count of sessions waiting"
    elif ! cp -- "$CHECK_RUN_DIR/$COCKPIT_FIXTURE_RELATIVE_PATH" "$kept_fixture_path"; then
        note_unjudged "could not keep the run's fixture as the step found it"
    elif rewrite_check_fixture "$BLOCK_ONE_MORE_SESSION_JQ"; then
        waiting_count_now="$(jq -r "$WAITING_COUNT_JQ" "$CHECK_RUN_DIR/$COCKPIT_FIXTURE_RELATIVE_PATH" 2>/dev/null)"
        if [[ "$waiting_count_now" != "$((waiting_count + 1))" ]]; then
            note_unjudged "the run's fixture holds no idle session to block"
        else
            mark_options="$(jq -cn --arg count "$((waiting_count + 1))" '{countText: $count}')"
            poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check top-bar-mark "$mark_options"
            note_answer
            ask_check cover-state '{"expect": "covered"}'
            note_answer
        fi
        if replace_run_cockpit_fixture "$CHECK_RUN_DIR" "$KEPT_FIXTURE_JQ" --slurpfile kept "$kept_fixture_path"; then
            sleep "$FIXTURE_RELOAD_WAIT_SECONDS"
        else
            note_unjudged "$put_back_failure"
            is_fixture_left_changed=1
        fi
    fi
    (( is_fixture_left_changed )) || rm -f -- "$kept_fixture_path"
    end_check_step covered-follows "covered, one session more blocked in the fixture lit the disc's count and led the dropdown's line, every tile and plate still frozen and no watch held"
    if (( is_fixture_left_changed )); then
        CHECK_FIXTURE_NOT_RESTORED_NOTE="covered-follows could not put the run's fixture back as it found it, so this"
        CHECK_FIXTURE_NOT_RESTORED_NOTE+=" step ran on one with a session more blocked"
    fi
}

#######################################
# Step 7: a source's stamp made old in the run's fixture draws "no data since"
# on its tile, in place of its data; put back, the tile's data returns.
#######################################
check_cockpit_stale_steps() {
    local stale_options fresh_options
    stale_options="$(jq -cn --arg card "$STALE_CARD_ID" '{cardId: $card, expect: "stale"}')"
    fresh_options="$(jq -cn --arg card "$STALE_CARD_ID" '{cardId: $card, expect: "fresh"}')"
    begin_check_step
    if rewrite_check_fixture "$STALE_NETWORK_JQ" --argjson intervals "$STALE_NETWORK_INTERVALS"; then
        poll_nested "$STALE_ATTEMPTS" ask_check stale-card "$stale_options"
        note_answer
    fi
    end_check_step stale "an old stamp drew \"no data since\" on the $STALE_CARD_ID tile, in place of its data"
    begin_check_step
    restore_check_fixture
    poll_nested "$STALE_ATTEMPTS" ask_check stale-card "$fresh_options"
    note_answer
    end_check_step stale-recovers "the stamp put back, the $STALE_CARD_ID tile's data returned"
}

#######################################
# Step 7b: the layout taken away and given back inside one enable (layer-readd),
# the path a dock and a returning cockpit service take, and a repaired
# cockpit.json: the run's fixture serves no layout and the configError of a
# cockpit.json that cannot be read, then is put back as start wrote it, on every
# path. Taken away (layer-removed): no layer, the v2 card top right, the
# dropdown with its sessions item shown. Given back, it is heard with nothing of
# the cockpit seen (the extension holds the Changed subscription whatever is
# seen), so with no dropdown opened: one layer, the v2 card drawn nowhere,
# every tile and plate at its rectangle (judge_layout_given_back). A fixture that
# could not be rewritten could not be judged; one that could not be put back
# could not be judged either, and nor can the later steps that need the layer
# (CHECK_LAYER_NOT_BACK_NOTE). The extension's journal line for the unreadable
# layout is a warning (console.warn on its client log, "could not read the
# cockpit layout (missing), ..."), which the log steps never read as a fault;
# any critical between the two halves still reads as it would anywhere else.
#######################################
check_cockpit_layer_readd_step() {
    local composition_options is_layout_taken_away=0
    begin_check_step
    if ! composition_options="$(composition_options_of_run)"; then
        note_unjudged "cannot read the layout of the run's fixture"
        end_check_step layer-readd ''
        return 0
    fi
    if rewrite_check_fixture "$UNREADABLE_LAYOUT_JQ" --arg config_error "$COCKPIT_CONFIG_MISSING_ERROR"; then
        is_layout_taken_away=1
        poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check layer-removed
        note_answer
    fi
    restore_check_fixture
    if [[ -n "$CHECK_FIXTURE_NOT_RESTORED_NOTE" ]]; then
        CHECK_LAYER_NOT_BACK_NOTE="layer-readd could not put the layout back,"
        CHECK_LAYER_NOT_BACK_NOTE+=" so the layer this step needs may not be drawn"
    elif (( is_layout_taken_away )); then
        judge_layout_given_back "$composition_options"
    fi
    end_check_step layer-readd "taken away: no layer, the v2 card top right, the dropdown's sessions item shown; given back with nothing of the cockpit seen (no dropdown opened): one layer, the v2 card drawn nowhere, every tile and plate at its rectangle of the kept composition"
}

#######################################
# Print composition-geometry's options for the run's fixture with its layout
# edited (EDITED_LAYOUT_JQ): the edited captions, and the layer to be the one
# layer-note noted. Fails when the fixture's layout cannot be read or has no
# caption to shorten (EDITABLE_LAYOUT_JQ). The fixture start wrote, which the
# check found served (read_check_composition_options) and puts back.
#######################################
edited_composition_options() {
    local start_fixture_path="$CHECK_RUN_DIR/$COCKPIT_FIXTURE_START_RELATIVE_PATH" edited_captions
    jq -e "$EDITABLE_LAYOUT_JQ" "$start_fixture_path" >/dev/null 2>&1 || return 1
    edited_captions="$(jq -c "$EDITED_LAYOUT_JQ | [.state.layout.groups[].caption]" "$start_fixture_path")" || return 1
    composition_options_of_run "$(jq -cn --argjson captions "$edited_captions" \
        '{isLayerNoted: true, expectedCaptions: $captions}')"
}

#######################################
# Step 7c: the layout edited inside one enable (layer-rebuild), as an edit of
# cockpit.json is heard: the run's fixture serves its layout with the first
# group's caption a letter shorter (EDITED_LAYOUT_JQ), then the layout as
# start wrote it. The extension draws each with the layer it has, rebuilt
# (lib/cockpitWiring.js CockpitLayerChange.REBUILD), where layer-readd's two
# halves are a removal and an add. The layer noted before the edit
# (layer-note) is still the layer after it (composition-geometry,
# isLayerNoted); its layout is the cockpit client's new one, its plate reads
# the new caption, and every tile and plate stands at its rectangle of the
# composition kept for the edited layout; and the same once the layout is put
# back. A layer left with its old layout, as by a rebuild that never tells the
# layer, is bad at the first ask; a layer replaced, at both. Each ask is asked
# again while bad, as layer-readd's are. A fixture with no caption to shorten,
# or one that could not be rewritten, could not be judged; one that could not
# be put back could not be judged either, and nor can the later steps that
# need the fixture's own layout drawn (CHECK_LAYER_NOT_BACK_NOTE), which this
# step heeds too where layer-readd set it.
#######################################
check_cockpit_layer_rebuild_step() {
    local edited_options start_options is_layout_edited=0 no_layout_to_edit_note
    no_layout_to_edit_note="cannot read from the run's fixture a layout to edit:"
    no_layout_to_edit_note+=" its first group's caption, of two letters or more"
    begin_check_step
    if [[ -n "$CHECK_LAYER_NOT_BACK_NOTE" ]]; then
        note_unjudged "$CHECK_LAYER_NOT_BACK_NOTE"
        end_check_step layer-rebuild ''
        return 0
    fi
    if ! edited_options="$(edited_composition_options)" ||
        ! start_options="$(composition_options_of_run '{"isLayerNoted": true}')"; then
        note_unjudged "$no_layout_to_edit_note"
        end_check_step layer-rebuild ''
        return 0
    fi
    ask_check layer-note
    note_answer
    if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]]; then
        if rewrite_check_fixture "$EDITED_LAYOUT_JQ"; then
            is_layout_edited=1
            poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check composition-geometry "$edited_options"
            note_answer
        fi
        restore_check_fixture
        if [[ -n "$CHECK_FIXTURE_NOT_RESTORED_NOTE" ]]; then
            CHECK_LAYER_NOT_BACK_NOTE="layer-rebuild could not put the layout back,"
            CHECK_LAYER_NOT_BACK_NOTE+=" so the layer this step needs may not draw the fixture's own"
        elif (( is_layout_edited )); then
            poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check composition-geometry "$start_options"
            note_answer
        fi
    fi
    end_check_step layer-rebuild "a layout edited (its first caption a letter shorter) and put back rebuilt the layer it found, both times: the same layer, its layout the cockpit client's, its plate reading the caption, every tile and plate at its rectangle of the composition kept for that layout"
}

#######################################
# layer-readd's second half. With the layer taken away nothing of the cockpit
# is seen, but the extension's cockpit client holds its Changed subscription
# whatever is seen (extension.js enable), so it hears the layout given back:
# the layer waited for, the requests polled as ever (layer-placement: one
# layer, the v2 card drawn nowhere and frozen; composition-geometry: every
# tile and plate of the layout at its rectangle of the kept composition),
# whose last answers are the step's judgement. Nothing
# opens the dropdown, which would be seeing the cockpit again.
# Arguments:
#   $1 - composition-geometry's options for the run's fixture
#######################################
judge_layout_given_back() {
    local composition_options="$1"
    poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check layer-placement
    note_answer
    poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check composition-geometry "$composition_options"
    note_answer
}

#######################################
# Step 8: the dropdown's sessions item, its Sessions tile open (each group's
# first sessions by urgency at once, then its size in the menu) and closed, its
# tooltip above the menu and gone when it closes, a header too wide to show
# whole, a short list giving a tile as tall as the list, a text size changed
# while it is closed, the lit captions' line, a change drawn on the next Sample
# while open, a row's click closing the menu and focusing the probe, and
# "Waiting on you"'s tooltip and click (check_dropdown_caption_click_step).
#######################################
check_cockpit_dropdown_steps() {
    local groups_json groups_options first_name dropdown_name
    groups_json="$(jq -c "$DROPDOWN_GROUPS_JQ" "$CHECK_RUN_DIR/$COCKPIT_FIXTURE_START_RELATIVE_PATH")"
    first_name="$(jq -r "$FIRST_SESSION_NAME_JQ" "$CHECK_RUN_DIR/$COCKPIT_FIXTURE_START_RELATIVE_PATH")"
    dropdown_name="$first_name$DROPDOWN_NAME_SUFFIX"
    groups_options="$(jq -cn --argjson groups "$groups_json" '{groups: $groups}')"
    check_step_of_request dropdown-order 1 dropdown-order
    begin_check_step
    # The rows at once: judged by the request that opens the menu; the size, which needs an allocation, is polled.
    ask_check dropdown-open "$groups_options"
    note_answer
    poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check dropdown-tile
    note_answer
    end_check_step dropdown-open "open, the tile showed each group's first sessions by urgency at once, at the system \
card's width and the room the menu leaves"
    begin_check_step
    point_at_session_row "$DROPDOWN_SURFACE" 0
    note_answer
    if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]]; then
        poll_nested "$TOOLTIP_APPEAR_ATTEMPTS" ask_check tooltip-shown \
            "$(jq -cn --arg text "$CHECK_ROW_TOOLTIP_TEXT" '{surface: "dropdown", tooltipText: $text}')"
        note_answer
    fi
    end_check_step dropdown-tooltip "the row's tooltip showed above the open menu"
    begin_check_step
    ask_check dropdown-close
    note_answer
    poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check dropdown-closed
    note_answer
    end_check_step dropdown-closed "closed, the tile froze and its tooltip went"
    check_dropdown_header_step
    check_dropdown_short_list_step
    check_dropdown_text_size_step
    check_dropdown_captions_step
    begin_check_step
    # The dropdown's tile draws only while its menu is open: the watch is armed only once the open is ok.
    ask_check dropdown-open
    note_answer
    if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]]; then
        ask_check draw-watch-arm "$(jq -cn --arg name "$dropdown_name" '{surface: "dropdown", name: $name}')"
        note_answer
    fi
    if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]] &&
        rewrite_check_fixture "$SESSION_RENAME_JQ" --arg name "$dropdown_name"; then
        poll_nested "$DRAW_WATCH_ATTEMPTS" ask_check draw-watch-read
        note_answer
    fi
    ask_check dropdown-close
    end_check_step dropdown-change "a change while the menu was open was drawn on the next Sample, not before"
    restore_check_fixture
    begin_check_step
    if [[ -z "$CHECK_PROBE_PID" ]] ||
        ! rewrite_check_fixture "$WINDOW_FOCUS_REPLY_JQ" --argjson pid "$CHECK_PROBE_PID"; then
        note_unjudged 'no probe window to focus'
    else
        minimize_check_windows
        ask_check dropdown-open
        note_answer
        point_at_session_row "$DROPDOWN_SURFACE" 1
        note_answer
        poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check dropdown-closed
        note_answer
        poll_nested "$FOCUS_ANSWER_ATTEMPTS" ask_check focused-window "$(pid_options_json "$CHECK_PROBE_PID")"
        note_answer
    fi
    end_check_step dropdown-click "a row's click inside the menu's grab closed the menu and focused the probe"
    check_dropdown_caption_click_step
}

#######################################
# The dropdown-caption-click step: in the open menu, a pointer over "Waiting on
# you" shows its tooltip in the extension's own words, above the menu, its look
# unchanged; its click closes the menu and makes one FocusSession, for the
# session waiting longest, which brings the probe forward.
#######################################
check_dropdown_caption_click_step() {
    begin_check_step
    if [[ -z "$CHECK_PROBE_PID" ]] ||
        ! rewrite_check_fixture "$WINDOW_FOCUS_REPLY_JQ" --argjson pid "$CHECK_PROBE_PID"; then
        note_unjudged 'no probe window to focus'
    else
        minimize_check_windows
        ask_check dropdown-open
        note_answer
        point_at_part "$DROPDOWN_SURFACE" waiting 0
        note_answer
        if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]]; then
            poll_nested "$TOOLTIP_APPEAR_ATTEMPTS" ask_check part-tooltip \
                "$(part_options_json "$DROPDOWN_SURFACE" waiting)"
            note_answer
        fi
        ask_check focus-calls-arm
        note_answer
        click_waiting_and_expect_probe_focused "$DROPDOWN_SURFACE"
        # A click not made leaves the menu open; one made closed it, or dropdown-closed said it did not.
        [[ -n "$CHECK_WAITING_CLICK_MADE" ]] || close_dropdown_in_step
    fi
    end_check_step dropdown-caption-click "\"Waiting on you\" showed its tooltip above the open menu; its click \
closed the menu and made one FocusSession, for the session waiting longest, and the probe came forward"
}

#######################################
# Close the dropdown a step opened; one that could not be closed is a part of
# the step that could not be judged.
#######################################
close_dropdown_in_step() {
    ask_check dropdown-close
    [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]] || note_unjudged "could not close the dropdown: $CHECK_DETAIL"
}

#######################################
# The dropdown-header step: a header too wide to show whole (the fixture's
# OVERFULL_HEADER_JQ rewrite, made while the menu is closed) leaves a part out
# by the extension's own rule, and every label it still shows is given its
# natural width inside it; dropdown-tile is pending until the tile draws the
# rewritten fixture. The dropdown is closed and the fixture put back.
#######################################
check_dropdown_header_step() {
    begin_check_step
    if rewrite_check_fixture "$OVERFULL_HEADER_JQ" --argjson memory_bytes "$OVERFULL_HEADER_MEMORY_BYTES"; then
        ask_check dropdown-open
        note_answer
        if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]]; then
            poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check dropdown-tile '{"isHeaderOverfull": true}'
            note_answer
        fi
        close_dropdown_in_step
    fi
    restore_check_fixture
    end_check_step dropdown-header "a header too wide to show whole left a part out and showed the rest whole \
inside it"
}

#######################################
# The dropdown-short-list step: a list shorter than the room the menu leaves
# (the fixture's SHORT_LIST_JQ rewrite, made while the menu is closed) gives a
# tile no taller than it, and so a short menu; dropdown-tile is pending until
# the tile draws the rewritten fixture. The dropdown is closed and the fixture
# put back.
#######################################
check_dropdown_short_list_step() {
    begin_check_step
    if rewrite_check_fixture "$SHORT_LIST_JQ" --argjson states "$SHORT_LIST_STATES_JSON"; then
        ask_check dropdown-open
        note_answer
        if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]]; then
            poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check dropdown-tile '{"isListShort": true}'
            note_answer
        fi
        close_dropdown_in_step
    fi
    restore_check_fixture
    end_check_step dropdown-short-list "a list shorter than the room gave a tile as tall as the list, under the room"
}

#######################################
# The dropdown-text-size step: a text size changed while the menu is closed
# reaches the Sessions tile only at the next open: nothing handed to it while
# closed (dropdown-closed), and at the open's first frame the tile at the new
# size's height in the menu (a placement whose height never reached the menu
# is seen there, before anything after the open lays the menu out again).
# On a tall monitor the tile stands at its cap at either size, so no height
# would change: the check's own spacer in the menu (dropdown-spacer) leaves it
# a short screen's room first, and an open and close at the first size places
# it there, so the judged open differs from the last by the text size alone.
# The cockpit's sizes change with the text too: at the new size the composition
# kept must be the one for it, drawn or, on a work area that no longer holds
# the cockpit, held back with no layer (composition-geometry, mayBeHeldBack);
# and drawn again once the size is put back.
# The dropdown is closed, the text size put back and the spacer taken out on
# every path.
#######################################
check_dropdown_text_size_step() {
    local text_scaling_options previous_factor="" first_frame_detail=""
    begin_check_step
    ask_check dropdown-spacer '{"isAdded": true}'
    note_setup_answer
    if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]]; then
        check_dropdown_placed_in_room
        text_scaling_options="$(jq -cn --argjson factor "$CLOSED_CHANGE_TEXT_SCALING_FACTOR" '{factor: $factor}')"
        ask_check text-scaling "$text_scaling_options"
        note_setup_answer
    fi
    if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]]; then
        previous_factor="$(check_answer_field previousFactor)"
        # The cockpit's sizes and legends changed with the text: the composition kept must be the one for them. A
        # work area that held the cockpit at the first size may not at this one, and then no layer is drawn.
        judge_composition_in_step '{"mayBeHeldBack": true}'
        poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check dropdown-closed
        note_answer
        ask_check dropdown-open '{"isJudgedAtFirstFrame": true}'
        note_answer
        first_frame_detail="$CHECK_DETAIL"
        close_dropdown_in_step
    fi
    text_scaling_options="$(jq -cn --argjson factor "${previous_factor:-$NESTED_FIRST_TEXT_SCALING_FACTOR}" \
        '{factor: $factor}')"
    ask_check text-scaling "$text_scaling_options"
    note_setup_answer
    # The size put back, the cockpit is composed for it again and drawn as it was: the steps after need its layer.
    if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]]; then
        judge_composition_in_step
    fi
    ask_check dropdown-spacer '{"isAdded": false}'
    note_setup_answer
    end_check_step dropdown-text-size "a text size changed while the menu was closed reached nothing until the \
open: $first_frame_detail"
}

#######################################
# The dropdown-captions step: the lit captions' line is part of the rest of
# the menu, so the Sessions tile follows it at the next Sample. In a short
# screen's room (dropdown-spacer, as dropdown-text-size gives it), with the
# menu open, the line's room is narrowed to the one row the fixture's own
# captions take (captions-room), so a caption more takes a second row, and the
# tile is judged there (dropdown-tile). Then Offline lights beside them (the
# fixture's network made offline): once the line shows it, the tile is judged
# after the next Sample, and must have followed the line, its rows and the
# tile's height both changed from what the answer before gave
# (dropdown-tile {litCaptions, followsFrom}); then the fixture is put back,
# and the tile judged again once Offline has gone out, from the lit figures.
# The line's room is given back, the dropdown closed, the fixture put back and
# the spacer taken out on every path.
#######################################
check_dropdown_captions_step() {
    local lit_options="" out_options="" lit_detail="" out_detail=""
    begin_check_step
    ask_check dropdown-spacer '{"isAdded": true}'
    note_setup_answer
    if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]]; then
        ask_check dropdown-open
        note_answer
        if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]]; then
            ask_check captions-room '{"isNarrowed": true}'
            note_setup_answer
        fi
        if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]]; then
            ask_check dropdown-tile
            note_answer
            note_followed_figures lit_options "$OFFLINE_LIT_OPTIONS"
        fi
        if [[ -n "$lit_options" ]] && rewrite_check_fixture "$OFFLINE_NETWORK_JQ"; then
            poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check dropdown-tile "$lit_options"
            note_answer
            lit_detail="$CHECK_DETAIL"
            note_followed_figures out_options "$OFFLINE_OUT_OPTIONS"
            restore_check_fixture
            if [[ -n "$out_options" ]]; then
                poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check dropdown-tile "$out_options"
                note_answer
                out_detail="$CHECK_DETAIL"
            fi
        fi
        ask_check captions-room '{"isNarrowed": false}'
        note_setup_answer
        close_dropdown_in_step
    fi
    ask_check dropdown-spacer '{"isAdded": false}'
    note_setup_answer
    end_check_step dropdown-captions "the tile followed the captions' line as Offline lit and went out: \
$lit_detail; then $out_detail"
}

#######################################
# Within the dropdown-captions step: when the last answer was ok, set a
# variable to dropdown-tile's options that follow from it: the captions'
# options given, and followsFrom, the line's rows and the tile's height that
# answer gave. Leaves the variable empty when the last answer was not ok, and
# notes the step unjudged when it was ok and gave no such figures.
# Arguments:
#   $1 - the variable's name
#   $2 - the captions' options, as one JSON object
#######################################
# shellcheck disable=SC2034  # followed_options is a nameref: each write sets the caller's variable.
note_followed_figures() {
    local -n followed_options="$1"
    local captions_options="$2" row_count tile_height_px
    followed_options=""
    [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]] || return 0
    row_count="$(check_answer_field captionsRowCount)"
    tile_height_px="$(check_answer_field tileHeightPx)"
    if ! followed_options="$(jq -cn --argjson captions_options "$captions_options" \
        --argjson row_count "${row_count:-null}" --argjson tile_height_px "${tile_height_px:-null}" \
        '$captions_options + {followsFrom: {captionsRowCount: $row_count, tileHeightPx: $tile_height_px}}
            | if (.followsFrom | map(numbers) | length) == 2 then . else error("no figures") end' 2>/dev/null)"; then
        followed_options=""
        note_unjudged "$FOLLOWED_FIGURES_MISSING_NOTE"
    fi
}

#######################################
# Within the dropdown-text-size step: opens the dropdown once at the first
# text size, judges the tile placed in the room the spacer leaves it
# (dropdown-tile), and closes it, so the step's judged open is the first after
# the text size changes. Leaves CHECK_VERDICT ok only when all three were ok.
#######################################
check_dropdown_placed_in_room() {
    ask_check dropdown-open
    note_answer
    if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]]; then
        poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check dropdown-tile
        note_answer
    fi
    local placed_verdict="$CHECK_VERDICT"
    close_dropdown_in_step
    [[ "$placed_verdict" == "$CHECK_OK_VERDICT" ]] || CHECK_VERDICT="$placed_verdict"
}

#######################################
# Step 8b: "Waiting on you" fades in as it lights with the cockpit seen
# (waiting-fades-in). The check's windows are minimized, so every tile and
# plate is seen and live. The run's fixture is rewritten with no session
# blocked, until no caption plate's cell is filled and the layer's Sessions
# tile shows no waiting row; then put back as start wrote it, until they
# light again: the plate's cell and each shown waiting row's wait edge and age
# then carry their fading class, the top bar's mark's disc its own, and the
# dropdown's waiting cell, its menu closed, none (waiting-lights). A cockpit
# that is not seen, or a fixture that could not be rewritten, could not be
# judged; the fixture is put back on every path that rewrote it.
#######################################
check_cockpit_waiting_fades_step() {
    if [[ -n "$CHECK_LAYER_NOT_BACK_NOTE" ]]; then
        print_unjudged_steps "$CHECK_LAYER_NOT_BACK_NOTE" waiting-fades-in
        return 0
    fi
    begin_check_step
    minimize_check_windows
    poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check cover-state '{"expect": "visible"}'
    note_setup_answer
    if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]] && rewrite_check_fixture "$NO_SESSION_WAITING_JQ"; then
        poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check waiting-lights '{"expect": "dark"}'
        note_setup_answer
        restore_check_fixture
        if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]]; then
            poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check waiting-lights '{"expect": "faded"}'
            note_answer
        fi
    fi
    end_check_step waiting-fades-in "with the cockpit seen, no session waiting put \"Waiting on you\" out; the\
 fixture put back lit it again faded in, on the plate, the waiting rows' edges and ages and the mark's disc, and\
 at once in the closed dropdown"
}

#######################################
# Steps 9 and 10: the lock path (disable, then enable again, the cockpit back
# where it stood with the count of the Sessions tile's columns it held; the
# layer and the composition then judged as at the start; then the second
# enable's mark, the disc with the run's fixture's count of sessions waiting,
# lit at once as it is first drawn after an enable, asked again while bad as
# the halves first report, and "Waiting on you" lit at once on the plate and
# in the layer's Sessions tile, with no fading class, the same way; then the
# dropdown opened, its Sessions tile built
# again at the cockpit's first answer and drawn at its own lengths measurer's
# first read, and closed), then, with the check's windows closed and the
# pointer off the cockpit, a screenshot of the stage. A fixture with no count of
# sessions waiting leaves the mark not judged.
#######################################
check_cockpit_lock_and_screenshot_steps() {
    local shot_path shot_status lock_path_detail waiting_count mark_options
    if [[ -n "$CHECK_LAYER_NOT_BACK_NOTE" ]]; then
        print_unjudged_steps "$CHECK_LAYER_NOT_BACK_NOTE" lock-path
    else
        begin_check_step
        ask_check lock-path "{\"timeoutMs\": $LOCK_PATH_TIMEOUT_MS}"
        note_answer
        lock_path_detail="$CHECK_DETAIL"
        if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]]; then
            # Where the cockpit stands after the second enable, judged as at the start: the layer's place, the
            # desktop card drawn nowhere, and every tile and plate at its rectangle of the composition kept anew.
            poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check layer-placement
            note_answer
            judge_composition_in_step
            waiting_count="$(jq -r "$WAITING_COUNT_JQ" "$CHECK_RUN_DIR/$COCKPIT_FIXTURE_START_RELATIVE_PATH" \
                2>/dev/null)"
            if [[ "$waiting_count" =~ $WHOLE_NUMBER_PATTERN ]]; then
                mark_options="$(jq -cn --arg count "$waiting_count" '{countText: $count, isLitAtOnce: true}')"
                poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check top-bar-mark "$mark_options"
                note_answer
                poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check waiting-lights '{"expect": "at-once"}'
                note_answer
            else
                note_unjudged "$CHECK_NO_WAITING_COUNT_FOR_THE_MARK_NOTE"
            fi
            ask_check dropdown-open
            note_answer
            if [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]]; then
                poll_nested "$STATE_SETTLE_ATTEMPTS" ask_check dropdown-tile
                note_answer
            fi
            close_dropdown_in_step
        fi
        lock_path_detail+="; the layer and the composition judged again as at the start"
        lock_path_detail+="; the second enable's mark and \"Waiting on you\" lit at once, and its dropdown drew its"
        lock_path_detail+=" tile as the first did"
        end_check_step lock-path "$lock_path_detail"
    fi
    close_check_windows
    begin_check_step
    # Named by the pass's number: one that cannot be told, or recorded, could name an earlier or a later pass's shot.
    if [[ -z "$CHECK_PASS_NUMBER" || -n "$CHECK_PASS_NUMBER_NOTE" ]]; then
        note_unjudged "${CHECK_PASS_NUMBER_NOTE:-$CHECK_PASS_STATE_NOTE}: no screenshot taken, so none of another pass is replaced"
        end_check_step screenshot ''
        return 0
    fi
    rest_pointer_off_the_cockpit
    sleep "$SCREENSHOT_WINDOW_EFFECT_WAIT_SECONDS"
    shot_path="$(screenshot_subcommand "$CHECK_SCREENSHOT_NAME_PREFIX$CHECK_PASS_NUMBER$PNG_SUFFIX")"
    shot_status=$?
    case "$shot_status" in
        0) ;;
        "$EXIT_REQUEST_FAILED") note_bad 'the nested shell could not take the screenshot' ;;
        *) note_unjudged 'the Screenshot call did not run' ;;
    esac
    end_check_step screenshot "$shot_path"
}

#######################################
# Move the nested pointer off the cockpit, to the run's rest point
# (pointer_rest_point), and wait for it there, so that no hover or tooltip an
# earlier step left is in the screenshot. A rest point it cannot work out, or a
# pointer that does not get there, is said on stderr; it judges nothing (with
# no virtual pointer at all, no hover was ever shown).
#######################################
rest_pointer_off_the_cockpit() {
    local rest_point rest_x rest_y
    if ! rest_point="$(pointer_rest_point "$CHECK_RUN_DIR")"; then
        note "the run's monitor size is not one, so the pointer was not rested and a tooltip may be in the screenshot"
        return 0
    fi
    read -r rest_x rest_y <<<"$rest_point"
    drive_nested_pointer "$rest_x" "$rest_y" 0
    [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]] && return 0
    note "the pointer did not reach ($rest_x, $rest_y) before the screenshot, so a tooltip may be in it: $CHECK_DETAIL"
}

#######################################
# End the check's windows and wait until the nested session lists none.
#######################################
close_check_windows() {
    local attempt
    end_recorded_window "$CHECK_RUN_DIR" "$HERDR_PROBE_WINDOW_TITLE"
    end_recorded_window "$CHECK_RUN_DIR" "$DECOY_WINDOW_TITLE"
    for (( attempt = 1; attempt <= WINDOW_APPEAR_ATTEMPTS; attempt++ )); do
        ask_check window-count
        [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" && "$(check_answer_field count)" == 0 ]] && return 0
        sleep "$CHECK_POLL_INTERVAL_SECONDS"
    done
    note "the nested session still lists windows after the check closed its own"
}

#######################################
# The shell log since the last pass's log step read it (CHECK_LOG_START_OFFSET:
# the whole log for the run's first pass): no error of the extension, no
# reparenting warning, no activation warning. The log's size just before this
# read is recorded for the next pass, whose log steps start there. It could
# not be judged when the whole log holds none of the focus lines the click
# steps provoke: then it may hold none of the extension's lines at all. That
# positive control reads the whole log, since a later pass within the
# limiter's interval provokes none of its own.
#######################################
check_cockpit_log_step() {
    local provoked_line_count log_read_offset
    begin_check_step
    # Taken before the read: what is logged after it is the next pass's to judge (twice at worst, never by none).
    log_read_offset="$(stat -c %s "$CHECK_RUN_DIR/log/shell.log" 2>/dev/null)" || log_read_offset=""
    if note_pass_log_faults "$EXTENSION_LOG_FAULT_KIND,$CLUTTER_LOG_FAULT_KIND,$MUTTER_LOG_FAULT_KIND"; then
        record_log_read_offset "$log_read_offset"
    fi
    provoked_line_count="$(count_log_lines_since "$CHECK_RUN_DIR/log/shell.log" 0 "$FOCUS_LOG_PREFIX")" ||
        provoked_line_count=0
    if (( provoked_line_count == 0 )); then
        note_unjudged "log/shell.log holds none of the focus lines the clicks provoked: it may hold no line of the extension"
    fi
    end_check_step log "no error of the extension, Clutter or Mutter warning in log/shell.log since the last pass's log step read it ($provoked_line_count provoked line(s) found in the whole log)"
}

#######################################
# Record where this pass's log step read the shell log to, for the next pass;
# one that cannot be recorded is a part of the step that could not be judged:
# the next pass will judge that part of the log again.
# Arguments:
#   $1 - the log's size just before the read, in bytes (empty when unknown)
#######################################
record_log_read_offset() {
    if [[ "$1" =~ $WHOLE_NUMBER_PATTERN ]] &&
        record_run_value "$CHECK_RUN_DIR" "$CHECK_LOG_READ_OFFSET_RUN_VALUE_NAME" "$1"; then
        return 0
    fi
    note_unjudged "cannot record in the run's state where this step read log/shell.log to (byte '$1'): the next pass will judge this part of it again"
}

#######################################
# Run the performance harness's own measurement over this run (perf: about
# nine minutes) for check cockpit's count budgets. Run only in the background
# (`&`): it replaces that subshell with perf, so the pid the check holds is
# perf's own, which a signal can reach.
#######################################
run_perf_for_check_cockpit() {
    exec bash "$SCRIPT_PATH" perf
}

#######################################
# End check cockpit's perf pass, if it runs: a TERM, only while it is still the
# check's own child (is_own_child_process, as end_perf_window and
# end_perf_cost_job do), on which perf puts the run back (its window ended,
# the extension enabled, the top bar shown) once its current wait ends, then
# wait for it.
#######################################
end_check_perf() {
    [[ -n "$CHECK_PERF_PID" ]] || return 0
    # Only while it is still the check's own child: once the check's wait has reaped perf, the pid may be another's.
    is_own_child_process "$CHECK_PERF_PID" && kill -TERM "$CHECK_PERF_PID" 2>/dev/null
    wait "$CHECK_PERF_PID" 2>/dev/null
    CHECK_PERF_PID=""
}

#######################################
# Step 11: the count budgets with the cockpit drawn, through perf: no fallback
# timer armed while Samples flow, at most one frame a tick, and no more major
# collections than the disabled shell's; perf's lines pass through. perf runs
# in the background and the check waits for it, so that a signal to the check
# is taken at once (end_check_perf ends perf from the check's exit); one that
# lands between perf's fork and the recording of its pid is held until then
# (hold_term_and_int).
#######################################
check_cockpit_count_budgets_step() {
    local perf_output_path="$CHECK_RUN_DIR/$CHECK_PERF_OUTPUT_RELATIVE_PATH" perf_output perf_status verdict_lines
    if [[ "$CHECK_LEAVES_BUDGETS_OUT" == true ]]; then
        printf 'left out count-budgets: asked with %s\n' "$CHECK_NO_BUDGETS_OPTION"
        return 0
    fi
    # perf reads the cockpit in every enabled state: with the layout not put back it would judge a layer that is not
    # drawn.
    if [[ -n "$CHECK_LAYER_NOT_BACK_NOTE" ]]; then
        print_unjudged_steps "$CHECK_LAYER_NOT_BACK_NOTE" count-budgets
        return 0
    fi
    # Made first: a redirect that failed would end the job with status 1, perf's own word for a broken budget.
    if ! : >"$perf_output_path"; then
        begin_check_step
        note_unjudged "cannot write $perf_output_path for perf's lines"
        end_check_step count-budgets ''
        return 0
    fi
    # A TERM or INT taken between the fork and the assignment would begin the check's exit with no pid to end: perf
    # left running, unwaited, beneath a check that puts the run back.
    hold_term_and_int
    run_perf_for_check_cockpit >"$perf_output_path" &
    CHECK_PERF_PID=$!
    take_held_signal
    wait "$CHECK_PERF_PID"
    perf_status=$?
    CHECK_PERF_PID=""
    perf_output="$(<"$perf_output_path")" || perf_output=""
    printf '%s\n' "$perf_output"
    verdict_lines="$(grep -E '^perf: (PASS|FAIL|cockpit: |could not)' <<<"$perf_output" | tr '\n' ' ')"
    begin_check_step
    case "$perf_status" in
        0) ;;
        "$EXIT_REQUEST_FAILED") note_bad "perf: $verdict_lines" ;;
        *) note_unjudged "perf did not judge (exit $perf_status): $verdict_lines" ;;
    esac
    end_check_step count-budgets "perf: every count and cockpit budget held"
}

#######################################
# Say on stderr, as a signal stops check cockpit, what its exit puts back and
# how long that can take: during its perf pass, perf's own put-back first (its
# current wait, then two requests to the nested shell), then the check's
# request to close the dropdown, each up to EVAL_TIMEOUT_SECONDS.
#######################################
note_check_cockpit_stopping() {
    if [[ -n "$CHECK_PERF_PID" ]]; then
        note "check cockpit is stopping: waiting for perf to put the run back, then ending its windows, putting" \
            "the fixture back and closing the dropdown: about a minute while the nested shell answers, up to about" \
            "four when it does not; until then it ignores TERM and INT (a HUP or a QUIT still ends it, so start it" \
            "under nohup), and a KILL would leave the run changed"
        return 0
    fi
    note "check cockpit is stopping: ending its windows, putting the fixture back and closing the dropdown first:" \
        "seconds while the nested shell answers, up to about a minute when it does not; until then it ignores" \
        "TERM and INT (a HUP or a QUIT still ends it, so start it under nohup), and a KILL would leave the run" \
        "changed"
}

#######################################
# Set check cockpit's handlers for TERM and INT: say what its exit puts back,
# then exit with both ignored (143 and 130), so that its exit runs whole.
#######################################
install_check_cockpit_signal_traps() {
    trap 'exit_with_signals_ignored 143 note_check_cockpit_stopping' TERM
    trap 'exit_with_signals_ignored 130 note_check_cockpit_stopping' INT
}

#######################################
# check cockpit's exit, on every path: its perf pass ended and waited for, the
# check's windows ended, the run's fixture put back, the dropdown closed. Each
# step guarded. No TERM or INT can cut it short: on a signal's path they are
# ignored before the exit (exit_with_signals_ignored), and on any other here
# first. Only the check itself does this, never a child just forked that still
# holds the EXIT trap (see end_perf_run).
#######################################
end_check_cockpit() {
    trap '' TERM INT
    (( BASHPID == $$ )) || return 0
    end_check_perf
    end_recorded_window "$CHECK_RUN_DIR" "$HERDR_PROBE_WINDOW_TITLE"
    end_recorded_window "$CHECK_RUN_DIR" "$DECOY_WINDOW_TITLE"
    restore_run_cockpit_fixture "$CHECK_RUN_DIR" || note "could not restore the run's fixture"
    ask_check dropdown-close
    return 0
}

#######################################
# `check cockpit`: judge the cockpit in a live run whose cockpit service serves
# the run's fixture (see the header), a line per step: ok, bad or could not
# judge. Refuses (exit 2) a run not in fixture mode, whose cockpit service is
# gone, or whose session has windows already, before it clicks anything.
# Returns 1 when a step is bad, else 2 when one could not be judged, else 0.
#######################################
check_cockpit_subcommand() {
    local run_dir address window_count
    require_tools stat
    run_dir="$(resolve_run_directory)" || exit "$EXIT_REFUSED"
    address="$(live_run_session_address "$run_dir")" || exit "$EXIT_REFUSED"
    ! is_requested_in_run "$run_dir" "$NO_COCKPIT_RUN_VALUE_NAME" \
        || die "refusing: the run in $run_dir was started with $NO_COCKPIT_OPTION; check cockpit judges the cockpit"
    is_cockpit_fixture_run "$run_dir" \
        || die "refusing: the run's cockpit service was not started in fixture mode (no state/cockpit-fixture.json):" \
            "a session row's click could reach herdr"
    is_recorded_process_running "$run_dir" cockpit \
        || die "refusing: the run's cockpit service is not running (see $run_dir/log/cockpit.log)"
    # apps-rows judges the replay's own rankings, and the last step is a perf pass, which needs both: refused here,
    # before the check clicks anything. With that step left out --gc-log is asked for too: one kind of run serves both.
    is_requested_in_run "$run_dir" "$GC_LOG_RUN_VALUE_NAME" \
        || die "refusing: the run in $run_dir was not started with $GC_LOG_OPTION, which check cockpit needs"
    is_requested_in_run "$run_dir" "$REPLAY_RUN_VALUE_NAME" \
        || die "refusing: the run in $run_dir was not started with $REPLAY_OPTION, which check cockpit needs"
    require_tools busctl jq gjs setsid mktemp mv awk tail
    CHECK_RUN_DIR="$run_dir"
    read_check_composition_options \
        || die "refusing: the run's fixture ($run_dir/$COCKPIT_FIXTURE_RELATIVE_PATH) has no layout to read, or not" \
            "the layout of $run_dir/$COCKPIT_FIXTURE_START_RELATIVE_PATH, which the check puts back at every step:" \
            "to judge another layout, such as one without the checks tile, edit both copies before the check starts"
    CHECK_ADDRESS="$address"
    CHECK_GJS_PATH="$(command -v gjs)"
    # screenshot and perf act on this run too, from their own subshell and child.
    export RESOURCE_PULSE_NESTED_DIR="$run_dir"
    ask_check window-count
    window_count="$(check_answer_field count)"
    [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" && "$window_count" =~ $WHOLE_NUMBER_PATTERN ]] \
        || die "could not count the nested session's windows: $CHECK_DETAIL"
    (( window_count == 0 )) \
        || die "refusing: the nested session has $window_count window(s) already; the check opens its own"
    trap end_check_cockpit EXIT
    install_check_cockpit_signal_traps
    begin_check_pass
    check_cockpit_layout_steps
    check_cockpit_hover_steps
    check_cockpit_part_tooltip_steps
    check_cockpit_click_steps
    check_cockpit_cover_steps
    check_cockpit_cover_by_two_steps
    check_cockpit_plate_steps
    check_cockpit_stale_steps
    check_cockpit_layer_readd_step
    check_cockpit_layer_rebuild_step
    check_cockpit_dropdown_steps
    check_cockpit_waiting_fades_step
    check_cockpit_lock_and_screenshot_steps
    check_cockpit_log_step
    check_cockpit_count_budgets_step
    printf 'check cockpit: %d ok, %d bad, %d could not judge\n' "$CHECK_OK_STEP_COUNT" "$CHECK_BAD_STEP_COUNT" \
        "$CHECK_UNJUDGED_STEP_COUNT"
    (( CHECK_BAD_STEP_COUNT > 0 )) && return "$EXIT_REQUEST_FAILED"
    (( CHECK_UNJUDGED_STEP_COUNT > 0 )) && return "$EXIT_REFUSED"
    return 0
}

#######################################
# `window <title>`: open a probe window in a live run whose cockpit serves the
# run's fixture, record it, name it in the fixture's focusReply, wait until the
# shell shows it, and print its pid. Refuses (exit 2) a title that is not a
# plain name (before looking for a run), no live run, a run not in fixture
# mode, a title open already, and a window that does not appear.
# Arguments:
#   $1 - window title
#######################################
window_subcommand() {
    local window_title="$1" run_dir
    [[ "$window_title" =~ $WINDOW_TITLE_PATTERN ]] \
        || usage_error "a window title is a plain name (letters, digits, . _ -), got: '$window_title'"
    require_tools stat
    run_dir="$(resolve_run_directory)" || exit "$EXIT_REFUSED"
    CHECK_ADDRESS="$(live_run_session_address "$run_dir")" || exit "$EXIT_REFUSED"
    is_cockpit_fixture_run "$run_dir" \
        || die "refusing: the run's cockpit service was not started in fixture mode (no state/cockpit-fixture.json)"
    require_tools busctl jq gjs setsid mktemp mv
    open_probe_window "$run_dir" "$window_title" "$(command -v gjs)" || exit "$EXIT_REFUSED"
    note "window $window_title: pid $OPENED_WINDOW_PID, the one candidate of the fixture's focusReply; stop closes it"
    printf '%s\n' "$OPENED_WINDOW_PID"
}

#######################################
# `pointer <x> <y> [click]`: move the nested shell's virtual pointer to a point
# in stage pixels, click there when asked, and wait until the shell moved it.
# Refuses (exit 2) words that are not a point or `click` (before looking for a
# run), no live run, a click in a run not in fixture mode (where a session
# row's click could reach herdr), and a pointer that never arrives.
# Arguments:
#   $1 - x
#   $2 - y
#   $3 - optional: click
#######################################
pointer_subcommand() {
    local pointer_x="$1" pointer_y="$2" click_word="${3:-}" click_count=0 run_dir
    [[ "$pointer_x" =~ $POINTER_COORDINATE_PATTERN && "$pointer_y" =~ $POINTER_COORDINATE_PATTERN ]] \
        || usage_error "a point is two numbers of stage pixels, got: '$pointer_x' '$pointer_y'"
    if [[ -n "$click_word" ]]; then
        [[ "$click_word" == "$POINTER_CLICK_WORD" ]] \
            || usage_error "pointer takes $POINTER_CLICK_WORD after the point, got: '$click_word'"
        click_count=1
    fi
    require_tools stat
    run_dir="$(resolve_run_directory)" || exit "$EXIT_REFUSED"
    CHECK_ADDRESS="$(live_run_session_address "$run_dir")" || exit "$EXIT_REFUSED"
    if (( click_count > 0 )) && ! is_cockpit_fixture_run "$run_dir"; then
        die "refusing to click: the run's cockpit service was not started in fixture mode"
    fi
    require_tools busctl jq
    drive_nested_pointer "$pointer_x" "$pointer_y" "$click_count"
    [[ "$CHECK_VERDICT" == "$CHECK_OK_VERDICT" ]] || die "$CHECK_DETAIL"
    printf 'pointer at (%s, %s)%s\n' "$pointer_x" "$pointer_y" "$( (( click_count > 0 )) && printf ', clicked')"
}

main() {
    local subcommand="${1:-}"
    case "$subcommand" in
        start)
            shift
            parse_start_options "$@"
            start_subcommand ;;
        eval)
            (( $# == 2 )) || usage_error "eval takes one argument: the JavaScript, or -"
            eval_subcommand "$2" ;;
        screenshot)
            shift
            screenshot_subcommand "$@" ;;
        scenario)
            (( $# == 2 )) || usage_error "scenario takes one word: ${REPLAY_SCENARIO_NAMES[*]}"
            scenario_subcommand "$2" ;;
        checks)
            (( $# == 2 )) || usage_error "checks takes one word: a state of $CHECKS_STATES_PATH"
            checks_subcommand "$2" ;;
        perf)
            if (( $# == 2 )) && [[ "$2" == "$PERF_POINTER_OPTION" ]]; then
                PERF_IS_POINTER_RUN=true
            elif (( $# != 1 )); then
                usage_error "perf takes no argument but $PERF_POINTER_OPTION"
            fi
            perf_subcommand ;;
        window)
            (( $# == 2 )) || usage_error "window takes one title"
            window_subcommand "$2" ;;
        pointer)
            (( $# == 3 || $# == 4 )) || usage_error "pointer takes x y and, to click, the word $POINTER_CLICK_WORD"
            shift
            pointer_subcommand "$@" ;;
        check)
            if (( $# == 3 )) && [[ "$2" == "$CHECK_COCKPIT_WORD" && "$3" == "$CHECK_NO_BUDGETS_OPTION" ]]; then
                CHECK_LEAVES_BUDGETS_OUT=true
            elif (( $# != 2 )) || [[ "$2" != "$CHECK_COCKPIT_WORD" ]]; then
                usage_error "check takes one word: $CHECK_COCKPIT_WORD, and after it only $CHECK_NO_BUDGETS_OPTION"
            fi
            check_cockpit_subcommand ;;
        stop)
            (( $# == 1 )) || usage_error "stop takes no arguments"
            stop_subcommand ;;
        # The internal stages, run only by this script inside the isolated environment; each refuses elsewhere.
        __supervise)
            (( $# == 2 )) || usage_error "internal stage: __supervise <run dir>"
            supervise_run "$2" ;;
        __inside-session-bus)
            (( $# == 2 )) || usage_error "internal stage: __inside-session-bus <run dir>"
            run_inside_private_session_bus "$2" ;;
        '') usage_error "a subcommand is required" ;;
        *) usage_error "unknown subcommand: '$subcommand'" ;;
    esac
}

# Sourced (by the hermetic rows), it only defines functions.
if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
    main "$@"
    # Exit inside this block, which bash has already read: a run's supervisor waits in main for up to 20 minutes,
    # and on return bash would go on reading this file from where it stopped, through any edit made meanwhile.
    exit "$?"
fi
