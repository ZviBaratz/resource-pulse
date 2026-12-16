#!/usr/bin/env bash
#
# scripts/test-resource-pulse-sampler-checks-work.sh
# ==================================================
#
# State table for what the sampler's reader of checks-gate's files (resource-pulse-sampler/src/checks/) does on one
# tick, counted at the kernel: the crate's probe, examples/checks_gate_ticks.rs, under strace, reading a gate laid out
# under a fixture root of the run's own. The probe ticks the reader once for each line it reads on stdin and writes a
# line for each tick, so a tick's work is every call from the line it read to the line it wrote. This table writes a
# line, waits for the probe's, changes the gate, and writes the next.
#
# The ticks, in order:
#   1. the first read: one check runs (its process alive under the root's /proc, its scope folder there) and three
#      wait; the run's folder also holds the gate's note beside its record, which is not read;
#   2. a tick with nothing changed;
#   3. a tick after a heartbeat of the first ticket, the touch by which a waiting call says it is still there;
#   4. a tick after the check ended: its record and note removed and its end journaled, as the gate does;
#   5. a tick with nothing changed and nothing running;
#   6. a tick after another machine's link made the gate's `machines/` folder and wrote the machine's file in it;
#   7. a tick with nothing changed, the machine's file there;
#   8. a tick after the link's heartbeat: the file replaced whole with only its times and its load moved, 6.2 to 6.3.
# Until tick 6 the gate has no folder of other machines at all, nor one of runs sent to them, as before any machine is
# set up.
#
# Every call that names a path is held exactly: the files a tick opens, the folders it lists (an open of a directory),
# and its other looks at a path by name, each list sorted, as a folder lists its names in an order of its own. A tick with
# nothing changed is held to its system calls too: one look at each of the queue's two folders and of the other
# machines' two, there or not, and one at the running check's scope folder while one runs. A ticket touched within the last minute is fresh still, so its time is not looked at
# (a `cargo test` row holds the look once it may have gone stale). The calls of the allocator (MEMORY_CALLS), which come
# when its heap happens to grow, are left out, and so is the fcntl(F_GETFD) by which Rust's standard library checks a
# file before closing it, in a debug build alone.
#
# Each change sets the folders it changed to a second of its own, a few seconds before the tick, as a change by the gate
# would leave them; were they within a clock step of the tick, the reader would read the gate again at the next tick
# too, as it is made to (a `cargo test` row's).
#
# "Could not run" is exit 2, never a pass: a missing tool, a strace that cannot trace a child here (a
# kernel.yama.ptrace_scope of 2 or more, a container without ptrace), a probe that could not be built or did not answer.
# The table asserts its own row total. Its runs take a few seconds after the build.
#
# Requires: bash, cargo, strace, timeout, awk, sort, paste, mkfifo, touch, date, sleep and mv. Needs the network the first time
# (crates.io). Refuses to run as root (exit 2).
#
# Usage: scripts/test-resource-pulse-sampler-checks-work.sh
#   CARGO_TARGET_DIR, CARGO_BUILD_JOBS   as for scripts/test-resource-pulse-sampler.sh

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="$(cd "$HERE/.." && pwd -P)"
SAMPLER_TABLE_LIB="$HERE/resource-pulse-sampler-table-lib.sh"
# shellcheck source=SCRIPTDIR/resource-pulse-sampler-table-lib.sh
source "$SAMPLER_TABLE_LIB" || { printf '\033[1;31mFATAL\033[0m: cannot source %s\n' "$SAMPLER_TABLE_LIB" >&2; exit 2; }
start_sampler_table
require_tools cargo strace timeout awk sort paste mkfifo touch date sleep mv

