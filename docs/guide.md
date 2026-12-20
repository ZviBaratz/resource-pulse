# Resource Pulse

A top-bar CPU and memory indicator, and a desktop card that adds swap, pressure and the heaviest apps
to answer "why is this machine slow right now". It lives in
`gnome-shell/extensions/resource-pulse@zvibaratz.github.io/` (GNOME Shell 50 only). The sampling runs outside the
shell, in a service of its own, so the shell never waits on a read. An optional cockpit covers one monitor's desktop
with tiles (the machine, its heaviest apps, its connections and the coding agents' sessions), served by a second
service ([The cockpit service](#the-cockpit-service), [Drawing the cockpit](#drawing-the-cockpit)).

You install it by hand from a checkout: [Adopting it, step by step](#adopting-it-step-by-step) has the procedure,
and [Enabling it](#enabling-it) and [Checking that it runs](#checking-that-it-runs) the details. Commands in this
guide run from the checkout's root unless they say otherwise.

## How it runs

It has two parts, and an optional third ([The cockpit service](#the-cockpit-service)):

- **The sampler service**, `resource-pulse.service`: the compiled program
  `~/.local/lib/resource-pulse/resource-pulse-sampler` (Rust, `resource-pulse-sampler/`), a systemd user
  unit outside the shell. It does all the sampling, keeps the histories, ranks the apps and serves the
  result as JSON on the session bus (`io.github.zvibaratz.ResourcePulse1`). Its reads are
  synchronous, in its own process, so a slow read delays only its own next sample. It runs in
  `background.slice` at `Nice=10`, capped at `CPUQuota=10%`, `MemoryHigh=16M` and `MemoryMax=32M`, with
  no swap (`MemorySwapMax=0`). Its unit sets glibc's allocator as the cockpit service's does, to one arena, with blocks
  of 64 KiB and more mapped apart (`GLIBC_TUNABLES=glibc.malloc.arena_max=1:glibc.malloc.mmap_threshold=65536`), for
  the thread that samples the sessions once they are asked for ([The sampler's memory](#the-samplers-memory)).
  systemd restarts it 5 s after any unplanned end, one no stop asked for
  (`Restart=always`: a failure or a clean exit alike; never a stop, a logout or an exit 2, a flag the
  program does not know), at most 5 starts in 5 minutes, and kills it when it stops saying it is alive
  ([The watchdog](#the-watchdog-and-a-machine-without-the-program)). The program is built and installed by
  `scripts/resource-pulse-sampler-build.sh` ([The compiled sampler](#the-compiled-sampler)). It is the only
  sampler: it replaced an earlier one written in gjs.
- **The extension**, which only draws: the top-bar graphs, the desktop card, the dropdown and, where the
  cockpit is configured, the cockpit's plates and tiles. It
  starts no process but the app a click opens (Resources, a Settings panel, a VPN's app, the folder app), and reads no
  file but, for a Heaviest row pointed at or clicked, which control group each window's process is in
  (`/proc/<pid>/cgroup`), read asynchronously, and, to name the default app for folders, the desktop's own local app
  lists, read synchronously, once until the installed apps change. Its D-Bus calls are asynchronous, each with a 2 s
  timeout, so the shell never waits on the service.

**Started on demand, never enabled.** The unit has no `[Install]` section, so nothing can enable it.
The extension's `enable()` asks systemd to start it (`StartUnit`, which is idempotent). A start counts
only once the service owns its bus name, within 15 s; until then the extension retries after 5 s,
30 s, then every 5 minutes. The extension never stops the service: disabling the extension leaves it running
until logout, and `systemctl --user stop resource-pulse.service` stops it at once.

**Where the sessions come from.** The extension takes the Claude Code sessions from the sampler whenever the sampler
serves them, under its own bus name as `io.github.zvibaratz.ResourcePulse.Sessions1`, and has sent a sessions object,
and from the cockpit service's `Cockpit1` otherwise ([The cockpit service](#the-cockpit-service)). A sampler sends
none until its first sessions sample, and the extension keeps the latest it sent, so a sampler that has only just
started never blanks the Sessions tile. A sampler that serves no sessions refuses that interface, and the extension
then reads the cockpit service's, silently. It asks the sampler nothing until the cockpit service is on the bus, so a
desktop without the cockpit never asks, and it asks again only when the sampler's or the cockpit service's bus name
gets a new owner: no timeout and no poll. While the sampler's sessions are drawn, the Sessions tile, the dropdown's
sessions, their staleness and a click on a session row all use them, and the cockpit service's sessions are ignored.
A sampler that leaves the bus leaves its latest sessions drawn, and they read stale once a pull finds the sampler
gone, as the cockpit service's sources do when it leaves; the cockpit service's latest are drawn again as soon as a
sampler refuses the interface. The sampler in `resource-pulse-sampler/` serves them
([The sessions the sampler serves](#the-sessions-the-sampler-serves)), so once it runs they come from it, and from it
alone: the cockpit service samples no sessions, and its `Cockpit1` carries a `sessions` source of null, so a sampler
that refuses the interface leaves the Sessions tile with none. A cockpit service of an earlier release, which sampled
them itself, is still read the old way.

**The checks queue.** On a machine whose heavy checks run one after another under
[checks-gate](https://github.com/ZviBaratz/checks-gate), the cockpit can draw the queue as a tile of its own, `checks`:
what runs, what waits, and whether the queue has stopped ([The tiles](#drawing-the-cockpit)). The extension takes it
from the sampler, as `io.github.zvibaratz.ResourcePulse.Checks1` (`lib/checksProtocol.js`), through a client
(`samplerChecksClient.js`) it makes only while the layout names `checks` (`cockpitChecksSource.js`), and watches it only
while the tile or its plate's "Checks held" is seen. The sampler in `resource-pulse-sampler/` serves it, and reads the
gate's files only while it is watched ([The checks queue the sampler serves](#the-checks-queue-the-sampler-serves)).
Until the sampler first answers, a layout that names `checks` draws the tile with "no data", as for a sampler that has
not answered; once an older sampler says it has no such interface, the cockpit is laid out once more without the tile,
with nothing in the journal. The extension asks again at each enable, an unlock among them, and whenever the sampler's
bus name gets a new owner. An enable after that answer, while GNOME Shell runs, lays the cockpit out without the tile
from the start, and brings the tile back only once the sampler answers otherwise.

**Updates.** After you pull a change, two steps bring the services up to date
([Updating](#updating)): `scripts/resource-pulse-sampler-build.sh` rebuilds and installs the sampler program when
its sources changed, and `scripts/resource-pulse-service-refresh.sh` runs `systemctl --user daemon-reload` and
restarts the sampler only when its installed program, or its unit file, is newer than its start, read to the
microsecond. The refresh step warns on a failure and still exits 0. The installed program's file changes exactly
when its bytes do, since the build installs by a rename and a build that changes nothing renames nothing. After a
restart the step looks at the unit once more: one that did not come back (failed, still starting) is a ⚠ naming
its state, never a ✓. A running sampler never loses its histories to an update that leaves the program and the
unit file alone. The cockpit keeps its rule: it runs `service/cockpit.js` from the checkout, through the
extension's link, so it is restarted when that module, or one it imports (directly or not, as
`scripts/resource-pulse-module-closure.sh` lists them), or its unit file changed after it started, and such a
restart empties every session's state history, which then fills again over the hour; the shell's side is its
`extension.js` and what that imports. So:

- a **sampler** change (the program's source, which is what the source hash covers and so not its test files, or
  `systemd/resource-pulse.service`) is live within seconds of the build and the refresh, with no logout, and
  restarts the sampler **once**: the extension sees the service come back and reads its state again, and the
  histories start over and fill again, within five minutes. No module of the extension restarts the sampler,
  since it runs none of them;
- a **drawing** change (a `.js` file at the extension's top level, such as `extension.js`, `card.js`,
  `indicator.js` or `cockpitLayer.js`, or a `lib/` module only the shell imports, such as
  `lib/visibility.js`) waits for the next login, because
  the shell loads an extension's JS once per login, and never restarts a service. A `lib/` module the
  shell and the cockpit both import (`lib/cockpitProtocol.js`) is both: the cockpit runs it at once, the shell at
  the next login. The status report (`scripts/resource-pulse-status.sh`) says when the desktop runs an older copy
  of that code;
- a **stylesheet** change is live at the next enable (the next lock or blank), since GNOME re-reads
  the stylesheet at every enable, while the JS that sets its classes waits for the login. So the rule
  this repo follows is that a stylesheet change adds classes, and never renames or removes one
  the previous release's JS still sets: a new look is a block of rules appended to the file, under class
  names no earlier release used, and a table pins every block byte for byte, so an edit in place fails it.
  A class the JS stops setting keeps its rules in that release; a later release may remove them, and then
  pins every block anew. An update that skips straight from a release that still set them draws that
  copy's parts without those rules, from the next lock or blank until the next login;
- every other update leaves the service, and its histories, alone.

**Lock and blank.** GNOME 50 turns the extension off on every lock **and on every idle screen blank**
(a blank enters the lock screen's session mode even with locking off). The service keeps sampling, and
the next enable reads the histories back, so **the histories survive a lock or a blank**.

**Cadence.** Every 2 s (`SAMPLE_INTERVAL_SECONDS`) the service reads `/proc/stat`, `meminfo`, `swaps`,
`pressure/*`, and `mm_stat` of the zram devices `/proc/swaps` lists. The per-app cgroup scan runs:

- every 20 s while a **detail watch** is held, that is while the card can be seen or the dropdown is
  open, and every 60 s otherwise, so a reveal never starts from nothing;
- at once when a watch starts, at most once per 2 ticks, so rapid cover and uncover cannot set off a
  storm of scans;
- while a watch is held, at once when CPU busy rises 15 points above its value at the last scan, or a
  pressure meter's band rises (a burst, also at most once per 2 ticks);
- once more on the tick after a watch or burst scan, to sharpen a CPU ranking taken over a short
  window. No CPU ranking covers less than 1 s.

It skips leaves whose unit type never hosts an app (`.mount .socket .swap .automount .path .timer
.device`), and runs a full garbage collection after every scan. The top bar keeps 30 samples (60 s),
the card 150 (5 minutes).

**The histories.** The service keeps the last 150 values of five histories, one per 2 s slot: CPU busy and memory used,
as fractions 0 to 1, and the PSI `some avg10` of cpu, memory and io, in percent 0 to 100 (`pressureAvg10`), each a gap
(null) on a tick that could not read it or a tick that did not run (below). `GetState` carries all five whole, each
`Sample` the values it appended. The extension reads a pressure percent outside 0 to 100 as a gap. A service from before
the pressure histories sends none, and the extension then holds them as **not published**, which is not a run of gaps:
it adds nothing to them, not even its own gaps, until a state carries them.

**The histories count time, not ticks.** A tick that was due and did not run is a gap in all five histories: a stall
that held the sampler up, or a suspend. The ticks run on a fixed 2 s grid of `CLOCK_MONOTONIC`, so a stall is counted in
the grid's slots it skipped. That clock stops while the machine is suspended, so a suspend is counted on
`CLOCK_BOOTTIME`, which goes on: one tick for each whole 2 s slept since the sampler started, the remainder carried over
to the next suspend. At most 150 are written, a whole history, so after a night the histories are gaps but for the
newest value. Each `Sample` that appends says how many it missed before its values (`appendedHistory.missedTickCount`),
and the extension pushes as many gaps, counting its own gap for the same silence as one of them. A service from before
the count sends none, which the extension reads as none missed.

**No data, never a stale number.** The first sample is *no data*, never 0%. When no sample has
arrived for 6 s (`SAMPLE_STALL_TICKS` × 2 s), both surfaces show "no data since HH:MM" and each
history gets one gap; they recover by themselves when samples resume, and the first Sample widens that gap to the
ticks the sampler says it missed. A service that restarted (its
samples are numbered from 1 again) shows no data until its state has been read afresh, and one that
is down shows no data while the extension retries its start.

**The card** is compact: a five-minute trace each for CPU and memory, the heaviest app by each on its trace's label
line, the figures now in a column beside the traces, and the three pressure meters. While the sampler publishes its
pressure history, the card takes the form with **pressure strips**: under the traces, one strip per resource on
their own five minutes, in 30 cells of 10 s, the newest on the right. A cell is the highest band of its five
Samples: calm is a low dash, and a cell is a third, two thirds or the whole strip high from 10, 25 and 50 %, amber
from 25 %, as the meters are. Only a cell none of whose five Samples has a reading is blank, so a history shorter
than five minutes leaves the strip's left empty, and a gap blanks only the cells it covers entirely. Each strip's
meter, name and percentage stand beside it in the column, and the time axis runs under the strips. Without that
history, from a sampler that does not publish it, the axis closes the traces and the meters stand in a row at the
bottom: each at its third of the card, or as far right as the meter before it needs to show `100%` with 10 pixels
clear, so no meter moves when a reading gains a digit. With text wider than the default font's, the two gaps
narrow equally where they must for the last meter's `100%` to stay inside the card. Both forms are one size, so the
card does not move when the form changes, and until the sampler's first state says whether it publishes the history,
as after each unlock, the card draws the form with strips, every cell blank: its form changes when that state comes
only for a sampler that does not. A gap in a trace (a Sample with no reading) is hatched, never bridged,
and a history shorter than five minutes leaves the trace's left empty. To lighten the card's drawing, the traces move
on every other Sample, while the figures beside them change every Sample; they move at once at a Sample with no
reading and the first with readings after it, and as the card is shown again (when the overview closes, or a covering
window goes). On a monitor scaled above 100 % (125 %, 150 %, 200 %) they are drawn at half resolution and scaled up,
which is a little softer there; at 100 % they are as sharp as ever. The card in the dropdown and the cockpit's system
card are this same card. Its text follows GNOME's text size and the shell's font, and the card grows with them: the
text, the padding at its sides, the column of figures and the traces' height where the memory figure's lines need the
room (the memory trace's alone with a pressure history, both traces' without one). The plots' width, the strips and
the gaps between its parts stay fixed. The heaviest apps' names ellipsize, and numbers are never cut. A condition the
machine is in is drawn amber: a resource waited on, and swap growing on disk
([Every number, defined](#every-number-defined)). It counts as covered when the normal and dialog windows on the
primary monitor's active workspace together hide all of it (one window, or two tiled side by side), or that monitor
is fullscreen (ding's desktop window never counts, and any part of it left open, however thin, counts as visible).
While covered it is **dimmed**, repaints only every 30 s (still dimmed, from the latest state) and releases its
detail watch, so a card wrongly judged covered reads as stale, never as live; on reveal it repaints at once,
undimmed, and takes the watch again. `Super+D` reveals it without waiting for a sample. With the cockpit drawn, the
card is drawn nowhere: the cockpit's monitor tile stands for it, and each tile is judged on the cockpit monitor
as the card is ([Drawing the cockpit](#drawing-the-cockpit)).

**Nothing on a timer.** While samples flow the shell side wakes for nothing else: the sample is the tick.
The top bar's graphs are redrawn only when a column changes by a whole device pixel, and only while the
top bar is shown. The card is drawn through an offscreen texture, so a window drawing over it does not
repaint it. Whether the card is covered is checked again on window changes, on the moves of every window
over it while it is covered, and on a sample: every one while the card is visible, every fifteenth while
it is covered. Only while the service is silent and the card covered (with the cockpit, every tile)
does a 10-second check run. The cockpit adds no repeating timer; "Freshness" in
[Drawing the cockpit](#drawing-the-cockpit) says when a change is drawn. The budgets, and the request that
checks them: [What it costs](#what-it-costs).

**The dropdown.** Clicking the top-bar graphs opens a dropdown holding the lit captions, if any, each in an
amber outline, but **N waiting on you** in dark words on amber (on a light menu each takes a darker amber,
wherever it contrasts more with the menu, and the filled one white words on it). They wrap onto a second row
where they pass the card's width. Then comes a second card, live while it is open; under it, once the cockpit
service has answered, the sessions, those waiting on you first ([Drawing the cockpit](#drawing-the-cockpit)); and
an **Open Resources** button (Resources, else System Monitor; hidden when neither is installed). Resting the
pointer on the graphs shows a one-line summary, and the lit captions after it separated by commas, never while
the dropdown is open. In the dropdown, resting it on a caption shows what the caption means and its reading, as on
a cockpit plate ([The caption plates](#drawing-the-cockpit)). A click on **N waiting on you** closes the dropdown
and takes you to the session that has waited longest, one on a wait or **Swapping** closes it and opens Resources,
and one on **Offline** closes it and opens Wi-Fi settings, or Network settings while the uplink is wired
([Take me there](#drawing-the-cockpit)).

**The mark.** Left of the graphs, in a slot 20 pixels wide that keeps its width lit or not, an amber ring shows
while any caption is lit, and an amber disc with the count in place of the ring while a session waits on you
(**N waiting on you**, below); from 100 the disc says 99, and the hover label and the dropdown the true count.
A mark that lights between two frames while you look elsewhere is easy to miss, so when something starts needing
you the mark fades in over 200 ms: the ring where nothing was, the disc where nothing or the ring was. Everything
else shows at once: the mark going dark, the disc giving way to the ring, a new count on the disc, a mark that lit
while the top bar was hidden as the top bar is shown again, and a change that comes with the first state since an
enable (and so since an unlock) of a half of the captions, the machine's or the cockpit's. So what was lit before a
lock shows again at once, never as something new. Only that first state is held back: once a half has given it, its
changes may fade, even while the other half has given nothing yet (a cockpit service that keeps failing to start,
say). The fade is St's own cross-fade, a `transition-duration` on the mark's class, with no timer of the
extension's. Nothing fades where GNOME turns its animations off: with the desktop's animations off
(`org.gnome.desktop.interface enable-animations`), in a remote session, or without hardware rendering; the mark then
shows at once.
"Waiting on you" fades in the same way wherever else it lights as a session starts waiting on you: on its caption
plate, in the waiting bay of the cockpit's Sessions tile and of the dropdown's, and on the dropdown's line while the
menu is open ([Drawing the cockpit](#drawing-the-cockpit) has each). St fades a widget's ground and border, never its
words, so each fades its amber ground, edge or border in behind words that show at once. The same changes show at
once as for the mark, and so do a session joining a bay already shown, anything a covered tile or plate draws as it
is revealed, and what came while the overview was open, as it closes. The pointer crossing a caption leaves its fade
running. Two fades end early, drawn lit at once, under the pointer: a waiting row's, where the pointer enters or
leaves the row as its bay fades in, and the mark's, where it enters or leaves the indicator, or the menu opens, as the
mark fades in. The row lights under the pointer, and the mark is drawn inside the indicator's button, which lights
too, so each takes a new style, and St ends a fade at a new style.
The machine's captions are lit for every user, with a cockpit or without one:

- **CPU wait**, **Mem wait** and **IO wait**: the resource is waited on, from 25 % of its `avg10`;
- **Swapping**: swap on disk grows ([Every number, defined](#every-number-defined));
- **Machine stale**: the sampler has gone silent, by the rule of "no data since" (no Sample for 6 s, or the
  service gone), or the service answers with its last Sample already that old; until its next Sample.

Each of the first four lights on the first Sample its condition holds, and stays lit until its condition has
read false on five Samples in a row (10 s), so a reading that hovers at 25 % does not blink it. The hold is
counted in Samples, with no timer, and a reading that is missing ends it at once: before the first Sample, and
while the sampler is silent, none of the four is lit. The extension reads the time, swap and pressure of every
Sample for them, the card covered or not, so the mark is right behind windows; the rest of a Sample is read only
when something shows it. The card's amber swap line is judged over the same Samples.

All of this starts afresh at each enable, and so at each unlock, since the extension is disabled while the
screen is locked: the holds and the swap window are empty again, and Machine stale lights only once the
service has answered since. A sampler that was already silent at an unlock leaves the ring dark and the
dropdown without the line, while the hover label, whose last good time is kept across enables, still says
"no data since".

**The cockpit's captions.** With a cockpit, four more join the machine's. Every surface names them all in one
order: **N waiting on you** first, then CPU wait, Mem wait, IO wait and Swapping, then **Offline**, **Mount**,
Machine stale and **Agents stale**.

- **N waiting on you**: the sessions source counts a session waiting on you: one herdr says is blocked, one whose
  herdr pane carries a `need_since` sidebar token (a question asked in prose, which herdr calls idle or done), or one
  whose Claude Code session file says it waits (Session waiting, in
  [Every number, defined](#every-number-defined)); it says how many;
- **Offline**: the network source's uplink says there is no connectivity (`unknown` lights nothing);
- **Mount**: a mount's size query failed or did not answer, a local disk's too, never an automount point's;
- **Machine stale**, the cockpit's half, and **Agents stale**: the network or the mounts source, or the sessions
  source, answered and then stopped. A source is called stale as its card is (Freshness, in
  [Drawing the cockpit](#drawing-the-cockpit)), which takes a pull, and pulls are made only while something of
  the cockpit is seen; so covered, these two light only once the cockpit service has gone. The service gone
  lights them for every source that had answered.

None of them is held: each follows what the cockpit client holds, judged at each event the client sends, which it
sends whatever is seen, and at a Sample only where the clock alone moved a source's stale verdict (a wall clock set
back). So each lights at its source's next sample, seen or not, and while nothing of the cockpit is seen the
sources keep their unwatched pace: **Offline** within seconds, since the network source samples at once on
NetworkManager's change of connectivity; **Mount** at the mounts' next sample, at once when a mount comes or goes,
else up to 120 s later; the waiting count at the sessions' next sample, up to 60 s later (10 s while a tile or a
plate is seen). On battery the unwatched paces are three times as long. A source that never answered lights nothing. A
source's own caption goes out while it is stale, and with the service gone only the two Stale captions are lit,
since what the sources last said is no longer known.

## Installing it

### Adopting it, step by step

For someone who has never seen this repository. You need a desktop on GNOME Shell 50 on Wayland (the extension
supports nothing else), and:

- **A Rust toolchain with `cargo` 1.89 or newer** on `PATH` when you build (the crate's `rust-version`;
  `cargo --version` prints it). A toolchain from [rustup](https://rustup.rs) will do; a distribution package older
  than 1.89 will not. The first build needs the network, to download the crate's dependencies (about 56 MB, all
  from crates.io, pinned by `Cargo.lock`), and takes about half a minute on an 8-thread laptop. Cargo links with a
  C compiler, so a C toolchain is needed too (on Debian and Ubuntu, `sudo apt install build-essential`).
- **`gjs` at `/usr/bin/gjs`**: the cockpit's unit runs `service/cockpit.js` with it, and the tests need it.
- The build step's `sha256sum` and `timeout` (coreutils), and the status report's `gsettings`, `gnome-extensions`,
  `gdbus` and `systemctl`, which a GNOME desktop has.

Then, from a terminal in your session:

1. **Clone it** somewhere it can stay. The links below point into the checkout, so moving or deleting it breaks
   them.

   ```bash
   git clone https://github.com/ZviBaratz/resource-pulse.git
   cd resource-pulse
   ```

2. **Build the sampler.** It prints a building line, then
   `✓ Resource Pulse sampler program built and installed: ~/.local/lib/resource-pulse/resource-pulse-sampler`. A
   `⚠ … not built: <why>` line says what is missing ([Building and installing it](#building-and-installing-it)).

   ```bash
   bash scripts/resource-pulse-sampler-build.sh
   ```

3. **Link the extension** into GNOME Shell's user extension directory. The link's name is the extension's uuid,
   `resource-pulse@zvibaratz.github.io`, which GNOME requires, and the cockpit's unit runs `service/cockpit.js`
   through that link.

   ```bash
   mkdir -p ~/.local/share/gnome-shell/extensions
   ln -s "$PWD/gnome-shell/extensions/resource-pulse@zvibaratz.github.io" ~/.local/share/gnome-shell/extensions/
   ```

4. **Link both units** into your systemd user unit directory. `link` takes absolute paths and reloads systemd.
   Never `enable` or `reenable` them: they have no `[Install]` section, and the extension starts them (each unit's
   header says why).

   ```bash
   systemctl --user link "$PWD/systemd/resource-pulse.service" "$PWD/systemd/resource-pulse-cockpit.service"
   ```

5. **Log out and back in.** GNOME on Wayland finds a new extension only at login ([Enabling it](#enabling-it)).
6. **Enable the extension.** It loads at once and asks systemd to start the sampler, and the cockpit, which
   systemd skips while its config file is absent.

   ```bash
   gnome-extensions enable resource-pulse@zvibaratz.github.io
   ```

7. **Check that it runs.** The status report prints `Resource Pulse: linked=yes enabled=yes state=ACTIVE`,
   `service: active, protocol 1, last sample … ago` and `cockpit: skipped (no ~/.config/resource-pulse/cockpit.json)`,
   with no ⚠ line, and `--check` prints `✓ Resource Pulse sampler program installed and current (source hash …)`
   ([Checking that it runs](#checking-that-it-runs)).

   ```bash
   bash scripts/resource-pulse-status.sh
   bash scripts/resource-pulse-sampler-build.sh --check
   ```

8. **The cockpit**, if you want it: "Turning it on" under [Drawing the cockpit](#drawing-the-cockpit).

### Updating

```bash
git pull
bash scripts/resource-pulse-sampler-build.sh
bash scripts/resource-pulse-service-refresh.sh
```

The build says `✓ … unchanged: <path>` when the sampler's sources did not change, and rebuilds and installs the
program when they did. The refresh step reloads systemd, then restarts each running service whose code changed
since it started, and says so in one line, such as
`✓ resource-pulse.service restarted: its program changed since it started (its histories start again)`. It
restarts nothing else, starts no service that is not running, and prints nothing when nothing changed
([Updates](#how-it-runs)). A change to the drawing side waits for your next login, and the status report says
`the desktop runs an older copy; takes effect at next login (…)` until then.

### Removing it

```bash
gnome-extensions disable resource-pulse@zvibaratz.github.io
systemctl --user stop resource-pulse.service resource-pulse-cockpit.service
systemctl --user disable resource-pulse.service resource-pulse-cockpit.service
systemctl --user reset-failed resource-pulse.service resource-pulse-cockpit.service
rm "${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/resource-pulse@zvibaratz.github.io"
rm -rf ~/.local/lib/resource-pulse "${XDG_CACHE_HOME:-$HOME/.cache}/resource-pulse" "${XDG_CONFIG_HOME:-$HOME/.config}/resource-pulse"
```

`disable` removes the links that `link` made. `reset-failed` clears a unit that had failed before you removed it
(otherwise `systemctl --user --failed` keeps listing it until the next login); it reports an error for a unit that is
not in memory, which you can ignore. The last line removes the installed program, the build directories
and log, and the cockpit's config. The shell forgets the extension at your next login.

If you installed the hourly footprint record ([Following it over days](#following-it-over-days)), remove its timer
and its log too:

```bash
systemctl --user disable --now resource-pulse-footprint.timer resource-pulse-footprint.service
systemctl --user reset-failed resource-pulse-footprint.service
rm -rf "${XDG_STATE_HOME:-$HOME/.local/state}/resource-pulse"
```

## The compiled sampler

`resource-pulse.service` runs a program, not a script: the sampler is written in Rust
(`resource-pulse-sampler/`). It is the only sampler. The golden files
(`gnome-shell/tests/golden/`) are the definition of what it computes, and are edited by hand, in a reviewed pull
request ([their README](../gnome-shell/tests/golden/README.md)); the conformance row now holds the gjs client rows'
test double (`gnome-shell/tests/serviceDouble.js`) to the program. `scripts/resource-pulse-sampler-build.sh` builds
the program and puts it at `~/.local/lib/resource-pulse/resource-pulse-sampler`, where the unit's `ExecStart` runs it.
Run by hand, outside the unit, the program is safe only in its print
modes: `--print` (each publish as one line, no bus), `--print-constants` and
`--source-hash` open no bus, but a bare run would try to own the live service's name.

With `--print`, `--with-sessions` samples the Claude Code sessions too, at the pace of a client that watches them: on
the first tick and every fifth after it (every fifteenth while the machine runs on battery), each sample a line of its
own, `{"sessions":{…}}`, beside the Samples'. It asks the live herdr and reads your own `~/.claude`, unless
`--herdr-socket <path>` and `--sessions-home <path>` name others, as the state tables' do. With `--tick-interval-ms`
the whole program runs faster or slower, the ages of what the sessions' worker remembers in step with it.

### The sessions the sampler serves

Beside the samples, the sampler serves the Claude Code sessions in herdr, on the same bus name and object
(`/io/github/zvibaratz/ResourcePulse1`), as `io.github.zvibaratz.ResourcePulse.Sessions1` (protocol 1):

- `GetSessions`: when the sampler started, when it last sent the sessions, and the `sessions` object, in the shape
  `Cockpit1` carried it when the cockpit service sampled the sessions (its fields are in
  [Every number, defined](#every-number-defined)); null until the first sample.
- `SessionsChanged`: the sessions, when a sample changed more of them than its own time. Each session's last hour is
  part of them, a letter a minute, so the first sample of a minute is usually sent even when nothing else changed; a
  session that was in one state for the whole hour changes nothing by itself.
- `WatchSessions` / `UnwatchSessions`: held while the sessions can be seen, counted per caller apart from the detail
  watches, and dropped with them when the caller leaves the bus.
- `FocusSession(id)`: focuses that session's herdr workspace, then its pane, and answers whether it did. A failure is
  an answer, never a D-Bus error: `focused: false` and an `error` code, one of `unknown-session` (no row has that id),
  `no-pane` (the row has no herdr pane), `herdr-rejected` (herdr refused, or its reply could not be read),
  `herdr-unreachable` (no socket, a refused connection, or no reply to either request in 0.75 s, so the answer comes
  before the shell's 2 s call gives up) and `internal` (a fault in the sampler). herdr's own message goes to the
  sampler's journal, never to the bus: `focus: <id>: <message>`. Once herdr focused the pane, the answer also names
  `windowPidCandidates`, for the shell to bring the window showing herdr forward: herdr's API lists no clients, so the
  sampler finds them in `/proc` (a `herdr` process with a controlling terminal; the server has none) and names each
  client's pid and its parents' (pid 1 left out, at most 64). A failure names none, and so does a fault while naming
  them, which is logged: the pane stays focused. `Cockpit1` keeps a `FocusSession` of the same shape for clients from
  before `Sessions1`, which answers `unknown-session` to every id ([The cockpit service](#the-cockpit-service)).

**Nothing is sampled until a client asks**, with `GetSessions` or `WatchSessions`. From then on the sampler samples
them for as long as it runs: every 10 s while a watch is held, every 60 s otherwise, and at the next tick when the first
watch is taken. A machine without the cockpit never asks, so there the sampler asks herdr nothing and opens none of
Claude Code's files. The sampling has a thread of its own, so a herdr that does not answer holds up no Sample. Each
`FocusSession` has one too (`rp-focus`), which ends with it: a click waits for no sample, and is answered within the 2 s
the extension waits, even by a herdr that does not answer. Four may be under way at once; another is answered
`herdr-unreachable` at once.

**How it samples them.** Each sample asks herdr and reads Claude Code's own files:

- Each request to herdr gives up after 2 s. With no herdr socket (`~/.config/herdr/herdr.sock`), or one that
  refuses connections, the sessions have no rows and `herdrRunning` is false; that is not an error.
- The sampler reads the files Claude Code keeps on its sessions, `~/.claude/sessions/<pid>.json`, one for each running
  session: its status and since when, what it waits for, and its process. These files are Claude Code's own, with no
  documented format, so every field is checked and a file that does not read is as good as none.
  - Every sample, full or tick, lists the folder, stats each file and reads only those whose modification time changed.
    Nothing watches the folder, so a session's change never wakes the sampler.
  - Claude Code writes a file in place, so a read can catch it half written. Such a file keeps its last reading until
    the next sample reads it again; a second failure in a row drops it and logs a line. A folder that cannot be listed
    logs one line until it can be again.
  - A file is believed only while its process lives: its pid must name a process that started when the file says. Where
    two live processes or two panes have one session id, as when a session is resumed while it still runs, its files are
    not used: the id does not say which pane is whose.
  - The folder's other files are never opened: only a name made of digits and `.json` is read.
- A session without a file to believe is read from herdr, `/proc` and its transcript alone. So is a teammate of an agent
  team, for which Claude Code writes none, and every session of a Claude Code whose files do not read.
- The sampler asks herdr for the Claude process (`pane.process_info`) only of a pane whose session has no file. It asks
  once and remembers the process while it lives, for at most 10 minutes. It asks again at once in four cases, each read
  from the process's `/proc/<pid>/stat`:
  - a new pane;
  - a process that exited;
  - a pid that now names another process (its start time differs);
  - a process that left its terminal's foreground group (its `pgrp` is no longer the terminal's `tpgid`).

  It does that only in a full sample. A sample is a **full sample** or a **snapshot tick**, and both start
  with one `session.snapshot` request and a look at the session files:
  - **A full sample** reads every session's facts: its memory (`/proc/<pid>/status`), its transcript's age when it is
    busy or has no file, and its Claude process when it has no file.
  - **A snapshot tick** reads nothing more, but for `/proc/<pid>/stat` when a session file is new. It rebuilds the rows
    from the snapshot (state, name, account, context), the session files (so a wait shows at the next tick) and the last
    full sample's facts, so memory and a busy session's idle age are as that full sample found them. It counts idle ages
    to that full sample's time, not to now, so a tick that changes nothing drawn publishes nothing, unless it starts a
    minute: that adds a cell to every state history (`stateHistory`, below).
  - **Which one runs:** a sample is a tick while the last full sample is younger than 25 s and has facts for
    every Claude session the snapshot shows (the same pane and session id), and each session it read from a file still
    has one; otherwise it is full. So a watch
    gets a full sample every third tick (about every 30 s), the unwatched pace gets one at every sample, and a
    new session or a Claude restarted in its pane is read at once. A Claude resumed in the same pane under the
    same session id keeps the old process's facts until the next full sample. herdr not running forgets the
    facts.
- The sampler keeps an hour of each session's state, a cell a minute, and publishes it in each row's `stateHistory`
  ([Every number, defined](#every-number-defined)). Every sample that resolves with rows records it, a full sample or
  a snapshot tick, so the first sample of a minute adds a cell. A full history makes the sessions larger by about 78
  bytes a session ([The work of one sample](#the-work-of-one-sample) has their whole size).

On battery the intervals triple, as the cockpit service's do, but the two ask differently. The cockpit service asks
UPower; the sampler, which has no connection to the system bus, reads the mains supplies in `/sys/class/power_supply`.
A laptop that charges by USB-C and whose firmware shows no mains supply there, only the `USB` ones, reads as on mains
to the sampler, so its sessions keep the mains pace on battery.

**From a fixture file.** With `--sessions-fixture <file>` the sampler serves the sessions from the cockpit service's
own fixture file (its `state.sources.sessions` and `focusReply`, the shape of
`gnome-shell/tests/fixtures/cockpit/nested-state.json`) and never asks herdr: `FocusSession` answers with the file's
`focusReply`. It looks at the file's modification time at each 2 s tick, and a rewrite that changes the sessions sends
one `SessionsChanged`, so it is seen up to 2 s after the cockpit service, which reads its own copy 200 ms after the
change. A file that cannot be served at the start makes it exit 1 before it asks for its bus name; a later rewrite that
does not read keeps the last sessions served, with one line in its log, at most once in a while. It cannot be given
with `--print`. A nested run gives it the run's fixture
([Trying changes in a nested shell](#trying-changes-in-a-nested-shell)).

**In the status report.** While the cockpit service is active, and the sampler is active and answered `GetState`, the
status report asks the sampler `GetSessions` too, and judges the sessions' staleness from its answer alone, while it
carries a sessions object, as the extension then draws them; its `cockpit:` line then says `sessions from the sampler`
before `stale:` ([Checking that it runs](#checking-that-it-runs)). It never asks on a machine without the cockpit, since
the first `GetSessions` starts the sampling for good. The cockpit service samples no sessions, so the report never judges
them from its `GetState`. A sampler with no sessions sample yet answers null; the extension then falls back to
`Cockpit1`'s sessions, which the cockpit service leaves null, so it draws none until the first sample, and the report
judges none. A sampler from before it served the sessions is a ⚠ (`resource-pulse.service runs a sampler program from
before it served the sessions (GetSessions is unknown to it), so the extension draws no sessions until it is rebuilt and
restarted`, then the build and a `try-restart`), and one that gives `GetSessions` no reply within 3 s, or an error,
another, saying the sessions cannot be judged and naming its journal; no sessions are judged in either.

### The checks queue the sampler serves

On a machine whose heavy checks run under [checks-gate](https://github.com/ZviBaratz/checks-gate), the sampler serves
the queue on the same bus name and object, as `io.github.zvibaratz.ResourcePulse.Checks1` (protocol 1,
`lib/checksProtocol.js`), for the cockpit's `checks` tile ([The checks queue](#how-it-runs)):

- `GetChecks`: when the sampler started, when it last sent the checks, and the `checks` object: what runs, what waits
  and how many, the hold, the latest check to end, the gate's last hour and its other machines; null for checks it
  could not read. On a machine without the gate it says so (`isGateInstalled` false) and the rest is empty.
- `ChecksChanged`: the checks, when a look at the gate changed what the tile draws. A ticket's heartbeat, a ticket
  rewritten with nothing drawn changed, or a machine's file rewritten with only its times or a load that keeps the
  whole number shown, sends nothing. It leaves at a tick, just after that tick's Sample where there is one, so the
  cockpit draws it at the next Sample, in the frame that Sample draws, rather than in a frame of its own.
- `WatchChecks` / `UnwatchChecks`: held while the tile or its plate's "Checks held" is seen, counted per caller apart
  from the other watches, and dropped with them when the caller leaves the bus.

**Nothing of the gate is read while no watch is held.** The first watch reads the gate before its reply, and sends no
signal; a `GetChecks` with no watch held reads it for that answer alone. While a watch is held, `GetChecks` answers
the checks last read and reads nothing, and each tick looks at the gate after its Sample has been sent, on the
program's one thread: no thread, timer or file watch of its own. A look reads only what changed since the last: the
queue folder's time, the head ticket, a new ticket's name. The gate's folders are found as checks-gate finds them,
under `$XDG_RUNTIME_DIR/checks` and `$XDG_STATE_HOME/checks` (`~/.local/state` without it).

**A gate it cannot read is not a quiet one.** When the gate's runtime folder, its `queue/` or `runs/` folder, a
ticket or run record in them, or its journal is there but cannot be read (a folder whose mode shuts the user out, or
any failure but the path not being there), the checks are null, which the tile draws as "no data", never as "no checks
running"; the program's log says which path failed and why, at most once in a while. Until a read is whole again each
watched tick reads the gate again, as a mode changed back leaves the folders' times as they were, so the queue is drawn
again at the tick after it can be read. A gate whose folders are not there is no gate, as before. A mode changed on
`queue/` or `runs/` alone, with nothing in them changed, is seen at the next read: the next change to the queue, or,
for `queue/`, a waiting ticket's time looked at. So it is with the other machines' `machines/` and `remote-runs/`
folders and the files in them: one there that cannot be read makes the whole checks null, never a gate with no other
machine linked, as the checks have no way to say the machines alone could not be read. Those two folders not there
are no other machine, as before.

**Other machines.** checks-gate can send a check to another machine over ssh, and keeps one file for each such machine,
`machines/<name>`, which the machine's link replaces whole each time it hears from it, about every 10 s, and one for
each check sent, `remote-runs/<pid>-<start>`, while its `checks` lives. `machines` lists at most 8 of them, by file
name, each with:

- `name`, guarded and cut as a label is; `isAnswering`, false once its link has no connection or has not heard from it
  for over 150 s, and `lastAnswerAtUsec`, null while it answers, else when its figures last arrived;
- `isAccepting` and `refusesBecause`, `slots`, `load` or `memory` (`MachineRefusal`), why it would take no check now;
- `load`, its load over the last minute as a whole number, beside `loadLimit` and `cpuCount`;
  `availableMemoryGib`, whole GiB rounded down; `slotCount` and `waitingCount`;
- `jobs`, at most 16, the earliest started first: `label` and `project`, null when not given, `startedAtUsec`,
  `isSentByChecks`, true for a check sent through `checks` and false for one started on the machine directly, and for a
  check sent from here its `phase` (`sending`, `preparing`, `running` or `reconnecting`, `RemoteRunPhase`) and its
  session, `sessionId` and `sessionName`, found as a check's is from its `checks` process. A check sent there that the
  machine does not list yet is a job of its own, made from what the gate knows of it.

Only a file named as a link names one is read: the machine's ssh name, a letter or digit then at most 63 letters,
digits, `.`, `_` or `-`. So the link's half-written `.tmp-<pid>`, which it renames into place once whole, is never read.
A value of the wrong type is null; a file of another format or one over 16 KiB is left alone. Files are read in name
order until 8 could be or 16 were tried, so up to 8 files left alone hide no good one after them. A check sent to a
machine with no file is not shown, and a sent check's file over 8 KiB is left alone. The figures are kept as coarse as
they are sent, so the file's rewrite at each heartbeat is read once and sends nothing until a figure the cockpit draws
moves. The load is rounded, then held near a half: the number shown changes only once the load is 0.2 past the half, so
after 6 a load of 6.7 shows 7, and after 7 a load of 6.3 shows 6 again, and a load that moves further is shown at once.
So a load that sits at 6.5, across the half and back at each of the link's lines, keeps one number in the tile and its
tooltip. Each machine's load is held against the number it showed at the last whole read, found by its name; the load of
a machine that showed none then, not listed or its load not known, is rounded. A change of machines looks at the runtime
folder again, to decide whether the gate is still there. A look at the machines adds two calls to each watched tick, the
times of `machines/` and `remote-runs/`, there or not; with neither changed it looks at each sent check's process, as
for a check running here, and works out a machine's silence from its age with no call.

A label and the gate's reason pass the free-text guard first, so one holding a control character, a line separator, a
bidirectional control or the shape of a credential reads as the redacted name, whole; then a label is cut to 64
characters and a reason to 300, `…` the last of them. An empty label reads as the redacted name too. A check run from a
Claude Code session in herdr names it: the sampler follows the check's process up its parents, at most 16, reading each
`/proc/<pid>/status`'s `PPid:` line alone, to a session it already samples. It never starts sampling the sessions for
the checks, so while no client asks for the sessions, or while they come from a fixture file, every check's session is
null. A check that panics the reader costs that look alone: the sampler sends null checks once, logs one line at most
once in a while, and reads the gate whole at the next look.

**From a fixture file.** With `--checks-fixture <file>` the sampler serves the checks from a file holding a checks
object (or null), the shape `GetChecks` carries in `checks`, and never reads the gate. It looks at the file's
modification time at each watched tick, and for a `GetChecks` made while no watch is held; a rewrite that changes the
checks sends one `ChecksChanged`, and one that does not read keeps the last checks served, with one line in its log, at
most once in a while. A file that cannot be served at the start makes it exit 1 before it asks for its bus name. It
cannot be given with `--print`.

**In the status report.** While the sampler answered `GetState`, the status report asks it `GetChecks` too, which reads
the gate once, and prints a `checks:` line after the service's: `2 running, 5 waiting`, with `, held for 4 min` while
the queue is held; `no checks-gate on this machine`; `unreadable (…)` for checks it could not read; `not served (the
sampler program is from before it served them)` for a sampler that refuses the call; or `no answer to GetChecks within
3 s, or an error`. None of them is a ⚠: the queue is the gate's to judge
([Checking that it runs](#checking-that-it-runs)).

### The watchdog, and a machine without the program

- **The watchdog.** The program tells systemd it is alive on every tick. After 120 s without that
  (`WatchdogSec=120`) systemd kills it with SIGKILL (`WatchdogSignal=SIGKILL`: the default, SIGABRT, would hand
  a core dump of a program that only hung to the crash reporter) and `Restart=always` starts it again 5 s
  later, so a sampler that hangs once mends itself. The 120 s is long on purpose: around a suspend systemd
  freezes the user's session, and nothing orders the sampler's first message after the thaw before the
  manager's check. The kill is a restart: the histories start again. The journal says each one,
  `journalctl --user -u resource-pulse.service -e`, as `Watchdog timeout (limit 2min)!` (a start that hangs
  before the program owns its bus name is ended by the start timeout instead, 90 s, and logged as `start
  operation timed out`). A sampler that hangs
  on **every** run is killed and started again for ever, and never reaches `failed`, since its starts are too
  far apart for the start limit (5 in 300 s); that shows in `NRestarts` (`systemctl --user show -p NRestarts
  resource-pulse.service`) and, while it is up, in the status report's "did not answer GetState" or "has not
  sampled". The unit's own header has the arithmetic.
- **A machine without the program** (no cargo, a cargo older than 1.89, a failed build, a build never run) has
  a unit with nothing to run: `ExecStart` has no condition on purpose, so every start fails at once, and
  `Restart=always` with the start limit (5 starts in 300 s) ends in a **failed** unit, with no restart loop
  after that. The extension shows "no data" and asks again every 5 minutes only while the sampler has not owned
  its bus name since the extension was last enabled (as on a machine that never had the program); otherwise it
  waits for its next enable. "Within half a minute" is what the settings imply (five starts 5 s apart), not a
  measurement. What you see:
  - the status report: `service: failed (not running)` with the ⚠ `resource-pulse.service failed — journalctl
    --user -u resource-pulse.service -e`, and the ⚠ naming the program:
    `⚠ Resource Pulse sampler program missing: ~/.local/lib/resource-pulse/resource-pulse-sampler is not installed;
    build and install it (it needs cargo) — run bash <checkout>/scripts/resource-pulse-sampler-build.sh` (up to the
    dash, `scripts/resource-pulse-sampler-build.sh --check`'s own line, which `--check` prints with exit status 1);
  - after you install cargo and build the program, the failed sampler is **not** started by the build or by the
    refresh step (it restarts only a running one). The extension asks for it again by itself only while the sampler
    has not owned its bus name since the extension was last enabled (a lock and unlock, a blank and a login each
    enable it again), retrying 5 s, then 30 s, then every 5 minutes after an ask that fails, so it starts within
    about 5 minutes. A sampler that owned its name since that enable and then failed waits for the next enable.
    Or start it now: `systemctl --user reset-failed resource-pulse.service && systemctl
    --user start resource-pulse.service` (`reset-failed` also clears the start limit, 5 starts in 300 s, which
    refuses a start inside that window);
  - `systemctl --user --failed` lists `resource-pulse.service`.

### Building and installing it

- **Who gets it.** Anyone who runs `scripts/resource-pulse-sampler-build.sh` with `cargo` at least the crate's
  `rust-version` (1.89). A machine without a new enough cargo gets no program, and no fallback: its unit is a
  failed one ([a machine without the program](#the-watchdog-and-a-machine-without-the-program)).
- **What the build does.** `bash scripts/resource-pulse-sampler-build.sh` first asks the installed program (if
  any) for its `--source-hash` and, when that is this checkout's, stops there: no cargo, nothing touched.
  Otherwise it builds the release program under a job cap into `~/.cache/resource-pulse/cargo-target-install`, a
  build directory nothing else writes, within a 20-minute limit; asks the built program for its `--source-hash`
  and installs nothing unless it is this checkout's (a build directory shared with another checkout could hand
  over that checkout's program: cargo judges a build fresh by its files' times); compares the build with the
  installed file byte for byte, and only a different one is installed, with a rename at
  `~/.local/lib/resource-pulse/resource-pulse-sampler`, outside the checkout. A build that changes nothing
  renames nothing, so a later refresh never restarts the sampler for this. The first build downloads the crates
  (about 56 MB) and takes about half a minute on an 8-thread laptop. The script runs from any directory: it finds
  the crate beside itself.
- **The job cap.** `CARGO_BUILD_JOBS` from the environment when it is set; else, with
  `--build-limits-module <path>`, the `CARGO_BUILD_JOBS` that shell file exports, read under zsh; else 2 (also
  when zsh or the file is not there). The script reads no such file unless it is named one. The option given
  twice, or with no value, is a usage error; a relative path is read under the working directory.
- **The lines it prints.** One line, except when it runs cargo: then a building line first
  (`… Resource Pulse sampler program building …`), and the result after it. A `Ctrl-C` or `Ctrl-\` before the
  rename ends the build and installs nothing; from the rename on, the step ignores them and finishes, so an install
  always prints its ✓ and a ✓ always means the program is in place. It exits 0 with each of these lines, so it
  never stops a script that runs it under `set -e`; a usage error exits 2, and a signal 128 plus its number:
  - `✓ Resource Pulse sampler program built and installed: <path>`: a new or changed program is in place.
  - `✓ … unchanged: <path>`: the installed program is already this checkout's, or the build is byte for byte the
    installed one; nothing was touched.
  - `⚠ … not built: <why>`: no cargo, a cargo older than 1.89, no `sha256sum` or `timeout`, a build that
    failed or timed out (its output is in `~/.cache/resource-pulse/build.log`; the installed program, if any, is
    untouched), a build that left a program built from other sources (the line gives both hashes and the
    build directory to remove), an installed path that is not a regular file, or a directory or file it could
    not create, copy or rename. Install a current Rust toolchain, or read the log, and run the build again.
- **Is the installed program this checkout's?** `scripts/resource-pulse-sampler-build.sh --check` builds
  nothing and runs no cargo: it asks the installed program for `--source-hash`, a SHA-256 of everything that
  compiles into it (`Cargo.toml`, `Cargo.lock`, `build.rs`, `source_hash.rs` and `src/` except test code),
  and compares it with the checkout's. It exits 0 (current), 1 (missing, or built from other sources) or 2
  (could not tell: no `sha256sum` or `timeout`, a directory on the way to the installed path that it cannot search
  (never "missing", which a build could not mend), an installed path that is not a regular file (a directory, or
  a link to nothing, which the build refuses too), an installed file that cannot be run, does not know
  `--source-hash` or does not answer within 5 seconds). A test-only edit does not change the hash, and so does not
  reinstall. "Current" means built from the same sources (the source hash)
  and nothing more: a new Rust toolchain, a `RUSTFLAGS` or a user-level cargo configuration does not rebuild it.
- **Asked by other scripts.** `--installed-path` prints the absolute path the step installs at for this `HOME`
  (read without its trailing slashes), and exits 2 when `HOME` is unset, empty or not an absolute path. The three
  modes (`--check`, `--list-hashed-files`, `--installed-path`) are exclusive: two on one command line are a usage
  error.

**A known limit on translated app names.** The compiled program names an app from its `.desktop` file's own
`Name` keys (`Name[xx]`, in the order of the user's languages) and reads no gettext catalogue. GLib on Ubuntu
also translates a name through a catalogue a file names (an `X-…-Gettext-Domain` key; 73 of the 95 files in
`/usr/share/applications` on one Ubuntu desktop name one). Under `en_US` none of the 73 differs; under `en_GB`
four do ("Colour Management" and three others), and in a translated session more would, so under a locale
other than `en_US` a few names can differ from what GNOME shows. The constants table's
rows against the installed GLib (`scripts/test-resource-pulse-sampler-constants.sh`) run over the fixtures' ids
only, so they do not cover this.

### The state tables

The program's state tables run in the `resource-pulse-sampler-test` CI job, each a step of its own, and share
`scripts/resource-pulse-sampler-table-lib.sh`:

- `scripts/test-resource-pulse-sampler.sh` (868 checks): each `cargo test` as a row (the golden files' among them),
  the program's build, and its flags and exit statuses.
- `scripts/test-resource-pulse-sampler-constants.sh` (68 checks): the constants against the extension's
  (`lib/constants.js`, `lib/protocol.js`, `lib/cockpitProtocol.js`, `lib/sessionsProtocol.js`,
  `lib/checksProtocol.js`), and the app names
  against GLib. One constant has a value of its own on each side, on purpose, and its row holds both: the longest reply
  taken from herdr, 8 MiB in the cockpit service and 1 MiB in the sampler, whose unit is held to 16 MiB.
- `scripts/test-resource-pulse-sampler-bus.sh` (61 checks): the program on a private message bus (the name's flags,
  listening before naming, the reply order, the conformance row holding the test double to it), the Claude Code
  sessions it serves, asked of a fake herdr or from a fixture file, and the row holding their double to it, the checks
  queue it serves from a checks-gate of the row's own or from a fixture file (every state of the nested harness's
  among them), another machine's file in that gate, the row holding their double to it and the row counting its
  threads, its lines under the journal, and
  the status report (`scripts/resource-pulse-status.sh`) asking it for its state.
- `scripts/test-resource-pulse-sampler-hash.sh` (15 checks): the source hash, what it covers, and a copy of the crate
  built with cargo between edits.
- `scripts/test-resource-pulse-sampler-build.sh` (57 checks): the build step, against a stub cargo, and its
  `--build-limits-module` option with and without it.
- `scripts/test-resource-pulse-sampler-release.sh` (4 checks): the release program, and the stub cargo's shape.
- `scripts/test-resource-pulse-sampler-work.sh` (14 checks): what the program does for one Sample, and for one sessions
  sample of a changing 42-session desk, counted under `strace`: the files it opens, the directories it lists, its
  stats and herdr requests, its system calls, which of its two threads makes them, and the processes and threads it
  starts ([The work of one sample](#the-work-of-one-sample)). It needs `strace`, `gjs` (the fake herdr) and util-linux's
  `script`.
- `scripts/test-resource-pulse-sampler-checks-work.sh` (37 checks): what the reader of
  [checks-gate](https://github.com/ZviBaratz/checks-gate)'s files does on one tick, counted under `strace`: the files it
  opens, the folders it lists, its other looks at a path and its system calls, at the first read, with nothing changed,
  after a ticket's heartbeat, after a check ended, and after another machine's file was written and its link's
  heartbeat replaced it ([The work of one sample](#the-work-of-one-sample)). It needs `strace`.
- `scripts/test-resource-pulse-sampler-memory.sh` (4 checks): the program's anonymous memory over 1900 sessions samples
  of a changing 42-session desk, with its unit's allocator settings and with glibc's defaults
  ([The sampler's memory](#the-samplers-memory)). It needs `gjs`, and runs for about five minutes.

Every use of a bus is a private one of the run's own behind a barrier, so no table touches the live session. Each
asserts its own row total, and refuses to run as root (root ignores the directory permissions some rows deny).

They build in `~/.cache/resource-pulse/cargo-target-<id>`, one directory per checkout, which
`scripts/resource-pulse-cargo-target-dir.sh` prints (`<id>` is the first 12 hex digits of the SHA-256 of the crate
directory's real path; that script's header gives the command), and not in the build step's `cargo-target-install`:
cargo judges a build fresh by its files' times wherever the package lives, so in a directory two checkouts share,
`cargo test` in one runs the other's test binaries, and a release build hands over the other's program. Each of
these directories is only a cache, safe to remove; `CARGO_TARGET_DIR` set by the caller wins here. The nested
harness builds its release program in the same directory, always: a caller's `CARGO_TARGET_DIR` does not move its
build ([Trying changes in a nested shell](#trying-changes-in-a-nested-shell)).

## The cockpit service

A third part, opt-in: the cockpit's data side. The extension draws what it serves
([Drawing the cockpit](#drawing-the-cockpit)) and starts it: at every enable it asks systemd for the unit, as it
does for the sampler (`StartUnit`, retried after 5 s, 30 s, then every 5 minutes until the service owns its name).
A unit systemd skips for want of the config file, or has no file for, ends the asking until the next enable.

**What it serves.** `resource-pulse-cockpit.service` (`gjs -m service/cockpit.js`) is a second systemd user unit, apart
from the sampler, so a cockpit update leaves the sampler and its histories alone: the sampler is a program that
imports no module of the extension, and only its own program or unit file restarts it. It serves JSON
on the session bus as `io.github.zvibaratz.ResourcePulse.Cockpit1` (protocol 1), at
`/io/github/zvibaratz/ResourcePulse/Cockpit1`:

- `GetState`: the layout, the config error (null when there is none), and three sources: `network` (the uplink, the
  VPN tunnel and the SSH control masters) and `mounts` (the local disks, network shares and removable disks), each
  stamped with when it was sampled (`sampledAtUsec`) and its interval (`intervalSeconds`), and `sessions`, which is
  always null: the Claude Code sessions are the sampler's, on `Sessions1`
  ([The sessions the sampler serves](#the-sessions-the-sampler-serves)), and the service samples none and asks herdr
  nothing. `sessions` stays in the interface, so a client written for an earlier release reads it as no sessions. The
  sources' fields are defined in [Every number, defined](#every-number-defined).
- `Changed`: the sources, or the layout, that changed; never sent on a timer.
- `WatchCockpit` / `UnwatchCockpit`: held while the cockpit can be seen. Watches are counted per caller and
  dropped when the caller leaves the bus, as the sampler's are.
- `FocusSession(id)`: kept for clients from before `Sessions1`. With no sessions to find the id in, it answers every
  id with `focused: false`, the error `unknown-session` and no window candidates, at once. The sampler's
  `FocusSession` is the one that focuses a session
  ([The sessions the sampler serves](#the-sessions-the-sampler-serves)).

**Fixture mode.** With `RESOURCE_PULSE_COCKPIT_FIXTURE` naming a JSON file, the service runs no source and reads no
config: it serves the file's `state` (re-read on change, as the config is), a `sessions` source among its sources when
the file holds one, and answers every `FocusSession` with its `focusReply`, and logs `cockpit: serving a fixture
(<path>)`. The file is read through the cockpit's refusing reader, so a path under a stat-only directory is never
opened: the service exits 1 instead. It is for the nested harness alone; the unit unsets the variable
(`UnsetEnvironment=`), so a user manager that carries it cannot make the unit serve a fixture.

**Stale.** The service sends `Changed` only when something changed, so a quiet source is not a dead one.
A source is stale once its `sampledAtUsec` is older than 3 of its own `intervalSeconds`
(`COCKPIT_SOURCE_STALE_INTERVALS`). The extension, seeing one that old on a sample while the cockpit can be
seen, asks `GetState` again, at most once per interval of that source, and draws the source as no data only
once such a request has come back, answered or failed, without a newer stamp.

The unit runs `/usr/bin/gjs -m` on `service/cockpit.js` through the extension's link,
`~/.local/share/gnome-shell/extensions/resource-pulse@zvibaratz.github.io`, which you point at the checkout
([Adopting it, step by step](#adopting-it-step-by-step)), so it names no checkout and works wherever the
repository lives.
It runs in `background.slice` at `Nice=10`, capped at `CPUQuota=10%`, `MemoryHigh=64M` and
`MemoryMax=96M`, with no swap (`MemorySwapMax=0`); systemd restarts it 5 s after a crash, at most 5 starts in
5 minutes. Its unit sets glibc's allocator to one arena, with blocks of 64 KiB and more mapped apart
(`GLIBC_TUNABLES=glibc.malloc.arena_max=1:glibc.malloc.mmap_threshold=65536`), so its memory stays flat
([The cockpit service's memory](#the-cockpit-services-memory)). Its budgets are in
[What it costs](#what-it-costs). It logs to `journalctl --user -u resource-pulse-cockpit.service`, every line prefixed
`cockpit:`. The refresh step (`scripts/resource-pulse-service-refresh.sh`) try-restarts it when
`service/cockpit.js`, a module it imports, or its unit file changed after it started, and looks once more after a
restart, as for the sampler (whose rule is its program and its unit file, [Updates](#how-it-runs)); a cockpit
that is not running is left alone, silently.

**Opt-in by file: `~/.config/resource-pulse/cockpit.json`** (under `$XDG_CONFIG_HOME` instead when that is
set). The unit is linked, never enabled: it has no `[Install]` section. Its
`ConditionPathExists` (on `%E`, which is `$XDG_CONFIG_HOME` or `~/.config`, where the service reads the
file too) makes systemd skip every start while that file is absent. The unit stays inactive, and that is
not a failure. To opt in, copy the template, `examples/resource-pulse-cockpit.json.template`, from this repository's
root, as the commands below do. The extension starts the service at its next enable (the next
login, unlock or blank); start it by hand to have the cockpit drawn now, since the extension follows the
service's bus name whatever systemd answered it before.

```bash
mkdir -p ~/.config/resource-pulse
cp examples/resource-pulse-cockpit.json.template ~/.config/resource-pulse/cockpit.json
systemctl --user start resource-pulse-cockpit.service   # or wait for the next enable
bash scripts/resource-pulse-status.sh   # cockpit: active, protocol 1, last publish …
```

The file may name the monitor the cockpit is drawn on (`monitor`, by `vendor` and `product`; the template
names none, see [Where](#drawing-the-cockpit)), and names its card groups (`groups`). Each group has an `id`, a
`caption`, 1 or 2 `columns` and its `cards`, from `system`, `apps`, `connections` and `sessions`; any other card
id is a config error (`groups[0].cards[0]: unknown card id 'weather'`). The groups' columns add up to at most 4:
`columns` is still read and checked so, and arranges nothing ([The composition](#drawing-the-cockpit)).
`version` must be 1. Keys it does not know, such as the template's `_comment`, are ignored.

The file may also name the app a click on the Connections tile's VPN opens (`vpnApp`), by its desktop id, as
`"vpnApp": "org.example.Vpn.desktop"`: a name ending in `.desktop` with no `/`. Anything else is a config error
(`vpnApp: expected a desktop id ending in .desktop with no /, got 'vpn'`). With none, or with that app not installed,
the VPN opens Network settings ([Take me there](#drawing-the-cockpit)). The template names none. A cockpit service
older than the field ignores it, as any key it does not know.

The service watches the file. An edit, a save that renames into place, a move or a delete is read again
200 ms after its first event, with no restart. A malformed file publishes no layout, and a `configError`
that names its first fault (`config: malformed JSON` for text that is not JSON at all); a deleted one
publishes the `configError` `missing`. The sources are served either way.

**Cadence.** Each of the two sources samples once at start, then on its own interval:

| Source | Interval | Also sampled at once on |
|---|---|---|
| `network` | 10 s while a watch is held, 60 s otherwise | the first watch being taken; a change to NetworkManager's primary connection, its type, the connectivity or whether Wi-Fi is enabled |
| `mounts` | 30 s while a watch is held, 120 s otherwise | the first watch being taken; a mount or an unmount (the mount monitor's `mounts-changed`) |

- With no watch held nothing draws the sources, so each runs at its slower interval, and the first watch
  samples every source at once, so a cockpit that appears draws fresh data. A source whose first watched sample
  fails keeps its last object, stamped with the unwatched interval it ran under, so its tile goes stale only
  after three of those (3 minutes for `network`, 6 for `mounts`).
- `network` reads the route table and lists the SSH control sockets together, on each sample: one cadence
  for both, so the listing costs one directory read per sample.
- On battery (UPower's `OnBattery`), every interval triples.
- A signal within 2 s of a source's last signal-driven sample gives one more sample at the end of those 2 s,
  not one per signal, counted on the monotonic clock so that setting the clock cannot stretch them.
- A signal while the source's sample is still running gives one more sample once that one ends, and at the
  earliest 1 s after the signal: a change made mid-sample does not wait for the next interval.
- A source whose signal cannot be watched logs one line and is still sampled on its interval.
- A sample still running when the next one is due is not started twice.
- A source that fails keeps its last object, stamp included, and logs one line; the others go on.
- After any source's sample, resolved or failed, the service runs a full garbage collection, at most once in 50 s:
  after every fifth `network` sample at the watched pace, and after each sample unwatched. A sample's reads (a file's
  contents, a bus reply) are native memory the engine does not count, so without it they pile up between collections.
  Two sources that settle close together collect once. Once an hour the collection that
  is due also drops the engine's compiled code ([The cockpit service's memory](#the-cockpit-services-memory)).

**The secrets rule.** The service hands the drawing side only fields it chose:

- **An allowlist.** Every source, the layout and every reply pass through a reader in
  `lib/cockpitProtocol.js`, and each builder writes only what its reader returns. A field no reader lists
  never leaves the service. The readers cap lengths too: a herdr workspace or pane id longer than 128
  characters reads as null, and a mount whose mount point is longer than 1024 is dropped.
- **Stat, never open.** The sources' file reader refuses, before opening it, any path holding `/.aws/`, `/.ssh/` or
  `/.credentials` (`STAT_ONLY_PATH_FRAGMENTS`), and any path with a local dotfile in it: a component `.<name>.local`, at
  any depth, and a name that goes on past `.local` too (`STAT_ONLY_LOCAL_DOTFILE_PATTERN`). `~/.local/` and a `.local`
  file that is not a dotfile are read as usual. Those paths may be stat'ed, or listed when a directory: the SSH control
  sockets are counted, never opened. The sampler's sessions worker holds to the same list (`STAT_ONLY_PATH_FRAGMENTS` is
  one of the constants its table compares), and only stats a transcript. It matches the path as given, so it is a guard,
  not a boundary. A table row also forbids those paths anywhere in `service/` and `lib/` outside that list.
- **The name guard.** Every name published (a session name, an account, a mount label, a value quoted in a config error)
  is replaced by `—` when it is empty, longer than 64 characters, holds a control character, or matches one of the
  common credential shapes in `lib/nameGuard.js` (`SECRET_SHAPE_PATTERNS`). A session's `ask` and `waitingFor` pass a
  stricter guard for free text (`guardFreeText`), with no length rule: one with a control character (C0 or C1), a line
  or paragraph separator, or a bidirectional embedding, override or isolate, or with a credential shape anywhere in it
  once its format characters (zero-width spaces and joiners, soft hyphens), its marks (variation selectors, the
  combining grapheme joiner, accents) and its Hangul fillers are taken out, past where it is cut too, is replaced whole
  by `—`. The session fields are the sampler's now; its guard is a port of this one, held to it by
  `gnome-shell/tests/golden/sessions/name-guard.json`.

**What the status report says.** `scripts/resource-pulse-status.sh` prints one `cockpit:` line under its
`service:` line ([Checking that it runs](#checking-that-it-runs)). The two you will usually see:

```
  cockpit: skipped (no ~/.config/resource-pulse/cockpit.json)
  cockpit: active, protocol 1, last publish 4 s ago, stale: none
```

- `skipped` needs the unit loaded and inactive with its condition unmet, **and** the file absent, because a
  unit that never ran also reads `ConditionResult=no`. With the file there and the unit never started, the
  line is `inactive (not running)`, and a ⚠ says to start it.
- `active` comes from `GetState`. The last publish is the latest `Changed`, or the start, so a quiet
  service's can be long ago, which is no fault. `stale:` names each stale source (`stale: sessions, mounts`).
  While the sampler serves the sessions, they are judged from its `GetSessions` and the line reads
  `active, protocol 1, last publish 4 s ago, sessions from the sampler, stale: none`; otherwise they are not judged,
  since the cockpit service samples none
  ([The sessions the sampler serves](#the-sessions-the-sampler-serves)).
- These come with a ⚠ naming the remedy:
  - `failed (not running)` and `activating (auto-restart: restarting after a failure)`: its journal;
  - `active, no answer`, when `GetState` did not answer within 3 s: its journal;
  - while the file exists: `inactive (not running)` (start it), `not installed (LoadState=not-found)`
    (link it: `systemctl --user link --force <checkout>/systemd/resource-pulse-cockpit.service`), `cannot load (…)`
    (`systemctl --user status`), and any other state, such as
    `activating (start)` (its journal). Without the file, none of these four warns;
  - `cockpit: config invalid: <configError>`, while the service runs: fix the file, which it rereads;
  - it **runs older code**: a module `service/cockpit.js` runs changed after it started (`systemctl --user
    try-restart resource-pulse-cockpit.service`);
  - it **cannot tell** whether it does, when the cockpit's start cannot be read: `cannot tell when
    resource-pulse-cockpit.service started (its ActiveEnterTimestamp could not be read), so not whether it runs older code or
    unit file — systemctl --user show -p ActiveEnterTimestamp --value --timestamp=us+utc resource-pulse-cockpit.service`, with
    `is not in systemd's microsecond form` in place of `could not be read` when `systemctl` answered with
    something else; and when the `find` first on `PATH` cannot read that start, as bfs cannot: `cannot tell
    whether resource-pulse-cockpit.service runs older code or unit file: <find> cannot read its start for -newermt, as GNU
    find can — <find> / -maxdepth 0 -newermt '<start>'`. These are the sampler's wordings for its own start,
    never silence.
- These have no ⚠: `unknown (no systemd user manager answered)`;
  `active (gdbus not found, so not asked)`, an active unit not asked for `GetState` for want of `gdbus`;
  and `inactive (not running)` while the file is absent and `ConditionResult` is not `no`, a unit whose
  last start found the file (stopped since, and the file deleted).

## Drawing the cockpit

With the cockpit service configured, the extension draws its layout on one monitor's desktop, behind every window:
a caption plate over each group and a tile for each card, composed to fit that monitor's work area. While the
cockpit is drawn its monitor tile stands for the desktop card, which is drawn nowhere. The top bar and its dropdown
stay where they are.

**Turning it on**, once the extension runs ([Adopting it, step by step](#adopting-it-step-by-step)):

1. Make the config from the template, from the checkout's root:

   ```bash
   mkdir -p ~/.config/resource-pulse
   cp examples/resource-pulse-cockpit.json.template ~/.config/resource-pulse/cockpit.json
   ```

2. Start the service, `systemctl --user start resource-pulse-cockpit.service`, or wait for the extension's next
   enable (the next login, unlock or blank). The extension follows the service's bus name, so the cockpit is drawn as
   soon as the service answers, with no new login ([Opt-in by file](#the-cockpit-service)).
3. For hovers and clicks, turn the desktop icons off ([Hover, clicks and ding](#drawing-the-cockpit)): on Ubuntu,
   `gnome-extensions disable ding@rastersoft.com`.
4. `bash scripts/resource-pulse-status.sh` says `cockpit: active, protocol 1, …`.

The template has two groups: `machine` holds `system`, `apps` and `connections`, and `agents` holds `sessions`.

**The checks queue's tile** is in no template, since it needs
[checks-gate](https://github.com/ZviBaratz/checks-gate) and a sampler that serves the gate's queue
([The checks queue](#how-it-runs)). To draw it, add `"checks"` to a group's `cards` in `cockpit.json`: after
`"connections"` in the machine group, where it stands under the machine's three tiles, or in the agents group, where it
stands at the foot of Sessions' column (`"cards": ["sessions", "checks"]`). The service reads the edit at once. Where
the sampler is older than the queue, the tile says "no data" until the sampler first answers, then the cockpit is laid
out as without it, and comes with the tile once a sampler serves it.

**Where.** The cockpit monitor is the one the config's `monitor` block names, its `vendor` and `product`
both equal to what Mutter's DisplayConfig reports; else the only monitor; else the largest one that is not
primary. It is chosen again whenever the monitors change, so an undock moves the cockpit to the monitor that is
left. The cockpit is drawn where one of its arrangements fits that monitor's work area ("The composition", below).
For the template, at GNOME's default text size, that is a work area of at least 1280 × 662 with the two groups side
by side, or 648 × 982 with them stacked: so a 1536 × 960 laptop panel draws it, under its top bar too, a 1280 × 720
one does, and so does a monitor turned upright. Where no arrangement fits, the desktop card is drawn top right
instead, as with no layout, and the journal says so once, naming the least work area with the groups side by side
and the least with them stacked, each where that arrangement draws the layout; the one-row arrangement is never
named (`the cockpit needs a work area at least 1280x662, or 648x982 with its groups stacked, for this
layout`). The remedy is fewer cards in `cockpit.json`, a smaller text size, or a larger monitor, and not fewer
columns: a group's `columns` is read and arranges nothing. The cockpit comes back when it fits again, at a dock. An
edit to the layout made while the cockpit is held back draws it as soon as the service hears it, if the new layout
fits: the extension follows the service's `Changed` while it is enabled, whether anything of the cockpit can be seen
or not.

While Mutter has not yet said which monitor is which, a layout that names its monitor is drawn on the fallback
monitor if it fits there, and moves when the answer comes; the journal line waits for that answer, so it never
names a monitor the layout does not mean (an answer that fails counts, and leaves the cockpit on the fallback). At
a login's first enable the desktop card sits top right until the shell has finished starting up, with its panels
in the work area, and the service's layout has arrived (a first answer that fails or does not come in 2 s is asked
for again after 5 s, then 30 s, then every 300 s); then the cockpit replaces it. From then on the extension keeps
the last layout across disables, with the number of columns its Sessions tile held, so an unlock or a blank draws
the cockpit at once, as it was. A layout that names no `system` card draws no monitor tile, and the desktop card
stays away all the same. One that names no card this release draws gives the desktop card top right, and one
journal line. The overview hides the cockpit as it hides the card. The lock screen draws none of it, since GNOME
turns the extension off there: it shows the lock screen's own background.

The template names no monitor, so a config made from it takes the only monitor, else the largest that is not
primary. To name one, add `"monitor": {"vendor": "…", "product": "…"}` to the config, with the values Mutter
reports. This read-only call lists them; in each monitor's first group of four strings, the second and third are
its `vendor` and `product` (the first is its connector, such as `DP-1`):

```bash
gdbus call --session --dest org.gnome.Mutter.DisplayConfig --object-path /org/gnome/Mutter/DisplayConfig --method org.gnome.Mutter.DisplayConfig.GetCurrentState
```

**The composition.** One rule places everything (`lib/cockpitComposition.js`): from the work area, the layout, the
lengths its text measures at and the number of columns the Sessions tile holds, it gives a rectangle to every plate
and tile and a form to every tile, or says that the cockpit is not drawn there. It has three arrangements, tried in
this order, and the first that fits is placed in the work area, inside a margin of 24 px on every side:

- **One row,** on a work area wider than 2.2 to 1: every tile in one row. For the template, from 2944 px of width
  (a 3440 × 1440 monitor).
- **Side by side:** the group that holds `sessions` in a column of its own beside the other groups, which share
  one. For the template, from 1280 px of width.
- **Stacked:** every group in one column. On a work area taller than it is wide, where side by side would hold one
  column of sessions at the most (for the template, up to 1593 px of width), it is tried before side by side.

Where none of them fits, one row is tried once more whatever the work area's shape, and after that the cockpit is
not drawn.

The composition is centred across the work area, and stands up to 24 px above its middle, as far as the margin above
allows. A dock at the bottom that reserves no room, as one that hides itself does, so covers up to 24 px less of it:
on a 1920 × 1200 screen at 125 %, a work area of 1536 × 928 under the top bar, the template at GNOME's default text
size has 24 px above it and 65 below. How high it stands follows from the work area and its own height alone, in
every arrangement, never from its width.

Nothing scales. A work area larger than the composition needs adds margin: with the template side by side the
composition is at most 1551 × 839 with one column of sessions held, 2046 × 839 with two and 2561 × 839 with three.
Inside an arrangement each tile takes the form its room allows. With the template side by side: from 662 px of
height the monitor stands in its small form over Heaviest with six rows and Connections as a list beside it; from
686 the monitor is in its medium form and from 719 in its wide one; from 815 the three stand as bands, one over the
next, Connections in one line, and Heaviest gains a row every 24 px up to ten at 887. The Sessions tile is as tall
as the group beside it.

The checks queue's tile, `checks`, has one height in every state, 72 px, and no width of its own
(`lib/cockpitCompositionChecks.js`). Named in the group with the monitor, it stands under Connections across the
group, 16 px under it, so each form needs 88 px more: with the template side by side, from 807 px of height the
monitor is wide over Heaviest with six rows and Connections as a list beside it, the tile under both; from 903 the
three bands stand, Heaviest with seven rows, which it keeps up to 974 while the room left goes below the composition;
from 975 it has ten. On the 1536 × 928 work area, at GNOME's default text size, that leaves 24 px above the
composition and 49 below, 16 px less below than the template. The monitor's form never steps down for the tile:
under 807 px, as on a 1366 × 768 screen, it is left out and the composition is the one without it, so it needs no
more room, and its plate carries no "Checks held" and is as wide as the template's. Named in the
group with Sessions, it stands at the foot of Sessions' column and Sessions is 88 px shorter; it is drawn wherever the
cockpit is, and stacked that needs 88 px more height. In one row it stands under Heaviest, which then shows eight
rows. A group that names it alone draws nothing.

- **A group's `columns` arranges nothing.** The config's reader still takes it, so every `cockpit.json` that loaded
  before loads now. Every known card a layout names is drawn, once, at the first place the layout names it.
- **A card id this release does not know takes no room,** and a group of such cards alone has no plate. Such an
  id reaches the extension only from a cockpit service that knows it, so from a service newer than the code the
  shell has loaded, as between an update and the next login: the service still refuses a `cockpit.json` that names
  an id it does not know itself ([Enabling it](#enabling-it)).
- **The Sessions tile's columns** are the one thing that follows the sessions. With the template side by side it has
  room for one column up to 1593 px of width, for two from 1594 and for three from 1979; stacked, for two from 826.
  That is the room, not the count held: the nested run's 42 sessions hold two on a work area 3072 px wide, where there
  is room for five. The count is held, and changes only at three moments, never as a session comes or goes under the
  eye: as the cockpit is laid out (its layout, its work area or its text's lengths changed), as it comes back from
  being wholly unseen (every tile and plate covered until a window went, or the overview closed; a plate left showing
  between windows keeps it from ever being wholly unseen), and at the sessions' first answer after it was
  decided without them (an unlock, which draws the cockpit before the service answers; a login whose first state came
  before herdr was read). Only the second is always out of view: a text size, a dock or a layout changed with the
  cockpit in view lays it out in view, and the sessions' first answer comes just after an unlock has drawn it. It
  takes the fewest columns that list every session; once one is held, it gains a column only while three sessions or
  more go unlisted, and gives one up only when the sessions and three more would all be listed without it, so a desk
  whose count wavers keeps its columns (`lib/sessionsColumnCount.js`). While the sessions are not known (no answer
  yet, a stale source, the service gone) it keeps the count it holds; where it holds none, the tile stands at one
  column and nothing is held, so that their first answer decides afresh. Nor is a count first held while no Sessions
  tile is drawn (a layout with no sessions card, a cockpit its work area holds back), so the first laying out that
  draws the tile decides afresh too. Sessions that no longer fit are counted on a "+N more" line, so a Sessions tile
  that comes back from under a window while a plate stayed in view gains no column for the sessions that came
  meanwhile: they go on that line until the next moment.
- **The sizes follow the text size.** Every length that holds text is measured in its own style
  (`cockpitLengthsMeasurer.js`), under an actor the extension keeps on the cockpit monitor, and measured again when
  the text size, the font or that monitor's scale changes, which places the cockpit again with no new login. So the
  figures here are those of Ubuntu Sans at 11 pt and text scaling 1, and follow the text: at text scaling 1.25 the
  template needs 1341 × 834 side by side or 686 × 1086 stacked; at 1.5, 1457 × 936 or 758 × 1191. Should a read
  fail, one line in the shell's journal says so and the cockpit is placed at its default lengths.
- **One composition, kept.** The same composition says whether the cockpit is drawn and where each part goes, and
  the extension keeps it with what it was computed from (`lib/keptCockpitComposition.js`): an event that changes
  neither the work area, the layout, the lengths nor the held count computes nothing.

**The tiles.** Each card of the layout is drawn as a tile, on the base every tile shares (`cockpitTileBase.js`):
`system` as the monitor, `apps` as Heaviest, `connections` as Connections, `sessions` as Sessions and `checks` as the
checks queue. Every tile, the desktop card too, has one surface: a dark vertical gradient, a faint highlight along its
top edge and a faint border, with no shadow. CPU is teal and memory purple, as in the top bar; a working session, a
VPN that is up and a check running take the CPU's teal. A row of Heaviest, Connections or Sessions shows a tooltip
once the pointer has rested on it for 300 ms, and so do each lane's present in the monitor's now column, a "+N more"
line of Sessions, and a check, "+N more" or "held" on the checks queue.

- **The monitor** stands for the desktop card: CPU and memory over five minutes, the pressure under them and the
  agents working ("The monitor tile", below). A click on it opens Resources (else System Monitor) on the page that
  shows more of the lane it lands on ("Take me there", below); with neither installed it takes no click. The desktop
  card itself takes no click. Pointing at
  its plots reads the moment under the pointer, in every lane at once ("The moment under the pointer", below). Each
  lane's tooltip, on its present in the now column (CPU's or memory's figure and the lines under it, a meter's row
  while the sampler publishes a pressure history, the agents line), first spells out the short forms shown there,
  from the same reading (`lib/nowColumnLines.js`): `37% busy` and `performance cores 58%, efficiency cores 12%` for
  CPU's `P 58 · E 12`; `24.1 GiB used of 30.3` and `1.6 GiB swapped, held in 0.4 GiB of memory` for memory's
  `swap 1.6 · 0.4 in RAM`, with `and 0.8 GiB swapped to disk`, `nothing swapped` or `swap: no reading` as its lines
  say; `stalled 12% of the last 10 s waiting for the CPU` for a meter's `cpu 12%`. A part with no reading now spells
  out nothing, and the agents line says itself in full already. Then it gives its peak over the five minutes it
  draws and how long ago that was, the newest of equal peaks: `CPU: peak 43%, 1m ago`, `Memory: peak 16.0 GiB, 3m
  ago`, `CPU wait: peak 31%, 40s ago` (`now` where the peak is the newest sample), and the agents strip's the most
  sessions working at once. While the sampler is silent, each says only since when it has had no data, as the tile
  does: `CPU: no data since 14:02`. Its last line says where a click goes: `↗ Resources`.
- **Heaviest** (`heaviestTile.js`) puts the sampler's two rankings side by side, "by CPU" and "by memory"
  ([Every number, defined](#every-number-defined)): a name, a bar against the largest of its own ranking (teal for
  CPU, purple for memory; an idle machine's rows read 0 %, each bar its 1 px mark) and the value. By CPU the value
  is the share of the whole machine, with "kernel" and "short jobs" among the names when they rank; by memory it is
  the app's memory. It lists six to ten rows of each, as its height allows. A row's tooltip gives its name whole, what
  it reads in each ranking that lists it, whether it has no window, and where a click goes: `nightly-backup-verify`,
  `13% CPU · 1.2 GiB memory · no window`, `↗ Resources`. Its app's row in the other ranking lights with it, more
  faintly. Under its stop width the rankings stand 24 px apart; at the stop and
  wider, 40 px, and each name gains 36 px. With no rankings it says "no data" under its title, or "no data since
  HH:MM" after a scan that had them.
- **Connections** (`connectionsTile.js`) comes in two forms. As a list: its title, the uplink's, the VPN's and the
  SSH masters' rows, then under a rule each mount with its bar and free space ("212G free": whole GiB from 10 G, one
  decimal under), the mounts at fault first ("no answer", amber), then the local disks, then the rest; every mount
  where all fit and there are at most five, else as many as leave a line for "+N more". In one line: no title,
  "Wi-Fi", "VPN tun0", "SSH 5", then as many mounts as fit, each with its free space, and "+N more", the links 32 px
  apart from the left.
  - The uplink is "Wired" or "Wi-Fi" by the kind of link ("Wired" with "Wi-Fi off" after it when Wi-Fi is turned
    off), with "limited" or "portal" after it when NetworkManager reaches the internet only in part; "Online" when
    the primary connection is neither kind, such as a VPN on a full tunnel or a tethered phone; "Uplink unknown"
    without NetworkManager, or while it has not judged such a link. Its tooltip gives NetworkManager's verdict,
    `internet: <connectivity>`.
  - A caution (no internet, a mount at fault) is amber; in the line it is its amber icon alone. A wired or Wi-Fi
    link with no internet says "no internet"; with no link at all the tile says "Offline", amber words in the list
    and plain words beside the amber icon in the line.
  - The VPN says its interface, teal, while it is up, and "down" or "unknown" in grey otherwise; the SSH masters
    their count ("3 masters" in the list).
  - A mount has its icon (a disk for a local disk, a remote folder for a network share, a removable drive for a
    removable disk), and its mount point, filesystem type and size in its tooltip, a line too long for the tooltip
    cut at its end. One whose sizes are not known has a dashed rule in place of its bar.
  - The uplink, the VPN and a mount that answers take a click, which opens their settings panel, the VPN's app or
    the mount's folder ([Take me there](#drawing-the-cockpit)); each lights under the pointer, shows the hand and
    ends its tooltip with where it goes. The SSH masters, a mount that does not answer, and a link whose app is not
    installed take no click and do not light.
  - "+N more" names the mounts it stands for in its tooltip, lights under the pointer and takes a click, which opens a
    menu of those mounts, each with its icon, name and free space; a click on one goes where its own link would, and
    one whose link takes no click is listed, dimmed, and takes none.
- **Sessions** (`sessionsTile.js`) has a header ("Sessions 42", each state's mark with its count, and the memory of them
  all), then the sessions in groups by what each needs from you, each group under a heading with its count: "Waiting on
  you" (a session herdr says is blocked, one whose pane carries `need_since`, or one whose session file says it waits,
  whatever herdr's state), the longest wait first; "Working", the largest memory first; then "Done", "Idle" and
  "Unknown", each the most recently active first. Done comes before idle, since herdr's `done` is ready for input and
  not yet seen. The groups flow down one column and on into the next (`lib/sessionsFlow.js`), a group that runs on
  standing under its heading again ("Done, continued"); where they do not all fit, rows are given up from the least
  urgent group that still shows one, which then ends with "+N more". So a session waiting on you is never hidden behind
  one that is not. The "+N more" line's tooltip names the sessions it stands for, in the group's order, up to 20, then
  `and 3 more`. On the desktop the line lights under the pointer, its tooltip ends with "↗ a list of them", and a
  click opens a menu of those sessions, each with its state's mark, name, idle age and memory; a click on one goes to
  it as a click on its row would. The menu is an ordinary GNOME menu, opened at once with no animation: Esc, a click
  anywhere else and the arrow keys work as in any menu, and it is a picture of the moment it opened (a session gone
  since does nothing when clicked). It opens below its line, or above it where there is more room above, and is held
  to the room on that side of the work area, so a long list scrolls on the line's monitor rather than running off it.
  It is built at the click and destroyed as it closes, so nothing of it exists or runs while it is closed
  (`moreMenu.js`, `lib/moreMenuEntries.js`). The dropdown's Sessions, itself a menu, opens none.
  - A row shows its state's mark (working: a teal play; waiting on you: an amber warning; idle: a grey pause; done:
    a green check; unknown: a grey question mark), the name, the idle age (`*` when only the Claude process's age is
    known) and the memory. A session waiting on you has a taller row on a lighter ground, with an amber edge and
    its wait on an amber chip: its `waitedSeconds`, else its idle age, so the chip agrees with the
    group's order; it is never dimmed. Any other idle or done session idle 30 minutes or more is dimmed. A session
    that asks in prose leaves its state's group for "Waiting on you" while its pane carries `need_since`, and goes
    back once it is answered.
  - As the first session starts waiting on you with the tile seen, its group appears with the amber edges and chips
    of its rows fading in over 200 ms, as the mark does; the rows' ground, names, marks and the heading show at
    once. A session joining a group already shown, the first list the tile draws (even after the "no data" it shows
    until the service first answers), a group that appeared while the overview was open, as it closes, and a tile
    drawn as it is revealed show theirs at once. The dropdown's tile is drawn as its menu opens, so it fades only for
    a session that starts waiting while the menu is open.
  - A column wide enough has a strip for each row, under "1 h" and "now": the session's last hour, a minute a cell,
    a low teal band for a minute of work and a full-height cell for a minute it waited on you. A waiting row has
    none, since its age says what the strip's last cells would, nor a row with no working or waiting minute in its
    hour.
  - A context from 80 % is a tag in an amber outline ("ctx 82%"); a waiting row in a column with strips shows its
    context at any value, since it helps to choose which session to answer first.
  - A waiting session is ordered by its wait: its `waitedSeconds`, else its idle age. One whose wait nothing dates, with
    no session file and no transcript, is ordered by its Claude process's age, which is an upper bound on its
    wait, so for it "the longest wait first" may not hold. A session missing the one value its group is ordered by
    (its wait for the waiting, memory for working, idle age for the others) goes last in that group, and ties are by
    name.
  - The tooltip opens with the session's name and its herdr pane (`resource-pulse · pane p2`), which tell two sessions
    of one workspace apart, then its state and age (`waiting on you, 12m: permission prompt` for a session waiting on
    you, whatever herdr's state, with what its session file says it waits for when it has one, or `working, idle 5s`),
    the account and the context used when they are known, and says the memory is the Claude process's alone (MCP servers
    and tool shells not counted). Without herdr the tile says `herdr not running` under its title; with herdr and no
    session, `no sessions`.
  - Where the header does not fit its width, the memory gives way first, then the title's word, each whole; no
    count gives way.
- **The checks queue** (`checksTile.js`, its words from `lib/checksTileWords.js`) is two lines, at one height in every
  state. The first says what runs, the second what waits; the hour strip stands top right, under "1 h" and "now", at a
  Sessions strip's size: the gate's last hour, a minute a cell, a low teal band for a minute a check ran and a
  full-height cell in the full teal for a minute one ended.
  - Running: a teal play mark, then each check running (two at the most, then "+1"), its label and how long it has
    run (`npm test 17m`), with `alone` for one that runs alone. The first is named however narrow the tile, and a
    label too long for the room left beside the hour strip is cut there with an ellipsis.
  - Between two checks, for up to a minute with nothing running: a grey play mark and `next: billing tables`.
  - Held, nothing run for a minute with checks waiting: a pause mark, `held 3m` and why (`waiting for memory`, `a
    window is open`). From 5 minutes held the mark and `held` turn amber, and so does "Checks held" on the plate.
  - Idle: `no checks running`, `last just check, 7m ago`, and `none waiting` on the second line.
  - No data: `Checks` and `no data`, or `no data since 13:41` once the sampler has gone silent, and no second line.
  - The second line: `18 checks waiting`, then the next checks with their waits (`billing tables 24m`), then `+14
    more`. How many are named comes from the measured text of the labels: on a 1536 × 960 laptop panel the tile is
    892 px wide in the machine group and names four, and 564 px in the agents group and names two.
  - A check's tooltip is its label with its run or its wait (`billing tables, waiting 24m, next`), what it is behind
    or the memory it asked for (`behind npm test`, `asked for 512 MiB`), then `↗ web-checkout-flow`, the session that
    queued it; a click goes there ("Take me there", below). A check no session queued has no such line and takes no
    click. "+N more" names the checks it stands for, up to 20, then `and 3 more`; "held" says the gate's own sentence,
    whole. Neither takes a click. `next: billing tables` has the tooltip and the click of the check it names, as that
    check has them on the second line. The idle and "no data" words have no tooltip, and the strip has none.
  - Other machines ([The checks queue the sampler serves](#the-checks-queue-the-sampler-serves)) stand after the
    laptop's own part, each after a thin rule, in the same first line, so the tile keeps its size: `buildbox ▶ vitest
    4m load 6, 21G free`; both jobs where two run; `idle`; `busy` where it would take no check with none of its slots
    in use; `▶ 1 of 2 slots` for jobs it cannot name; `preparing` in place of the age of a check on its way, and
    `reconnecting` after the age of one whose connection dropped; `no answer since 13:41` once it stops answering.
    Nothing about another machine is amber. The first two machines have a part each, and the rest are counted in `+1
    machine`.
  - Where the line is short, things give way in this order: each machine's load and free memory; the laptop's `last
    just check, 7m ago`; the hour strip; each machine's second job, which becomes `+1`; the laptop's second running
    check; the words after `held 12m`; every machine but the first; the ages and the words after them of the first
    machine's jobs, which their tooltips still say. Then the first machine's first job label is cut, to a letter and an
    ellipsis at the least; where that is not enough, the first machine too is counted in `+N machines`, if that
    leaves more room than its part. Only then is the laptop's own label cut. With short labels, at 892 px a job and its
    figures fit beside the strip, and at 564 px both jobs fit once the strip has given way.
  - A machine's name, state and figures share its tooltip: `buildbox, 1 of 2 slots in use`, `load 6 of 16, 21 GiB
    free`, and `takes another check now` or why not (`takes no check now: its load is over 14`), then how many jobs
    wait for a slot there, where some do. A job's tooltip is `vitest on buildbox, running 4m`, its project, then `↗`
    and the session that sent it through `checks`, which a click goes to, or `not sent through checks` for work
    started there directly. A job whose session is not known names none and takes no click. `+1` names the jobs it
    stands for, and `+1 machine` each machine with its first tooltip line.
- **All of them** are built once, with every actor any form shows; an update sets a text, a class or a length only where
  it changed. The Sessions tile's rows are the one exception: as the tile is handed sessions or placed, it builds a row
  for each session the render lists past the rows it has, never past the bound on what its placement can list, and no
  row is destroyed. So a tile showing no more sessions than it ever has builds nothing, and a draw only shows rows: a
  tile covered when its first sessions come builds their rows then, unseen, and its reveal only draws them. Covered, a
  tile records its update and dims its content (not its surface) to 42 %; the reveal draws the latest, and a tile
  covered before it ever drew draws its first update as soon as it is shown. When a layout or an update moves the row
  under the pointer, its tooltip hides until the pointer enters a row again. Each draws through its own offscreen
  texture, and its lengths are the fixed parts in `lib/drawingConstants.js` with the line boxes the measurer reads, so a
  tile's heights are the composition's.
- **A tile or a plate whose drawing throws** holds up no other part. A draw that throws leaves one journal line for
  the draws of every part, `cockpit layer could not draw a part`, at most once in ten minutes. A part that cannot be
  laid out as the cockpit is placed leaves a line of its own, which names it (`cockpit layer could not lay out its
  part sessions at a placement`), so it is written whatever was written before it; the other parts are placed, and
  the part is asked again at the next placement. Only a cockpit that cannot be placed at all gives way to the desktop
  card.

**The monitor tile** (`monitorTile.js`, laid out by `monitorLayout.js`, on the same base) is the layout's `system`
card. In its wide, medium and small forms:

- CPU and memory are traces on one five-minute plot, each under its label and its scale: "CPU" and "100%",
  "Memory" and the memory installed ("30.3 GiB"), a faint dash while there is no memory reading. They follow
  `lib/traceRaster.js`: drawn at half resolution where the tile's resource scale is above 1 (allocated half their box
  and scaled back up, each line keeping its width: `lib/halfResolutionTrace.js`), followed as the scale changes; and
  repainted every other Sample with a reading, and at no data (so its gap is drawn) and every reveal, mapping or new
  layout, and at the first render with a reading after one without (an enable's first state, or a fresh state after
  no data), whose histories the state replaced, so the traces never show the old history beside new figures.
- Right of the present's rule (with a tick at the top, middle and foot of each trace) stand each figure, its unit
  and the lines under it: CPU's clusters, or since when there is no data; memory's swap. The figures, the lines and
  the meters are the desktop card's own words, so a number reads the same on both.
- Under the plot, a label at each minute from "5 min" and "now" at the rule.
- A trace is never shorter than its figure and the lines under it. At the default text size the wide and medium
  forms fit as the sum of their lines, and the small form needs 2 px more; at larger text every form needs more
  (`lib/monitorGeometry.js` `monitorHeightNeedPx`: 17 to 20 px at text scaling 1.25, 51 to 57 at 1.5). The measurer
  holds each form's height in the layout's sizes to that need, counted from the line boxes of the same read
  (`lib/measuredMonitorHeights.js`), so the composition gives the tile a height that holds every part of it.
- Its width only lengthens the plot: 76 px of paddings and gaps and the now column stand beside it.
- Under "Waiting on", each resource's pressure over the same five minutes as a strip of cells, under the traces'
  own moments, and beside the now column its meter, name and percentage: the desktop card's strips and meters at
  this size. While the sampler publishes no pressure history the strips have no room, and the three meters stand in
  one row under "Waiting on". A meter is redrawn only when its band or amber changes, and a strip only when its cells
  do, so a calm machine redraws neither.
- In the wide form, where the layout has a sessions card, the agents track under the strips, with "7 agents working"
  beside it ("1 agent working", "0 agents working"; a dash while the count is not known). The tile draws the cells of
  the recorder it is handed and records nothing itself: the extension tells the recorder each Sample and each
  sessions reading, then the layer, which tells the tile (`showAgentsWorkingCount`). A count that comes between two
  Samples is shown at
  once while the tile can be seen, and otherwise at the reveal, or as the tile is mapped, Sample or not. The extension
  tells the recorder the reading the cockpit client holds at each of the client's events
  (`lib/agentsTrack.js` `cockpitClientSessionsReading`), covered or not: the client follows the sessions from enable
  to disable, so a Sample taken while the cockpit is covered records the sessions as they are, not as last seen. The
  recorder keeps one slot per Sample, as the client's histories gain them, grouped five to a cell from
  the newest as the strips group theirs, so a cell stands under the strips' moments. It is told what the histories
  did at each Sample: a gap for each tick the sampler missed (a stall, or a suspend) and the Sample's own, so a
  suspend is empty cells under the strips' empty cells. At a state, whose histories hold none of the client's own
  no-data gaps, it takes back the empty slots of no data since the last Sample. A cell holds the most sessions
  working in it and, as a cap, whether a session waiting on you in it waits still.
  Its drawing (`monitorGraph.js` `drawAgentsTrack`) puts each cell exactly where the strips put theirs: a bar from
  the foot in the CPU trace's teal, its height its count against the most in the five minutes (never under 2 px), a
  1 px dash where no one was working, and a 2 px cap at the top, amber while that wait goes on and faint once it has
  ended. Herdr not running is a reading: no session waits, so every
  wait has ended. With no reading at all (the cockpit service gone, or its sessions source stale) nothing is judged:
  each cap keeps what it last showed, amber where amber, and the present reads a dash, until a reading comes back.
- **The moment under the pointer** (`monitorPlotMoment.js`, its words from `lib/plotMoment.js` and its places from
  `lib/plotMomentPlaces.js`). Pointing at the plot, at a trace or anywhere on "Waiting on"'s strips and agents strip
  (the gaps between them too, so moving down them keeps the line), draws one line through every lane at the
  pointer's moment, a dot on each trace where it has a reading, and four chips: CPU's and memory's readings in their
  label rows (`28%`, `24.1 GiB`), the strips' and the agents' in "Waiting on"'s
  (`cpu 15%  mem 1%  io 34%  ·  7 working`, the agents only in the wide form with the agents track), and the time in
  the axis row (`8s ago · 14:02:28  ↗ Resources`, where a click on the tile goes). A chip's readings are white (the
  age dark on the light time chip), its other words grey, and "↗ Resources" teal (`lib/chipMarkup.js`). Every chip
  names the same moment: the slot under the pointer in the traces as drawn, which stand a Sample behind the
  histories between two repaints, so a dot sits on the line it marks. Where the history was already full at the last
  repaint, the Sample drawn at the left edge has since left it, so a moment pointed there moves to the oldest Sample
  still held, a slot to the right. A lane with no reading then (a gap, or a moment left of its trace as drawn) has no
  dot, and its chip says `no reading`; without a pressure history the "Waiting on" chip has the agents alone. While
  the sampler is silent there is no line and no lane chip, and the time chip says since when there has been no data.
  The pointed lane's label (CPU, Memory, or "Waiting on" for the strips and the agents strip) turns white. Each chip
  is centred on the line, and kept between its row's own words, never flipped: after the lane's name and before the
  scale, the strips' ending at the plot's right edge at most and the time's 7 px before it, clear of "now". The
  moment's parts stand over the tile, not in it, so a step redraws them alone, and take no pointer. They are built at
  the first pointer over the plot, step only when the moment or the plot area pointed at changes, read one Sample of
  each history where it stands (no history is copied), take a Sample's words in that Sample's own draw, and have no
  timer, animation or fade of their own. Where the rows' words stand, between which the chips are kept, is measured at
  the first step after the tile is laid out again, so with nobody pointing nothing is measured. The slot under the
  pointer is read from where the tile is placed and where its layout puts the plot, not from where the tile was last
  drawn, so the first step after a layout of another width, before the tile is drawn there, already reads the new
  plot, and a pointer the new plot no longer reaches shows nothing. They hide as the
  pointer leaves the plot's area, and wherever the tile hides its tooltip: a cover, the overview, a new layout, ding's
  window; a pointer still at the reveal shows them again at its next move.
- **What is kept across a lock.** The extension is disabled while the screen is locked. It keeps the agents track's
  recorder across that, as it keeps the last good time: built once, with the extension, and told from each enable on
  of every Sample (what the histories gained: `pulseClient.js` `newestHistoryChange`) and every sessions reading of the
  cockpit client (none while the client is not live or the source is stale). Across a lock it holds the last five
  minutes of counts, the ids of the sessions seen blocked (the same opaque ids the cockpit service sends, so a cap can
  say after the unlock whether that wait goes on), the sessions blocked at the lock, and the last Sample's real time.
  Until the first reading after the unlock there is none, so each kept cap shows what it showed at the lock; that
  reading judges them, and herdr not running then ends every wait. It is plain data in the shell's
  memory: nothing is written to disk or sent anywhere, and it is gone at a logout or a restart. The time locked
  becomes empty cells, counted from the Samples' real time (the wall clock, stamped by the service) as the sampler
  counts a suspend: whole intervals, floored, with the remainder carried to the next count, a suspend's remainder
  seen while unlocked included. So the kept cells stand where the histories' do, but where a tick runs more than
  100 ms earlier in its slot than the ticks before it, or a suspend's remainder falls within 100 ms of a whole
  interval: a slot either way. A lock of five minutes or more leaves the track empty, filling again from its right,
  and so does a lock whose time between cannot be read (a service that does not stamp it, or a clock set back). A
  clock set forward while locked moves the kept cells left by as much. Keeping only each cell's cap and no id is a
  change to one constant (`AGENTS_TRACK_KEPT_ACROSS_DISABLE`).

**The caption plates.** A caption plate (`cockpitCaptionPlate.js`, its cells from `lib/plateCells.js`) stands over
each group of the layout that draws a card: the group's caption, then each annunciator whose evidence the group
draws (`lib/plateCaptions.js`), on a dark surface of its own. Its annunciators are the captions the hover label and
the dropdown name, by the same words and in their one order (`lib/cockpitCaptions.js` `CAPTION_ORDER`): "Waiting on
you" first, then the machine's waits and Swapping, Offline and Mount. It lights what the indicator's one answer says
is lit (`litCaptionsOf`), as the extension hands it on at each change. Two are the plates' own, after the rest:
"Stale", and "Checks held".

- **Unlit** an annunciator is its words at 32 % white. **Lit** it is amber words in a 1 px amber outline, but
  "Waiting on you", which is a filled amber cell with dark words and its count ("2 WAITING ON YOU"; from 100 up it
  says 99): the dropdown's two shapes, colour for colour. Every cell keeps one size lit or not, and "Waiting on you"
  keeps the one width of its measured count slot, so nothing beside a caption moves when it lights. As "Waiting on
  you" lights on a plate that is seen, its amber ground and border fade in over 200 ms behind its words, as the
  mark does; a new count, and a plate that lit while covered, show at once.
- **One "Stale" a plate**, last, for Machine stale and Agents stale both: lit while a source that a card of its group
  draws its own data from is stale, as the answer names them: the sampler for the monitor and Heaviest, the cockpit
  service's sources for Connections and Sessions. So where the machine's tiles are split between two groups, a silent
  sampler lights only the plate whose group draws the monitor or Heaviest. The monitor tile's agents track, drawn
  from the sessions source, does not light its own plate's Stale: it is drawn only where the layout has a sessions
  card, whose plate does, and one stale source is said once.
- **"Checks held"**, after Stale, only on the plate of the group that draws the checks queue: lit while that tile is
  amber, nothing having run for 5 minutes with checks waiting. Where the composition leaves the tile out, the plate
  carries no "Checks held" and takes no room for it. It is not in the hover label or the dropdown: the
  queue is watched only while its tile or this cell is seen, so the top bar could not say it truly. Its tooltip says
  what it means and its reading (`Checks held: nothing has run for 12m, with 18 waiting; lights once nothing has run
  for 5m with checks waiting`, then the gate's sentence), and it takes no click.
- **The short form,** for a plate wider than its group: the group caption and the lit captions only, clipped at the
  group's edge.
- **Its width is its legend's.** Its border, paddings, gaps and each cell's border and padding are the lengths the
  measurer's legend adds, a cell's 1 px border inside its 8 px each side, so a plate given its legend's width is
  filled exactly. Covered, it records its update and dims its content, as a tile does. It has no transition.
- **Its cells take the pointer,** as the tiles do ("Hover, clicks and ding", below); the plate's surface does not.
  A cell's tooltip says what its caption means, its reading and where it lights: `CPU wait: stalled 24% of the last
  10 s; lights from 25%` (with `held lit for 10 s after it falls under 25%` while it is held; a reading under the
  threshold never reads as at it, so 24.6 says 24%), `Offline: NetworkManager reports limited; lights at none`,
  `Mount: every mount answered; lights while one does not`, or the mounts that did not answer. "Waiting on you" lit
  lists the sessions waiting, longest first, each with its wait and its `ask` where its pane publishes one (`api ·
  pane p2, 12m: Pick A or B?`), else its `waitingFor`, then `↗ the first, which has waited longest`; a Stale names
  the sources it stands for on that plate and when each stopped. The group's own caption has none. A lit "Waiting
  on you", wait, "Swapping" or "Offline" takes a click ("Take me there", below) and says so in its tooltip's last
  line, where an app is installed to open it; no other cell does. A covered plate shows no tooltip, and one covered
  under the pointer hides it.

**The tiles' widths that hold text.** Heaviest's, Connections', the monitor's and the Sessions tile's
(`sessionsTile.js`, which the dropdown draws too) are fixed parts with the widths the measurer reads of each tile's
sample texts in their own classes: Heaviest's `docker.service` and its widest value; a mount's `nas-media` and the
wider of `888G free` and `no answer`; the line's words; a Sessions row's widest age and memory and its two names;
the monitor's widest figure with its unit, its detail lines, and a meter's name and percentage. Each is the tile's
own sum (`lib/measuredTextWidths.js`) and a width of the composition's default sizes (`DEFAULT_COCKPIT_SIZES`).
Heaviest and Sessions are handed the widths they are summed from; the monitor is handed its now column's width, the
widest of its parts, which its three widths are counted from; Connections lays itself out from its own texts'
widths, and its widths size it in the layout alone. A tile is measured whole or not at all: where a reading it
needs is bad, every width of it keeps its default, in the tile and in the layout, and the layout's defaults hold
the tile's. So at any text size the width the layout gives Heaviest, Sessions or the monitor is the width it lays
itself out against, or, fallen back, holds it. In Ubuntu Sans at 11 pt, at text scaling 1, they are Heaviest's
least 438 and stop 622, the list's 255 and 331, the line's least 571, a Sessions column's least 373 and stop 503,
and the monitor's least 536 (736 beside another column) and stop 960, with a now column of 160 px.

**Take me there.** A click on a session row asks the sampler, whose sessions are drawn, to focus that session's herdr
pane ([The sessions the sampler serves](#the-sessions-the-sampler-serves)), then brings forward the window that shows
it, as a dock click does: it switches to the window's workspace, unminimizes and raises it, which ends `Super+D`. Clicks
are taken one at a time: a click while the last one's answer is awaited (up to 2 s) does nothing. The window is found by
process: one whose process is the herdr client or one of the client's parents, preferring one on the active workspace,
then the topmost. So herdr running inside tmux matches no window (the tmux server, not the terminal, is the client's
parent): the pane is focused and nothing comes forward. A terminal that runs all its windows in one process can bring
forward another of its windows. Each reason nothing came forward is one line in the shell's journal, at most once in 10
minutes for each reason ([Checking that it runs](#checking-that-it-runs)). A click on a lit "Waiting on you", on a plate
or in the dropdown, takes you the same way to the session that has waited longest: the one the Sessions tile lists
first, chosen from what the cockpit holds at the click. If nobody is waiting by then, nothing happens.

Other clicks open what shows more of the thing clicked. None stops, changes or restarts anything:

| A click on | Goes to |
|---|---|
| The monitor's CPU lane, its "cpu" wait, or a lit "CPU wait" | Resources, its processor page |
| The monitor's memory lane, its "mem" wait, or a lit "Mem wait" or "Swapping" | Resources, its memory page |
| The monitor's "io" wait, agents line or time axis, or a lit "IO wait" | Resources, its applications page |
| A row of Heaviest with a window | that window, as a dock click does |
| Any other app's row of Heaviest | Resources, its applications page |
| Any other row of Heaviest: a service, the containers, the kernel, "short jobs" | Resources, its processes page |
| A check running or waiting on the checks queue, that a session queued | that session's pane, as a session row does |
| A lit "Offline", on a plate or in the dropdown | Wi-Fi settings; Network settings while the uplink is wired |
| Connections' uplink on Wi-Fi, or "Offline" with no link | Wi-Fi settings |
| Connections' uplink on a wired link, "Online" or "Uplink unknown" | Network settings |
| Connections' VPN | the app the config's `vpnApp` names, where it is installed; else Network settings |
| A mount of Connections that answers | its folder, in the default app for folders, such as Files |

What takes a click shows a hand under the pointer, and its tooltip ends with a line that starts with `↗` and says
where the click goes: `↗ Resources`, `↗ Wi-Fi settings`, `↗ Network settings`, or the name of the app that opens it
(`↗ Files`). An unlit caption, "Mount", "Stale" and "Checks held" lit or not, Connections' SSH masters and a mount
that does not answer take none. Nor does a part whose place no installed app opens: it shows no hand, its tooltip
names no place, and a Connections link of it does not light. Settings' panels are GNOME Settings'.

- **The page** can be asked for only as Resources starts. Resources already open comes forward on the page it was on,
  and System Monitor, which these clicks open where Resources is not installed, is given no page. With neither
  installed nothing that goes to Resources takes a click: the monitor, a lit wait or "Swapping", and a Heaviest row
  until its app's window is found under the pointer, show no hand and name no place. From a sampler that publishes
  no pressure history the monitor draws no strips, and a click on its three meters, side by side then, opens the
  applications page.
- **A folder** is handed to the default app for folders as its `file://` address, built from the mount point's text:
  the shell never reads the mount, since a share that does not answer would hold the whole desktop. A default folder
  app that is a Flatpak or a Snap opens no mount (its sandbox's document portal would read the path), so with one a
  mount takes no click. A mount that does not answer is not opened at all.
- **A row's window** is the one you used last of the app it names, this workspace's first. An app the shell knows by
  another name, or one that runs as a service, is found by its processes: a window whose process is in the row's
  group, preferring one on the active workspace, then the topmost (`groupWindows.js`). Apps started over D-Bus can
  share one group, `dbus`, whose row goes to the topmost window among them. The window is looked for as a row's app
  comes under the pointer, and again at the click.

**Freshness.** Each tile and each caption plate is judged covered on its own, as the desktop card is, on the
cockpit monitor. So a plate left showing between windows stays live, its captions lit by what is heard now, while
the tiles beside it are frozen, and a covered plate is frozen and dimmed whatever its group's tiles are. A covered
tile is frozen and dimmed, and repainted, still dimmed, at most every 30 seconds; a revealed tile
(`Super+D` reveals them all) draws at once the latest the extension holds. Only while a tile or a plate of the
cockpit can be seen outside the overview, or while the dropdown is open, does the extension hold the cockpit
service's watch (which samples every source at once, then the sessions every 10 s rather than 60: the
sessions a reveal draws at once give way to those sampled at the reveal from the next sample on). It follows the
service's `Changed` whatever is seen, at the unwatched pace while nothing is: the cockpit then holds what it hears
and draws none of it, and the first part seen again draws the latest at once. While a tile is seen, a change is
drawn on the next sample, about 2 seconds later, or, by a one-shot timeout, after 3 seconds if the sampler is
silent. A source the service stopped refreshing makes its whole tile give way to `no data since HH:MM`, the oldest
last sample of the tile's sources: a stale mounts source hides the uplink, the VPN and the SSH masters too. A
source's last sample is judged against three of its intervals; one taken while the watch was held, judged after it
was dropped, against three of its unwatched ones, since the service samples it next only at that pace. So a tile
revealed soon after it was covered is not called stale, and a source that truly stopped still is, within three
unwatched intervals of its last sample. If the cockpit service goes away the cockpit stays: the monitor and
Heaviest keep drawing from the sampler, Connections and Sessions say `no data since HH:MM`, each plate lights its
"Stale", and the extension starts the service again at its next enable (systemd restarts one that crashed before
then).

**The dropdown** shows the Sessions tile (`sessionsTile.js`, which `dropdownSessions.js` builds, places and paces) under
its system card once the cockpit service has answered: the sessions by what each needs from you, those waiting on you
first, each with how long it has waited, then working, done, idle and unknown, each heading with its count, and a group
cut short ends with "+N more". It is one column as wide as the system card, so it shows no strips, no taller than what
it lists and never more than the room the menu leaves it (`lib/dropdownSessionsLayout.js`): a short list gives a short
tile, and so a short menu, and a longer one fills the room, the menu's max-height, which the shell sets at each open
from the panel's monitor's work area, less everything else the menu draws. It is at most 560 px, and never less than the
tile's title, column labels and five headings, so a list of none or one stands at that floor. On a work area too short
for the floor (at text scaling 1, one under about 600 px) the menu runs past the screen's foot, as any menu taller than
its screen does. It is live while the menu is open: it opens on the sessions the extension holds, laid out and drawn
before the menu's first frame, and those sampled as it opens follow within a few seconds; a list that grows or shrinks
takes its new height as it is drawn. A new text size with the menu open lays it out again at once; a new work area is
followed at the next open. The lit captions' line at the menu's top is part of everything else: a caption that lights
with the menu open, or a line that wraps onto a second row, takes its room from the tile at the next Sample, and the
tile takes it back when the caption goes out. Its "Waiting on you" cell fades in as it lights with the menu open, as
the mark does, and lights at once with the menu closed.
A row's click closes the menu, then takes you to the session. Its lengths
come from the extension's one measurer, made at `enable()`, which the cockpit's layer reads too. Where a layout is to be
drawn, the layer's decision reads it first, inside `enable()` or as the service's layout arrives, and the tile is built
from that read as the cockpit service first answers. With no layout to draw, the tile's build is the first read, usually
with the menu closed. The build also hands the tile the sessions and lays it out, frozen and with the menu closed, so it
draws nothing but builds the rows its list shows; before the first open the menu has no max-height, so they are the rows
the tile's cap lists. Each open lays it out again to the room the menu leaves then, and draws it. A text size changed
while the menu is closed is read for the layer before the next frame while a part of the cockpit is seen, or while the
cockpit is held back by its work area; while every part is covered, or no layout is to be drawn, it is only marked stale
([What it costs](#what-it-costs)). Either way the tile takes the new lengths at the next open, before it is laid out.
Should the measurer fail, one line in the shell's journal says so and the tile draws at its default lengths.

**Hover, clicks and ding.** The tiles and the plates' cells take the pointer only while no desktop-icons
window (ding's) shows on the cockpit monitor, since that window would take the clicks. With ding on the cockpit
is display-only: no tooltip and no click. Turning ding off is step 3 of turning the cockpit on (above); it costs
the desktop's icons and its right-click menu. The dropdown's captions and rows take the pointer whenever it is
open. The tooltips of the captions, the monitor's lanes, Heaviest's rows and "+N more", and the moment on the monitor's
plots, are built only while their part is hovered, so with nobody pointing at them a Sample builds none; a row of
Sessions or Connections keeps the lines made with it at each draw. A part revealed under a still pointer shows its
tooltip again (the moment waits for the pointer's next move), and one hidden by the overview hides it.

**Without the file,** the extension draws exactly what it draws with no cockpit: the card top right of the
primary monitor, and the dropdown with its system card and **Open Resources**. systemd skips the unit at each
enable, which ends the extension's asking until the next. Masking the unit
(`systemctl --user mask resource-pulse-cockpit.service`) turns the cockpit off the same way from the next login,
the file kept: the extension takes the mask as it takes a missing file, with no retry and no warning. The status
report does warn, though: with the file there it reports `cannot load (LoadState=masked)` with a ⚠ on every run, so
removing the file is the quiet way off.

**When the cockpit cannot be drawn,** because its layer cannot be built, rebuilt or placed, the card stays top
right, as without a cockpit, and the shell's journal holds one line saying so
([Checking that it runs](#checking-that-it-runs)). That layout is not tried again until the service sends
another, nor kept for the next enable.

## Every number, defined

| Number | Definition | Source |
|---|---|---|
| CPU busy % (total) | `1 − Δ(idle+iowait) / Δtotal` over the interval. `total` = user+nice+system+idle+iowait+irq+softirq+steal. guest/guest_nice are excluded because the kernel already counts them in user. 100% = every core. | `/proc/stat` `cpu` line |
| P / E busy % | The same formula over the per-CPU lines of each cluster. | `/proc/stat` `cpuN` lines, cluster map below |
| Cluster map | The hybrid PMU (`/sys/devices/cpu_core/cpus`, `/sys/devices/cpu_atom/cpus`). Fallback: group by distinct `cpu_capacity`. Fallback: one cluster, and the P/E row is hidden. | sysfs, read once when the service starts |
| Memory used | `MemTotal − MemAvailable`, shown as "16.4 of 30.3 GiB" in the top bar's hover label, and on the card as the figure "16.4 GiB" over "of 30.3". It already includes zram's RAM cost. | `/proc/meminfo` |
| Swap | "swap 1.6 · 0.4 in RAM", under the memory figure, in its GiB. The lead number is zram's swap alone: Σ `Used` of the `/dev/zram*` areas in `/proc/swaps`. In RAM = Σ zram `mem_used_total` of those same devices, the only `mm_stat` files read (a zram device that is not a swap area does not count, and `/sys/block` is never listed). **Swap on disk** = Σ `Used` of every other area. It is shown only when it is above 0, as a separate "+ X on disk" line that adds to the lead number, because paging to disk is a real "why slow" signal; the line is amber while the machine is **swapping**: swap on disk at least 1 MiB larger than five Samples (10 s) before, over six Samples in a row, each of which the extension reads, the card covered or not. With no zram swap in use the line is "swap X on disk"; with nothing in use, "swap none"; with `/proc/swaps` unreadable, "swap no data". zram's `orig_data_size` is not used: it under-counts zram's share of swap (same-filled pages, slot use), and a formula built on it reported disk swap that did not exist. | `/proc/swaps`, `/sys/block/zram*/mm_stat` |
| Waiting on | PSI `some avg10` for cpu, memory and **io**. It is a 10 s average by definition, so it lags on purpose. Each is a drawn meter of three cells (not glyphs, which fell back to another font): none filled < 10%, one 10–25%, two 25–50%, all three ≥ 50%. The top band matches oomd's 50% kill limit. With no data the cells give way to a dash, so it never reads as calm. Beside each meter its name and its avg10 as a whole percentage; from 25 % (two cells) the meter's cells and its percentage are amber: the resource is **waited on**. With the sampler's pressure history (`histories.pressureAvg10`, one avg10 per Sample for five minutes), each resource's strip shows those five minutes in 10 s cells, each the highest band of its five Samples. | `/proc/pressure/*` |
| App CPU | Each leaf cgroup's Δ`cpu.stat usage_usec` / (interval × ncpu), as a % of the whole machine, so it is comparable with the total. | cgroup v2 |
| App memory | Each leaf cgroup's memory **minus reclaimable page cache**: `memory.current − (active_file + inactive_file)`. This matches the MemAvailable semantics, so cache never counts as used. A leaf at or under 64 MiB (`APP_MEMORY_STAT_MIN_BYTES`) ranks by `memory.current` as it is: too small to top the ranking, so its `memory.stat` is not read. | cgroup v2 `memory.current`, `memory.stat` |
| "kernel" | A computed CPU-only entry: the root `/sys/fs/cgroup/cpu.stat` Δ minus the Σ of the scanned **parent slices'** Δ, clamped at 0. The parents are listed afresh every scan: every slice directly under `user@<uid>.service` (`app.slice`, `session.slice`, `background.slice`, and any a `systemd-run --user --slice=` job makes) and every top-level slice but `user.slice` (`system.slice`, `machine.slice`, and any other), so a VM, a rootless container or such a job is named, not counted here. That leaves kernel threads, irq, reclaim, zram compression, PID 1, the user managers and login-session scopes. It is ranked only when every parent has a delta and both listings succeeded: with none read, "root minus zero parents" would name the whole machine. It is **not a memory candidate** (by design): the memory half of "heaviest" names real apps only, and unattributed memory still counts in the MEM total. | root and parent cgroups |
| "short jobs" | A computed CPU-only entry: Σ over the scanned parents of max(0, the parent's Δ minus the Σ of its leaves' Δ). These are units that started and ended between two scans (timers, oneshots); a parent whose leaves exceed its Δ (read skew) adds 0. A leaf whose counter went backwards (a unit recreated at the same path) counts its current value; a leaf absent from the previous scan counts its full usage only when its parent was listed in that scan. | parent cgroups |
| Heaviest | **On each trace's label line**: the top entry by CPU (an app, "kernel" or "short jobs") beside "CPU", and the top real app by memory beside "Memory", for example `CPU Chromium 31%` and `Memory Firefox 2.1G`. A name ellipsizes to what the plot's width leaves it; the numbers are never cut. When the top CPU entry is below 1% of the machine the CPU line reads `idle`, with no number. The service also publishes the first 10 of each ranking (`cpuRanking`, `memoryRanking`, `APP_RANKING_LENGTH`) for the cockpit's apps card, which draws the first six of each. | the two rankings above |
| Names | The launcher prefix is matched before unescaping, so `app-gnome\x2dcalculator-1234.scope` is the app `gnome-calculator`. `org.gnome.SettingsDaemon.Power.service` is `gsd-power`; any other reverse-DNS unit drops its first two segments (`org.freedesktop.IBus.session.GNOME.service` is `IBus.session.GNOME`). A snap is named through `<snap>_<app>.desktop` when that exists, else by its snap name. | cgroup names |
| Session state | herdr's `agent_status` for the session's Claude agent: `working`, `blocked`, `idle` or `done`; anything else, or none, is `unknown`. A session is one herdr agent whose `agent` is `claude`. The source also counts the sessions in each state. | herdr's `session.snapshot`, over its socket |
| Session waiting | `isWaitingOnYou`: true when herdr's state is `blocked` (a dialog to answer), when the session's `need_since` sidebar token is a non-empty string (a question asked in prose, waiting for an answer since then; herdr calls the session idle or done), or when its session file's status is `waiting`. `waitedSeconds`: whole seconds since the wait began, counted to the time idle ages count to: since `need_since`, where its value is ten digits of seconds since the epoch, at most 120 s ahead (a wait of 0 s, never negative) and at most 7 days old, or since the session file's status began; the longer wait where both are known; null where neither is, and for a session not waiting, so that a reader takes its idle age, and its `*`. `waitingFor`: what the session file says it waits for, in Claude Code's words (`permission prompt`, `input needed`, `dialog open`, `sandbox request`), guarded and cut as `ask` is; only a row that has one carries the field. A `need_since` that does not read still counts the session as waiting. `ask`: the session's `ask` sidebar token, the first line of its question, with a leading `▸ ` taken off, through the name guard's free-text rule, then cut at 48 characters with `…`; null without one, with nothing after the marker, or while the pane carries no `need_since` (an ask left from an earlier question is not published). The source's `waitingCount` counts the sessions waiting. These tokens are the cards' interface, as `acct` is: nothing in this repository publishes them. From a service older than these fields each reads as null, and the cards read a session as waiting when it is blocked, by its idle age, as before. | herdr's snapshot; `~/.claude/sessions/<pid>.json` |
| Session name | The first that is set of: the herdr workspace's label, and the last segment of the session's cwd, through the name guard ([The cockpit service](#the-cockpit-service)); else `—`. | herdr's snapshot |
| Session idle | `idleSeconds`, in whole seconds. For a session at rest (its session file's status is `idle`, `shell` or `waiting`), the time since that status began. For one at work, the time since its last output: the age of its transcript, which Claude Code appends to while it works, or the time since it became busy where that is shorter. For a session without a file, the age of its transcript whatever its state, which is too short where something else has written to the transcript since; with no transcript found it is the age of the session's Claude process instead, and `idleFromProcessAge` is true: that is an upper bound. Null when none is known. The transcript is stat'ed at `~/.claude/projects/<project>/<session id>.jsonl`, where `<project>` is the cwd with every `/` and `.` turned into `-`, else where it was last found, else looked for in every `~/.claude/projects/*` and `~/.clauth/profiles/*/runtime-*/projects/*` (each directory listed at most once per sample). It is never opened. | `~/.claude/sessions/<pid>.json`; the transcript's mtime; `/proc/<pid>/stat` field 22 and `/proc/stat` `btime` |
| Session memory | `memoryBytes`: VmRSS + VmSwap of the session's Claude process: the one its session file names, else the pane's, picked from herdr's `pane.process_info` (its `argv[0]`'s file name is `claude`, or its `argv[0]` holds `/claude/versions/`, or its name is `claude`). Null when that process is gone. The service publishes the rows by it, largest first (unknown last, ties by name), and the source's total is the sum of the known ones; the cards draw them by urgency ([Drawing the cockpit](#drawing-the-cockpit)). | `/proc/<pid>/status` |
| Session account | `account`: the session's `acct` sidebar token, through the name guard. Null without one. Nothing in this repository publishes the token: whatever reports a session's status to herdr may. | herdr's snapshot |
| Session context | `contextPercent`: the percent in whichever of the `ctx_ok`, `ctx_warn` and `ctx_crit` sidebar tokens the session has (`▅ 62%` gives 62). Null without one. | herdr's snapshot |
| Session state history | `stateHistory`: the session's state over the last hour, one letter a minute (`w` working, `b` blocked or otherwise waiting on you, `i` idle, `d` done, `u` unknown), the oldest first and the current minute last, 60 letters at most. A cell is the state at the minute's last sample, by the wall clock; a minute with no sample repeats the cell before it, so on battery, or after a suspend, cells repeat. A history belongs to a pane and a Claude session id: a Claude restarted in its pane starts a new one under the same row `id`, and a session gone from herdr's snapshot is forgotten. While herdr is not running nothing is recorded and nothing forgotten. A wall clock set back overwrites the last cell and adds none, so a clock that was ahead at a session's first sample and is then corrected holds that history at one cell until real time reaches it. The service keeps the histories in memory only, so after it starts every history is shorter than 60 letters: the minutes before the first letter have no cell yet. A reader takes a letter it does not know as `u`, and a missing field (a service older than it) as null, which is not the empty string. | herdr's snapshot, at each sample |
| VPN up | True when a route on a tunnel interface (`tun*`, `tap*`, `wg*`) goes via a gateway or is a default route. The interface named is the first tunnel interface in the table, up or not. | `/proc/net/route` |
| Uplink | `kind`: `wired` when NetworkManager's primary connection is `802-3-ethernet`, `wifi` when it is `802-11-wireless`, `none` otherwise. `connectivity`: NetworkManager's own verdict, `full`, `limited`, `portal` or `none`, and `unknown` for anything else. Beside them, whether Wi-Fi is enabled. With no NetworkManager on the system bus, all three are null. | NetworkManager's `PrimaryConnectionType`, `Connectivity`, `WirelessEnabled` |
| SSH masters | The number of entries in `~/.ssh/sockets`, a common `ControlPath` directory for SSH's connection sharing, listed and never opened: 0 when the directory is missing, null when it cannot be listed. | the directory's names |
| Mounts | Network shares (a filesystem type of `cifs`, `smb3`, `nfs`, `nfs4`, `fuse.sshfs`, `fuse.rclone`, `davfs` or `afp`), the local disks (`kind` `local`: the root filesystem, and `/home` unless it is beside a `/` row on the same device, as a btrfs subvolume or a bind mount of a directory of `/` is; neither while mounted read-only, as an image-based system's root is, since nothing on it can fill, nor an automount point, type `autofs`) and removable disks (mounted under `/media/`, `/run/media/` or `/mnt/`); a network type wins, so a share mounted at `/home` is a share. A mount point the mount table lists twice, as an automount point and the filesystem mounted on it, is judged by its last entry, the mount seen there, and gives at most one row. The local disks first, then the rest sorted by mount point. An extension older than the `local` kind drops those rows and lists the rest in the same order. The label is GIO's guess at the mount's name, else the mount point's last segment, through the name guard. Free and total are the filesystem's own. The total is published exact, and on a filesystem of 10 GiB or more the free space to the tenth of a GiB the card draws, 0 included, so free space moving within a tenth sends no `Changed`; a smaller filesystem's free space is exact, so its bar stays true. They come from a query given up after 2 s, as on a hung share: that row's sizes are then null, and the row stays. One query per mount point runs at a time. A local disk is queried the same way, so not even a stalled one can hold the sample longer than that. Where a size is null, `noSizesReason` says why: `query-failed` (the query failed), `no-answer` (no answer within those 2 s, or the mount point's last query still runs), `not-reported` (the filesystem gives no size: it answered without one, or does not support the query) or `not-permitted` (the query is refused with permission denied, as where a directory above the mount point is closed to this user, like another user's `/run/media/<user>/<disk>`). It is null where both sizes are known. With it a client can tell a share that is down or hung (`query-failed`, `no-answer`) from a filesystem with no size to report. The other two are no fault, but they do not mean healthy, only not known to be down: GIO reports no size for a FUSE filesystem with no free blocks, so a completely full FUSE disk reads `not-reported`, and a share may read `not-permitted` once this user's credentials for it lapse. A row of type `autofs`, an automount point with nothing mounted on it, is no fault whatever its reason: while its server is out of reach, its query reads `no-answer` or `query-failed` at every sample. From a service older than the field it reads as null, not said, which is no fault. The cards do not draw it. | the mount table (`GioUnix`), `filesystem::free` and `filesystem::size` |

The rows from Session state on are the cockpit service's, in `GetState`; the cockpit's Sessions and
Connections tiles draw them ([Drawing the cockpit](#drawing-the-cockpit)).

## Enabling it

The extension is a link in `~/.local/share/gnome-shell/extensions/`, and its two units are links in your systemd
user unit directory ([Adopting it, step by step](#adopting-it-step-by-step)); linking them does nothing by itself.
GNOME on Wayland discovers a new extension only at login, so log out and back in once after linking it, then:

```bash
gnome-extensions enable resource-pulse@zvibaratz.github.io
```

The extension loads at once and starts its services itself. GNOME 50 loads it only while:

- its uuid is in `enabled-extensions` (`org.gnome.shell`) and not in `disabled-extensions`, which wins over
  `enabled-extensions`;
- `disable-user-extensions` is false: when it is true, nothing user-installed loads;
- `allow-extension-installation` is true: when it is false, GNOME 50 skips the user extension directory, where
  the extension is linked.

The status report names whichever of these keeps it from loading ([Checking that it runs](#checking-that-it-runs)).

To turn it off, `gnome-extensions disable resource-pulse@zvibaratz.github.io`. The service runs on until logout;
`systemctl --user stop resource-pulse.service` ends it at once.

## Checking that it runs

`scripts/resource-pulse-status.sh` prints, for example:

```
Resource Pulse: linked=yes enabled=yes state=ACTIVE
  service: active, protocol 1, last sample 1 s ago
  checks: no checks-gate on this machine
  cockpit: skipped (no ~/.config/resource-pulse/cockpit.json)
```

It only reads, and runs nothing that builds, starts or changes anything. It takes no argument (any argument is a
usage error, exit 2), and exits 0 after its report, whatever the report says. It runs from any directory, and asks
the build script and the module-closure helper of its own checkout, the one it lives in (a link to the script is
followed first); `RESOURCE_PULSE_ROOT` names another checkout.

- `enabled=` reads `enabled-extensions` itself, and says `yes (starts at next login)` while the shell
  does not know the extension yet (enabled after linking, before the next login).
- `state=` is the shell's own verdict (`ACTIVE`, `ERROR`, `OUT OF DATE`), so a failure after a GNOME
  update is visible. When `enabled-extensions` asks for it but it is not `ACTIVE`, the next line names
  what keeps it from loading: it is also in `disabled-extensions`, which wins in GNOME 50, or one of
  the two settings in [Enabling it](#enabling-it).
- `service:` is the unit's state, from its `LoadState`, `ActiveState` and `SubState`: for an active
  service, also the protocol and the age of its last sample, asked with `GetState` through `gdbus`.
  Every call to `systemctl` and `gdbus` is bounded at 3 s ("no answer", or "unknown", otherwise), and
  every call to `scripts/resource-pulse-sampler-build.sh` at 5 s, killed 2 s later if it ignores its
  TERM: `--check` gives the installed program 2 s to answer (`--program-timeout-seconds 2`), so one
  that does not is named, and has 3 s besides for hashing the checkout.
  `RESOURCE_PULSE_STATUS_CALL_LIMIT_SECONDS`, a whole number of seconds from 1, replaces both bounds,
  and puts `gdbus`'s own reply timeout a second inside them (never below 1 s). It leaves the program's
  2 s unchanged, so at 2 or less the build-script call runs out first, and is named instead of the
  program. Set to anything else (`0` or empty too), it is a ⚠ naming the value, and the default
  bounds hold. A call that runs out of its bound says which bound.
- `checks:`, while the sampler answered `GetState`, is the checks queue it serves, from `GetChecks`; its forms are in
  [The checks queue the sampler serves](#the-checks-queue-the-sampler-serves).
- `cockpit:` is the cockpit service's line; its forms are in [The cockpit service](#the-cockpit-service). While the
  cockpit service is active and answered `GetState`, and the sampler answered `GetState`, the sampler is also asked
  `GetSessions`, bounded as `GetState` is, and the sessions are judged from it alone while it serves them
  ([The sessions the sampler serves](#the-sessions-the-sampler-serves)).
- A ⚠ line follows, with its own remedy, for each of:
  - the service **failed**, or is **restarting after an unplanned end** (`auto-restart`): its journal;
  - while the extension is enabled (and not also disabled), from the first login after linking on:
    the unit is **not installed** (never linked: the line names
    `systemctl --user link --force <checkout>/systemd/resource-pulse.service`, whose `--force` replaces a stale
    link left by a checkout that moved); it **cannot load** (`systemctl --user status`); it is **not running**
    (`systemctl --user start`), except while the desktop runs an older copy of the extension, which need not
    start it; or it is still **starting**;
  - it does **not answer**, or it has **not sampled for more than 6 s**, compared to the
    microsecond as the extension does (it shows no data then);
  - while the cockpit service is active, it **runs a sampler from before it served the sessions** (it refuses
    `GetSessions`, and the extension draws no sessions until it is rebuilt and restarted: build and `try-restart`), or
    it answered `GetState` but **not `GetSessions`** (no reply within 3 s, or an error, so the sessions cannot be
    judged: its journal);
  - it **runs an older program** than the one installed: the installed sampler program
    (`~/.local/lib/resource-pulse/resource-pulse-sampler`, followed through a link) changed after the
    unit started, as when the refresh step's restart failed (`systemctl --user try-restart
    resource-pulse.service`). It is compared as the refresh step compares it, against the start read
    to the microsecond, so a program the build wrote in the same second before its restart is not
    older. It is a **cannot tell**, never silence, when that start cannot be read (or the `find` first
    on `PATH` cannot read it, as bfs cannot: the line names that `find`), when where the
    program is installed is not known (`scripts/resource-pulse-sampler-build.sh --installed-path`
    fails, does not end within 5 s, or does not print one absolute path), or when the program is
    behind a directory that cannot be searched (never "not there"). One cause gives one ⚠: after a
    `--check` that cannot tell, this adds no cannot-tell of its own;
  - the **installed program is not this checkout's**, in whatever state the unit is in (a missing
    program is why it is `failed`), while the extension is linked: the line is
    `scripts/resource-pulse-sampler-build.sh --check`'s own (`missing: … is not installed; build and install it
    (it needs cargo)`, or `is not this checkout's: …`), then
    ` — run bash <checkout>/scripts/resource-pulse-sampler-build.sh`; a `--check` that cannot tell, does not end
    within 5 s or cannot be run is a **cannot tell whether the installed sampler program is this checkout's**,
    never silence;
  - **the desktop runs an older copy**: a module the shell runs (`extension.js` or one it imports)
    changed after this login, and takes effect at the next. A module only the cockpit imports does not
    count, and neither does a stylesheet change, since GNOME re-reads the stylesheet at every enable;
  - it **cannot tell** the older-copy question, because what `extension.js` imports could not be
    worked out (the line names the helper to run, which says why). The sampler is a program, not
    modules, so nothing of it is on an import closure; the cockpit's and the shell's are.

The service logs to its unit's journal, `journalctl --user -u resource-pulse.service`; the extension
logs under `resource-pulse:` in the shell's, `journalctl --user -b -g resource-pulse`. Each distinct
message appears at most once per 10 minutes. The cockpit service logs to its own unit's journal,
`journalctl --user -u resource-pulse-cockpit.service`, every line prefixed `cockpit:`. Among the cockpit's lines in the
shell's journal:

- `resource-pulse: could not draw the cockpit layer, so the card is drawn top right: <error>`: the cockpit's
  layer could not be built, rebuilt or placed from the service's layout
  ([Drawing the cockpit](#drawing-the-cockpit)).
- `resource-pulse: the cockpit needs a work area at least 1280x662, or 648x982 with its groups stacked, for this
  layout (it is <width>x<height>), so the card is drawn top right`: no arrangement of the layout fits the cockpit
  monitor's work area. It is written once as that begins. Where the layout names its monitor and there is more
  than one, it waits until Mutter has said which monitor is which (an answer that fails counts); otherwise it
  waits for nothing.
  Each size is the least work area one arrangement is drawn in, at the text size in use (those above are the
  template's at the default one); a layout drawn in one arrangement only names one size. Its two rarer wordings:
  `the cockpit's layout names no card this release draws, so the card is drawn top right`, and `the cockpit cannot
  be drawn for this layout at these text sizes (the work area is <width>x<height>), so the card is drawn top
  right`, which only lengths that could not be measured sensibly give
  ([Drawing the cockpit](#drawing-the-cockpit)).
- `resource-pulse: could not measure the cockpit's text, so the cockpit is placed at the default lengths: <error>`:
  a read of the text's lengths failed as the cockpit was placed. With `so the cockpit and the dropdown draw at the
  default lengths`, the measurer could not be made at all.
- `resource-pulse: could not read the cockpit layout (<error>), so the card is drawn top right`: the service
  could not read `cockpit.json`, as the status report says it. Among the errors: `missing` with no file or one
  that cannot be read, `config: malformed JSON` for text that is not JSON (a half-typed save included),
  `config: expected a JSON object` for JSON that is not an object, or the first field it found wrong, such as
  `groups[1].caption: expected a non-empty string`; the cockpit goes. The service watches the file, so once it
  reads again the cockpit comes back as soon as the service has read it, with no dropdown, unlock or restart.
- `resource-pulse: cockpit: focus: <reason>`: a session row's click brought no window forward. The reason is
  one of `FocusSession`'s five error codes ([The sessions the sampler serves](#the-sessions-the-sampler-serves);
  `internal` also when
  the call itself failed or got no answer in 2 s), `not focused`, or `no window for pids [<pids>]` when herdr
  focused the pane and no window's process is among them. Each reason is logged at most once per 10
  minutes, and a new one at once.

## Trying changes in a nested shell

Never restart the live shell to test a change, and never use the plain
`dbus-run-session gnome-shell --devkit --wayland` recipe: even with its own config, data and cache it
writes the live session's crash-guard file, takes a logind inhibitor and sets the live session's
locked hint, registers with GDM and GeoClue, and posts your extension list to extensions.gnome.org.
Use `scripts/resource-pulse-nested.sh`, which starts a headless nested shell that can reach none of
that, with a copy of the checkout's extension enabled and its sampler and cockpit services on the same
private bus:

```bash
scripts/resource-pulse-nested.sh start        # prints the nested shell's private bus address
scripts/resource-pulse-nested.sh start --gc-log --replay   # or: collections logged to log/shell.log, fixed input
scripts/resource-pulse-nested.sh start --replay --monitor-size 1536x960   # or: a monitor of another size
scripts/resource-pulse-nested.sh start --replay --monitor-size 3840x2160 --monitor-scale 2   # or: a scaled one
scripts/resource-pulse-nested.sh start --gc-log --replay --no-cockpit   # or: no cockpit service, the card alone
scripts/resource-pulse-nested.sh start --replay --checks fixture   # or: the checks queue's tile, from a fixture
scripts/resource-pulse-nested.sh eval 'Main.extensionManager.lookup("resource-pulse@zvibaratz.github.io").state'
scripts/resource-pulse-nested.sh screenshot card.png 2600 40 470 200   # x y width height, optional
scripts/resource-pulse-nested.sh scenario idle   # with --replay: idle, light, busy or strained (busy until asked)
scripts/resource-pulse-nested.sh checks held   # with --checks fixture: another state of the checks queue
RESOURCE_PULSE_NESTED_LIFETIME_SECONDS=3600 scripts/resource-pulse-nested.sh start --gc-log --replay   # for check cockpit
nohup scripts/resource-pulse-nested.sh check cockpit >check.txt 2>&1   # with --gc-log --replay and no window yet
scripts/resource-pulse-nested.sh check cockpit --no-budgets            # the same without its measured last step
scripts/resource-pulse-nested.sh window herdr-probe   # a small window, the cockpit's one window candidate
scripts/resource-pulse-nested.sh pointer 1200 400 click   # the nested pointer to x y (stage pixels), and a click
scripts/resource-pulse-nested.sh stop         # logs and screenshots stay in the run directory
```

Everything it creates is in one 0700 run directory under `$XDG_RUNTIME_DIR` (the path is
printed; `RESOURCE_PULSE_NESTED_BASE` picks another base, which must be yours with no group or
other access): a private runtime dir, HOME and XDG dirs, a private session bus that can activate
only dconf and a fake empty system bus with a fake GDM, both on path sockets inside the run
directory (never abstract sockets, which any local process could reach), an `env -i` allowlist (no
tokens, no live display or bus), nested settings that never lock, blank, use the network or check
for extension updates, the extension-update apps masked, and an app of the run's own, the probe windows', which
starts nothing. Without `--replay`, `start` first builds the
sampler program, the unit's own, with `cargo build --release --locked` into this checkout's build directory
(`scripts/resource-pulse-cargo-target-dir.sh`; `CARGO_BUILD_JOBS` caps it, 4 when unset), before any bus or
shell starts, and copies it into the run as `bin/resource-pulse-sampler`, so a rebuild while the run lives
swaps nothing; the build's output is `log/sampler-build.log`, and a build that fails refuses the run naming it,
with nothing started. The first build takes minutes, a later one seconds. With `--replay` nothing is built and
cargo is not needed. The run's own copies of the sampler program (or the replay service) and then the cockpit
service start on the private session bus before the shell, with the same allowlist, and the run refuses to go
on when either does not own its name within 15 s (their logs are `log/service.log` and `log/cockpit.log`, their
pids `service=` and `cockpit=` in `state/run.values`).
The cockpit runs in fixture mode ([The cockpit service](#the-cockpit-service)): it serves the run's
`state/cockpit-fixture.json`, written at the start from `gnome-shell/tests/fixtures/cockpit/nested-state.json`
with every source stamped then and none going stale within the run, and answers every `FocusSession` with
the fixture's reply, which names no window until `window` names one; it asks no herdr. The sampler program is
started with `--sessions-fixture state/cockpit-fixture.json` (the run's own path), so it serves the same sessions
and reply ([The sessions the sampler serves](#the-sessions-the-sampler-serves)): the extension draws the sampler's
sessions over the cockpit service's, and the run's config home has no herdr for the sampler to ask. The fixture is
written while the run is laid out, before either service starts, and a run without it refuses before the sampler
starts. With `--no-cockpit` the sampler gets no argument, and with `--replay` the replay service serves no sessions,
so the cockpit service's are drawn. `check cockpit` waits 4 s after each rewrite of the fixture, since the sampler
sees a rewrite only at its next 2 s tick. The fixture's layout
is the template's groups with no monitor named, so the cockpit is drawn on the nested shell's one monitor. Its
lists are full, so every tile is measured at its most: 42 sessions in every state, five of them waiting on you, four
blocked, each with another `waitingFor`, and one idle that waits by `need_since` alone, with an `ask` (at the default
size the Sessions tile lists them all, in two columns), named as a busy desk's are, the longest 32 characters and 15
sharing a name with another (at the default size a waiting row draws the longest whole, and a row whose name stands
beside a context tag cuts a long one), each with an hour's state history ending in its own state, or in `b` for a
session waiting on you (four of them younger than the hour), and nine mounts, the two local disks first and one a share
whose sizes did not answer, which its `noSizesReason` says (at the default size Connections is one line: that share
first, by its amber icon, then the two local disks with their free space, and `+6 more`). The replay ranks ten
apps by CPU and ten by memory, as the sampler publishes; Heaviest lists all ten of each. Their group keys have the
sampler's shape, and two name apps every nested run has, so their rows can go to a window: `Probe`, the app of the
windows `window` and `check cockpit` open (`probe-window.js` takes as its app id the replay's `PROBE_WINDOW_APP_ID`,
whose desktop file the run carries, shown to the shell but not in its app grid), in the first three rows of both
rankings; and `Calculator`, `org.gnome.Calculator`, whose window `perf` opens. The others name no app of the nested
session, so their rows go to Resources, unless the shell finds a window among their group's processes: the harness
starts its windows in the cgroup of whatever launched it, so under a terminal multiplexer's service, `herdr agents`
for one, that row may go to a probe window.
It sends the three pressure histories as the sampler does. Its `strained` scenario plays busy's CPU
walk under a 150 s cycle: 20 s calm, then cpu and io pressure past 25 % for 30 s and past 50 % for 30 s, 20 s past
25 % again and 50 s calm, while swap on disk grows by 1 MiB a tick through the first minute of strain and then
stops. In idle, light and busy the pressure stays under 25 % and no swap is on disk.
The extension's `StartUnit` finds no systemd there; that is expected, since it follows both services on the
bus whatever `StartUnit` answers. A run started with `--no-cockpit` starts a stand-in for systemd in the
cockpit service's place, which answers as a default install with no `cockpit.json` does: the cockpit's start
skipped on its condition, so the client stops asking, where with no systemd it would retry every few minutes.
Unsafe mode (which `eval` and `screenshot` need) comes from a throwaway helper extension that exists only in
that directory and refuses to act anywhere else, and every request (`eval`, `screenshot` and the rest) refuses
a run whose supervisor and recorded gnome-shell are not both running in its own session. A run lives at most
20 minutes (`setsid timeout`; `RESOURCE_PULSE_NESTED_LIFETIME_SECONDS` sets another limit); when that time is up,
the run's supervisor ends the windows `window` opened and every process left in its session, and a second TERM
from `timeout` cannot cut that short. `stop` ends the shell, both services (or the sampler and systemd's
stand-in) and the windows `window` opened, and signals only
processes in the run's own session, only while that session is still led by the run's own `timeout`: a run
that already ended is just cleaned up, since its session id may since belong to something else. Any isolation
step that fails stops the run with exit 2, and a shell whose unsafe-mode helper did not load is reported
within 15 s. `start` returns once the shell answers with unsafe mode on and its own startup complete: until
then its startup animation scales the stage and the extension has not placed the cockpit for good, so a request
made at once would read a cockpit in passing. A shell drawn by the CPU has no startup animation to wait for, so
there `start` can return while the extension still loads: wait until the `eval` above prints 1. It needs
gnome-shell, and a GPU for anything that is measured or animated; what needs neither runs in a container, on a
desktop in use and in CI alike ([Functional checks in a container](#functional-checks-in-a-container)), and the
harness's hermetic rows are in the suite below.

**The monitor's size and scale.** The nested monitor is 3072 × 1920 unless `start --monitor-size
<width>x<height>` asks for another, in whole pixels, from 640x480 to 7680x4320; anything else is a usage error,
with nothing started. It is at scale 1 unless `start --monitor-scale <scale>` asks for another, a decimal from 1
to 4. Each is recorded in the run's `state/run.values` (`monitor-size=`, `monitor-scale=`), because the stage
that starts the shell runs under `env -i` and reads its options from there, and a recorded value that is not one
refuses the run before either service starts.
- **The scale** is set by a monitor config, `monitors.xml`, that the stage writes to the run's own config home
  before the shell starts, naming Mutter's virtual monitor at the run's size and scale. A run at scale 1 has none.
- **Mutter takes only the scales the monitor's mode lists.** At 3072x1920 those are 1, 1.3333334, 1.5, 2,
  2.6666667 and 3; a fractional one is named as Mutter lists it. Mutter leaves a scale it does not take at 1, with
  a warning in the shell's log and no failure, so once the shell answers `start` reads the monitor's scale, and a
  run not at the one asked for is stopped with exit 2, naming the scales its mode takes.
- **The stage is the monitor's size over its scale,** in logical pixels: at scale 2 on 3840 × 2160 it is
  1920 × 1080, drawn at twice the resolution. Every point and area the harness takes or gives (`pointer`,
  `screenshot`'s area, `check cockpit`'s points) is on the stage.
- Before its screenshot `check cockpit` rests the pointer 4 px in from the stage's left edge at half its height,
  inside the margin the cockpit keeps at any size. `perf`'s header names the run's size and scale: the figures under
  [What it costs](#what-it-costs) are for the default size at scale 1 unless they name another.
- `perf` and `check cockpit` judge the cockpit, so they need a stage whose work area holds the fixture's layout (the
  template's: at the default text size, at least 1280 × 662 with its groups side by side or 648 × 982 stacked,
  [Drawing the cockpit](#drawing-the-cockpit)); on a smaller one the cockpit is held back, `perf` stops with exit 2
  and `check cockpit` finds no layer.

**The checks queue's tile.** The fixture's layout names no `checks` tile, so a run draws none unless
`start --checks <fixture|gate>` asks for it, once, and only with the cockpit (`--no-cockpit` with it is a usage
error). Either mode lays the tile out right after `sessions` in the agents group, in the served fixture and in the
copy kept as written, and records `checks=<mode>` in `state/run.values`; a run without it is laid out, and its
sampler started, exactly as before.
- **`--checks fixture`** serves the queue from the run's `state/checks-fixture.json`, written at the start from the
  `running` state of `gnome-shell/tests/fixtures/checks/nested-states.json`, its times stamped then. Without
  `--replay` the sampler is started with `--checks-fixture` naming that file too
  ([The checks queue the sampler serves](#the-checks-queue-the-sampler-serves)); with `--replay` the replay service
  serves `Checks1` from it, under the sampler's rules: it reads the file only while a watch is held, or once for a
  `GetChecks` with none, looks at the file's time once a tick, right after its `Sample`, reads it again only when that
  time changed, and sends one `ChecksChanged` when the checks differ by the rule of `lib/checksHour.js`. It takes the
  payloads from the run's copy of the extension, with no timer of its own. Without `--checks fixture` it serves no
  `Checks1`.
- **`checks <state>`** rewrites that file in one rename from another state of the states file, its times stamped
  now, and prints what it wrote; the service takes it at its next tick. The states: `running` (one check running, 18
  waiting, five listed), `running-long-label` (a 64-character label), `two-running`, `between` (nothing running, the
  latest ended 20 s ago, checks waiting), `held` (held for 3 minutes, "waiting for memory"), `held-long` (6 minutes),
  `idle` (nothing running or waiting, the latest ended 7 minutes ago), `no-gate` (no checks-gate) and `unreadable`
  (the queue could not be read). Any other word is a usage error, and a run not started with `--checks fixture`, not
  live, or whose service is not running is refused (exit 2), with nothing written.
- **`--checks gate`** gives the sampler no checks fixture: it reads checks-gate's own folders, as it would on the
  desktop, from the run's environment, which are the run's own: `run/checks` under its runtime dir and
  `home/.local/state/checks` under its HOME. `start` makes both empty and 0700, records them (`checks-runtime-dir=`,
  `checks-state-dir=`) and names them on stderr, for tickets to be copied in; checks-gate's files are read only
  from these folders. The sampler still follows each ticket's pid through `/proc`, as it reads `/proc` in every run
  with the real service, so a ticket copied from a live gate leads it to that live process. The replay service reads
  no gate, so `--checks gate` with `--replay` is a usage error.
- `perf` and `check cockpit` judge the cards the run's fixture lays out among those the extension draws: `perf` reads
  them as each pass starts, so a tile dropped from the fixture between two passes is not judged in the second, and
  `check cockpit` when it starts. Every step of `check cockpit` puts back `state/cockpit-fixture.start.json`, so the
  served layout must equal that copy's, or the check refuses the run: to judge another layout, one without the checks
  tile say, edit both `state/cockpit-fixture.json` and `state/cockpit-fixture.start.json` before the check starts.
  The checks tile is judged as every tile is, drawn through its own texture.
- Both need a checks state whose gate is installed, any state but `no-gate`. With `no-gate` the extension lays the
  cockpit out without the checks tile while the fixture still names it, so `perf` stops at its first enabled state as
  not set up (its refusal names the `no-gate` state) and `check cockpit` would look for a tile that is not drawn. To
  judge without the tile, drop it from the fixture instead (from both copies for `check cockpit`).

**Driving the cockpit.** Three requests act on the drawn cockpit, each only in a live run:

- `window <title>` opens a small Gtk 4 window titled with a plain name, a client of the nested shell only,
  names its pid as the fixture's one window candidate, and prints the pid once the shell shows it. `stop`
  closes it.
- `pointer <x> <y> [click]` moves the nested shell's own virtual pointer to a point in stage pixels and,
  when asked, clicks the primary button there. A pointer that never arrives is exit 2.
- `window`, `pointer` and `check cockpit` ask the nested shell through its Eval, each request sending its in-shell
  file's code without the file's whole-line comments: busctl carries the code as one argument, which Linux caps at
  131071 bytes, and the check's files are mostly their own documentation. `check cockpit`'s requests are in two
  files, `cockpit-check.js` and `cockpit-layout-check.js` (the layer, the composition, the dropdown, text scaling
  and the lock path), and a request sends only the file that holds it, after `cockpit-check-tools.js`, which both
  use; a table row holds each pair to at least 16 KiB of room. Code longer than that is refused with a line giving
  its size, and nothing is asked. A line is stripped by its first characters alone, so no in-shell file may
  hold a string over several lines (a template literal, or a string continued with a backslash); a table row holds
  each to that.
- `check cockpit` judges the cockpit, in a run started with `--gc-log --replay` whose session has no window yet, one
  line a step: `ok`, `bad` or `could not judge`, never `ok` for a step it could not judge. The steps: the extension
  active and its log free of errors; the layer (one, on the monitor DisplayConfig names, the desktop card drawn nowhere
  and frozen) and the composition (the one the extension keeps is the one its own module gives for the work area, which
  the check reads from the shell, and for what the extension holds beside it: the layout, which must be the cockpit
  client's, the lengths its measurer last read, which must not be stale, and the held count of the Sessions tile's
  columns; every tile and caption plate stands at its rectangle of it, inside the work area and over no other, each tile
  in the form the composition gives it, one plate for each group that draws a card, its caption shown; once the sessions
  are known a count is held, and it is the tile's; each of the two steps is asked again for up to 5 s while bad, since
  DisplayConfig's answer, which places the layer again, may come just after `start` returns); Heaviest's rows against
  the rankings the replay sends, as many of each as the composition gives; that composition kept, the same object, the
  layer still placed by it and no count of the Sessions tile's columns decided, across a session renamed in the fixture
  and three Samples (a Sample asks for no composition by itself; the rename is a `Changed`, and every event of the
  cockpit client asks for the cockpit's placement, here with no input of one changed); hover (the layer taking the
  pointer on its rows, its plates' caption cells, the monitor tile's lanes and any "+N more" line shown, and a session
  row's tooltip in the extension's own words for its session); the tooltips of a plate's "Waiting on you" and CPU wait,
  the monitor tile's CPU lane (on its present in the now column) and a "+N more" line, each in the extension's own words
  for what the clients hold (`lib/cockpitTooltipLines.js`), above its part, and with no change to the part's look (its
  theme node paints as before the hover), but for a "+N more" line, which opens a menu and so must light; no "+N more"
  line is right only while the Sessions tile lists every session;
  the clicks, with two windows of its own (from another window's focus, from every window minimized, a reply naming no
  window, one not focused, two quick clicks, and a plate's "Waiting on you", one `FocusSession` for the session waiting
  longest), then Heaviest's row of the probe windows' app, which with every window minimized the pointer rests on until
  it takes a click (without a system monitor installed it takes one only once the hover has found the app's window),
  and whose click must bring the probe, that app's window used last, forward, not open Resources; cover and reveal,
  and between them one session more blocked in the fixture, which the top bar's disc must
  count with every tile still frozen and no watch held (frozen is each part's own word, and a plate is judged by its own
  cover, as a tile is); its two windows tiled side by side with their seam across a tile, which together freeze every
  tile, then that seam opened by one pixel, which shows the tiles and plates that column crosses and no other, and
  closed again; the two windows over every tile with the band of plates above them open, which leaves every plate seen
  and live and the watch held, then one window raised over its plate, which freezes that plate alone, then both, where
  five `changed` signals of the theme read nothing, and a smaller text size, set while every part is covered, reads
  nothing either and lays the cockpit out once from the last read, as the smaller top bar moves the work area; then the
  first lowered again, which reads the text sizes once, finds the cockpit composed at the new size and decides the count
  of the Sessions tile's columns once more, as laid out anew, before the size is put back (the windows leave a few
  pixels' room, so the placement at the return leaves the same parts covered and open); a source made stale and put back
  (the tile's line standing in place of its data, then the data again); the layout taken away (an unreadable
  `cockpit.json`, so the card goes back top right, drawn again and not frozen) and given back (every tile and plate at
  its rectangle again, heard with nothing of the cockpit seen and no dropdown opened); the layout edited, its first
  caption a letter shorter, and put back (each time the layer it finds is rebuilt and not replaced: the same layer, its
  layout the cockpit client's, its plate reading the caption, every tile and plate at its rectangle of the composition
  kept for that layout); the dropdown (its Sessions tile judged in the request that opens the menu, before any frame:
  each group of the fixture's sessions, in urgency order, as its heading with its count, its first sessions by urgency,
  and "+N more" where it lists some and not all; then, once allocated, the tile unfrozen, as wide as the system card, as
  high as `lib/dropdownSessionsLayout.js` gives for the sessions its headings count and the menu's max-height less the
  rest of the menu, the menu's content not squeezed under its max-height and the menu inside the work area, no strip,
  drawn through its own texture, no label cut but a session's name, no label of its header (which none cuts) squeezed or
  past its edge, and its title's word and memory shown just where the extension's own header rule shows them; a header
  too wide to show whole, from a session it does not list made to hold an absurd memory, leaving a part out and the rest
  whole; a list shorter than the room (the fixture cut to one session of each of three groups) giving a tile as tall as
  the list, under the room; a text size changed while the menu is closed reaching nothing until the next open, whose
  first frame draws the tile at its new height (the menu given a short screen's room first by a spacer of the check's
  own, as the tile stands at its cap at either size on a tall monitor), while the cockpit's composition, judged again at
  the new size, is the one for it (drawn, or held back with no layer where the work area no longer holds it, the desktop
  card then back top right and not frozen) and is drawn again once the size is put back; in that room, with the menu
  open, the captions' line narrowed to the one row the fixture's own captions take (a padding of the check's own), so
  that Offline, lit beside them (the fixture's network made offline), takes a second row: the tile judged after the next
  Sample, the line's rows and the tile's height both changed from before (a line that kept its rows, or a tile left the
  same room, cannot be judged), and again once the fixture is put back and Offline has gone out; closed, the tile
  frozen, handed nothing, and its tooltip gone; a row's click closing the menu and focusing the probe; and its "Waiting
  on you", its tooltip in the extension's own words above the menu, and its click closing the menu and making one
  `FocusSession`, for the session waiting longest); "Waiting on you" put out and lit again with the cockpit seen
  (`waiting-fades-in`: the check's windows minimized, the run's fixture rewritten with no session waiting until nothing
  waiting is drawn, then put back): the plate's cell, each waiting row's amber edge and age, and the top bar's disc
  faded in, and the dropdown's cell, its menu closed, lit at once; the lock path (disable, leaving no actor of the
  extension's on the stage, no tile's, no plate's and no hidden parent of the lengths measurer's among them, no measurer
  held, the one it held destroyed and its anchor gone from the shell's uiGroup; then enable, with a new anchor, the
  cockpit back at once from the kept layout, every tile and plate where it stood and the same count of the Sessions
  tile's columns held (a count, where the sessions were known before the disable), the layer and the composition then
  judged again as at the start, and the new dropdown's Sessions tile judged again as at the first open, and the top
  bar's disc lit at once with the fixture's count, neither it nor the ring faded in, and "Waiting on you" lit at once on
  its plate and in the Sessions tile); a screenshot, `shots/cockpit-<pass>.png`, once window effects are over; the log;
  and the count budgets through `perf`, about nine minutes more. Exit 1 when a step is bad, else 2 when one could not be
  judged. It rewrites only the run's copy of the fixture. It may run again in the same run: each pass judges the log
  from where the last one stopped reading, and cannot judge the clicks whose one journal line the extension's 10-minute
  limit still holds from an earlier pass, and says how long is left. `--no-budgets` leaves the count budgets out, with
  a line that says so, and takes about 3 minutes. A whole pass takes about 12 minutes, its `perf` pass
  included, and a run lives 20 minutes by default, so start a run meant for it with
  `RESOURCE_PULSE_NESTED_LIFETIME_SECONDS` raised, as above: an hour holds a pass, a fix and a second pass.

**Stopping a `check cockpit` or a `perf`.** A stopped one first puts the run back: its windows closed, the
extension enabled, the top bar shown, the fixture restored. That takes about a minute, and up to a few
minutes when the nested shell does not answer; it says so on stderr. Leave it to finish: it ignores
`TERM` and `INT` until then, but a `HUP` or a `QUIT` (a closed terminal) still ends it, and a `KILL`
leaves the run changed. So start either one under `nohup`, with its output sent to a file, as above,
never through a pipe such as `| tee`: a pipe whose reader has gone can cut the put-back short.

### Functional checks in a container

`scripts/resource-pulse-functional-checks.sh` runs the checks that judge what the cockpit does, not what it costs, in
a real GNOME Shell drawn by the CPU inside a container. They need no GPU, no seat and no logged-in desktop, so they
run while the desktop is in use:

```bash
scripts/resource-pulse-functional-checks.sh              # every check; the first time it builds the image too
scripts/resource-pulse-functional-checks.sh more-menu    # one of them
scripts/resource-pulse-functional-checks.sh --rebuild    # after the desktop's GNOME Shell was upgraded
```

- **`cockpit`** is `check cockpit --no-budgets`: every step above but the count budgets.
- **`more-menu`** is `scripts/resource-pulse-more-menu-check.sh`, the menu of a "+N more" line, at two monitor sizes:
  one where Sessions and Connections both overflow, and the default one, where Connections is a single line. It opens
  the menu on each of those lines and closes it each way; a press on the line that closes it, and a click right
  after; a long list, on the side with more room, scrolling; and a line that moves or goes while its menu is open. A
  menu read open, then closed, or closed, then open, with nothing sent to it in between is a fault, whichever step
  reads it. One that opens and closes again between two readings is not seen.
  It then reads the shell's log: an error or a warning of the extension, or a reparenting warning of the toolkit, is a
  fault; a D-Bus call of the extension that timed out could not be judged. It holds how many steps a whole run judges,
  so a step that did not run is not a pass, and says apart how many it only noted.

It prints each check's lines and ends with a verdict for each: exit 0 when every check passed, 1 when one found a
fault, 2 when one could not run or could not judge a step, which is never a pass. The records, screenshots and logs
among them, go to a new folder under `~/.cache/resource-pulse-functional-checks/`, or to `--records <folder>`.

**What runs** is the checkout as it is when the command starts: every file in `examples/`, `gnome-shell/` and
`scripts/`, committed or not. The image holds Ubuntu's GNOME Shell, settings, fonts and icons, with a file manager and
a system monitor, since the cockpit draws differently without them (`gnome-shell/tests/nested-container/Dockerfile`).
It is built once for each state of that file, over the host's network, and keeps the GNOME Shell it was built with.
`docker image ls resource-pulse-nested-shell` lists the ones there are, about 2 GB each, and `docker rmi` removes one;
the one `--rebuild` replaced has lost its name, and goes with `docker image prune`.

**What it takes.** A container with no GPU, no network, no capability and nothing of the desktop's session: it sees a
copy of the checkout and the records folder. It is held to 3 CPUs, 4 GiB of memory and 2048 tasks, and is removed
however the command ends, short of a KILL.

**What it cannot show:** animations, frame counts, the GPU's work, and any CPU or memory figure. Those need a nested
shell on a desktop with a GPU, and `perf`.

CI runs the same command on a pull request that touches the extension, the nested harness or these checks
(`.github/workflows/functional-checks.yml`), and keeps the records with the run for 14 days. It does not hold a merge:
a required check that a paths filter skips would stay pending on every other pull request.

## What it costs

**Inside gnome-shell.** The extension runs in the compositor, so its cost is budgeted per state: what it
adds over the same shell with it disabled, in % of one core.

| State | Budget |
|---|---|
| card covered, top bar on, idle machine | 0.08 |
| card covered, top bar on, busy machine | 0.20 |
| card visible | 0.25 |
| cockpit visible: its tiles, its caption plates and the top bar | 0.5 |
| card covered, under a window redrawing 60 times a second | 0.3 |
| the main thread's median per 2 s tick, card covered: idle, busy | 1 ms, 3 ms |

A percentage moves with the machine's load, so a change to the drawing side is gated on counts, which do
not. In a 60 s window:

| Count | Budget |
|---|---|
| major collections with the extension disabled | at most 4: more means something outlives `disable()` |
| major collections in any enabled state | at most one more than disabled |
| frames in any enabled state | at most the Samples, plus the disabled state's frames, plus 2, plus 13 for each fade (of the top bar's mark, a caption plate or the waiting bay) |
| frames with the card covered and idle input | at most the disabled state's frames plus 3, plus 13 for each fade |
| frames beyond the Samples with the pointer off the cockpit (`perf --pointer`) | at most the visible state's of the same run, plus 1, plus 13 for each fade beyond that state's |
| frames beyond the Samples with the pointer parked on the monitor tile's CPU plot (`perf --pointer`) | at most those with the pointer off the cockpit, plus 2, plus 13 for each fade beyond that state's |
| frames beyond the Samples with the pointer sweeping the CPU plot (`perf --pointer`) | at most those of the same sweep down a column off the cockpit, plus 1 for each of the plot's slots the pointer crossed, plus 13 for each fade beyond that sweep's |
| draws of the moment at the pointer on the CPU plot, outside a Sample's refresh (`perf --pointer`) | none with the pointer parked; while it sweeps the plot, at most one for each slot it crossed (more than one fewer, or a dismiss of the moment during the window, cannot be judged) |
| top-bar paints while the top bar is hidden | none |
| fades of the top bar's mark | at most its changes of face that fade (nothing to the ring; nothing or the ring to the disc), each in at most 13 frames |
| fades of the mark while the top bar is hidden | none |
| fades of a caption plate's "Waiting on you", and of the cockpit's waiting bay | each kind at most its own changes that fade (unlit to filled; no bay to a bay), each fade in at most 13 frames |
| fades of a caption plate or the waiting bay that start while it is frozen | none |
| the card's offscreen redirect | always |
| the offscreen redirect of each of the cockpit's tiles, the monitor's among them, and of each caption plate | always |
| an offscreen redirect of the cockpit's layer | none |
| a one-shot fallback timeout (the cover check's, the layer's or the dropdown's) found armed at `perf`'s reading, with Samples flowing | none |

The fades are judged against the extension's own rule, each kind (the mark, the caption plates, the waiting bay)
against its own changes: `perf` checks that each fade St starts matches a change that the extension says fades, not
that the extension says so of the right changes. Fewer fades than such changes pass, since a change shown with its
part hidden or the animations off draws none. A frozen plate or tile draws only at its reveal, which never fades, so
any fade it starts while frozen fails. Which changes fade, and that the first state after an enable shows at once,
are held by the unit tests and by `check cockpit`'s lock path and its `waiting-fades-in` step.

The dropdown's Sessions tile adds no state: every state runs with the menu closed, and a closed menu's tile is
frozen and is handed no update, so it draws nothing until the menu opens.

**The cockpit's text is read outside every state,** never on a Sample or a frame, by the one measurer
(`cockpitLengthsMeasurer.js`). A read builds a hidden label for each kind of line, each caption and each sample
text, styles it and asks its size.

- **With a layout to draw, while a part of the cockpit is seen outside the overview or the cockpit is held back**
  by its work area (where a smaller text size may let it fit), the layer's decision reads the measurer: once inside
  `enable()`, and once before the next frame after a `changed` of the stage's theme. A change
  of text size or of the interface font fires that signal, and so does any stylesheet loaded or unloaded, so every
  other extension enabled or disabled after this one. However many of those signals come before a frame, they cost
  one read: the first marks the lengths stale and queues one call before the next frame, and none is queued while
  one is. With the dropdown's menu open, a signal is read at once.
- **With every part of the cockpit covered, or under the overview,** a signal reads nothing and queues nothing: it
  only marks the lengths stale. Nor does the cockpit service's next word read them (a Changed, a state, the sessions'
  first answer after an unlock): the layer's decision then takes the last read as it stands. The cockpit's return
  from wholly unseen reads them again first: once however many signals came, and only where they left the read
  stale; where a read since (the dropdown's tile at its build) moved the lengths while nothing of the cockpit was
  seen, it reads nothing and only tells the change. A change it finds places the cockpit again in the same check
  that reveals it, so it is revealed where it now stands, and the count of the Sessions tile's columns is then
  decided as it is laid out anew: once for that return, even where the new placement itself leaves every part under
  the windows (the next part seen is no second return; only a check that finds the cockpit wholly unseen again
  starts one). A reveal after the text size or the theme changed under cover costs that one read: 24.5 ms in a
  nested run, after twenty stylesheet loads and unloads under cover that had read 40 times (249 ms in all) when each
  was read as it came. A change of the work area while every part is covered (a smaller text size shrinks the top
  bar) lays the cockpit out under cover, from the last read, and decides the count there; the return then reads
  and lays it out anew.
- **With no layout to draw** nothing is read at `enable()`: the dropdown's tile reads once at its build, as the
  cockpit service first answers, usually with the menu closed, and a change after that only marks the lengths stale
  until the menu next opens. An install with no cockpit service never builds the tile, so its measurer never reads.

What a read costs is under "Measured in the nested shell, for 0.3.0", below.

`scripts/resource-pulse-nested.sh perf` measures both, in the isolated nested shell and never on the live
desktop:

```bash
scripts/resource-pulse-nested.sh start --gc-log --replay   # or with --no-cockpit: the card alone
nohup scripts/resource-pulse-nested.sh perf >perf.txt 2>&1   # about 9 minutes; exit 1 names every count budget it found broken
nohup scripts/resource-pulse-nested.sh perf --pointer >perf.txt 2>&1   # or this: about 16 minutes, the pointer states too
scripts/resource-pulse-nested.sh stop
```

- **What it does.** It opens one `gnome-calculator` window in the nested session and measures five states,
  each after its own `scenario` request and 40 s to settle, over one 60 s window: disabled; covered with idle
  input; covered with busy input; top bar hidden and covered; visible with busy input. It prints one line a
  state (CPU, the median per tick, collections, frames, Samples, top-bar paints, the card's redirect, the mark's
  face at the window's end; for the mark, the caption plates and the waiting bay each, its fades, its changes that
  fade and the most frames one fade drew; and the fades started while frozen) and then a verdict. Its header says
  whether St's animations are on in the nested shell: with them off, no fade is drawn or counted. It needs
  `gnome-calculator` and `jq`; a count it could not take is exit 2, never a pass.
  A nested run whose monitor holds the cockpit draws it from its fixture, so in the covered states every tile is
  covered and in the visible state every tile is visible (the tiles the fixture lays out as the pass starts, the
  checks queue's with `--checks`); after each enabled state's counts `perf`
  reads the cockpit (a line a state, beginning `<state>: cockpit`), and a second verdict line names each broken
  cockpit budget, the last
  three rows above. A state not set up as it is named stops it with exit 2.
- **The pointer on the plots (`--pointer`).** `perf --pointer` first rests the pointer off the cockpit, at the
  stage's left edge half way down (where `check cockpit` rests it), before the disabled state, so that the five
  states are measured with the pointer away. It then measures four more states after the visible one, each with
  busy input and the cockpit visible, its pointer put first and waited for there, and each over its own 60 s window
  after its 40 s to settle:
  - `pointer-away`: the pointer at that rest point. This is the visible state again, with the pointer known to be
    away.
  - `pointer-parked`: the pointer on the monitor tile's CPU plot for the whole window, at the centre of its middle
    slot (75 of 0 to 149, 75/149 of the width in from its left edge, at mid-height): half a slot from either of the
    slot's edges, so no rounding of its place moves it to the next slot.
  - `pointer-sweep-control`: the pointer down the rest point's column, off the cockpit, centred on the rest point,
    in the sweep's own steps, as many and as fast. A headless monitor draws the cursor on the stage, so each motion
    may draw a frame of its own; this state measures what the motion costs without the plot.
  - `pointer-sweep`: the pointer across that plot from left to right, a third of a slot a step, from a third of a slot
    in from its left edge to a third of a slot in from its right. A slot is the place of one of the plot's 150 Samples
    as the extension reads the pointer: the Sample nearest it, round(x / width × 149) from the left edge. So each step
    crosses at most one slot and no point lies on a slot's edge, and the sweep crosses 149, counted from its first and
    last points' slots. Each point is the start plus its index times the step, which the shell is given to a billionth
    of a pixel, so rounding never moves the last point out of the last slot, however narrow the plot. Its 445 steps, one
    every 100 ms, last about 45 s of the window.

  The two sweeps are made by the nested shell's own timer, started once the probe is attached, so no Eval runs in the
  window. The plot's place comes from the cockpit itself: `check cockpit`'s `pointer-part` request for the monitor
  tile's CPU plot (`cpu-plot`: the area the tile lays over the CPU trace, which takes the pointer for the moment under
  it) answers the area's rectangle on the stage. The area is hover-tracked, and its `part-hover` request reads its own
  hover before each window and after it: hovered with the pointer on the plot, not hovered with it off the cockpit. With
  the pointer on the plot, `perf` also counts the moment's draws at the pointer over the window
  (`tests/nested/moment-probe.js`): each call of the moment's draw made outside a Sample's refresh. The moment draws in
  two ways: as a pointer over the plot crosses into another slot, and at each Sample's render, which draws the same slot
  again with the Sample's words; only the first is counted, whatever the draw changes on screen. It also counts the
  moment's dismisses, wherever they come from (a render that changes the tile's layout, a cover, a leave): a dismissed
  moment forgets its slot, so the next motion draws that same slot again. The count wraps the moment's own draw, refresh
  and dismiss for the window alone, and the read, a detach and `perf`'s exit put them back. The moment must be shown, a
  slot pointed at and its parts visible, when the count is attached and when it is read, and never dismissed between: a
  hidden moment draws nothing at the pointer, so its count would say nothing, and one dismissed and shown again may have
  drawn a slot twice. The frames alone cannot tell a moment that draws once a slot from one that draws at every motion,
  since a cursor drawn on the stage draws a frame at every motion either way. Each state prints its readings line (CPU
  included) and its cockpit line like the others, and one more naming where its pointer was, ending
  `steps=N slots-crossed=N`, on the plot `moment-draws=N`, and for `pointer-sweep` its CPU over the control's
  (`cpu-over-control=`, reported, not gated). A third verdict line, `perf: pointer:`, holds each to every count and
  cockpit budget of an enabled state, three to the frames they drew beyond their Samples against a state of the same
  run, and the moment to its draws: `pointer-away` at most the visible state's frames plus 1, `pointer-parked` at most
  `pointer-away`'s plus 2 and its moment never drawing at the pointer, and `pointer-sweep` at most the control's frames
  plus one for each slot its pointer crossed and its moment drawing at most once for each. The moment draws only where
  the slot under the pointer changed, so only a dismiss could make it draw more, and more is a broken budget (exit 1).
  One fewer passes: with three points to each slot, event handling that lags the sweep's timer by about three steps can
  deliver the motions queued meanwhile as their last, and one merged across two slot edges draws once for both (a stall
  of the whole main loop merges nothing, since the sweep's timer runs on that loop too). More than one fewer is one it
  cannot judge (exit 2), since the moment then did not draw at each slot. Each frame bound is plus 13 for each fade the
  state counted beyond its reference's, whose own fades are in its frames already. `pointer-away` and `pointer-parked`
  keep an enabled state's own frame bound as well; the control's is raised by one frame for each step its pointer made,
  and the sweep's is the one against the control. `perf` stops with exit 2 when the pointer cannot be rested or never
  arrives, the plot cannot be found or is narrower than a pixel a slot (149 px), the control's column would reach the
  top bar, the plot is not hovered as the state names or its hover cannot be read, the moment's draws cannot be counted
  (the moment not found, not shown when the count is attached or read, or built again during the window) or the moment
  was dismissed during the window, a sweep made fewer than its 445 steps by the end of the window or its last step more
  than the window's 60 s after it started (the sweep starts before the window, so a step within 60 s of its start falls
  within it), or a parked pointer is found elsewhere after its window. Its exit ends a count of the moment's draws still
  attached, and rests the pointer off the cockpit again, which also ends a sweep still running. The four states add
  about seven minutes, so start the run with `RESOURCE_PULSE_NESTED_LIFETIME_SECONDS` raised. A run started with
  `--no-cockpit` has no monitor tile, and `perf --pointer` refuses it before it acts.
- **The card alone.** A run started with `--no-cockpit` starts no cockpit service, so the extension draws only
  the desktop card, top right, and a stand-in for systemd answers its `StartUnit` as a default install with no
  cockpit does: the cockpit's start skipped on its condition, never retried. `perf` then measures the same five
  states against the same count budgets, and its header says `the card alone`. No state may draw a layer (one that
  does stops it with exit 2), and no state's cockpit line is printed. The verdict's cockpit line says the layer's
  budgets were not judged, and a fallback line judges the one cockpit budget the card has with no layer: no fallback
  timeout armed while
  Samples flow, since the cover check's fallback is the card's own. `check cockpit` refuses such a run. A monitor
  too small for the cockpit is not the card alone: its cockpit service still runs, and `perf` stops there with exit
  2.
- **How to read it.** Run it three times. The counts must pass each time. The percentages are reported, not
  gated: take the median, and on a busy machine read them against the shipped extension measured at the same
  moment, not against the table. A collections budget broken by one, in one state of one run, can be
  chance (an idle shell makes one or two a minute): run it again.
- **Why these budgets.** Three things cost most when the extension was first measured: a D-Bus proxy object
  owned only by JavaScript made GJS force a full collection after every Sample; two 2-second timers cost as much
  as the Sample itself; and the top bar and a covered card were redrawn when no pixel had changed. The counts
  above guard the first and the third. No count moves for a timer that draws nothing, so the timers are guarded
  in the suite below: a row pins every timeout the shell side adds, by file and count, and a new one fails it
  until it is counted there on purpose.
- **The mark's fade.** A fade of the top bar's mark draws frames that no Sample asks for. In one nested run on
  2026-11-29, at the default size and scale 1, 40 fades (20 of the ring, 20 of the disc, each dark again 1.5 s later)
  drew 13 frames each: its 200 ms at the monitor's 60 Hz, and the frame that starts it. Against the same calls with
  no change of face, in two pairs of 60 s windows, they cost the shell 6 and 16 ms a fade (mean 11 ms), each one's
  going-dark frame included: about 0.02 % of one core at one fade a minute. So each fade in a window adds 13 frames
  to its frame budgets, and each must match a change of the mark's face that the extension fades. A fade with no
  such change, a fade of more than 13 frames, or any fade while the top bar is hidden fails the state. Nothing
  lights the mark in `perf`'s own states, so they count none. A caption plate's and the waiting bay's fades take the
  same 200 ms, so each is allowed the same 13 frames and matched with its own kind's changes. A run that lit the ring
  once in the visible state
  passed, with 44 frames against 46. One that lit it twice in a covered state passed within two allowances, and in
  the visible state it failed for a second fade made with no change of the face.
- **On the live desktop the figures are about twice these.** One reading, at a load of 8 to 10, put the
  extension at 0.37 to 0.56 % of one core with the card covered or visible. About 0.15 of that is
  the compositor's own frame for each Sample that changes the top bar, which the nested shell draws more
  cheaply. gnome-shell also forces a full collection about every 10 s by itself while a laptop is on
  Wi-Fi or its battery is charging or discharging (its network and power indicators do it), with the
  extension on or off: a 20 to 30 ms burst on that grid is not the extension's. Two traces of the live
  shell found no collection the extension triggers.
- **Not budgeted yet: nothing visible.** With the top bar hidden and the card covered the extension still
  receives Samples, since a card judged covered may still be seen through a translucent window and is kept
  fresh. That state is `perf`'s fourth line.
- **The cockpit's budgets are the nested shell's:** 0.5 % of one core with the cockpit visible, its tiles, its
  caption plates and the top bar, as in the first table; and, as for the card, no forced collection the extension
  causes, no
  repeating timer in the shell, and one frame a Sample at most. The live desktop reads above the nested
  figures, as the bullet on it says, and has no percentage to pass.

**Measured in the nested shell, for 0.2.0,** with `perf` on 2026-11-27, at the default size (3072 × 1920):
0.2.0's extension at commit `1baf4f6`, alternated with the card it replaces, `main` at `a608dce` (0.1.11's card).
The release was then rebased onto the cockpit's text-length measurer, which nothing in the shell loads yet, so the
code measured is the code released. The figures are % of one core over the disabled state: with three runs, lowest
to highest and then the median; with two, both readings and then their mean. "How to read it" asks for three runs a
side, and only 0.1.11's card with the cockpit has its third: the other three sides stand on two. Each kept run's
disabled state read between 0.020 and 0.071; a run whose disabled state read over 0.1, loaded by something else,
was set aside and measured again. Every count, cockpit and fallback budget held in each run.

With the cockpit, `start --gc-log --replay`, the fixture's grid drawn and its lists full:

| State | 0.2.0, two runs | 0.1.11's card, three runs | Budget |
|---|---|---|---|
| card covered, idle input | 0.071 and 0.077 (0.074) | 0.009 to 0.077 (0.028) | 0.08 |
| card covered, busy input | 0.107 and 0.151 (0.129) | 0.096 to 0.146 (0.123) | 0.20 |
| top bar hidden, card covered | 0.067 and 0.071 (0.069) | 0.039 to 0.062 (0.047) | none yet |
| the cockpit visible, busy input | 0.256 and 0.326 (0.291) | 0.161 to 0.219 (0.188) | 0.5 |
| the main thread's median per tick: covered and idle, covered and busy, visible | 0.63, 1.87 and 4.90 ms | 0.60, 1.91 and 4.17 ms | 1 and 3 ms covered |

The card alone, the same with `--no-cockpit`, two runs a side:

| State | 0.2.0 | 0.1.11's card | Budget |
|---|---|---|---|
| card covered, idle input | 0.056 and 0.078 (0.067) | 0.042 and 0.054 (0.048) | 0.08 |
| card covered, busy input | 0.102 and 0.116 (0.109) | 0.147 and 0.147 (0.147) | 0.20 |
| top bar hidden, card covered | 0.044 and 0.052 (0.048) | 0.057 and 0.087 (0.072) | none yet |
| **card visible, busy input** | **0.250 and 0.278 (0.264), over its budget** | 0.168 and 0.201 (0.185) | 0.25 |
| the main thread's median per tick: covered and idle, covered and busy, visible | 0.85, 1.75 and 4.86 ms | 0.50, 2.18 and 2.85 ms | 1 and 3 ms covered |

**The card alone, visible and busy, is over its budget:** 0.264 % of one core, the mean of 0.250 and 0.278, is
0.014 over the 0.25 the first table gives a visible card. One run read the budget exactly and the other 0.028 over
it. 0.1.11's card read 0.185 in the same state. Every other state of 0.2.0 is within its budget, with the cockpit
and without. What lightens the traces is one rule, for the card and the cockpit's monitor alike
(`lib/traceRaster.js`, which the cockpit's monitor tile and the desktop card follow): where they are drawn at a
resource scale above 1 they are drawn at half resolution, so a monitor at 125 %, which Clutter draws at 2, is among
them; and at every scale they are repainted every other Sample, and always at a reveal or the first Sample after
one, or after a new layout, so nothing revealed is a Sample old, and at the first render with a reading after one
without (an enable's first state, or a fresh one after no data), whose histories the state replaced. The words and
the big figures still change every Sample.

**Measured in the nested shell, for 0.2.1,** with `perf` on 2026-11-27, at the default size, with the cockpit
(`start --gc-log --replay`): 0.2.1's change at commit `135ebab`, alternated with the 0.2.0 code it stood on,
`1baf4f6`, three runs a side. The change was then rebased, file for file the same, so the code measured is the code
released. The figures are % of one core over the disabled state, lowest to highest and then the median. Each run's
disabled state read between 0.015 and 0.073, and every count, cockpit and fallback budget held in each run.

| State | 0.2.1, three runs | 0.2.0, three runs | Budget |
|---|---|---|---|
| **card covered, idle input** | **0.045 to 0.104 (0.090), over its budget** | 0.015 to 0.083 (0.053) | 0.08 |
| card covered, busy input | 0.096 to 0.186 (0.159) | 0.100 to 0.201 (0.141) | 0.20 |
| top bar hidden, card covered | 0.084 to 0.283 (0.106) | 0.043 to 0.072 (0.056) | none yet |
| the cockpit visible, busy input | 0.224 to 0.265 (0.246) | 0.211 to 0.324 (0.233) | 0.5 |
| the main thread's median per tick: covered and idle, covered and busy | 0.92 and 1.98 ms | 0.70 and 2.09 ms | 1 and 3 ms |

**Covered with idle input, 0.2.1 is over its budget:** 0.090 % of one core, the median of three runs, is 0.010
over the 0.08 the first table gives that state, and two of the three runs read over it. 0.2.0 read 0.053 there.
Every other state measured is within its budget.

**What 0.2.1 adds there, timed inside the shell.** 0.2.1 reads the time, swap and pressure of every Sample, the
card covered or not, for the mark. Timed from the client's Sample signal to its return, in four runs of 300 s
alternated two a side, the card covered with idle input, that read adds about 0.06 ms a Sample (a median of 58 µs,
against 2 µs for the same stretch on 0.2.0): 0.003 % of one core. The pair above cannot resolve less than about
0.03 %: in those four runs, two runs of the same side differed by 0.3 to 0.5 ms a Sample in the shell's own
main-thread time. The budget stays 0.08.

**Measured in the nested shell, for 0.2.3,** with `perf` on 2026-11-28, at the default size and resource scale 1:
0.2.3's change at commit `f0b06c0`, alternated with the `main` it stood on, `b00ecd9`, three runs a side with the
cockpit (`start --gc-log --replay`) and three with the card alone (the same with `--no-cockpit`). The figures are %
of one core over the disabled state, lowest to highest and then the median. Each kept run's disabled state read
between 0.017 and 0.056. Four runs whose disabled state read over 0.1 were set aside and measured again, and one
stopped partway was set aside unused. Every count, cockpit and fallback budget held in each run. Nothing was
measured above resource scale 1, where the traces are also drawn at half resolution.

With the cockpit:

| State | 0.2.3, three runs | `main`, three runs | Budget |
|---|---|---|---|
| card covered, idle input | 0.060 to 0.082 (0.064) | 0.069 to 0.084 (0.072) | 0.08 |
| card covered, busy input | 0.105 to 0.161 (0.145) | 0.154 to 0.166 (0.161) | 0.20 |
| top bar hidden, card covered | 0.053 to 0.081 (0.056) | 0.077 to 0.095 (0.082) | none yet |
| the cockpit visible, busy input | 0.201 to 0.308 (0.241) | 0.220 to 0.276 (0.275) | 0.5 |
| the main thread's median per tick: covered and idle, covered and busy, visible | 0.87, 2.06 and 4.73 ms | 0.67, 2.20 and 4.49 ms | 1 and 3 ms covered |

The card alone:

| State | 0.2.3, three runs | `main`, three runs | Budget |
|---|---|---|---|
| **card covered, idle input** | **0.044 to 0.116 (0.084), over its budget** | **0.068 to 0.325 (0.098), over its budget** | 0.08 |
| card covered, busy input | 0.135 to 0.362 (0.170) | 0.113 to 0.180 (0.119) | 0.20 |
| top bar hidden, card covered | 0.063 to 0.561 (0.108) | 0.042 to 0.330 (0.065) | none yet |
| **card visible, busy input** | **0.153 to 0.523 (0.253), over its budget** | **0.202 to 0.285 (0.253), over its budget** | 0.25 |
| the main thread's median per tick: covered and idle, covered and busy, visible | 0.68, 1.99 and 3.28 ms | 0.83, 2.10 and 3.73 ms | 1 and 3 ms covered |

**At the change's reviewed tip,** `1bdfc8e`, against `main` at `8f5eebb`, one run a side with the card alone: visible
with busy input it read 0.275 against 0.337; covered with idle input, 0.167 against 0.040; covered with busy input,
0.163 against 0.501; with the top bar hidden, 0.647 against 0.207. The disabled states read 0.029 and 0.034. Its
count then became the monitor tile's own (`TraceRepaintCounter` in `lib/traceRaster.js`), with the same redraws in
every case its table holds, and the change was rebased onto `main`; neither step was measured again.

**The card alone, visible and busy, is over its budget:** 0.253 % of one core, the median of three runs, is 0.003
over the 0.25 the first table gives a visible card. `main` reads the same median, 0.253, so the card alone was over
its budget before this change and is no dearer after it. In that state the main thread's median per tick is 3.28 ms
against `main`'s 3.73, and with the cockpit, visible and busy, the extension reads 0.241 against 0.275, within its
0.5. The card alone covered with idle input is over its budget on both sides too, 0.084 against `main`'s 0.098, in
a state this change leaves as it was: a covered card is redrawn only at its 30 s repaint, traces and all, as before.
The evening's runs read high in states this change does not touch: the card alone's third runs read 0.561 with the
top bar hidden and 0.362 covered with busy input on 0.2.3, and 0.325 covered with idle input on `main`; the runs at
the reviewed tip read 0.647 with the top bar hidden on 0.2.3, and 0.501 covered with busy input on `main`.

**Measured in the nested shell, for windows that hide a card together,** on 2026-11-28 and 29, at the default size
and resource scale 1: the change on `d87f169`, with two windows tiled side by side over the grid and their seam
across the system card, alternated with `d87f169` itself, with one window maximized over the grid. Three runs a side,
each `start --gc-log --replay`, two windows opened with `window`, the extension disabled, then enabled and the
windows placed through `eval`, then 40 s of each scenario and 60 s of `resource-pulse-cost.sh`. Every card read
covered in every run, and nothing else ran meanwhile. At idle, two windows tiled side by side cost the shell more
than one maximized window, whatever the extension does, so the figures are given both ways: as read, and over the
disabled state under the same windows. That state was read in two more runs, the extension disabled throughout:
0.046 idle and 0.022 busy under the two halves, 0.021 and 0.024 under one maximized window.

| State | the change, two halves, three runs | `main`, one maximized, three runs | Budget |
|---|---|---|---|
| **card covered, idle input, as read** | **0.082 to 0.213 (0.101), over its budget** | **0.084 to 0.094 (0.087), over its budget** | 0.08 |
| card covered, idle input, over the same windows disabled | 0.036 to 0.167 (0.055) | 0.063 to 0.073 (0.066) | 0.08 |
| card covered, busy input, as read | 0.167 to 0.191 (0.185) | 0.120 to 0.201 (0.134) | 0.20 |
| card covered, busy input, over the same windows disabled | 0.145 to 0.169 (0.163) | 0.097 to 0.178 (0.111) | 0.20 |
| the main thread's median per tick: covered and idle, covered and busy | 0.88 and 2.57 ms | 0.68 and 1.87 ms | 1 and 3 ms |

**At idle, most of the difference as read is the windows':** with the extension disabled, the two halves read 0.025 %
of one core more than one maximized window, more than the 0.014 between the two sides as read. Over the same windows
disabled, the change reads 0.055 covered and idle against `main`'s 0.066, both within the 0.08; as read, both are
over it, `main` included. **With busy input the windows cost the same** (0.022 under the halves, 0.024 under one
maximized window), and the change reads 0.163 against `main`'s 0.111 over the same windows: more, but inside `main`'s
own spread over its three runs (0.097 to 0.178), and within the 0.20. While every card is covered both sides do the
same work on a Sample; the pure decision (`cardsCover`) over these four cards takes about 2 µs with two windows and
11 µs with twenty. The main thread's median per tick reads 0.00 with the extension disabled under either layout, so
the windows cannot be taken out of it this way; three more runs a side put the same two halves on both sides, the
seam between the system and apps cards so that each card lies inside one window and `main` too judges every card
covered. There the change reads, covered and idle, 0.87 ms per tick (0.76 to 1.02) against `main`'s 0.82 (0.69 to
1.00), and 0.103 % against 0.100; covered and busy, 2.01 ms against 1.96 and 0.136 % against 0.175. The 0.20 ms
between the change under two halves and `main` under one maximized window was the windows': `main` itself reads 0.82
ms under the two halves against 0.68 under one window. Under the same two halves with the seam across the system
card, `main` judged the system and connections cards visible and kept drawing them: one run read 0.129 idle and 0.230
busy over the same windows disabled, with 2.90 and 3.51 ms per tick.

**Measured in the nested shell, for the mark's fade (0.2.6),** with `perf` on 2026-11-29, at the default size and
resource scale 1, with the card alone (`start --gc-log --replay --no-cockpit`). The change at `ce16a9e` was alternated
with the `main` it stood on, `208b007`, three runs a side. On the change's side a helper lit the ring once through
the mark's own `setMark`, 20 s into the visible state's window and nowhere else; on both sides the same helper polled
once a second. The figures are % of one core over the disabled state, lowest to highest and then the median. One run
of the change whose disabled state read 0.187 was set aside and measured again. Every count and fallback budget
held in each run, and the visible state counted its one fade, of 13 frames, against its one fading change.

| State | The change, three runs | `main`, three runs | Budget |
|---|---|---|---|
| card covered, idle input | 0.030 to 0.084 (0.055) | 0.060 to 0.084 (0.073) | 0.08 |
| card covered, busy input | 0.081 to 0.126 (0.110) | 0.128 to 0.154 (0.144) | 0.20 |
| top bar hidden, card covered | 0.056 to 0.303 (0.056) | 0.055 to 0.063 (0.062) | none yet |
| card visible, busy input (one fade on the change's side) | 0.231 to 0.422 (0.252) | 0.196 to 0.239 (0.237) | 0.25 |

The states with no fade read at or below `main`'s medians. The visible state's median is 0.015 above `main`'s, about
one fade's cost (11 ms in a 60 s window is 0.018). `main` read 0.237 there, under the 0.25, and the change 0.252,
0.002 over it; in 0.2.3 the card alone read 0.253 on both sides. A second run, of counts only, lit the ring twice in
the covered and busy state, 10 s apart with the ring dark between, and passed there within two allowances (58 frames
against 59). In the visible state it faded the ring once more by its classes alone, with no change of the face, and
failed there with `unmatched-fades`, as it must.

**Measured in the nested shell, for 0.3.0,** with `perf` on 2026-11-29, with the cockpit (`start --gc-log --replay`):
0.3.0's code at commit `ae4384a`, alternated with the `main` it then stood on, `208b007` (0.2.5), three runs a side at
the default size and resource scale 1, and three a side at the default size and scale 2. The commits that followed
`ae4384a` are in no path a Sample or a frame runs (a guard round each part's layout at a placement, when a count of
the Sessions tile's columns is first held, the text read once for a burst of theme changes, tables, comments and the
nested harness). The change was then moved onto 0.2.6, whose own change is the top bar's mark fading in. The pairs
were run again after neither, so every `main` in this part is 0.2.5, and the commits are named by their hashes as
they were measured, before that move. The figures are % of one core over the disabled state, lowest to highest and
then the median. Each run's disabled state read between 0.019 and 0.069, and none was set aside. Every count, cockpit
and fallback budget held in each run.

At resource scale 1:

| State | 0.3.0, three runs | `main`, three runs | Budget |
|---|---|---|---|
| card covered, idle input | 0.065 to 0.084 (0.073) | 0.060 to 0.072 (0.065) | 0.08 |
| card covered, busy input | 0.158 to 0.202 (0.177) | 0.153 to 0.193 (0.184) | 0.20 |
| top bar hidden, card covered | 0.067 to 0.105 (0.089) | 0.078 to 0.083 (0.080) | none yet |
| the cockpit visible, busy input | 0.223 to 0.293 (0.264) | 0.153 to 0.223 (0.196) | 0.5 |
| the main thread's median per tick: covered and idle, covered and busy, visible | 0.70, 2.15 and 4.07 ms | 0.76, 2.88 and 3.32 ms | 1 and 3 ms covered |

At resource scale 2:

| State | 0.3.0, three runs | `main`, three runs | Budget |
|---|---|---|---|
| card covered, idle input | 0.030 to 0.040 (0.036) | **0.077 to 0.103 (0.084), over its budget** | 0.08 |
| card covered, busy input | 0.090 to 0.206 (0.124) | 0.099 to 0.145 (0.113) | 0.20 |
| top bar hidden, card covered | 0.022 to 0.056 (0.044) | 0.079 to 0.437 (0.123) | none yet |
| the cockpit visible, busy input | 0.187 to 0.438 (0.212) | 0.200 to 0.284 (0.229) | 0.5 |
| the main thread's median per tick: covered and idle, covered and busy, visible | 0.73, 1.96 and 3.75 ms | 0.78, 1.74 and 3.39 ms | 1 and 3 ms covered |

**Every state these two tables give a budget is within it at both scales,** by 0.3.0's median. The state under a
window redrawing 60 times a second, which the first table budgets at 0.3, is not among them: `perf` does not measure
it, and it is read apart, at the budget (below). Visible with busy input at scale 1, 0.3.0 reads 0.264 % of one core
against `main`'s 0.196, and 4.07 ms a tick against 3.32. It draws more there: four tiles and two caption plates where
`main` drew four cards, the Sessions tile listing each of the fixture's 42 sessions where the card listed six. At
scale 2 the two read alike, 0.212 against 0.229. Covered, 0.3.0's median is under `main`'s, or above it by less than
`main`'s own three runs span, in five of the six readings: with idle input at scale 1, 0.073 against 0.065, where
`main`'s runs span 0.012. The sixth is above it by more: with the top bar hidden at scale 1, 0.089 against 0.080,
where `main`'s runs span 0.005. That state has no budget yet, and at scale 2 it reads 0.044 against 0.123. Single runs
read over a budget on both sides: 0.3.0 covered with idle input, 0.084 at scale 1 against the 0.08; covered with busy
input, 0.202 at scale 1 and 0.206 at scale 2 against the 0.20, and 3.08 ms a tick in one run at scale 2 against the 3
ms; `main` covered with idle input at scale 2, in two of its three runs, and covered with busy input at scale 1, 3.44
ms a tick in one run.

**What an enable costs, timed inside the shell.** `enable()` runs at every unlock and after every idle blank. No
budget is set for it, here or before this change. Timed from its call to its return with the fixture's 42 sessions,
on the same two commits: twenty-one enables a batch, each 200 ms after a disable, three batches a run, a forced
collection before each batch. The first enable of a batch is left out of the batch's figures and given apart below.
The table's figures are the batches' medians over the other twenty, lowest to highest.

| Monitor | 0.3.0 | `main` |
|---|---|---|
| 1920 × 1112 at scale 1, two runs a side | 40.0 to 46.3 ms | 11.1 to 11.8 ms |
| 3072 × 1920 at scale 1, one run a side | 38.6 to 42.1 ms | 11.1 to 11.8 ms |
| 3840 × 2224 at scale 2, three runs a side | 35.4 to 60.3 ms | 11.2 to 19.5 ms |

- **An enable takes three to four times as long as `main`'s at scale 1, and two to three times at scale 2:** by
  the batch, 3.4 to 4.2 times and 2.2 to 3.2 times, two to four frames at 60 Hz. At scale 2 the three runs read
  54.5, 41.9 and 60.3 ms, then 50.4, 42.9 and 43.2, then 35.6, 35.4 and 36.2, with `main` beside each: 19.1, 19.1
  and 19.0, then 19.5, 18.2 and 16.4, then 11.5, 11.2 and 11.4.
- **A single enable can take much longer.** The slowest of a batch's twenty read 60 to 97 ms at scale 1, against
  `main`'s 19 to 28, and 42 to 188 ms at scale 2, against 15 to 33.
- **The first enable of a batch is the nearer figure for an unlock,** which is one enable after a pause: 45.6 to
  78.1 ms at scale 1 against `main`'s 13.2 to 24.4, and 42.2 to 95.6 ms at scale 2 against 20.4 to 37.5.
- **Most of it is the tiles being built.** At 1920 × 1112, over the six batches of the two runs, the layer's add
  takes 22.6 to 26.3 ms of an enable against 5.6 to 5.9 on `main`. Of it, by a batch's mean an enable: the
  Sessions tile 13.9 to 17.0 ms, Heaviest 3.2 to 4.0, Connections 3.2 to 3.8, the monitor 1.9 to 2.4 and the two
  plates 1.1 to 1.4. The cockpit's first placement takes 6.1 to 7.4 ms more, most of it the Sessions tile growing to
  the 68 rows that two columns of that height can list. 0.3.0's tile built a row for each line its height could
  list, not for each session there was, so that no update made an actor; its rows are now built as they are listed
  (below). The rest of an enable was not split. The Sessions tile's first draw, 7.2 to 9.3 ms, comes with the
  cockpit service's first answer, after `enable()` has returned.
- **A placement already made is not made again.** After an enable two more placements are queued, by the desktop
  card's width being followed and by DisplayConfig's answer; each finds the placement made and returns in about
  0.02 ms.
- **After the commits that followed,** at `84cd6a3`, one run at 1920 × 1112 read 35.2 to 35.4 ms, and its batches'
  first enables 40.9 to 44.3.

**What building the Sessions tile's rows as they are listed changed, timed inside the shell,** on 2026-11-29, with
the fixture's 42 sessions, against 0.3.0 (`270cc3e`), one run a side: twenty-one enables as above, the first left
out; then eleven enables with the layer's Sessions tile held frozen through the cockpit service's first answer, and
its reveal timed; then eleven with the dropdown opened after the first answer. The figures are the batches' medians.

| At 1920 × 1112, scale 1 | 0.3.0 | Rows built as listed |
|---|---|---|
| `enable()` | 39.7 ms | 22.4 ms |
| The first answer's turn, the cockpit seen | 16.0 ms | 23.4 ms |
| The first answer's turn, the Sessions tile covered | 8.8 ms | 18.3 ms |
| The reveal of a tile covered from the enable on | 6.2 ms | 6.9 ms |
| The dropdown's first open | 6.2 ms | 7.3 ms |

- **Two turns build rows, both after `enable()` has returned, and neither is a reveal or a menu's open.** The
  layer's Sessions tile builds a row for each session it lists at the cockpit service's first answer after an
  enable, seen or covered: 42 for the fixture, where 0.3.0 built 68 inside `enable()`. Its first draw there takes
  15.4 ms by the batch's mean, where 0.3.0's took 6.5. The dropdown's tile builds the rows its list shows at its
  own build, in the same turn, with the menu closed: 9 at this size, where 0.3.0 built 22, in 4.6 ms where 0.3.0's
  build took 6.2. After that, a row is built only as the list grows past the most it has listed.
- **An unlock seen costs about 46 ms in place of 56,** `enable()` and the first answer's turn together.
- **The reveal only draws:** the tile holds its 42 rows before it and after. The batch's first reveal read 15.1 ms,
  where 0.3.0's read 7.8: one sample each.
- **The dropdown's first open builds no row.** The tile's part of it reads 0.82 ms, where 0.3.0's read 2.40 and
  also placed the tile; the open as a whole reads 1.1 ms more, not split.
- **At 3840 × 2224, scale 2,** 0.3.0 reads 37.2 ms for `enable()`, 16.8 for the first answer seen, 8.7 covered, 6.4
  for the reveal and 5.7 for the dropdown's first open. The runs with rows built as listed are not given: in both,
  the machine came under load, and every step read about twice what the same code read there before. In them too
  the reveal and the dropdown's first open built no row.

**What a read of the text costs, timed inside the shell,** at the default size and scale 1 with the fixture's
layout, each read from its start to its return, one nested run a column (the first column's `enable()` row has
two). The nested shell runs this extension alone, so the theme's signals were made there: a stylesheet of one rule
that nothing matches was loaded into the stage's theme and unloaded again, as another extension's enable and
disable do, with the menu closed. The second column is the code released; the first is the same code before a
burst of signals was read once (`39392d0`).

| What | A read at every signal (`39392d0`) | One read before the next frame (`6e8e501`) |
|---|---|---|
| inside `enable()`, one read an enable, which is part of an enable's figure above | 5.1 and 8.6 ms at the median of 21 (4.7 to 20.7) | 4.6 ms (4.1 to 13.9) |
| a stylesheet loaded or unloaded, 300 ms apart, 40 signals | 40 reads, 8.2 and 9.1 ms at the median (7.0 to 24.7) | 40 reads, 7.0 and 7.1 ms (6.3 to 9.4) |
| five stylesheets loaded in one turn, then the five unloaded: 8 bursts, 40 signals | 40 reads, 8.4 and 8.6 ms at the median, so about 42 ms a burst | 8 reads, 8.7 and 10.4 ms (7.4 to 11.0): one a burst |

So where several extensions' stylesheets load in one frame at an unlock, the cockpit's text is read once, 9 to
10 ms, where each stylesheet cost a read of its own. A signal alone still costs its read, and the read still comes
with the cockpit covered or held back, as long as a layout is to be drawn. How many frames an unlock's signals
spread over on a desk with other extensions was not measured.

**Under a window redrawing 60 times a second, 0.3.2 reads 0.32 % of one core and 0.3.1 reads 0.31 %:** 0.054
and 0.052 ms a painted frame at the median. Both sit 0.01 to 0.02 over the 0.3 budget, and the caption plates that
0.3.2 keeps live under such a window, where 0.3.1 froze them, add nothing measurable. The state was read in the
nested shell at 1920 × 1080, with the machine otherwise idle: the same window on both versions, 1920 × 910 with its
top on the tiles' line, so every tile is covered and the plates above stay open, repainting its whole area every
frame. Each run reads the extension disabled, then enabled, then disabled again, each state settled 30 s and then
read for 60 s, and takes the cost by the painted frame: the enabled state's ms a frame less the mean of the two
disabled ones. A run whose two disabled readings differ by more than 0.05 ms a frame says nothing; none did (0.006 to
0.034). Three runs a side, alternated:

- **0.3.2:** 0.054, 0.048 and 0.092 ms a painted frame (the last ended with the load average at 3.6), median 0.054.
- **0.3.1:** 0.052, 0.049 and 0.066 ms, median 0.052. 0.3.2's median is 0.002 above it, inside 0.3.1's own range.

With the whole cockpit layer hidden, a frame costs the same, so what the compositor paints of the covered tiles is
not where a frame's cost goes: each tile and plate is one cached texture, and the extension connects nothing that
runs by the frame.

**The composition, and memory.** One composition of the template takes 0.03 to 0.04 ms at the median in the shell,
and one decision of the Sessions tile's column count 0.06 to 0.15 ms; neither runs on a Sample, since the
composition is kept until one of its inputs changes. With the cockpit drawn, the nested shell's resident memory read
254 to 265 MiB in the six timed runs at `ae4384a` against 243 to 256 MiB in `main`'s six, at either scale. After a
run's sixty-three enables, each batch of twenty-one followed by a forced collection, those runs stood at 296 to
353 MiB against 279 to 288. The growth comes in the first batch, 62 to 79 MiB against 21 to 31; the third added
2 MiB at most on 0.3.0, where it fell in four of the six runs, and 1 to 9 on `main`. The one run at `84cd6a3` stood
at 356 MiB, its third batch adding 8.

**The services and memory,** at idle:

| What | Budget |
|---|---|
| the service, with a detail watch held | under 0.1% of one core |
| the service, with no watch | under 0.05% of one core |
| the service's resident memory | at most 8 MiB, flat over 24 h |
| the cockpit service, with a cockpit watch held | under 0.15% of one core |
| the cockpit service, with no watch | under 0.05% of one core |
| the cockpit service's resident memory | at most 48 MiB, flat over 24 h |
| gnome-shell's resident memory | flat over 24 h |

The figures above are the compiled sampler's.

**The cockpit's watched budget grew with its sessions,** while the cockpit service sampled them, because most of it
was the sessions source. On 2026-11-26, with a watch held for 17 minutes and 38 sessions, the cockpit service read
0.132% of one core. A GJS profile of that state split it as follows:

- the sessions source (the rows, herdr's replies, and each session's files): about 0.045%;
- garbage collection, most of it started by the engine after the sessions source's full samples: about 0.031%,
  on the main thread and the JS helper threads together;
- the network and mounts sources: about 0.018%;
- the service around them (D-Bus, the scheduler, JIT compilation, the main loop): about 0.023%.

The sessions are the sampler's now, so the cockpit service's share is the network and mounts sources, the collection
after them and the service around them. Over the budget, the lever is the network's watched interval
(`NETWORK_WATCHED_INTERVAL_SECONDS`): a longer one makes its figures that much staler while the cockpit is in view.

`scripts/resource-pulse-cost.sh` measures them, and is what `perf` reads the nested shell with. On the
live desktop it reads gnome-shell as a whole, so take a reading with the extension off and one with it on;
`--service` measures the service itself, found by its unit's `MainPID`. Read the service once with a
detail watch held (the card visible, or the dropdown open) and once with none (the card covered), each
over 10 idle minutes:

```bash
scripts/resource-pulse-cost.sh --cpu-percent 600            # gnome-shell CPU over 10 min, % of one core
scripts/resource-pulse-cost.sh --tick-median 120            # its main thread's median CPU per 2 s tick, ms
scripts/resource-pulse-cost.sh --service --cpu-percent 600  # the service's
scripts/resource-pulse-cost.sh --service --rss-kib          # the service's resident memory: at most 8192
scripts/resource-pulse-cost.sh --cockpit --cpu-percent 600  # the cockpit service's
scripts/resource-pulse-cost.sh --cockpit --rss-kib          # the cockpit's resident memory: at most 49152
scripts/resource-pulse-cost.sh --rss-kib                    # gnome-shell's resident memory
scripts/resource-pulse-cost.sh --rss-check <kib>            # exit 1 if gnome-shell grew more than 64 MiB since <kib>
```

It reads only `comm`, `status` and each thread's `schedstat` under `/proc`: CPU comes from the scheduler's
nanosecond counters, since `stat`'s clock ticks resolve only about 0.02% of one core over a minute, and a
counter it cannot read is exit 2, never 0%. `--cockpit` measures the cockpit service by
its unit's `MainPID`, as `--service` does the sampler. Either may stand anywhere on the line; the two
together are a usage error, and so is any other word left over (exit 2), never ignored. `--rss-check` is
gnome-shell's growth tripwire alone: `--cockpit --rss-check` (or `--service --rss-check`) is a usage error
too, which names that service's absolute budget, the figure its `--rss-kib` must stay under. To meet these
budgets the app scan's interval is 20 s while a detail watch is held and 60 s with
none (10 s cost too much). Over a budget, the remedy is a longer interval, or pruning slices that cannot beat the current
leader; never a shorter history. The program's live cost is
read with `scripts/resource-pulse-cost.sh --service`.

### The cockpit service's memory

The cockpit service samples the network and the mounts, so it holds little: its anonymous memory is the main malloc
heap, the JS heap, and the other threads' malloc arenas and stacks. Up to 0.3.6 that part climbed, while the service
also sampled the sessions: from 11.6 MiB a few minutes after a start to 29.5 MiB under seven hours later, on a desk of
about 40 sessions. The JS heap was not what grew. Three things were, and what was done about each holds for the
service as it is:

- **Freed memory that glibc kept,** in two places. Each thread that allocates (D-Bus's worker, GJS's and GIO's helper
  threads) gets a malloc arena of its own, and those arenas held on to what was freed in them. And blocks of 64 KiB that
  waited for the next collection came, under glibc's default threshold of 128 KiB, from the main heap, which stayed as
  large as they had made it. The unit sets `GLIBC_TUNABLES=glibc.malloc.arena_max=1:glibc.malloc.mmap_threshold=65536`.
  The first gives every thread the one arena. The second maps a block of 64 KiB or more apart when the heap has no room
  for it, so freeing it gives it back. A fixed threshold also stops glibc raising it, and the trim threshold with it, as
  large blocks are freed.
- **Reads that wait for a collection.** A sample's reads arrive as GLib bytes, native memory that the JS engine,
  SpiderMonkey, does not count towards a collection, so it may never start one for them. The scheduler collects the
  garbage after a sample settles, at most once every 50 s: after every fifth network sample while the cockpit is
  watched, after each one while it is not.
- **Compiled code.** SpiderMonkey keeps all the code it has compiled, and the caches of its call sites, through a
  garbage collection that compiled code asked for; it drops them in one that runs with no compiled code on the stack.
  The callback that asks for the scheduler's collections is soon compiled, so those collections keep everything. GJS
  has collections of its own that drop the code, but on some starts they come every 10 s and on others they all but stop
  after the first minute or so. So once an hour the scheduler hands the collection that is due to the main loop, which
  runs it with no compiled code on the stack. Measured while the service still sampled the sessions, at a hundred times
  the watched pace for 14,400 samples, 40 hours at the watched pace: copies that never dropped their code held 2.8 and
  3.6 MiB of it and of the unnamed mappings over the last 1,800 samples, still rising, and copies that dropped it once an
  hour 1.6 to 1.8 MiB, for about 1 % more CPU. A drop every ten minutes cost 10 %.

`scripts/test-resource-pulse-cockpit-memory.sh` holds it there. It runs a copy of the service whose scheduler runs a
hundred times faster, with a watch held, for 1900 network samples, about five hours at the watched pace. The copy runs
three times at once: with the unit's settings, with those and without the JS engine's compilers, where growth is judged,
and, as a control, with glibc's defaults. A network sample is so little work that the copy keeps its pace, so the table
counts the samples by the clock, and the service's own collections hold that count to what it did. With the unit's
settings:

- the run must reach 1900 samples with the service still there and the watch held;
- the service's own collections must number one per five network samples, within 10 %. They numbered 375 to 377 of the
  380 by the end of the run; a collection after every sixth sample would be 17 % short;
- the unnamed mappings must hold at most 1024 KiB, which one arena keeps and glibc's defaults break;
- the whole anonymous memory must be at most 10240 KiB over the last 300 samples, which a service that no longer
  collects breaks;
- at least 4 of the service's own collections must leave no compiled code, and most of them some. The engine's log
  shows which: one that drops the code leaves 241 KiB of native memory, and one that keeps it 280 or more, so the line is
  drawn at 260. About 20 KiB of native memory left behind hides a drop;
- without the compilers, the memory in use must grow by at most 512 KiB from the 300 samples after the first 600 to the
  last 300, which bounds a leak. That is 2.8 hours at the watched pace, so about 180 KiB an hour for memory outside the
  JS heap.

The unnamed mappings are those `/proc/<pid>/smaps` gives no name: the other threads' arenas and stacks, and the blocks
mapped apart. The memory in use is the anonymous memory outside the JS heap and what the JS heap holds after a
collection. The whole anonymous memory moves by more than such a bound with nothing leaked: the engine keeps or gives
back empty chunks of 1008 KiB of the JS heap, one or two at a time, and with the compilers the main heap can move by a
MiB or more at a time. Of a leak in JS arrays the growth shows less than half, because their elements are native memory
inside the JS heap's mappings. The row on the drops sees that memory. What grows only with the compilers, other than
compiled code, and a JS heap that fragments are held by the 10240 KiB alone.

With glibc's defaults the unnamed mappings must hold over 1024 KiB, which shows that the first bound can see the
retention on the host that runs the table. In six runs on an 8-core laptop the unnamed mappings held 360 to 376 KiB with
the unit's settings and 2840 to 3488 with glibc's defaults, the whole anonymous memory with the unit's settings was 6940
to 7196 KiB over the last window, and the memory in use grew by -32 to 88 KiB without the compilers. The copies' resident
memory was 33.5 to 33.9 MiB at the end, the rest of it mapped files, the shared libraries among them. While the service
also sampled the sessions, the same table read 15580 to 17748 KiB of anonymous memory over its last window.

A copy whose scheduler collects nothing, its two collections made to do nothing, fails the table. In two runs its
anonymous memory was 22464 and 26836 KiB over the last window, still climbing, and its memory in use grew by 6936
and 7280 KiB without the compilers, so the level and growth rows fail, and so do the rows on its collections' pace
and on the drops.

### The sampler's memory

Until a client asks for the sessions, what the sampler holds is what its Samples need. What it holds once it samples
the sessions is measured by `scripts/test-resource-pulse-sampler-memory.sh`: the debug program, with
`--print --with-sessions`, over a desk of 42 sessions that change (`scripts/resource-pulse-desk-lib.sh`), for 1900
sessions samples. It ticks every 16 ms instead of every 2 s and every age keeps its ratio to the tick, so a run is over
five hours at the watched pace. A host too slow for that tick skips some turns and takes longer; the work of each
sample is no less, and the table checks that at least one in three reread the facts, as at the shipped pace.

| Anonymous memory over the last 300 samples, KiB | The unit's allocator settings | glibc's defaults |
|---|---|---|
| the debug program, four runs | 1036 to 1068 | 1104 to 1108 |
| the release program, one run | 784 | 876 |

The table holds it to 1536 KiB, and its growth over the second half of the run to 128 KiB: it grew by 56 KiB at most in
these runs. A copy that left 1 KiB behind at each sample grew by over 800 KiB there. The unit's settings, which save the
cockpit service several MiB, save this program 40 to 92 KiB, so the table holds it to the same bounds with glibc's
defaults.

### The work of one sample

What each service does for one sample is counted, and held to its count by a state table. A percentage of one core moves
with the machine's load and is noise on a CI runner; a count of files opened does not move at all. So a change that
makes a sample do more fails a row in its own pull request, and so does one that makes it do less, until the row and
this section state the new figure. One count is held to a bound instead, the sampler's system calls: how many a file
takes is the Rust standard library's choice. The tables run the real program under `strace`, so they count what the
process does, whichever module does it.

**A network sample of the cockpit service** (`scripts/test-resource-pulse-cockpit-work.sh`), with a watch held, its
home holding two names in the SSH control sockets' directory. The service samples no sessions: they are the sampler's
(below).

| The sample | Opens of the routes | Listings of the SSH sockets' directory | Other looks at either |
|---|---|---|---|
| a network sample | 1 | 1 | 0 |

- **A network sample** opens `/proc/net/route` and lists the SSH control sockets' directory by name, once each: nothing
  in that directory is opened or looked at. NetworkManager's state comes from a proxy's property cache, with no call.
  The table cuts the trace into network samples at each open of the routes, and judges all but the first, into which
  the service's start runs: it logs that it serves the cockpit then, and glibc reads the local time zone for the line's
  time.
- **The service starts no process,** at any sample or at its start. While it samples it opens, tests and stats nothing
  else but what its network and mounts sources read: `/proc/net/route`, `/proc/self/mountinfo`, `/run/mount/utab`, the
  directory of SSH's control sockets and, where the kernel calls the root file system's device `/dev/root`, the links by
  which libmount finds its name. The mounts source's `statfs` of each mount is left out, since it follows the host's
  mounts.

**A Sample of the sampler** (`scripts/test-resource-pulse-sampler-work.sh`), over a fixture root with six apps'
cgroups:

| The Sample | Files opened | Directories listed | System calls |
|---|---|---|---|
| a plain one | 7 | 0 | 44 (the bound is 51) |
| one with an app scan (every 30th, or every 10th while a detail watch is held) | 29 | 5 | not held |

A plain Sample opens `/proc/stat`, `/proc/meminfo`, `/proc/swaps`, zram's `mm_stat` and the three pressure files, each
once, at six system calls a file, and the bound allows seven; the other two calls are its sleep and its look at
`/etc/localtime` for the clock's label. An app scan adds four `cpu.stat` files for the cgroup root and the slices, and
three files for each app's cgroup. Printing its Samples, as the table runs it, the program starts no process and no
thread. What it computes, and so the size of a Sample, is held by the golden files.

**A sessions sample of the sampler** (the same table, in a run with `--with-sessions`), with 42 Claude Code sessions, all
but one with a session file, and a home of 1241 Claude Code project directories, where one busy session's transcript is
in another project's directory than its own:

| The sessions sample | herdr requests | Files read | Stats | Directories listed |
|---|---|---|---|---|
| the snapshot and the session files alone (two of three at the watched pace) | 1 | 0 | 41 | 1 |
| a full one | 1 | 43 | 43 | 1 |
| the one that finds a session opened | 1 | 44 | 43 | 1 |
| the program's first | 2 | 84 | 353 | 2 |

To those each sample adds a read for each session file written since the one before, and one that reads every session's
facts adds a stat for each busy session, its transcript's: 14 with a third of the sessions busy. The table takes both off
by what its desk did, so that its rows are the same at every sample.

- **Files read** in a full sample are one a session, its Claude process's `/proc/<pid>/status`, and one more for the
  session without a file, its process's `/proc/<pid>/stat`. A new session's process is checked once by that file too,
  which the program's first sample does for all 41.
- **Stats** are one for each session file, and one for each transcript looked for: one stat finds a transcript and dates
  it. Only a busy session's transcript is looked for, or that of a session without a file: one stat where Claude Code
  usually puts it, and one more, where it was last found, for a transcript that is elsewhere. That is the part that can
  grow with a home. The first look for such a transcript goes through the project directories in turn, 311 of them
  here. One that is nowhere is looked for in all 1241, at each full sample until it is written.
- **One thread, and no process.** The sessions worker (`rp-sessions`) starts at the first turn, lives as long as the
  program, and does all of the above. With `--with-sessions` that turn comes right after the first Sample; as a service,
  at the first tick after a client asks for the sessions.
- **The loop's thread** reads one file more at each turn, the mains supply's `online`, which says whether the machine
  runs on battery. It lists `/sys/class/power_supply` and reads each supply's `type` once, at the first turn. A Sample's
  own work is the same with the sessions as without.
- **Nothing else** is opened, listed, stat'ed or connected to once the program samples: the session files and the
  transcripts' directories under the home, two files of each session's process, and herdr's socket. A `FocusSession`
  (the table makes none) sends herdr two requests, then lists `/proc` and reads each process's `stat`, to name the
  windows that may show herdr.

**What it sends.** A `SessionsChanged` that carries those 42 sessions, each with a full hour of states, is 14769 bytes
of JSON, about 350 for each session, 78 of them its hour. Every sample that changes something drawn sends one, and GNOME
Shell parses it. A cargo test holds the size
(`resource-pulse-sampler/src/sessions/sessions_sampler/tests/changed_size.rs`).

**A tick of the checks queue's reader** (`scripts/test-resource-pulse-sampler-checks-work.sh`), over a gate laid out
under a fixture root, one check running and three waiting. The reader of
[checks-gate](https://github.com/ZviBaratz/checks-gate)'s files is part of the sampler's crate, and the program runs it
on each watched tick; the table runs it alone, through the crate's probe, `examples/checks_gate_ticks.rs`, so the
counts are the reader's own and no bus is needed:

| The tick | Files opened | Folders listed | Other looks at a path | System calls |
|---|---|---|---|---|
| the first read | 6 | 2 | 9 | 50 (the bound is 63) |
| nothing changed, a check running | 0 | 0 | 5 | 5 |
| after the first ticket's heartbeat | 0 | 0 | 5 | 5 |
| after the check ended | 2 | 2 | 8 | 29 (the bound is 34) |
| nothing changed, nothing running | 0 | 0 | 4 | 4 |
| after another machine's file was written | 1 | 1 | 5 | 16 (the bound is 18) |
| nothing changed, the machine's file there | 0 | 0 | 4 | 4 |
| after the machine's heartbeat | 1 | 1 | 4 | 15 (the bound is 17) |

Through the fifth tick the gate has no folder of other machines, nor one of checks sent to them, as on a machine with
none set up; each tick looks at both all the same.

- **A tick looks at the gate's four folders, `queue/` and `runs/`, `machines/` and `remote-runs/`, and reads nothing
  unless one changed;** a folder that is not there is one look that finds nothing. A folder's
  time changes when the gate makes, replaces or removes a file in it, and not when a waiting call touches its ticket,
  about every 10 s, to say it is still there: that touch costs nothing.
- **Two changes leave both folders as they were,** so a tick with no folder changed looks a little further. A check
  whose `checks` was killed ends with no change: each running check's scope folder is looked at, which goes when its
  last process does, or, for a run without one, its process's `stat` line is read. And a ticket goes stale, or fresh
  again, by its time alone, as the queue passes over a ticket untouched for 60 s: a ticket's time is looked at again
  once it is a minute old as last seen, and at every tick while it is stale. A ticket touched every 10 s is looked at
  about once in 50 s.
- **A read** lists both folders, looks at each ticket's time, reads a ticket the first time its name is seen and the
  first one's again, for its reason, reads each file whose name is a run record's (a record can outlive its run, and the
  gate's notes beside them are not read) with its process's `stat` line, looks at each running check's scope folder,
  and reads what the journal gained since the last read. The first read takes the journal's last 64 KiB, or up to
  512 KiB when those hold less than the hour or no check's end.
- **A machine's link replaces its file about every 10 s,** so a machine that answers has its file read that often:
  one listing and one read, and nothing is sent while what the cockpit draws of it stays the same. Its silence, once
  unheard for 150 s, is worked out from its age with no call, and a check sent to it whose `checks` was killed is seen
  by its process's `stat` line, as for a run here.
- **A folder changed twice within one step of the kernel's coarse clock** keeps the time of the first change, so a
  folder whose time is within 20 ms before the tick is read again at the next one. Such a change is read one tick late,
  never missed.
- It starts no thread and no process, and names no path outside the gate's files, `/proc` and the running checks'
  cgroups.

### Following it over days

A reading by hand is one moment, and three of the budgets above, "flat over 24 h", need a day of them.
`scripts/resource-pulse-footprint.sh` takes one reading and appends it, as a line, to
`~/.local/state/resource-pulse/footprint.tsv` (under `$XDG_STATE_HOME` instead when that is set). Its timer runs it
once an hour. Nothing runs it until you install both, from the checkout's root:

```bash
systemctl --user link "$PWD/systemd/resource-pulse-footprint.service" "$PWD/systemd/resource-pulse-footprint.timer"
systemctl --user enable --now resource-pulse-footprint.timer
```

`systemctl --user start resource-pulse-footprint.service` takes a reading at once, and this removes both:

```bash
systemctl --user disable --now resource-pulse-footprint.timer resource-pulse-footprint.service
```

The service runs the script through the extension's link, as the cockpit's unit runs its entry, so the extension must
be linked as [Adopting it, step by step](#adopting-it-step-by-step) says.

The log is tab-separated, and its first line names the columns:

| Column | What it holds |
|---|---|
| `time`, `epoch_s` | when the reading was taken: local time, and Unix seconds |
| `boot`, `uptime_s`, `suspends` | the kernel's boot id, the seconds since boot (`/proc/uptime`) and the count of suspends so far (`/sys/power/suspend_stats/success`) |
| `interval_s` | the seconds since the line before, when the machine was awake all that time |
| `checkout` | the checkout's version, as `git describe --tags --always` gives it |
| `claude_sessions` | the Claude Code sessions running: the `*.json` files in `~/.claude/sessions` (in `$CLAUDE_CONFIG_DIR` when that is set), counted by name and never opened |
| `sampler_since`, `cockpit_since` | when each service's unit last started, in Unix seconds |
| `sampler_cpu_ns`, `cockpit_cpu_ns` | systemd's count of each service's CPU time, `CPUUsageNSec` |
| `sampler_cpu_pct`, `cockpit_cpu_pct` | each service's CPU since the line before, in % of one core |
| `sampler_rss_kib`, `cockpit_rss_kib` | each service's resident memory, its process's `VmRSS` |
| `sampler_mem_kib`, `sampler_anon_kib`, `sampler_file_kib`, `sampler_peak_kib`, and the same for `cockpit_` | each service's cgroup: `memory.current`, the `anon` and `file` lines of `memory.stat`, and `memory.peak` |
| `shell_since`, `shell_rss_kib`, `shell_hwm_kib` | when GNOME Shell's unit (`org.gnome.Shell@<mode>.service`) started, and its process's `VmRSS` and `VmHWM` |
| `breaches` | the budgets the line breaks, comma-separated, such as `cockpit_rss_kib>49152`, or `-` |
| `shell_anon_kib`, `shell_swap_kib` | GNOME Shell's resident anonymous memory and its memory swapped out, its process's `RssAnon` and `VmSwap` |

Memory is in KiB. A value that cannot be read, or belongs to a unit that is not running, is `-`.

- **The CPU figures** are each service's `CPUUsageNSec` from one line to the next, over the time between them. A
  figure is left out where that time is not known to be awake time (the first line, a new boot, or a suspend in
  between), where it is under ten minutes, since a figure over a few seconds says more about where a service's 2 s
  sample fell than about its cost, and where the service restarted since the line before. A kernel without
  `/sys/power/suspend_stats` counts no suspends, and no kernel counts a hibernation there: the time asleep then
  reads as awake, and that line's CPU figures read low, never high.
- **Resident memory and the cgroup's memory differ.** `rss_kib` counts every page the process maps, shared libraries
  included, and is what the budgets are set on (`scripts/resource-pulse-cost.sh --rss-kib` reads the same). The cgroup
  counts what was charged to the service, its file cache included. `anon_kib` is the one to follow for a leak.
- **The budgets each line is held to:** the sampler's resident memory at most 8192 KiB, the cockpit service's at most
  49152 KiB, and each service's CPU under its budget with a watch held, 0.1 % and 0.15 %, since an hour mixes watched
  and unwatched time. A line that breaks a budget is still written; each budget it breaks is named on stderr, which
  is the unit's journal, and the script exits 1, so the unit is listed by `systemctl --user --failed` until a later
  line passes. Exit 2 means nothing was written: an argument (it takes none), no answer from `systemctl` within
  10 s, a state folder it cannot create, another run holding the log for 30 s, or a log it cannot write.
- **"Flat over 24 h"** is read from the lines, not judged by one: compare `sampler_rss_kib`, `cockpit_anon_kib` and
  `shell_rss_kib` a day apart, each with the same `since`.
- **GNOME Shell's resident memory can fall without anything being freed.** Under memory pressure the kernel swaps
  part of the shell out, and `shell_rss_kib` drops by what went to swap, as it does by the file pages the kernel
  reclaims. `shell_anon_kib` plus `shell_swap_kib` is the shell's anonymous memory wherever it is, so read a fall in
  `shell_rss_kib` against it.
- **The log stays small.** A line is about 250 bytes. Past 9000 lines, a little over a year of hours, the oldest are
  dropped, down to 8760.
- **Updating keeps the log.** Columns added since the first version, `shell_anon_kib` and `shell_swap_kib` so far, come
  after `breaches`, so that a log from before them reads as it did: its first line is widened to name them, and its
  earlier lines stay as they were, without them. Read the log by its column names, and take a line with fewer fields
  than the first line as one written before the last columns. A log whose first line names any other columns is set
  aside as `footprint.old.tsv` (replacing an earlier one), and a new log starts.
- **What it reads:** one `systemctl --user show` of the three units, the boot id, `/proc/uptime`, each unit's main
  process's status file, the services' cgroup memory files, the suspend count, and the names in the sessions folder.
  Never an argument list or an environment.
- **What it costs:** 30 to 45 ms of CPU a run on an 8-core laptop, most of it `systemctl`, `git` and bash starting,
  so about 0.001 % of one core over its hour, and 8.5 MiB at its peak.

## Tests

Resource Pulse has these twenty-three state tables, `scripts/test-resource-pulse*.sh`. Each asserts its own total,
and CI runs each one by name, as a step of its own. `scripts/test-repo-checks.sh` holds the totals this guide states,
and CI's steps, to every table.

- `scripts/test-resource-pulse-gjs.sh` (2000 checks): the `gjs -m` unit tests. Among them, the cockpit's composition
  is walked one pixel at a time along each length of the work area, for a sample of layouts.
- `scripts/test-resource-pulse-source.sh` (72 checks): what the extension's files say: the Shell glue's parse and the
  tiles', the measurer's whole load (it imports no St), the pure modules, the blocking-call scans, `metadata.json`,
  the module closure and the stat-only paths.
- `scripts/test-resource-pulse-cost.sh` (30 checks): `resource-pulse-cost.sh` and `resource-pulse-footprint.sh`,
  over a fake `/proc` and `/sys`.
- `scripts/test-resource-pulse-bus.sh` (86 checks): the D-Bus rows on a private bus: the sampler's test doubles (its
  sessions' and its checks queue's among them), the cockpit's D-Bus face and entry point, the clients of both, and
  where the extension takes the sessions from, and the checks queue the nested harness's replay service serves.
- `scripts/test-resource-pulse-cockpit-memory.sh` (8 checks): the cockpit service's memory over 1900 network samples
  with a watch held, in a copy of the service whose scheduler runs a hundred times faster: with its unit's allocator
  settings, with those and without the JS engine's compilers, where growth is judged, and with glibc's defaults as the
  control; and its own garbage collections, their pace and their drops of compiled code
  ([The cockpit service's memory](#the-cockpit-services-memory)). It runs for about three and a half minutes.
- `scripts/test-resource-pulse-cockpit-work.sh` (5 checks): what the cockpit service does for one network sample,
  counted under `strace`: the files it opens and lists, what else it names while it samples, and the processes it
  starts ([The work of one sample](#the-work-of-one-sample)). It needs `strace`, and a kernel that lets a process trace
  its own child: without them it stops with exit 2.
- `scripts/test-resource-pulse-units.sh` (51 checks): the services' systemd units, the footprint recorder's service
  and timer, and the services' refresh step, against a systemctl stub.
- `scripts/test-resource-pulse-status.sh` (67 checks): the status report, `scripts/resource-pulse-status.sh`,
  against gsettings, gnome-extensions and gnome-shell stubs.
- `scripts/test-resource-pulse-nested.sh` (68 checks): the nested-shell harness before anything starts: its usage,
  eval's run lookup, scenario, `checks <state>` and perf, the cards each pass judges, `perf --pointer`'s states and
  their verdict included.
- `scripts/test-resource-pulse-nested-runs.sh` (73 checks): the harness's stop and start, the supervisor's exit, and
  the run start prepares: its buses, environment, services, build, fixture, checks queue and monitor config.
- `scripts/test-resource-pulse-nested-check.sh` (55 checks): the harness's window, pointer and `check cockpit`,
  against stand-ins that answer for the nested shell.
- `scripts/test-resource-pulse-nested-signals.sh` (13 checks): what ends `check cockpit` and the stand-ins, and when:
  its TERMs, the exit trap and their own lifetimes.
- `scripts/test-resource-pulse-more-menu-check.sh` (96 checks): the "+N more" menu's check against a stand-in shell:
  its steps on a menu that behaves and on ones that do not, its exit statuses, and what ends it.
- `scripts/test-resource-pulse-functional-checks.sh` (22 checks): the functional checks' runner against a stand-in
  docker, and the script it runs in the container against a stand-in harness: what the container is given, how a check
  is judged, what is kept, and that a signal leaves no container
  ([Functional checks in a container](#functional-checks-in-a-container)).
- The compiled sampler's nine tables, each with its total under [The state tables](#the-state-tables).

`nameGuard.test.js` holds a sample to each of `lib/nameGuard.js`'s `SECRET_SHAPE_PATTERNS`, and a row fails when a
pattern has no sample there, so a new shape needs one.

`scripts/test-resource-pulse-gjs.sh` runs the `gjs -m` unit tests of `lib/`, of `PulseClient` (its JSON handling and
version-skew rows) and of `CockpitClient` (the skipped-unit rule and pull-on-suspicion, on fakes). Those rows run only
in a process started with no reachable bus, a config home that cannot exist and one fixed time zone
(`gnome-shell/tests/liveSessionBarrier.js`: `run.js` started any other way runs itself again behind them), so a fake a
row leaves out reaches no bus and no herdr socket, never the live session or system bus or the live herdr, and a row
that reads a local time reads it in the same zone on every machine. So run them through `gjs -m
gnome-shell/tests/run.js` or the table. It needs `gjs`, and stops with exit 2 without it. The card's two Pango rows, its
height and where its widest text fits, also need Pango's typelibs (`gir1.2-pango-1.0`) and the card's font, Ubuntu Sans
(`fonts-ubuntu`): without them those rows fail, never pass.

`scripts/test-resource-pulse-bus.sh` runs the rows that need a message bus. On a private bus of its own
(`dbus-run-session`, never the live session bus) it runs the sampler's test double (`gnome-shell/tests/serviceDouble.js`,
held to the program by the sampler bus table's conformance row), the client against it, the cockpit's D-Bus
face, the cockpit client against it and against a fake systemd that answers its StartUnit and unit read, and the real
`service/cockpit.js` (under a temp home, with no system bus; then with a herdr socket in its config home that counts
the connections made to it, where the service must make none, serve a `sessions` source of null and answer every
`FocusSession` `unknown-session`; then in fixture mode). It is **not fully hermetic**: the `service/cockpit.js` rows
read the host's real mount and route tables, and one expects the host's `/` to be listed as a local disk: a writable
root that is not a network share. It needs `gjs`, `timeout`, `setsid`, `dbus-run-session` (package `dbus-daemon`) and
`gdbus` (`libglib2.0-bin`): without any of them it stops with exit 2.

`scripts/test-resource-pulse-units.sh` covers the services' units: each unit's settings, `systemd-analyze verify` on
the shipped file (`%h` at a stand-in home), and the refresh step (its rule and its look after a restart),
against a `systemctl` stub, never the live user manager. It needs `systemd-analyze`; without it the verify rows say
so and pass with nothing verified, unless `CI` is set (GitHub Actions sets it), where the table fails instead.

`scripts/test-resource-pulse-status.sh` covers the status script, `scripts/resource-pulse-status.sh` (its sampler
questions included), against gsettings, gnome-extensions and gnome-shell stubs. It never touches the live session. It
needs `find`, `rg`, `gjs` (rows have GLib print a reply as `gdbus` would), util-linux's `setsid` (the Ctrl-C row)
and `timeout` (the usage row's bound), and it refuses to run as root (a row hides a file behind a directory that
root can still search): without them it stops with exit 2.

The four `scripts/test-resource-pulse-nested*.sh` tables run the nested harness, `check cockpit` included, against
stubs. They never touch the live session, and none starts a gnome-shell. Each needs `timeout`, util-linux's
`setsid` and `jq`, all but the signals table `find`, and the runs table `gjs`: without any of them a table stops
with exit 2. The signals table takes over a minute by design: its last row judges the stand-ins it abandoned on
purpose, once their lifetimes have passed.

**Run on a desktop**, the nested tables start bash scripts named `gnome-shell` and `gjs` as stand-ins, and end them
themselves. A table that was stopped leaves none past a minute; one killed outright can leave a stand-in for
up to an hour. A leftover is a process whose `readlink /proc/<pid>/exe` is bash and whose
`readlink /proc/<pid>/fd/255` is a script under a temporary directory. End it by its pid, never by name: the
live session runs real processes of both names.
