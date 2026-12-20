# Changelog

All notable changes to Resource Pulse are recorded in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- The checks queue's tile says what the other machines run, after the laptop's own checks in its first line, so the
  tile keeps its size: each machine's jobs and their ages, or that it is idle, busy, or has not answered since a time,
  then its load and free memory. Where the line is short, the machines' figures give way first, then the rest in a
  fixed order, until the machines can give no more room; only then is the laptop's own label cut. A machine's
  tooltip says its slots, its load against its cores, its free memory and whether it would take another check now; a
  job's says its project and the session that sent it, which a click goes to. A machine's load that sits near a half
  keeps its whole number until the load is 0.2 past the half, so the number does not change at every line the
  machine's link writes.
- The Connections tile takes a click. The uplink opens Wi-Fi settings on a Wi-Fi link, or with no link while offline,
  and Network settings otherwise; the VPN opens the app the layout names, else Network settings; a mount that answers
  opens its folder in the default app for folders, handed the folder's address alone, so the shell never reads the
  mount. The SSH masters and a mount that does not answer take no click and no longer light under the pointer. A lit
  "Offline", on a plate or in the dropdown, opens Wi-Fi settings, or Network settings while the uplink is wired.
- A "+N more" line on the desktop takes a click: Sessions' opens a menu of the sessions it stands for, each with its
  state's mark, name, idle age and memory, and Connections' a menu of the mounts it stands for, each with its free
  space. A click on one goes where its own row would; a mount whose row takes no click is listed and takes none. The
  menu is an ordinary GNOME menu, so Esc, a click elsewhere and the arrow keys close and move through it; it opens
  below its line, or above it where there is more room above, and scrolls where it is taller than the room on that
  side, so a long list stays on the line's monitor; and it is built at the click and gone once it closes. A press on
  the line closes its menu, and the line's next click opens it again, however soon. The line lights under the pointer
  and its tooltip ends with "↗ a list of them". The dropdown's Sessions, itself a menu, opens none.
- The cockpit config may name the VPN's app, `"vpnApp": "<app>.desktop"`, by its desktop id; a value that is not one
  is a config error. A version older than the field ignores it, as any key it does not know, so an older cockpit
  service reads the same file. The template names none.

- The cockpit's functional checks run in a real GNOME Shell in a container, with no GPU, no seat and no logged-in
  desktop: `scripts/resource-pulse-functional-checks.sh` runs `check cockpit` without its measured step
  (`--no-budgets`, new) and a new check of the "+N more" menu, and CI runs both on a pull request that touches the
  extension. Nothing installed changes.

### Changed

- A part whose place no installed app opens takes no click: with no system monitor installed, the monitor, a lit wait
  or "Swapping", and a Heaviest row with no window show no hand and name no place, where they had pointed at
  Resources. A default app for folders that is a Flatpak or a Snap opens no mount, since its sandbox would read the
  path.
- The update restarts the cockpit service once, since `lib/cockpitConfig.js` and `lib/cockpitProtocol.js` now read
  `vpnApp`.

### Fixed

- The checks queue's tile counts every check again with checks-gate 0.4.0 and later. The sampler read the column that
  gate added after `detail`, the repository a check ran in, as the name of another machine, and left out each line
  that had one: the checks were missing from the tile's hour and from its last check while idle. Every line of the
  gate's journal is now read as this machine's, and the columns after the ones the sampler reads are ignored.
- A change in the checks queue no longer costs the shell a frame of its own. The sampler sends it just after a
  Sample, so drawing it at once painted a frame apart from that Sample's; the tile now draws it at the next Sample, in
  that Sample's frame, at most two seconds later. What a read answers, as the tile comes back into view, still shows
  at once. Nor does a change cost a second frame any more where it leaves another item last on one of the tile's
  lines, as the queue going idle or coming back does: GNOME Shell styles the last item shown again a moment after the
  change, so each of those lines now ends in an empty item that always stays.
- A checks gate whose folders cannot be read no longer looks like a quiet one. The gate's runtime folder, its queue or
  runs folder, a file in them, or its journal, refusing the sampler as a folder whose mode shuts its user out does, was
  read as empty, so the tile said "no checks running" and "none waiting" while checks might run and wait. The sampler
  now serves checks it could not read, which the tile draws as "no data", and its log says which path failed and why.
  It reads the gate again at each watched tick until it can, so the queue is drawn again at the tick after the gate
  can be read. A gate whose folders are not there is still no gate.
- A checks gate's folders for other machines that cannot be read no longer look like no machine. The gate's
  `machines/` or `remote-runs/` folder, or a file in them, refusing the sampler was read as empty, so the tile showed
  no other machine, as if none were linked, or lost where a check sent to one stands. The sampler now serves the whole
  checks as checks it could not read, which the tile draws as "no data", and its log says which path failed and why,
  as it does for the gate's own folders. Those folders not there still mean no other machine.

## [0.6.0] - 2026-12-15

### Added

- A click on the cockpit goes to what shows more of the thing clicked. A row of Heaviest brings its app's window
  forward, or opens Resources where it has none; a lit "CPU wait", "Mem wait", "IO wait" or "Swapping", on a plate or in
  the dropdown, opens Resources; and Resources starts on the page that matches: the processor's for CPU, memory's for
  memory, the applications' or the processes' for the rest. Resources already open comes forward on the page it was on.
- What takes a click now shows a hand, and its tooltip's last line says where the click goes: "↗ Resources", "↗ its
  window", "↗ its pane", "↗ the first, which has waited longest".
- The hourly footprint record logs GNOME Shell's anonymous memory and its memory swapped out, `shell_anon_kib` and
  `shell_swap_kib`, so a fall in the shell's resident memory that is only memory swapped out no longer reads as memory
  freed. They are the log's last two columns: an existing log is kept, its first line widened to name them, and its
  earlier lines stay as they were.
- A layout can name the checks queue's tile, `checks`, after `connections` in the machine group or in the agents
  group, for a machine whose heavy checks run under checks-gate. It says what runs and for how long, what waits next
  and how many, and for how long the queue has been held and why, over the gate's last hour; a check's click goes to
  the session that queued it. The plate of its group gains "Checks held", lit once nothing has run for five minutes
  with checks waiting. The tile needs a sampler that serves the queue: until the sampler first answers, the tile says
  "no data", as for a sampler that has not answered, and once an older sampler says there is no queue the cockpit is
  laid out once more without it. The template does not name it.