PROBE_NAME=checks_gate_ticks
PROBE_PATH="$CARGO_TARGET_DIR/debug/examples/$PROBE_NAME"
# The longest the build, a strace probe and the probe's answer to one line may take.
BUILD_LIMIT_SECONDS=600
RUN_LIMIT_SECONDS=60
ANSWER_LIMIT_SECONDS=10
ANSWER_POLL_SECONDS=0.05
# The allocator's calls, as an awk pattern: see the header.
MEMORY_CALLS='^(brk|mmap|munmap|mremap|madvise|mprotect)$'
# The calls that name a path, as an awk pattern.
PATH_CALLS='^(open|openat|openat2|creat|stat|lstat|newfstatat|statx|statfs|access|faccessat|faccessat2|readlink|readlinkat'
PATH_CALLS+='|mkdir|mkdirat|rename|renameat|renameat2|unlink|unlinkat|chdir|inotify_add_watch|connect)$'
# A tick with nothing changed: its calls in all, with a check running and with none. Each is two more than with the
# queue's folders alone: the looks at the other machines' two.
NO_CHANGE_RUNNING_CALLS=5
NO_CHANGE_IDLE_CALLS=4
# The bound on a tick that reads: so many calls a file it opens, a folder it lists and a path it looks at. A Rust
# toolchain's standard library chooses how many it spends on reading a file (open, a stat of the open file, a seek for
# the journal, its reads and the close) and on listing a folder (open, its reads of the entries and the close): the
# bound allows one or two more than when this was written.
MOST_CALLS_PER_FILE=7
MOST_CALLS_PER_LISTING=6
MOST_CALLS_PER_LOOK=1

# The fixture: the gate's runtime folder, journal, the running check's process and its scope, under ROOT.
ROOT="$WORK_DIR/root"
QUEUE_RELATIVE=run/checks/queue
RUNS_RELATIVE=run/checks/runs
RUNTIME_RELATIVE=run/checks
MACHINES_RELATIVE=run/checks/machines
REMOTE_RUNS_RELATIVE=run/checks/remote-runs
MACHINE_NAME=build-box
MACHINE_RELATIVE="$MACHINES_RELATIVE/$MACHINE_NAME"
# The other machine's load in its file, and at its heartbeat: both published as the whole number 6.
MACHINE_LOAD=6.2
MACHINE_HEARTBEAT_LOAD=6.3
JOURNAL_RELATIVE=state/checks/journal.tsv
RUN_PID=4100
RUN_START=912345
CHILD_PID=4200
CHILD_START=912400
SCOPE_RELATIVE="sys/fs/cgroup/checks.slice/checks-$RUN_PID-$RUN_START.scope"
RUN_RELATIVE="$RUNS_RELATIVE/$RUN_PID-$RUN_START"
RUN_NOTE_RELATIVE="$RUN_RELATIVE.inner"
PROCESS_STAT_RELATIVE="proc/$CHILD_PID/stat"
# The waiting calls' pids, the first in the gate's order first: they arrived in this order.
TICKET_PIDS=(5001 5002 5003)
# How long before the first tick each call arrived and the check started, in seconds, and the folders' times.
FIRST_ARRIVAL_AGE_SECONDS=600
RUN_AGE_SECONDS=300
FOLDER_AGE_SECONDS=10
MACHINE_JOB_AGE_SECONDS=240
MICROSECONDS_PER_SECOND=1000000

timeout "$RUN_LIMIT_SECONDS" strace -q -e trace=execve -o "$WORK_DIR/strace-probe" true 2>"$WORK_DIR/strace-probe.log" \
  || fatal "strace cannot trace a child here: $(cat "$WORK_DIR/strace-probe.log")"
timeout "$BUILD_LIMIT_SECONDS" env "${BUS_BARRIER[@]}" cargo build --locked --manifest-path "$MANIFEST_PATH" \
  --example "$PROBE_NAME" >"$WORK_DIR/build.log" 2>&1 \
  || fatal "cargo build --example $PROBE_NAME failed: $(tail -n 20 "$WORK_DIR/build.log")"
[[ -x "$PROBE_PATH" ]] || fatal "no probe at $PROBE_PATH after the build"