- The sampler serves the checks queue for that tile, read from [checks-gate](https://github.com/ZviBaratz/checks-gate)'s
  own files, and tells the extension only of a change the tile would draw, so a ticket's heartbeat sends nothing. It
  reads the files only while the tile is seen, on its own tick, or once for a `GetChecks` such as the status report's,
  with no thread or timer of its own, so a machine whose layout does not name the tile pays nothing for it. A check run
  from a Claude Code session in herdr names that session. The status report gains a `checks:` line: what runs and what
  waits, and for how long the queue has been held, or that the machine has no checks-gate, or that the sampler is too
  old to serve the queue.
- The checks the sampler serves name the other machines checks-gate sends checks to, read from the gate's own files, so
  the cockpit can show what a build server runs: whether it answers, and since when it has not, whether it would take a
  check and why not, its load against its limit, its free memory and its slots, and each job on it, with the session of
  a check sent there and where that check has got to. A machine's link rewrites its file about every 10 s; the sampler
  tells the extension only of a change the cockpit would draw, so a heartbeat, or a load that moves less than a whole
  number, sends nothing. A machine checks-gate has not set up costs two looks a watched tick, and nothing is read while
  no watch is held.
- The nested-shell harness draws the checks queue's tile: `start --checks fixture` serves the queue from a file of the
  run's own, which `checks <state>` rewrites with one of nine states (running, held, idle, no checks-gate and more),
  through the sampler or, with `--replay`, through the replay service; `start --checks gate` has the sampler read
  checks-gate's folders inside the run, made empty for tickets to be copied in. `perf` and `check cockpit` judge the
  tiles the run's fixture lays out, the checks queue's among them.
- The sampler takes `--sessions-fixture <file>`: it serves that file's sessions with no worker and no herdr, answers a
  focus at once with the file's reply, and follows a rewrite of the file at its next tick. The nested-shell harness
  starts its sampler on the run's fixture, so a nested shell still draws sessions without `--replay`.

### Changed

- A row of Heaviest says its name whole, what it reads in both rankings and whether it has no window, where it said the
  control group it was ranked as; and the same app's row in the other ranking lights with it.
- The Claude Code sessions come from the sampler, which reads them as the cockpit service did and brings a session's
  pane forward at a click as it did. The cockpit service no longer samples them: it runs its network and mounts
  sources alone, with its garbage collection kept on the same rule, so it holds less memory and takes less CPU. Its
  own FocusSession, kept for older extensions, answers `unknown-session`. An extension from before 0.5.0 then draws
  no sessions, so log in again after the update. The sampler asks herdr nothing until the cockpit service runs, so
  nothing at all on a machine without the cockpit.
- An update restarts the sampler once, and its histories fill again within five minutes, and the cockpit service
  once, since the cockpit service no longer samples the sessions and its layout reader in `lib/constants.js` now
  takes `checks`.
- The status report judges whether the Claude Code sessions are stale from the sampler alone, while it serves them,
  and its cockpit line then says "sessions from the sampler". It names a sampler too old to serve them, which leaves
  the sessions tile empty until it is rebuilt and restarted, and says to do both; for a sampler that does not answer
  in time it says the sessions cannot be judged. It no longer says the sessions come from the cockpit service.
- The tooltips on the monitor's now column spell out the short forms shown there before its five-minute peak: "37%
  busy" and "performance cores 58%, efficiency cores 12%" for CPU's "P 58 · E 12"; "24.1 GiB used of 30.3" and "1.6 GiB
  swapped, held in 0.4 GiB of memory" for memory's "swap 1.6 · 0.4 in RAM"; "stalled 12% of the last 10 s waiting for
  the CPU" for a meter's "cpu 12%".

### Fixed

- The nested-shell harness's `perf`, `check cockpit` and supervisor keep their clean-up whole when a signal lands at a
  bad moment: a TERM while a child process held the script's exit trap no longer runs the put-back twice; a second
  TERM to a run whose time is up no longer ends the supervisor's sweep early, leaving windows open and the run not
  marked ended; and a signal between the start of `check cockpit`'s perf pass and the line that records its pid no
  longer leaves perf running.
- The guide names the template's least work area as the cockpit computes it, 1280 × 662 side by side or 648 × 982
  stacked at the default text size, where it said 1229 × 664 and 619 × 984, and the monitor's small form from 662 px of
  height, where it said 664.
- After the cockpit is laid out again at another width, the first move of the pointer over the monitor's plots reads
  the moment under it on the new plot, where it read the slot as if the plot still stood where it was drawn last.

## [0.5.0] - 2026-12-12

### Added

- The extension can take the Claude Code sessions from the sampler as well as from the cockpit service: from the
  sampler whenever it serves them and has sampled them, from the cockpit service otherwise. The sampler serves none
  yet, so nothing drawn changes now; a later update can move the sessions source without a blank tile.
- Point at the monitor's plots to read a moment: one line through CPU, memory, the pressure strips and the agents
  track at the moment under the pointer, a dot on each trace, and what each read then, beside its own label: "28%",
  "24.1 GiB", "cpu 15%  mem 1%  io 34%  ·  7 working", and "8s ago · 14:02:28  ↗ Resources" under the plot. A gap
  says "no reading", and while the sampler is silent only the time is shown, saying since when there has been no
  data. The pointed lane's label turns white. Each lane's five-minute peak, which pointing at the lane showed, is now
  shown by pointing at its figure, meter or agents line beside the plot.

### Changed

- The cockpit stands up to 24 px above the middle of the room the top bar and any dock that reserves room leave it,
  as far as its 24 px margin above allows, where it was centred in that room. A dock at the bottom that reserves no
  room, as one that hides itself does, so covers less of it: on a 1920 × 1200 screen at 125 % it has 24 px above it
  and 70 below, where it had 47 and 47. How high it stands still depends on nothing but that room and its own height.
- The sampler's program holds new code that it does not run yet, so an update restarts the sampler once, and its
  histories fill again within five minutes. The cockpit service is not restarted.

## [0.4.0] - 2026-12-08

### Added

- The tooltip says what a session waits for: "waiting on you, 12m: permission prompt". The cockpit service now also
  reads the file Claude Code keeps on each running session (`~/.claude/sessions/<pid>.json`), so a session waiting for a
  permission, an answer or a dialog shows under "Waiting on you" even when herdr does not call it blocked, with the wait
  counted from when it began. A session without such a file, or whose file does not read, is shown as before.

### Changed

- The cockpit service does less to read the sessions. With 42 of them, 14 busy, in a home of over a thousand Claude Code
  projects, a full sample reads 43 files where it read 84, and looks for a transcript in 16 places where it looked in
  353. The files say which process is a session's and since when it rests, so only a busy session's transcript is looked
  for, and one in another project's directory is searched for once. herdr is asked for a pane's process only when
  its session has no file.

### Fixed

- A session's idle time no longer starts again when something other than the session writes to its transcript: a session
  at rest counts from when it came to rest. One idle for days could read as idle for minutes.
- On many starts the cockpit service's memory now climbs about half as fast. Its JS engine kept all the code it compiled
  there, and what goes with it: about 1 MiB more over a test of 14,400 samples, as many as 40 hours of a watched cockpit
  take, and still rising. The service now has it dropped once an hour, for about 1 % more CPU in the same test.

## [0.3.7] - 2026-12-06

### Added

- An hourly record of what Resource Pulse costs on a desktop. `scripts/resource-pulse-footprint.sh` appends one
  line of both services' CPU and memory, and GNOME Shell's memory, to `~/.local/state/resource-pulse/footprint.tsv`,
  and exits 1 when the line breaks a budget, so a leak or a costly change shows within the hour it starts and can be
  followed over days. Its timer, `systemd/resource-pulse-footprint.timer`, is opt-in: an update installs and starts
  nothing ("Following it over days" in the guide).

### Fixed

- The cockpit service's memory stays flat. Its anonymous memory climbed from 11.6 to 29.5 MiB in under seven hours with
  about 40 sessions, for two reasons. glibc kept memory the service had freed, in a malloc arena for each of its
  threads and, for herdr's replies, in the main heap: its unit now sets one arena, with blocks of 64 KiB and more
  mapped apart. And the search for a session's transcript through every Claude Code project directory left an object
  and an error for each directory until the next garbage collection: it now leaves neither, which also takes about a
  quarter off the service's CPU on a home with over a thousand projects. In an hour's test run at ten times the
  service's pace it held 11 to 14 MiB where 0.3.6 read 27 to 29. A new state table,
  `scripts/test-resource-pulse-cockpit-memory.sh`, guards both. The update restarts the cockpit service; the sampler is
  not restarted.

## [0.3.6] - 2026-12-06

### Removed

- The stylesheet's rules for the desktop card drawn before 0.2.0 and for the cockpit grid's cards, which no code
  has set since 0.3.0; an update straight from a release before 0.3.0 draws that release's card or grid without
  its padding, spacing, font and colours (and, from a release before 0.1.8, without its surface) from the next lock
  or blank until the next login.

### Fixed

- The waiting bay fades in over its full fifth of a second where the Sessions tile is short of room. Where the bay's
  first row became the last row the tile showed, St restyled that row a moment after the draw, which ended its fade
  and drew its amber edge and age at once.
- "Waiting on you" fades in to the end, on its plate and on the dropdown's line, as the pointer crosses it. A caption
  cell tracked St's hover, so the pointer entering or leaving it gave it a new style, which ended its fade, though no
  rule styles a hovered cell. Its tooltip shows, follows each Sample and hides as before. A waiting row's fade, and
  the top bar's mark's, still end early where the pointer enters or leaves the row or the indicator as they fade in:
  each lights under the pointer.
  Nothing restarts either service: no file the cockpit service loads changed.

## [0.3.5] - 2026-12-05

### Changed

- "Waiting on you" also counts a session that asked its question in prose, which herdr calls idle or done: a session
  waits on you when herdr says it is blocked, or when its herdr pane carries the `need_since` sidebar token. The count,
  the lit caption on its plate and in the dropdown, the top bar's mark and its fade, the waiting bay and its fade, the
  dropdown's line and the state strip's minutes all follow that rule. Without the token anywhere the cockpit draws
  exactly as before.
- The waiting bay puts the longest wait first: since `need_since` where a session has one, else since it went idle,
  as before. A waiting row's age shows that wait, and so does its tooltip ("waiting on you, 12m"); a click on "N
  waiting on you" goes to the first of that order.
- Lit "Waiting on you"'s tooltip gives each waiting session's question beside its name and wait, from the pane's
  `ask` sidebar token while the pane carries `need_since` (its first line, cut at 48 characters). An ask holding a
  control character, a character that hides or reorders text, or the shape of a credential shows as `—`.
- The cockpit service publishes, on each session row, whether it waits on you, its wait from `need_since` and its
  ask, and on the sessions source, how many wait. An extension older than these fields ignores them, except that
  the state strip of a session waiting by `need_since` shows those minutes as a wait. An extension that reads them
  draws an older service's sessions as before.

## [0.3.4] - 2026-12-04

### Changed

- "Waiting on you" fades in over a fifth of a second wherever it lights as a session starts waiting on you, as the
  top bar's mark does: on its caption plate, in the waiting bay of the cockpit's Sessions tile and of the dropdown's,
  and on the dropdown's line while the menu is open. Each fades its amber ground, edge or border in behind words that
  show at once. Everything else shows at once, as before: a new count, a session joining a bay already shown,
  anything going dark, what a covered tile or plate draws as it is revealed, what came while the overview was open,
  as it closes, and what was already waiting when the extension starts, at login or at an unlock.
- `perf` counts the caption plates' and the waiting bay's fades beside the mark's: each kind against its own changes
  that fade, each fade in at most 13 frames, and none started while its plate or tile is frozen. `check cockpit` has
  a step more, `waiting-fades-in`, which puts "Waiting on you" out and lights it again with the cockpit seen and holds
  that it fades in; and its lock path holds that it lights at once after an enable. A pass has 53 steps, where it had
  52.

## [0.3.3] - 2026-12-04

### Added

- The cockpit explains itself on hover: a caption says what it means and its reading, a lane of the monitor its
  five-minute peak, and "+N more" the sessions it stands for. A click on "N waiting on you" takes you to the session
  that has waited longest. With a desktop-icons extension over the desktop, the cockpit stays display-only, as
  before.
  - **The captions,** on a plate and in the dropdown, each show their reading and where they light, such as
    "CPU wait: stalled 24% of the last 10 s; lights from 25%". Lit, "N waiting on you" lists the sessions waiting,
    longest first; a plate's Stale names the sources it stands for and when each stopped.
  - **The click** on a lit "N waiting on you" goes to the session the waiting bay lists first, chosen at the click
    from what the cockpit holds; in the dropdown it closes the menu first, as a session row's click does. With
    nobody waiting by then, nothing happens. No other caption takes a click, and a lane's click still opens
    Resources.
  - **A lane's tooltip** gives its peak over the five minutes it draws and how long ago that was; while the sampler
    is silent, since when it has had no data, as the tile says.
  - **The captions, the lanes and "+N more" build nothing while nobody hovers them:** their lines are built at the
    enter and refreshed only while the part stays hovered, and shown again only when they changed. A row of
    Sessions, Heaviest or Connections keeps the lines made with it at each draw, as before. No `:hover` style is
    added, so an enter changes no pixel and starts no fade.

## [0.3.2] - 2026-12-01

### Changed

- A caption plate left showing between windows stays live: the cockpit's sessions, network and mounts keep their
  watched pace while it can be seen, so a lit caption on screen is never old. A covered plate is frozen and dimmed on
  its own, not with its group's tiles. While the cockpit is covered, a change of text size is read when it is next
  seen.

## [0.3.1] - 2026-11-29

### Changed

- An unlock, and the end of an idle blank, pause the shell for less. The cockpit's Sessions tile builds a row only
  for a session it lists, as its sessions arrive, where it built one inside `enable()` for every line its height
  could list. In the isolated nested shell at 1920 × 1112, with 42 sessions, `enable()` takes 22.4 ms in place of
  39.7, and the enable and the cockpit's first draw together about 46 ms in place of 56. A cockpit covered at the
  unlock builds its rows out of sight, and its reveal only draws, as before.
- The dropdown's Sessions tile is laid out and given its rows as the cockpit service first answers, with the menu
  closed, so its first open builds nothing.

## [0.3.0] - 2026-11-29

### Changed

- The cockpit is drawn anew: a caption plate over each group and a tile for each card, composed to fit the work
  area in one of three arrangements (the groups side by side, stacked, or every tile in one row on a very wide
  screen), where it was a grid of cells scaled to the screen.
  - **Where it is drawn.** With the template at the default text size, from a work area of 1229 × 664 side by side
    or 619 × 984 stacked, where the grid needed 1274 × 644. So an upright monitor and a narrow one now draw the
    cockpit, and a work area under 664 px high no longer does: it gets the desktop card top right, and one journal
    line naming both sizes.
  - **Nothing scales.** On a work area larger than the cockpit needs it keeps its size, centred, with more margin;
    the grid grew its cells up to double. The margin is 24 px, where it was 12.
  - **The sizes follow the text size.** Every length that holds text is measured on the cockpit monitor, and
    measured again when the text size, the font or the monitor's scale changes; the cockpit is then placed again at
    once. So larger text needs a larger work area (at text scaling 1.25, 1341 × 834 or 686 × 1086 stacked).
  - **A group's `columns` arranges nothing.** It is still read, so every `cockpit.json` loads as before. Every known
    card a layout names is drawn; under the grid a group's cards past `columns` × 3 got no cell.
  - **A card id the extension does not know takes no room,** and a group of such cards alone has no caption. Under
    the grid it kept an empty cell. `cockpit.json` may still name only `system`, `apps`, `connections` and
    `sessions`: the cockpit service refuses a file that names any other id, as before. So this arises only where
    the service knows an id that the code the shell has loaded does not, as between an update that adds a card and
    the next login.
  - **A layout that names no card the extension knows,** in that same case, gives the desktop card top right and a
    journal line, where the grid drew empty cells and no card.
  - **A layout of one group** can need more room than before: one group of all four cards is drawn from 1221 × 664
    or 619 × 942 stacked, where the grid drew it from 835 × 644.
- The system card's place in the cockpit is taken by the monitor tile: CPU and memory as traces on one five-minute
  plot with the pressure strips under them, the figures beside the present, and, where the layout has a sessions
  card, how many agents were working over the same five minutes. A click on it opens Resources, as a click on the
  system card did. The desktop card itself is drawn only where the cockpit is not.
- Heaviest takes the apps card's place, with the two rankings side by side and up to ten rows each; Connections
  the connections card's, as one line or a list; and the Sessions tile the sessions card's, listing the sessions by
  what each needs from you in the fewest columns that list them all, up to as many as the screen holds, where the
  card listed six. The number of columns is held, and changes only at three moments, never as a session comes or
  goes under the eye: as the cockpit is laid out, which a new text size, a dock or an edited layout does in view;
  as it comes back from behind a window or the overview; and at the sessions' first answer after an unlock or a
  login, just after the cockpit is drawn.
- Each group's caption is a plate that also carries its annunciators (CPU wait, Mem wait, IO wait, Swapping,
  Offline, Mount, Waiting on you with its count, Stale), lit as the top bar's mark and the dropdown's line are.
- The journal line for a cockpit its work area does not hold names the least work area with the groups side by
  side and the least with them stacked (the one-row arrangement is never named): `the cockpit needs a work area at
  least 1229x664, or 619x984 with its groups stacked, for this layout (it is 1024x736), so the card is drawn top
  right`. Where the layout names its monitor and there is more than one, it is written only once Mutter has said
  which monitor is which.
- At a login the cockpit is drawn once the shell has finished starting up, with its panels in the work area; until
  then the desktop card sits top right.
- The cockpit in view costs more CPU than the grid did, within its budget: in the nested shell at 100 % scaling,
  visible with busy input, it reads 0.264 % of one core over the disabled shell, the median of three runs, where
  0.2.5's grid reads 0.196 %, against the cockpit's 0.5 %; at 200 % the two read alike, 0.212 % and 0.229 %. Covered,
  every state `perf` measures against a budget is within it by its median. The state under a window that redraws 60
  times a second, budgeted at 0.3 %, was read by hand and is not resolved: the readings were about twice as noisy
  as the budget and did not tell this release from 0.2.5. The guide says what they do show, and that it is to be
  measured again with the next change to the cover check.
- An enable, which GNOME runs at every unlock and after every idle blank, takes three to four times as long as
  0.2.5's: timed inside the shell with 42 sessions on a 1920 × 1112 monitor, 40 to 46 ms by the median of twenty
  against 11 to 12 ms, and 49 to 78 ms for the first after a pause against 14 to 24 ms. Most of it is the Sessions
  tile building its rows. The guide's "What it costs" has every figure.