NOW_SECONDS="$(date +%s)" || fatal "date failed"
# journal_time <seconds since 1970>: the journal's time column, local time with its offset, as the gate writes it.
journal_time() { date -d "@$1" +%Y-%m-%dT%H:%M:%S%z; }
# journal_line <seconds> <event> <label> <pid> <run_s>: one journal line of the gate's fifteen columns, as
# a gate before its `repository` column writes it.
journal_line() {
  local time_text
  time_text="$(journal_time "$1")" || fatal "date cannot write the journal's time"
  printf '%s\t%s\theavy\t%s\tweb\t%s\t1536\t2.000\t\t%s\tyes\t%s\t\t\t\n' "$time_text" "$2" "$3" "$4" \
    "${5:+0}" "$5"
}
# date_folders <seconds>: sets both folders' times, as a change by the gate leaves them.
date_folders() {
  touch -d "@$1" "$ROOT/$QUEUE_RELATIVE" "$ROOT/$RUNS_RELATIVE" || fatal "cannot date the gate's folders"
}

# write_machine <checked_at seconds> <load1>: the other machine's file, written beside it and renamed into place, as its
# link writes it; its one job started at the same time at every write.
write_machine() {
  local job
  job="{\"label\":\"vitest\",\"project\":\"web\",\"started_at\":$MACHINE_JOB_STARTED_SECONDS,\"source\":\"other\""
  job+=",\"remote_run\":null}"
  printf '{"format":1,"machine":"%s","checked_at":%s,"reachable":true,"state_at":%s,"accepting":true,%s,"jobs":[%s]}\n' \
    "$MACHINE_NAME" "$1" "$1" \
    "\"refuses_because\":null,\"load1\":$2,\"load_limit\":14,\"cpus\":16,\"mem_available_mib\":21504,\"slots_total\":2,\"waiting\":0" \
    "$job" >"$ROOT/$MACHINES_RELATIVE/.tmp-$MACHINE_NAME" || fatal "cannot write the machine's file"
  mv "$ROOT/$MACHINES_RELATIVE/.tmp-$MACHINE_NAME" "$ROOT/$MACHINE_RELATIVE" || fatal "cannot rename the machine's file"
}

mkdir -p "$ROOT/$QUEUE_RELATIVE" "$ROOT/$RUNS_RELATIVE" "$ROOT/${JOURNAL_RELATIVE%/*}" "$ROOT/${PROCESS_STAT_RELATIVE%/*}" \
  "$ROOT/$SCOPE_RELATIVE" || fatal "cannot lay out the fixture root"
ticket_index=0
TICKET_RELATIVES=()
for ticket_pid in "${TICKET_PIDS[@]}"; do
  arrival_usec=$(( (NOW_SECONDS - FIRST_ARRIVAL_AGE_SECONDS + ticket_index) * MICROSECONDS_PER_SECOND ))
  ticket_relative="$QUEUE_RELATIVE/$arrival_usec-$ticket_pid"
  printf 'format=1\npid=%s\nstart_time=1\nkind=heavy\nlabel=check %s\nneed_mib=1536\nreason=run: npm test\n%s\n' \
    "$ticket_pid" "$ticket_pid" 'waits_on=run' >"$ROOT/$ticket_relative" || fatal "cannot write a ticket"
  TICKET_RELATIVES+=("$ticket_relative")
  ticket_index=$((ticket_index + 1))
done
FIRST_TICKET_RELATIVE="${TICKET_RELATIVES[0]}"
RUN_STARTED_SECONDS=$((NOW_SECONDS - RUN_AGE_SECONDS))
MACHINE_JOB_STARTED_SECONDS=$((NOW_SECONDS - MACHINE_JOB_AGE_SECONDS))
printf 'format=1\nkind=heavy\nlabel=npm test\nneed_mib=1536\nouter_pid=%s\nouter_start=%s\nstarted_at=%s\nscope_dir=/%s\nchild_pid=%s\nchild_start=%s\n' \
  "$RUN_PID" "$RUN_START" "$RUN_STARTED_SECONDS" "$SCOPE_RELATIVE" "$CHILD_PID" "$CHILD_START" >"$ROOT/$RUN_RELATIVE" \
  || fatal "cannot write the run's record"