- The cockpit's text is read once inside each enable, about 5 ms of the figure above, and once before the next
  frame after the theme changes, 7 to 10 ms, however many stylesheets were loaded or unloaded in that frame: a
  change of text size, and other extensions being enabled at an unlock. Nothing is read on a Sample or a frame.
- The new cockpit is drawn from the next login, since the shell loads an extension's code once a login. Until
  then a running session keeps the grid as it looked: the stylesheet keeps the grid's rules, which no code sets
  any more, and a note at its end names them, to be cut in a later release.
- `check cockpit` and `perf` judge the tiles and plates. The check's `composition` step takes the `grid` step's
  place: the composition the extension keeps must be the one its own module gives for what the check reads, and
  every tile and plate must stand at its rectangle of it, each tile in the form it gives. `perf` wants an offscreen
  texture on every tile, the monitor's among them, and on every plate.
  - **A pass of `check cockpit` has 42 steps, where it had 40.** `composition-kept` wants the composition kept,
    the same object, the layer still placed by it and no count of the Sessions tile's columns decided, across a
    session renamed in the fixture (a `Changed`, which changes no input of a placement) and three Samples.
    `layer-rebuild` serves the layout edited, its first caption a letter shorter, and then put back, and each time
    wants the layer it found rebuilt, not replaced: its layout the cockpit client's, its plate reading the caption.
  - **Five steps judge more.** `composition` wants a count of the Sessions tile's columns held once the sessions
    are known, the tile's own, and lengths that are not stale; `lock-path` wants every tile and plate where it
    stood before the disable and the same count held, and then judges the layer and the composition again;
    `layer-readd` wants the desktop card drawn again and not frozen while the layout is away; `apps-rows` takes
    Heaviest's rows from the composition and is bad at none shown; `dropdown-text-size` judges the composition
    again at the size it sets, where a cockpit held back must have the desktop card back, and at the size it puts
    back.
  - **`perf` says cockpit where it said grid.** A state's line begins `<state>: cockpit`, a state that draws no
    layer reads `no-layer` where it read `no-grid`, and the messages say layer, cockpit or tile. A script that
    reads `perf`'s output by those words needs the new ones. Nothing is judged differently.

### Removed

- The grid's geometry and the cards it placed (`lib/cockpitGrid.js`, `cockpitCards.js`), with what only they used.
- The heaviest app's name beside each trace, in the cockpit. The system card showed the desktop card, which names
  the heaviest app by CPU and by memory on its traces' lines; the monitor tile's tracks stand alone, since Heaviest
  ranks the apps beside it. A layout with a `system` card and no `apps` card now names no app on the desktop.
- A state's count at 0 in the Sessions header, and a session row's memory bar. The sessions card showed working,
  waiting, idle and done at every count; the tile's header shows a state only while a session is in it. A row
  gives its memory as a figure alone.

### Fixed

- A larger text size no longer runs one cockpit card into the next
  ([#12](https://github.com/ZviBaratz/resource-pulse/issues/12)): the cockpit's sizes follow the text size, so
  larger text takes a larger work area instead.
  Nothing restarts either service: no file the cockpit service loads changed.

## [0.2.6] - 2026-11-29

### Changed

- The top bar's mark fades in over a fifth of a second when something starts needing you: the ring where nothing was
  lit, the disc where nothing or the ring was. A mark that lit between two frames was easy to miss. Everything else
  shows at once, as before: the mark going dark, the disc giving way to the ring, a new count, and what was already
  lit when the extension starts, at login or at an unlock, so what was lit before a lock never shows as new. With the
  desktop's animations turned off, in a remote session or without hardware rendering, it shows at once. Measured in a
  nested shell, a fade cost it about a hundredth of a second of work: about two hundredths of a percent of one core
  even at one fade a minute.

## [0.2.5] - 2026-11-29

### Changed

- A card counts as covered when the windows over it together hide all of it, not only when one window does: two
  windows tiled side by side over the cockpit now freeze and dim the cards between them, and release the watches
  nothing seen needs. Any part of a card left open, however thin, still counts as seen.

## [0.2.4] - 2026-11-29

### Changed

- The dropdown lists the sessions in the cockpit's Sessions tile, by what each needs from you: those waiting on you
  first, each with how long it has waited, then working, done, idle and unknown, each with its count. The list is as
  tall as it needs and no taller than the screen leaves the menu: a short list gives a short menu, and a long one
  takes the height the screen leaves, up to 560 px, a group cut short saying how many more. So a tall screen lists
  more than the old six, and a short one fewer: of 42 sessions, five of them waiting on you, two at 1280 x 800 and
  one at 1280 x 720, the rest counted under their groups' headings. A screen too short for the five group headings
  (at the default text size, one under about 650 px high; at a larger text size, a taller one) still runs the menu
  past its foot. It follows the text size: a new one with the menu open lays it out again at once, and the lit
  captions' line above it: a caption that lights with the menu open takes its room from the list at the next Sample,
  and gives it back when it goes out.

## [0.2.3] - 2026-11-28

### Changed

- The card draws its traces with less work. They move on every other Sample, while the figures and words beside
  them still change every Sample; they move at once at a Sample with no reading and the first with readings after
  it, and as the card is shown again (when the overview closes, or a covering window goes). On a monitor scaled
  above 100 % (125 %, 150 %, 200 %) they are drawn at half resolution and scaled up, which is a little softer there;
  at 100 % they are as sharp as before. The card in the dropdown and the cockpit's system card are the same card,
  and change with it.
- At 100 % scaling, a card in view costs no more CPU than before: about the same on its own, and a little less with
  the cockpit beside it. The guide's "What it costs" has the figures.

## [0.2.2] - 2026-11-28

### Added

- The top bar's mark is an amber disc with the count while a session waits on you (the cockpit's sessions source
  counts a blocked one), in place of the ring; from 100 it says 99, and the hover label and the dropdown the true
  count. The cockpit's captions join the machine's in the hover label and the dropdown's line, in one order:
  **N waiting on you** first, in dark words on amber, then CPU wait, Mem wait, IO wait and Swapping, then Offline,
  Mount, Machine stale (now also for the network or mounts source that answered and then stopped) and Agents stale
  (the sessions source). The line wraps onto more rows where its cells pass the card's width.
- `check cockpit` has a step more, `covered-follows`: covered, one session more blocked in the run's fixture must be
  counted by the disc, with every card still frozen and no watch held.

### Changed

- The extension holds the cockpit service's `Changed` subscription from enable to disable, whatever is seen; the
  watch is still held only while a card is seen or the dropdown is open. So covered, the mark and the captions follow
  the service at its unwatched pace (Offline within seconds, the waiting count within 60 s, 180 s on battery), and a
  layout edit made while the grid is held back, or a `cockpit.json` repaired, draws the grid as soon as the service
  hears it, with no dropdown, unlock or restart. What is heard while nothing is seen, in the overview too, is held
  and drawn at once when a card is seen again. Staleness pulls, and the dimmed repaint of a frozen card that draws
  the cockpit's sources, still wait for a cockpit card to be seen or the dropdown to be open.
- `check cockpit`'s `layer-readd` step gives the layout back with no dropdown opened: the grid must come back with
  nothing of the cockpit seen.

### Fixed

- A cockpit card, or the top bar's mark and captions, revealed 30 to 60 s after the cockpit was covered (90 to
  120 s for the mounts) no longer calls a source stale for a moment. A source sampled while the watch was held is
  judged against its unwatched pace once the watch is dropped, since the service samples it next only at that pace;
  one that truly stopped still reads stale, within three of its unwatched intervals.