printf '%s (npm) S 1 %s %s 0 -1 4194304 0 0 0 0 0 0 0 0 20 0 1 0 %s 0 0\n' "$CHILD_PID" "$CHILD_PID" "$CHILD_PID" \
  "$CHILD_START" >"$ROOT/$PROCESS_STAT_RELATIVE" || fatal "cannot write the run's process"
printf 'populated 1\nfrozen 0\n' >"$ROOT/$SCOPE_RELATIVE/cgroup.events" || fatal "cannot write the run's scope"
printf 'started=1\ncontained=yes\n' >"$ROOT/$RUN_NOTE_RELATIVE" || fatal "cannot write the run's note"
{
  journal_line "$((NOW_SECONDS - 1800))" started 'release build' 3001 ''
  journal_line "$((NOW_SECONDS - 1500))" ended 'release build' 3001 300.000
  journal_line "$RUN_STARTED_SECONDS" started 'npm test' "$RUN_PID" ''
} >"$ROOT/$JOURNAL_RELATIVE" || fatal "cannot write the journal"
date_folders "$((NOW_SECONDS - FOLDER_AGE_SECONDS))"

# The probe, under strace, its stdin a FIFO this table writes a line to for each tick.
mkfifo "$WORK_DIR/ticks" || fatal "mkfifo failed"
timeout "$RUN_LIMIT_SECONDS" strace -f -qq -s 100 -o "$WORK_DIR/trace" "$PROBE_PATH" "$ROOT" \
  <"$WORK_DIR/ticks" >"$WORK_DIR/answers" 2>"$WORK_DIR/probe.log" &
PROBE_RUN_PID=$!
exec 3>"$WORK_DIR/ticks"

# tick <n>: writes the probe a line and waits for its n-th answer.
tick() {
  local tick_number=$1 waited_polls=0 answer_count
  local most_polls
  most_polls=$(awk -v limit="$ANSWER_LIMIT_SECONDS" -v poll="$ANSWER_POLL_SECONDS" 'BEGIN { print int(limit / poll) }')
  printf 'tick\n' >&3 || fatal "cannot write the probe's tick $tick_number"
  while :; do
    answer_count=$(awk 'END { print NR }' "$WORK_DIR/answers")
    (( answer_count >= tick_number )) && return 0
    (( waited_polls++ < most_polls )) || fatal "the probe did not answer tick $tick_number: $(cat "$WORK_DIR/probe.log")"
    sleep "$ANSWER_POLL_SECONDS"
  done
}

tick 1
tick 2
touch "$ROOT/$FIRST_TICKET_RELATIVE" || fatal "cannot touch the first ticket"
tick 3
rm "$ROOT/$RUN_RELATIVE" "$ROOT/$RUN_NOTE_RELATIVE" "$ROOT/$PROCESS_STAT_RELATIVE" || fatal "cannot end the run"
printf 'populated 0\nfrozen 0\n' >"$ROOT/$SCOPE_RELATIVE/cgroup.events" || fatal "cannot empty the run's scope"
journal_line "$((NOW_SECONDS + 1))" ended 'npm test' "$RUN_PID" 301.000 >>"$ROOT/$JOURNAL_RELATIVE" \
  || fatal "cannot journal the run's end"