## [0.2.1] - 2026-11-27

### Added

- The top bar has a mark: left of its graphs, an amber ring while the machine is waited on (CPU wait, Mem wait, IO
  wait), is swapping, or its sampler has gone silent (Machine stale). Each of the first four stays lit until it has
  read false on five Samples in a row (10 s). All five start afresh at each enable, and so at each unlock: a sampler
  already silent then lights nothing until it has answered. The hover label names the lit captions after its summary,
  and the dropdown starts with them, each in an amber outline (on a light menu a darker amber, wherever it contrasts
  more with the menu), above its card. The mark's slot keeps its width, lit or not, so the indicator is 24 px wider
  for every user.

### Changed

- The extension reads each Sample's time, swap and pressure while the card is covered too, for the mark, and the
  card's amber swap line is judged over the same Samples, so it is right at once after a reveal.
- Covered with idle input, the extension costs more than 0.2.0, and more than its budget: with the cockpit in the
  nested shell it reads 0.090 % of one core over the disabled shell, the median of three runs, 0.010 over the
  0.08 % budget, where 0.2.0 reads 0.053 %. Timed inside the shell, reading each Sample's time, swap and pressure
  while the card is covered adds about 0.06 ms a Sample, 0.003 % of one core, less than the pair can resolve (about
  0.03 %). Every other state measured is within its budget. The guide's "What it costs" has every figure.

## [0.2.0] - 2026-11-27

### Added

- `scripts/resource-pulse-nested.sh start --no-cockpit` starts no cockpit service, so the nested shell draws only the
  desktop card, and starts a stand-in for systemd in its place, which answers the extension's `StartUnit` as a
  default install with no cockpit does: the cockpit's start skipped, never retried. `perf` on such a run measures the
  card alone: the same states and count budgets, no grid in any state, the grid's budgets not judged, and the
  fallback timers judged, since the cover check's is the card's own. `check cockpit` refuses it. The replay service
  and the stand-in share one guard that keeps each to its run's private bus.
- `scripts/resource-pulse-nested.sh start --monitor-scale <scale>` puts the nested monitor at a scale, from 1 to
  4, as its mode lists them (fractional ones too), through a monitor config in the run's own config home. `start`
  stops a run that is not at the scale asked for, naming the scales the mode takes. The stage is the size over the
  scale, and `check cockpit`'s pointer rest point and `perf`'s header follow it. The replay's idle input is now CPU
  0.2–1.5 %, under one device pixel of the top bar's graph at any scale up to 4: at 1–4 % a scaled top bar drew
  every Sample, so a covered card at idle input broke its frame budget at scale 2.
- While the sampler publishes its pressure history, each resource has a pressure strip under the traces, on their
  five minutes: 30 cells of 10 s, each the highest band of its five Samples, amber from 25 %, and blank only where
  none of the five has a reading. Each meter stands beside its strip, and the time axis runs under the strips.
  Without that history the axis closes the traces and the meters stand in a row at the bottom. Both forms are the
  same size, and before the sampler's first state, as after each unlock, the card draws the one with strips.

### Changed

- The cockpit service's budget with a watch held is now under 0.15% of one core with about 40 sessions, from
  0.1%. It read 0.132% with 38 sessions, and the guide says where that goes. Without a watch the budget stays under
  0.05%; it read 0.030%.
- The desktop card is drawn in a compact form: a five-minute trace each for CPU and memory, the heaviest app by each
  on its trace's label line, the figures now in a column beside the traces, and the three pressure meters. The
  dropdown's card and the cockpit's system cell draw the same card. It is 286 px high at the default text size,
  where it was about 158, so the dropdown is taller by the same. The "heaviest" line and the memory bar are gone:
  each trace names its heaviest app.
- Visible, the compact card costs more than the card it replaces, and more than its budget: with the card alone on
  screen in the nested shell it reads 0.264 % of one core over the disabled shell, 0.014 over the 0.25 % budget for
  a visible card, where 0.1.11's card reads 0.185 %. Covered it is within its budgets, and with the cockpit visible
  within the cockpit's 0.5 %. The guide's "What it costs" has every figure.
- A gap in a trace, a Sample with no reading, is hatched, never bridged. A condition the machine is in is drawn
  amber: a pressure meter and its percentage from 25 % of `avg10`, and the "+ X on disk" line while swap on disk
  grows by 1 MiB or more over 10 s.
- The card's text follows GNOME's text size and the shell's font, so the card grows with them: its text, the
  padding at its sides, its column of figures and, where the memory figure's lines need the room, its traces'
  height. The plots' width, the strips and the gaps between its parts stay fixed.
- A row of the cockpit grid is never shorter than the system card at the default text size, so the template's
  least work area is 1274 × 644, where it was 1274 × 636, and a layout of three rows needs 952 px of height,
  where it needed 940. A 1280 × 720 panel still draws the template, under its top bar too.

## [0.1.11] - 2026-11-26

### Changed

- The update restarts the cockpit service once, since its sessions source changed.

### Added

- The cockpit service keeps an hour of each Claude session's state, a cell a minute, and publishes it in each session
  row as `stateHistory`: one letter a minute, the oldest first, the current minute last. A minute with no sample
  repeats the cell before it. A history belongs to a pane and its Claude session id, lives only as long as the
  service, and is kept while herdr is not running. No card draws it yet. An extension older than this ignores the
  field, and this one reads a service older than it as publishing no history. The nested harness's fixture gives
  every session a history.

## [0.1.10] - 2026-11-26

### Changed

- The histories count time, not ticks: a stall or a suspend shows in the graphs at its real width, as one gap for
  each 2 s tick missed, at most the whole five minutes, where it was one gap or none. The stall is counted on the
  tick grid and the suspend on `CLOCK_BOOTTIME`. Each Sample that appends says how many ticks it missed
  (`appendedHistory.missedTickCount`, protocol 1), and the extension widens its own gap to match; from a sampler
  that does not say, it keeps its one gap. An update restarts the sampler once.

## [0.1.9] - 2026-11-26

### Changed

- The sessions card and the dropdown order the sessions by urgency, so a session waiting on you is never hidden
  behind a session that is not waiting on you: first those waiting on you, the longest wait first; then those
  working, the largest memory first; then done, idle and unknown, each the most recently active first. A session
  missing the one value its group is ordered by (memory for working, idle age for the others) goes last in that
  group. The cockpit service still publishes them by memory, so an extension older than this release draws what it
  drew. The nested harness's `check cockpit` asks the card for its first sessions by urgency.

## [0.1.8] - 2026-11-26

### Changed