date_folders "$((NOW_SECONDS - FOLDER_AGE_SECONDS + 1))"
tick 4
tick 5
mkdir "$ROOT/$MACHINES_RELATIVE" || fatal "cannot make the gate's folder of machines"
write_machine "$NOW_SECONDS" "$MACHINE_LOAD"
touch -d "@$((NOW_SECONDS - FOLDER_AGE_SECONDS + 2))" "$ROOT/$MACHINES_RELATIVE" || fatal "cannot date the machines' folder"
tick 6
tick 7
write_machine "$((NOW_SECONDS + 1))" "$MACHINE_HEARTBEAT_LOAD"
touch -d "@$((NOW_SECONDS - FOLDER_AGE_SECONDS + 3))" "$ROOT/$MACHINES_RELATIVE" || fatal "cannot date the machines' folder"
tick 8
exec 3>&-
wait "$PROBE_RUN_PID" || fatal "the probe under strace ended with $?: $(cat "$WORK_DIR/probe.log")"

# The trace, read: one line a tick, `tick=<n> opened=<paths> listed=<paths> looked-at=<paths> calls=<n>`, each list
# sorted and separated by commas, every path without the fixture root. Then `started <thread or process>` for each the
# probe started after its first tick began, and `elsewhere <path>` for each path a tick named outside the fixture root.
# A call strace saw interrupted has a second line, `<... resumed>`, which is not counted.
# shellcheck disable=SC2016  # awk's own fields and variables.
TRACE_READER='
function path_of(call,   path) {
  # A stat of an open file names the empty path.
  if (!match(call, /"[^"]*"/) || RLENGTH == 2) return ""
  return substr(call, RSTART + 1, RLENGTH - 2)
}
function sorted_list(list,   count, items, i, j, swap, joined) {
  count = split(list, items, ",")
  for (i = 2; i <= count; i++)
    for (j = i; j > 1 && items[j - 1] > items[j]; j--) { swap = items[j]; items[j] = items[j - 1]; items[j - 1] = swap }
  joined = ""
  for (i = 1; i <= count; i++) joined = joined (i > 1 ? "," : "") items[i]
  return joined
}
function listed_with(list, entry) { return list (list == "" ? "" : ",") entry }
{ call = $0; sub(/^[0-9]+ +/, "", call) }
call ~ /^(<\.\.\.|\+\+\+|---)/ { next }
{ name = call; sub(/\(.*/, "", name) }
name == "read" && call ~ /^read\(0, / { in_tick = 1; tick_number++; opened = listed = looked_at = ""; calls = 0; next }
name == "write" && call ~ /^write\(1, / {
  if (in_tick)
    printf "tick=%d opened=%s listed=%s looked-at=%s calls=%d\n", tick_number, sorted_list(opened),
      sorted_list(listed), sorted_list(looked_at), calls
  in_tick = 0
  next
}
!in_tick { next }
name ~ /^(fork|vfork|clone|clone3|execve|execveat)$/ { print "started " (call ~ /CLONE_THREAD/ ? "thread" : "process") }
name ~ memory_calls { next }
name == "fcntl" && call ~ /F_GETFD\)/ { next }
{ calls++ }
name ~ path_calls {
  path = path_of(call)
  if (path == "") next
  if (index(path, fs_root "/") != 1) { print "elsewhere " path; next }
  path = substr(path, length(fs_root) + 2)
  if (name !~ /^open/) looked_at = listed_with(looked_at, path)
  else if (call ~ /O_DIRECTORY/) listed = listed_with(listed, path)
  else opened = listed_with(opened, path)
}
'
awk -v fs_root="$ROOT" -v memory_calls="$MEMORY_CALLS" -v path_calls="$PATH_CALLS" "$TRACE_READER" "$WORK_DIR/trace" \
  >"$WORK_DIR/ticks.read" || fatal "cannot read the trace"

# tick_field <n> <field>: what the reading of tick n says for the field.
tick_field() {
  awk -v tick="tick=$1" -v field="$2" '$1 == tick {
    for (i = 2; i <= NF; i++) if (index($i, field "=") == 1) { print substr($i, length(field) + 2); exit }
  }' "$WORK_DIR/ticks.read"
}
# joined <item>…: the items sorted and separated by commas, as the reading lists them.
joined() { printf '%s\n' "$@" | LC_ALL=C sort | paste -sd, -; }
# list_length <list>: how many paths a list of the reading holds.
list_length() { awk -v list="$1" 'BEGIN { print (list == "" ? 0 : split(list, items, ",")) }'; }
# most_calls_of_tick <n>: the bound on tick n's calls, from what it opened, listed and looked at.
most_calls_of_tick() {
  local opened_count listed_count looked_count
  opened_count="$(list_length "$(tick_field "$1" opened)")"
  listed_count="$(list_length "$(tick_field "$1" listed)")"
  looked_count="$(list_length "$(tick_field "$1" looked-at)")"
  echo $(( opened_count * MOST_CALLS_PER_FILE + listed_count * MOST_CALLS_PER_LISTING + looked_count * MOST_CALLS_PER_LOOK ))
}
# within_bound <calls> <bound>: "within" when the calls are a number no larger than the bound, else what they were.
within_bound() { if [[ "$1" =~ ^[0-9]+$ ]] && (( $1 <= $2 )); then echo within; else echo "$1 over $2"; fi; }
# answer <n>: the probe's line for tick n.
answer() { awk -v line="$1" 'NR == line' "$WORK_DIR/answers"; }

FOLDERS="$(joined "$QUEUE_RELATIVE" "$RUNS_RELATIVE")"
# The folders whose times every tick looks at: the queue's two and the other machines' two.
LOOKED_FOLDERS=("$QUEUE_RELATIVE" "$RUNS_RELATIVE" "$MACHINES_RELATIVE" "$REMOTE_RUNS_RELATIVE")

echo "The first read: three tickets, one run and its process, and the journal"
check "it lists the two folders" "$(tick_field 1 listed)" "$FOLDERS"
check "it opens each ticket, the run's record, its process's stat line and the journal" "$(tick_field 1 opened)" \
  "$(joined "${TICKET_RELATIVES[@]}" "$RUN_RELATIVE" "$PROCESS_STAT_RELATIVE" "$JOURNAL_RELATIVE")"
check "it looks at the four folders, the runtime folder, each ticket's time and the run's scope folder" \
  "$(tick_field 1 looked-at)" \
  "$(joined "${LOOKED_FOLDERS[@]}" "$RUNTIME_RELATIVE" "${TICKET_RELATIVES[@]}" "$SCOPE_RELATIVE")"
check "its calls are within the bound of what it reads" \
  "$(within_bound "$(tick_field 1 calls)" "$(most_calls_of_tick 1)")" within
check "it reads one check running and three waiting" "$(answer 1)" "read running=1 waiting=3 held=false latest=release build machines=0"

echo "A tick with nothing changed, and one after the first ticket's heartbeat"
for tick_number in 2 3; do
  check "tick $tick_number opens and lists nothing" "$(tick_field "$tick_number" opened)|$(tick_field "$tick_number" listed)" "|"
  check "tick $tick_number looks at the four folders, two of them not there, and the running check's scope" \
    "$(tick_field "$tick_number" looked-at)" "$(joined "${LOOKED_FOLDERS[@]}" "$SCOPE_RELATIVE")"
  check "tick $tick_number makes $NO_CHANGE_RUNNING_CALLS calls" "$(tick_field "$tick_number" calls)" \
    "$NO_CHANGE_RUNNING_CALLS"
  check "tick $tick_number reads nothing again" "$(answer "$tick_number")" \
    "unchanged running=1 waiting=3 held=false latest=release build machines=0"
done

echo "A tick after the check ended"
check "it lists the two folders" "$(tick_field 4 listed)" "$FOLDERS"
check "it opens the first ticket again, for its reason, and the journal, for what it gained" "$(tick_field 4 opened)" \
  "$(joined "$FIRST_TICKET_RELATIVE" "$JOURNAL_RELATIVE")"
check "it looks at the four folders, the runtime folder and each ticket's time" "$(tick_field 4 looked-at)" \
  "$(joined "${LOOKED_FOLDERS[@]}" "$RUNTIME_RELATIVE" "${TICKET_RELATIVES[@]}")"
check "its calls are within the bound of what it reads" \
  "$(within_bound "$(tick_field 4 calls)" "$(most_calls_of_tick 4)")" within
check "it reads nothing running, the queue held and the check's end" "$(answer 4)" \
  "read running=0 waiting=3 held=true latest=npm test machines=0"

echo "A tick with nothing changed and nothing running"
check "it opens and lists nothing" "$(tick_field 5 opened)|$(tick_field 5 listed)" "|"
check "it looks at the four folders alone, two not there: every ticket was touched within the minute" \
  "$(tick_field 5 looked-at)" "$(joined "${LOOKED_FOLDERS[@]}")"
check "it makes $NO_CHANGE_IDLE_CALLS calls" "$(tick_field 5 calls)" "$NO_CHANGE_IDLE_CALLS"

echo "A tick after another machine's file was written, its folder made"
check "it lists the machines' folder alone: the folder of runs sent elsewhere is not there" "$(tick_field 6 listed)" \
  "$MACHINES_RELATIVE"
check "it opens the machine's file alone" "$(tick_field 6 opened)" "$MACHINE_RELATIVE"
check "it looks at the four folders and the runtime folder, as the machines changed: the gate is there still" \
  "$(tick_field 6 looked-at)" "$(joined "${LOOKED_FOLDERS[@]}" "$RUNTIME_RELATIVE")"
check "its calls are within the bound of what it reads" \
  "$(within_bound "$(tick_field 6 calls)" "$(most_calls_of_tick 6)")" within
check "it reads the machine, the queue as before" "$(answer 6)" "read running=0 waiting=3 held=true latest=npm test machines=1"

echo "A tick with nothing changed, the machine's file there"
check "it opens and lists nothing" "$(tick_field 7 opened)|$(tick_field 7 listed)" "|"
check "it looks at the four folders alone" "$(tick_field 7 looked-at)" "$(joined "${LOOKED_FOLDERS[@]}")"
check "it makes $NO_CHANGE_IDLE_CALLS calls, as many as with no folder of machines" "$(tick_field 7 calls)" \
  "$NO_CHANGE_IDLE_CALLS"
check "it reads nothing again" "$(answer 7)" "unchanged running=0 waiting=3 held=true latest=npm test machines=1"

echo "A tick after the machine's heartbeat: its times and its load from $MACHINE_LOAD to $MACHINE_HEARTBEAT_LOAD"
check "it lists the machines' folder alone" "$(tick_field 8 listed)" "$MACHINES_RELATIVE"
check "it opens the machine's file once" "$(tick_field 8 opened)" "$MACHINE_RELATIVE"
check "it looks at the four folders alone" "$(tick_field 8 looked-at)" "$(joined "${LOOKED_FOLDERS[@]}")"
check "its calls are within the bound of what it reads" \
  "$(within_bound "$(tick_field 8 calls)" "$(most_calls_of_tick 8)")" within
check "the machine reads the same: nothing would be sent" "$(answer 8)" \
  "unchanged running=0 waiting=3 held=true latest=npm test machines=1"

echo "The trace, read (for the record: the rows above hold it)"
sed 's/^/  /' "$WORK_DIR/ticks.read"

echo "The whole run"
check "the trace holds eight ticks" "$(awk '/^tick=/ { count++ } END { print count + 0 }' "$WORK_DIR/ticks.read")" 8
check "no tick starts a thread or a process, or names a path outside the root" \
  "$(awk '/^(started|elsewhere) / { print }' "$WORK_DIR/ticks.read" | paste -sd' ' -)" ""

# This table's own total. The guide states it.
EXPECTED_ROWS=37

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
if (( PASS + FAIL != EXPECTED_ROWS )); then
  printf '\033[1;31m✗\033[0m row total: expected %d, ran %d — a check did not run\n' \
    "$EXPECTED_ROWS" "$((PASS + FAIL))"
  FAIL=$((FAIL + 1))
fi
(( FAIL == 0 ))