- CPU is drawn in a brighter teal, `#30adc4`, and memory in a brighter purple, `#a85fc9`, in the top-bar graphs and
  on the card, wherever it is drawn (on the desktop, in the dropdown, and in the cockpit's system cell), in place of
  `#2190a4`, which read slightly grey, and `#9141ac`, which was dark on the card's surface. The apps card's bars stay
  neutral. A working session and a VPN that is up take the same teal.
- The card and every cockpit card have a new surface: a dark vertical gradient with a faint highlight along the top
  edge, a faint border and rounder corners, with no shadow. Their sizes and rows are as before. The new look comes
  with the next login; until then the desktop keeps the earlier one.
- The update restarts the cockpit service once, since it loads `lib/constants.js`, whose lengths, colours, opacities
  and icon names for the card, the top-bar graphs and the cockpit's grid and cards moved to `lib/drawingConstants.js`,
  which only the shell loads. A later change to how they are drawn restarts no service.

## [0.1.7] - 2026-11-26

### Changed

- The update restarts the cockpit service once, since its mounts source changed.

### Added

- Each mount the cockpit service publishes says why it has no sizes, in `noSizesReason`: its query failed
  (`query-failed`), it did not answer in time (`no-answer`), the filesystem gives none (`not-reported`), or the query
  is refused with permission denied (`not-permitted`). A client can then tell a share that is down or hung, the first
  two, from a filesystem with no size to report or one this user may not query. The cards do not draw it yet, and an
  extension older than the field ignores it. The nested harness's share without sizes says `no-answer`.

## [0.1.6] - 2026-11-26

### Added

- The sampler keeps and publishes five minutes of PSI `some avg10` for cpu, memory and io, in percent, beside its
  CPU and memory histories: whole in `GetState`'s `histories.pressureAvg10`, and each Sample's values in
  `appendedHistory.pressureAvg10`. The protocol stays 1 and every key it had keeps its place. The extension keeps the
  three histories, and from a sampler that does not publish them holds them as not published rather than as gaps.
  An update restarts the sampler once, and its histories fill again within five minutes.
- The nested harness's replay sends the pressure histories, and plays a fourth scenario, `strained`: busy's CPU walk
  under a 150 s cycle in which cpu and io pressure rise past 25 % and then 50 % and come back, while swap on disk grows
  by 1 MiB a tick (5 MiB in 10 s) and then stops.

## [0.1.5] - 2026-11-26

### Changed

- The nested harness's cockpit fixture fills every list: 42 sessions in every state, named as a busy desk's are (the
  longest 32 characters, some sharing a name), and seven mounts, one a share whose sizes did not answer, so the
  sessions and connections cards draw their `+N more` lines. Its replay ranks ten apps by CPU and ten by memory, as
  the sampler publishes. `check cockpit` opens the dropdown asking for the six session names its card shows, and
  `perf` measures the cards with their lists full.
- The update restarts the cockpit service once, since its mounts source changed.
- The cockpit service publishes a mount's total exact, and its free space, on a filesystem of 10 GiB or more, to the
  tenth of a GiB the connections card draws, so free space moving within a tenth sends no `Changed` and no client
  parses one for it. A smaller filesystem's free space is published exact, so its bar stays true. The drawn text and
  tooltip are the same as from the exact sizes.

### Added

- The connections card lists the local disks, each with its free space, a bar of the space used and a disk's icon:
  the root filesystem, and `/home` unless it is beside a `/` row on the same device (a btrfs subvolume of the
  root's device, or a bind mount of a directory of `/`). A disk mounted read-only, such as an image-based system's
  root, is not listed, since nothing on it can fill, and an automount point is never a local disk. A full disk is a
  common reason a build or a session fails, and nothing showed it before. The cockpit service publishes them as
  mounts of a new kind, `local`, which an extension older than this release leaves out of its list, keeping its
  order. The local disks come first, then the other mounts by mount point, so on a desk with four or more other
  mounts the card now shows the local disks in place of the last of them (five or more where only `/` is listed).
  The nested harness's fixture gains the two, so its connections card shows five mounts and `+4 more`.

## [0.1.4] - 2026-11-26

### Changed

- The cockpit grid is drawn wherever the columns and rows the layout uses fit the work area, each column wide enough
  for the cards' content. Every layout needed 1802 × 1014 before; the template now needs 1274 × 636, so a 1536 × 960
  laptop panel draws it, under its top bar too. A layout of three rows needs 940 px of height, and one of four columns
  1691 to 1736 px of width. On a work area smaller than 1920 × 1080 the cells keep their 420 × 300 while the grid
  fits inside a 12 px margin, and shrink just enough where it does not.
- The grid is centred on the rows it uses, so on a monitor that drew it before it sits lower: 162 px at
  1920 × 1080 for the template. Between 1802 and 1919 px of width the template's cells are 420 px wide, not 394 to
  419.
- The journal line for a grid that does not fit names the length that is short for the layout, such as `the cockpit
  grid needs a work area at least 940 px tall for this layout (it is 1536x928)`.
- The update restarts the cockpit service once, since it loads `lib/constants.js`, which lost the grid's unused
  0.5 scale floor.

### Added

- The nested harness's `start --monitor-size <width>x<height>`, from 640x480 to 7680x4320, so the cockpit can be
  checked at a laptop's size.

## [0.1.3] - 2026-11-25

### Changed

- The sessions card's header shows the unknown state's icon and count only while a session is in it. Working,
  blocked, idle and done still show at 0, so they keep their places. While no session is unknown, the header is one
  icon and count narrower.

## [0.1.2] - 2026-11-25

### Changed

- While a client watches the cockpit, two of every three sessions samples are **snapshot ticks**: one
  `session.snapshot` request, with the rows rebuilt from it and from the last full sample's facts. A snapshot tick
  reads no `/proc` file, stats no transcript, and asks herdr nothing per pane. State, name, account and context still
  refresh every 10 s. Idle age and memory refresh with each full sample, about every 30 s. A tick that changes nothing
  drawn publishes nothing. Measured with 37 sessions, a snapshot tick costs about 4 ms of CPU and a full sample about
  14 ms, so the watched sessions cost falls from about 0.15 % to about 0.08 % of one core. A new session, or a Claude
  restarted in its pane, gets a full sample at once.
- Session memory is read at every full sample. 0.1.1's separate 30 s memory refresh is folded into it.

## [0.1.1] - 2026-11-25

### Changed

- The cockpit service samples the network every 60 s and the mounts every 120 s while no client watches the
  cockpit (10 s and 30 s while one does, as before). Nothing draws them then, and the first watch samples every
  source at once, so a grid that appears draws fresh data. Measured on the live desktop with 39 sessions, the
  service read 0.21 % of one core unwatched, against its 0.05 % budget, and the 10 s network cadence was most of
  that budget on its own.
- The sessions source reads each session's memory (`/proc/<pid>/status`) at most every 30 s while its Claude
  process keeps its pid, instead of at every sample; the row shows the last reading in between. That is one of the
  two `/proc` reads each session cost a sample.

## [0.1.0] - 2026-11-25

The first public release.

### Added

- The GNOME Shell extension `resource-pulse@zvibaratz.github.io`, for GNOME Shell 50 on Wayland: CPU and memory
  graphs in the top bar, a desktop card with swap, pressure and the heaviest apps, a dropdown, and an optional
  cockpit that draws a grid of cards (system, apps, connections, sessions) on one monitor.
- The sampler, `resource-pulse-sampler` 0.1.0, a Rust program run as the systemd user unit `resource-pulse.service`,
  serving `io.github.zvibaratz.ResourcePulse1` on the session bus.
- The cockpit service, `service/cockpit.js`, run under `gjs` as the opt-in unit `resource-pulse-cockpit.service`,
  serving `io.github.zvibaratz.ResourcePulse.Cockpit1`, and its config template,
  `examples/resource-pulse-cockpit.json.template`.
- The scripts that build and install the sampler, refresh the running services after an update, report their status,
  measure their cost, and run a nested GNOME Shell for trying changes.
- 16 state tables, `scripts/test-resource-pulse*.sh`, three tables for the repository's own checks, and CI that runs
  them all with the sampler's `cargo fmt`, `clippy` and `doc` checks, every pre-commit hook and gitleaks.
- The README and the user guide, `docs/guide.md`. The licence is GPL-2.0-or-later.

[Unreleased]: https://github.com/ZviBaratz/resource-pulse/compare/v0.6.0...HEAD
[0.6.0]: https://github.com/ZviBaratz/resource-pulse/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/ZviBaratz/resource-pulse/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/ZviBaratz/resource-pulse/compare/v0.3.7...v0.4.0
[0.3.7]: https://github.com/ZviBaratz/resource-pulse/compare/v0.3.6...v0.3.7
[0.3.6]: https://github.com/ZviBaratz/resource-pulse/compare/v0.3.5...v0.3.6
[0.3.5]: https://github.com/ZviBaratz/resource-pulse/compare/v0.3.4...v0.3.5
[0.3.4]: https://github.com/ZviBaratz/resource-pulse/compare/v0.3.3...v0.3.4
[0.3.3]: https://github.com/ZviBaratz/resource-pulse/compare/v0.3.2...v0.3.3
[0.3.2]: https://github.com/ZviBaratz/resource-pulse/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/ZviBaratz/resource-pulse/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/ZviBaratz/resource-pulse/compare/v0.2.6...v0.3.0
[0.2.6]: https://github.com/ZviBaratz/resource-pulse/compare/v0.2.5...v0.2.6
[0.2.5]: https://github.com/ZviBaratz/resource-pulse/compare/v0.2.4...v0.2.5
[0.2.4]: https://github.com/ZviBaratz/resource-pulse/compare/v0.2.3...v0.2.4
[0.2.3]: https://github.com/ZviBaratz/resource-pulse/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/ZviBaratz/resource-pulse/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/ZviBaratz/resource-pulse/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/ZviBaratz/resource-pulse/compare/v0.1.11...v0.2.0
[0.1.11]: https://github.com/ZviBaratz/resource-pulse/compare/v0.1.10...v0.1.11
[0.1.10]: https://github.com/ZviBaratz/resource-pulse/compare/v0.1.9...v0.1.10
[0.1.9]: https://github.com/ZviBaratz/resource-pulse/compare/v0.1.8...v0.1.9
[0.1.8]: https://github.com/ZviBaratz/resource-pulse/compare/v0.1.7...v0.1.8
[0.1.7]: https://github.com/ZviBaratz/resource-pulse/compare/v0.1.6...v0.1.7
[0.1.6]: https://github.com/ZviBaratz/resource-pulse/compare/v0.1.5...v0.1.6
[0.1.5]: https://github.com/ZviBaratz/resource-pulse/compare/v0.1.4...v0.1.5
[0.1.4]: https://github.com/ZviBaratz/resource-pulse/compare/v0.1.3...v0.1.4
[0.1.3]: https://github.com/ZviBaratz/resource-pulse/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/ZviBaratz/resource-pulse/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/ZviBaratz/resource-pulse/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/ZviBaratz/resource-pulse/releases/tag/v0.1.0
