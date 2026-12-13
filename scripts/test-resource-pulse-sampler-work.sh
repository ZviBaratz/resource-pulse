#!/usr/bin/env bash
#
# scripts/test-resource-pulse-sampler-work.sh
# ===========================================
#
# State table for what the compiled Resource Pulse sampler (resource-pulse-sampler/) does for one Sample, and for one
# sessions sample, counted at the kernel: the real debug program under strace, printing Samples of a fixture root
# (--print --fs-root, so it opens no bus), in a run of its own without the sessions and in one with them
# (--with-sessions). The counts are the files it opens, the directories it lists, its stats, its herdr requests, its
# system calls and the processes and threads it starts. None of them moves with the host's load, so a change that adds
# work shows here where a CPU percentage would hide it.
#
# A Sample's work is every call from the line before it to its own line: the program sleeps, reads and prints. The first
# Sample is not judged: it also reads what the program needs once (the CPU topology, the apps' names). A Sample that
# lists a directory holds an app scan, which walks the cgroups; the others are plain. The program takes an app scan
# every 30 Samples, and one about a second after its first.
#
# Every call that names a path is held exactly: a Sample's opens, and its other looks at a path by name. The count of
# all its system calls is held to a bound, since a Rust toolchain's standard library chooses how many it spends on
# reading a file: six when this was written (open, stat of the open file, seek, two reads, close), and the bound allows
# one more. Three kinds of call are left out of that count, so that it is the installed program's: the writes of the
# Sample's line, which only --print makes; the allocator's (MEMORY_CALLS), which come when its heap happens to grow; and
# the fcntl(F_GETFD) by which Rust's standard library checks a file before closing it, in a debug build alone.
#
# The run with the sessions samples the same changing desk of 42 Claude Code sessions as the cockpit work table, served
# by the same fake herdr (scripts/resource-pulse-desk-lib.sh, whose header says what the kinds of sessions sample are,
# and what of their work follows the desk and is taken off the counts): every session but one has a session file and a
# live process of its own, the one without is read through herdr, and the transcript of one at work is not in its own
# project's directory. So its rows are that table's, with one difference: the program dates a transcript by one stat,
# which also finds it missing, where the service tests for it and then stats it.
#   - The program samples the sessions on every fifth tick, as while a client watches them, and its ages of what it
#     remembers keep their ratios to the tick (see sessions_ages.rs), so every third sample is a full one, as shipped. A
#     process answer is asked for again after 60 turns, skipped ones among them. The run has half as many samples, and
#     a turn every half second, which no sample takes on a host that is not several times slower than an 8-core laptop.
#   - The fixture root is a copy, with the /proc folders of the sessions' stand-in processes linked into it, and with a
#     mains supply and a battery laid out as the kernel lays them out.
#   - Each call is told by its thread, strace's first column. The thread that started is the loop's: it reads the
#     Samples' files and, at a sessions turn, whether the mains supply gives power. The only other is the sessions
#     worker, which does everything else of a sessions sample.
#   - What the loop does for a turn comes after its Sample's line, so it is in the work of the Sample after it. The
#     first turn also lists the supplies and starts the worker, and the bound is not held to that one. The calls by
#     which a thread waits for the other or wakes it (THREAD_WAIT_CALLS) are left out of the count: how many there are
#     goes by which of the two is first.
#   - A turn that finds the sample before it still running is skipped, as it is in use, before it reads anything: it
#     leaves no mark in the trace. At this pace no turn is skipped, so the rows count one look at the supply for each
#     sample, and would see one made while a sample runs; that a skipped turn makes none is a `cargo test` row's.
#
# Its row helpers, the barrier and the build of the debug program are scripts/resource-pulse-sampler-table-lib.sh's.
# Nothing here touches the live session bus, the live herdr or the live ~/.claude: every program run is behind
# BUS_BARRIER, and the sessions are read in a home and on a socket of the run's own.
#
# "Could not run" is exit 2, never a pass: a missing tool, a strace that cannot trace a child here (a
# kernel.yama.ptrace_scope of 2 or more, a container without ptrace), a stand-in process that is not in a terminal's
# foreground, or a program that could not be built, is fatal. The table asserts its own row total. Its runs take about
# twenty seconds.
#
# Requires: bash, cargo, strace, timeout, awk, find, sort, head, gjs (the fake herdr) and util-linux's script (bsdutils:
# the stand-in's terminal). Needs the network the first time (crates.io). Refuses to run as root (exit 2).
#
# Usage: scripts/test-resource-pulse-sampler-work.sh
#   CARGO_TARGET_DIR, CARGO_BUILD_JOBS, RUST_TEST_THREADS   as for scripts/test-resource-pulse-sampler.sh

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="$(cd "$HERE/.." && pwd -P)"
SAMPLER_TABLE_LIB="$HERE/resource-pulse-sampler-table-lib.sh"
# shellcheck source=SCRIPTDIR/resource-pulse-sampler-table-lib.sh
source "$SAMPLER_TABLE_LIB" || { printf '\033[1;31mFATAL\033[0m: cannot source %s\n' "$SAMPLER_TABLE_LIB" >&2; exit 2; }
start_sampler_table
require_tools cargo strace timeout awk find sort head gjs script
DESK_LIB="$HERE/resource-pulse-desk-lib.sh"
# shellcheck source=SCRIPTDIR/resource-pulse-desk-lib.sh
source "$DESK_LIB" || fatal "cannot source $DESK_LIB"
# start_sampler_table's exit trap, with the desk ended first.
trap 'end_run_processes; rm -rf "$WORK_DIR"' EXIT

SAMPLER_UNIT="$REPO_ROOT/systemd/resource-pulse.service"
# How many Samples the run prints, how fast, and the longest it may take.
PRINTED_SAMPLE_COUNT=120
TICK_INTERVAL_MS=25
RUN_LIMIT_SECONDS=120
# The least Samples of a kind that the run must hold for its rows to say anything.
LEAST_PLAIN_SAMPLES=80
LEAST_SCAN_SAMPLES=2
# The files a plain Sample opens, under the fixture root, in the order it opens them.
SAMPLE_FILES=(/proc/stat /proc/meminfo /proc/swaps /sys/block/zram0/mm_stat /proc/pressure/cpu /proc/pressure/memory
  /proc/pressure/io)
# What a Sample looks at by name and does not open: the time zone, for the clock's label (glibc's, with no TZ set).
TIME_ZONE_PATH=/etc/localtime
# The bound on a plain Sample's system calls: so many a file, and two others, the sleep and the look at the time zone.
MOST_CALLS_PER_FILE=7
OTHER_CALLS=2
# What an app scan opens beside the Sample's files: the directories it lists (the cgroup root, the user's manager, its
# two slices and the system's), a cpu.stat for the root and for each of the three slices, and three files for each app's
# cgroup (cpu.stat, memory.current and memory.stat).
SCAN_LISTED_DIRECTORIES=5
SCAN_SLICE_FILES=4
SCAN_FILES_PER_APP_CGROUP=3
# The allocator's calls, as an awk pattern: see the header.
MEMORY_CALLS='^(brk|mmap|munmap|mremap|madvise|mprotect)$'
# The calls that name a path, as an awk pattern: a connect names a socket's.
PATH_CALLS='^(open|openat|openat2|creat|stat|lstat|newfstatat|statx|statfs|access|faccessat|faccessat2|readlink|readlinkat'
PATH_CALLS+='|mkdir|mkdirat|rename|renameat|renameat2|unlink|unlinkat|chdir|inotify_add_watch|connect)$'

# The run with the sessions: its length in sessions samples, past the first replaced session and short of the second and
# of the first one's transcript; how fast it ticks, at five ticks a sample; and how many sessions it may open in place
# of others, each with a process of its own.
END_SESSIONS_SAMPLES=30
SESSIONS_TICK_INTERVAL_MS=100
MOST_OPENED_SESSIONS=4
# Enough of a write's text to hold a request's method.
TRACED_TEXT_LENGTH=100
# The least sessions samples of a kind, and the least plain Samples after a turn and after none, that the run must hold
# for their rows to say anything.
LEAST_TICKS=10
LEAST_FULL_SAMPLES=5
LEAST_PLAIN_SAMPLES_OF_A_TURN=10
# The program finds a missing transcript by the stat that dates it.
EXISTENCE_TESTS_PER_TRANSCRIPT=0
# The calls by which a thread waits for another, or wakes it, as an awk pattern.
THREAD_WAIT_CALLS='^(futex|sched_yield)$'
# Where the kernel lists the power supplies, and the names the copied root gives its own there.
POWER_SUPPLIES_PATH=/sys/class/power_supply
MAINS_SUPPLY_NAME=AC
BATTERY_SUPPLY_NAME=BAT0
# Where the kernel keeps the cgroups, which an app scan walks.
CGROUP_ROOT_PATH=/sys/fs/cgroup
SESSIONS_THREAD_NAME=rp-sessions

timeout "$RUN_LIMIT_SECONDS" strace -q -e trace=execve -o "$WORK_DIR/strace-probe" true 2>"$WORK_DIR/strace-probe.log" \
  || fatal "strace cannot trace a child here: $(cat "$WORK_DIR/strace-probe.log")"
build_sampler_program

# The trace, read: one line a judged Sample, `<plain or scan> opened=<n> listed=<n> calls=<n> turn=<no, yes or first>
# supplies=<paths> looked-at=<paths> paths=<paths>`, each list separated by commas and in order: what the loop's thread
# named of the power supplies, whatever the call (`first` is the turn that lists them); what else it looked at and did
# not open; and the files it opened. Only those files are counted as opened. Then, of the whole program, `started
# <thread or process> after Sample <n>` for each the program started; `named <text>` for each name a thread gave itself;
# `elsewhere <path>` for each path a thread named after the first Sample's line that known_paths does not match; and
# `turns=<n> reads-while-sampling=<n>`, the looks at the mains supply's `online` with no sessions sample running, each a
# turn's, and those with one running. With end_sessions_samples, the trace is read up to that many sessions samples'
# lines: after the last one the program runs on until its next line finds the pipe closed. Paths under the fixture
# root are without it. A call strace saw interrupted has a second line, `<... resumed>`, which is not counted.
# shellcheck disable=SC2016  # awk's own fields and variables.
TRACE_READER='
function listed_with(list, entry) { return list (list == "" ? "" : ",") entry }
function path_of(call,   path) {
  # A stat of an open file names the empty path.
  if (!match(call, /"[^"]*"/) || RLENGTH == 2) return ""
  path = substr(call, RSTART + 1, RLENGTH - 2)
  return index(path, fs_root "/") == 1 ? substr(path, length(fs_root) + 1) : path
}
FNR == 1 { loop_thread = $1 }
{ is_loop = ($1 == loop_thread); call = $0; sub(/^[0-9]+ +/, "", call) }
call ~ /^(<\.\.\.|\+\+\+|---)/ { next }
{ name = call; sub(/\(.*/, "", name) }
name ~ /^(execve|execveat)$/ { if (execve_count++ > 0) print "started process after Sample " sample_number + 0; next }
name ~ /^(fork|vfork|clone|clone3)$/ {
  print "started " (call ~ /CLONE_THREAD/ ? "thread" : "process") " after Sample " sample_number + 0
  next
}
name == "prctl" && call ~ /PR_SET_NAME/ { split(call, name_parts, "\""); print "named " name_parts[2]; next }
name ~ path_calls && sample_number > 0 && (path = path_of(call)) != "" && path !~ known_paths { elsewhere[path] = 1 }
!is_loop { next }
name == "write" && call ~ /^write\(1, "\{\\"sessions\\":/ {
  is_sessions_sample_running = 0
  if (++sessions_sample_count == end_sessions_samples) exit
  next
}
name == "write" && call ~ /^write\(1, "\{/ {
  sample_number++
  if (sample_number > 1)
    printf "%s opened=%d listed=%d calls=%d turn=%s supplies=%s looked-at=%s paths=%s\n",
      (listed > 0 ? "scan" : "plain"), opened, listed, calls, turn, supplies, looked_at, paths
  opened = listed = calls = 0
  turn = "no"
  supplies = looked_at = paths = ""
  next
}
name == "write" && call ~ /^write\(1, / { next }
name ~ memory_calls || name ~ thread_wait_calls { next }
name == "fcntl" && call ~ /F_GETFD\)/ { next }
{ calls++ }
name ~ path_calls {
  path = path_of(call)
  if (path == "") next
  if (path == power_supplies || index(path, power_supplies "/") == 1) {
    if (path == power_supplies) turn = "first"
    else if (turn == "no") turn = "yes"
    if (path ~ /\/online$/) {
      if (is_sessions_sample_running) reads_while_sampling++
      else { turns++; is_sessions_sample_running = 1 }
    }
    supplies = listed_with(supplies, path)
    next
  }
  if (name !~ /^open/) { looked_at = listed_with(looked_at, path); next }
  if (call ~ /O_DIRECTORY/) { listed++; next }
  opened++
  paths = listed_with(paths, path)
}
END {
  for (path in elsewhere) print "elsewhere " path
  printf "turns=%d reads-while-sampling=%d\n", turns, reads_while_sampling
}
'
# read_trace <trace> <fixture root> <known paths, an awk pattern> <sessions samples to read up to, 0 for the whole
# trace>: the trace read by TRACE_READER.
read_trace() {
  awk -v fs_root="$2" -v known_paths="$3" -v end_sessions_samples="$4" -v memory_calls="$MEMORY_CALLS" -v path_calls="$PATH_CALLS" \
    -v thread_wait_calls="$THREAD_WAIT_CALLS" -v power_supplies="$POWER_SUPPLIES_PATH" "$TRACE_READER" "$1"
}

# distinct_values <work lines> <kind> <field>: every value the field has among that run's Samples of that kind, a
# pattern for the start of their lines, joined by " | ".
distinct_values() {
  sed -n -E "s/^$2 .*\\b$3=([^ ]*).*/\\1/p" "$1" | sort -u \
    | awk '{ printf "%s%s", separator, $0; separator = " | " }'
}
# most_calls_verdict <work lines> <a plain Sample's turn, no or yes> <bound> <least>: within when the plain Samples of
# that turn took at most so many system calls each; the most, when one took more; "only <n> Samples" with fewer than
# <least> of them.
most_calls_verdict() {
  local call_counts sample_count
  call_counts="$(sed -n -E "s/^plain .* calls=([0-9]+) turn=$2 .*/\\1/p" "$1" | sort -n)"
  sample_count="$(grep -c . <<<"$call_counts")"
  if (( sample_count < $4 )); then printf 'only %s Samples\n' "$sample_count"
  elif (( $(tail -n 1 <<<"$call_counts") <= $3 )); then printf 'within\n'
  else tail -n 1 <<<"$call_counts"
  fi
}
# sorted_list <list>: a list separated by commas, its entries in name order: a listing gives its entries in any order.
sorted_list() { tr ',' '\n' <<<"$1" | LC_ALL=C sort | paste -s -d ','; }
# started_by <work lines>: what the program started, each line once with its count, in the order it started them.
started_by() {
  sed -n 's/^started //p' "$1" | uniq -c | sed 's/^ *//' | paste -s -d ';'
}

printf '\nthe program over %d Samples of a fixture root, under strace\n' "$PRINTED_SAMPLE_COUNT"
# No data directory holds a .desktop file, so the host's are never read; head closes the pipe, which ends the program.
NO_DATA_DIR="$WORK_DIR/no-data"
mkdir -p "$NO_DATA_DIR" || fatal "cannot create $NO_DATA_DIR"
off_bus env -u TZ HOME="$NO_DATA_DIR" XDG_DATA_HOME="$NO_DATA_DIR" XDG_DATA_DIRS="$NO_DATA_DIR" \
  timeout "$RUN_LIMIT_SECONDS" strace -f -q -e signal=none -o "$WORK_DIR/trace" \
  "$PROGRAM_PATH" --print --fs-root "$PROGRAM_FIXTURE_ROOT" --tick-interval-ms "$TICK_INTERVAL_MS" \
  2>"$WORK_DIR/program.log" | head -n "$PRINTED_SAMPLE_COUNT" >"$WORK_DIR/samples"
read_trace "$WORK_DIR/trace" "$PROGRAM_FIXTURE_ROOT" '' 0 >"$WORK_DIR/work-lines" || fatal "cannot read the trace"
sed -n 's/ turn=.* looked-at=.*//p' "$WORK_DIR/work-lines" | sort | uniq -c | sed 's/^ */  Samples: /'

printed_sample_count="$(grep -c '^{' "$WORK_DIR/samples")"
plain_sample_count="$(grep -c '^plain ' "$WORK_DIR/work-lines")"
scan_sample_count="$(grep -c '^scan ' "$WORK_DIR/work-lines")"
if (( plain_sample_count >= LEAST_PLAIN_SAMPLES && scan_sample_count >= LEAST_SCAN_SAMPLES )); then
  kinds_verdict="enough of each kind"
else
  kinds_verdict="plain=$plain_sample_count scan=$scan_sample_count"
fi
check "the program prints $PRINTED_SAMPLE_COUNT Samples, and its trace holds at least $LEAST_PLAIN_SAMPLES plain ones and $LEAST_SCAN_SAMPLES with an app scan" \
  "printed=$printed_sample_count $kinds_verdict" "printed=$PRINTED_SAMPLE_COUNT enough of each kind"

sample_names="opened: $(IFS=,; printf '%s' "${SAMPLE_FILES[*]}"); looked at: $TIME_ZONE_PATH"
check "a plain Sample opens its ${#SAMPLE_FILES[@]} files, once each, looks at the time zone's once, and names no other path" \
  "opened: $(distinct_values "$WORK_DIR/work-lines" plain paths); looked at: $(distinct_values "$WORK_DIR/work-lines" plain looked-at)" \
  "$sample_names"

plain_calls_bound=$((MOST_CALLS_PER_FILE * ${#SAMPLE_FILES[@]} + OTHER_CALLS))
check "a plain Sample takes at most $plain_calls_bound system calls: $MOST_CALLS_PER_FILE a file, its sleep and the look at the time zone" \
  "$(most_calls_verdict "$WORK_DIR/work-lines" no "$plain_calls_bound" "$LEAST_PLAIN_SAMPLES")" within

app_cgroup_count="$(find "$PROGRAM_FIXTURE_ROOT/sys/fs/cgroup" -name memory.current | wc -l)"
scan_opened=$((${#SAMPLE_FILES[@]} + SCAN_SLICE_FILES + SCAN_FILES_PER_APP_CGROUP * app_cgroup_count))
check "a Sample with an app scan also lists $SCAN_LISTED_DIRECTORIES directories, and opens $SCAN_SLICE_FILES files for the slices and $SCAN_FILES_PER_APP_CGROUP for each of the $app_cgroup_count apps' cgroups" \
  "opened=$(distinct_values "$WORK_DIR/work-lines" scan opened) listed=$(distinct_values "$WORK_DIR/work-lines" scan listed)" \
  "opened=$scan_opened listed=$SCAN_LISTED_DIRECTORIES"

check "the program starts no process and no thread" "$(started_by "$WORK_DIR/work-lines")" ""

# ---------------------------------------------------------------------------
# The run with the sessions.
# ---------------------------------------------------------------------------
printf '\nthe program with the sessions, over %d sessions samples of a changing %d-session desk, under strace\n' \
  "$END_SESSIONS_SAMPLES" "$DESK_SESSION_COUNT"
SESSIONS_RUN_DIR="$WORK_DIR/sessions"
SESSIONS_FS_ROOT="$SESSIONS_RUN_DIR/root"
SESSIONS_HOME="$SESSIONS_RUN_DIR/home"
SESSIONS_WORK_LINES="$WORK_DIR/sessions-work-lines"
WORKER_WORK_LINES="$WORK_DIR/worker-work-lines"

# add_power_supply <fixture root> <supply name> <type> [<online>]: a supply as the kernel lays it out, its device's
# directory with a link to it under the class.
add_power_supply() {
  local device_relative_path="devices/platform/$2/power_supply/$2"
  local device_dir="$1/sys/$device_relative_path"
  if ! mkdir -p "$device_dir" "$1$POWER_SUPPLIES_PATH" || ! printf '%s\n' "$3" >"$device_dir/type" \
    || ! ln -s "../../$device_relative_path" "$1$POWER_SUPPLIES_PATH/$2"; then
    fatal "cannot make the power supply $2 under $1"
  fi
  [[ -z "${4:-}" ]] || printf '%s\n' "$4" >"$device_dir/online" || fatal "cannot write $device_dir/online"
}

mkdir -p "$SESSIONS_RUN_DIR" "$(dirname "$SESSIONS_RUN_DIR/$DESK_SOCKET_RELATIVE_PATH")" \
  || fatal "cannot create $SESSIONS_RUN_DIR"
desk_lifetime_seconds=$((RUN_LIMIT_SECONDS * 2))
start_desk_processes "$SESSIONS_RUN_DIR" "$((DESK_SESSION_COUNT + MOST_OPENED_SESSIONS))" "$desk_lifetime_seconds"
[[ "$stand_in" == ready ]] || fatal "the pane's stand-in process is not in its terminal's foreground: $stand_in"
cp -R -- "$PROGRAM_FIXTURE_ROOT" "$SESSIONS_FS_ROOT" || fatal "cannot copy $PROGRAM_FIXTURE_ROOT"
for session_pid in "$stand_in_pid" "${session_pids[@]}"; do
  ln -s "/proc/$session_pid" "$SESSIONS_FS_ROOT/proc/$session_pid" || fatal "cannot link /proc/$session_pid"
done
add_power_supply "$SESSIONS_FS_ROOT" "$MAINS_SUPPLY_NAME" Mains 1
add_power_supply "$SESSIONS_FS_ROOT" "$BATTERY_SUPPLY_NAME" Battery
start_fake_desk "$SESSIONS_RUN_DIR" "$desk_lifetime_seconds" "$stand_in_pid" \
  "$(IFS=,; printf '%s' "${session_pids[*]}")" \
  || fatal "the fake herdr did not start: $(cat "$SESSIONS_RUN_DIR/desk.log")"

# grep ends at the last sessions line and closes the pipe, which ends the program.
off_bus env -u TZ HOME="$NO_DATA_DIR" XDG_DATA_HOME="$NO_DATA_DIR" XDG_DATA_DIRS="$NO_DATA_DIR" \
  GLIBC_TUNABLES="$(unit_allocator_settings "$SAMPLER_UNIT")" \
  timeout "$RUN_LIMIT_SECONDS" strace -f -q -e signal=none -s "$TRACED_TEXT_LENGTH" -o "$SESSIONS_RUN_DIR/trace" \
  "$PROGRAM_PATH" --print --fs-root "$SESSIONS_FS_ROOT" --tick-interval-ms "$SESSIONS_TICK_INTERVAL_MS" \
  --with-sessions --sessions-home "$SESSIONS_HOME" --herdr-socket "$SESSIONS_RUN_DIR/$DESK_SOCKET_RELATIVE_PATH" \
  2>"$SESSIONS_RUN_DIR/program.log" \
  | grep -m "$END_SESSIONS_SAMPLES" '^{"sessions":' >"$SESSIONS_RUN_DIR/sessions-lines"
end_run_processes
moved_transcript_directory_place="$(moved_transcript_place "$SESSIONS_HOME")" || exit 2

# Every path the run may name once it samples: the plain Samples' and the app scans', the power supplies, the sessions'
# files under the home, two files of each session's process, and the fake herdr's socket.
known_paths="^($(IFS='|'; printf '%s' "${SAMPLE_FILES[*]}")|$TIME_ZONE_PATH|$CGROUP_ROOT_PATH|$CGROUP_ROOT_PATH/.*"
known_paths+="|$POWER_SUPPLIES_PATH|$POWER_SUPPLIES_PATH/.*|/proc/[0-9]+/(stat|status)"
known_paths+="|$SESSIONS_HOME/.claude/(sessions|projects)(/.*)?|$SESSIONS_RUN_DIR/$DESK_SOCKET_RELATIVE_PATH)\$"
read_trace "$SESSIONS_RUN_DIR/trace" "$SESSIONS_FS_ROOT" "$known_paths" "$END_SESSIONS_SAMPLES" >"$SESSIONS_WORK_LINES" \
  || fatal "cannot read the trace"
# The worker's calls that name a file, and its sends, the fixture root taken off: what the desk's reader counts. Its
# thread is the one that is not the loop's.
awk -v fs_root="$SESSIONS_FS_ROOT" -v path_calls="$PATH_CALLS" '
  FNR == 1 { loop_thread = $1 }
  $1 == loop_thread { next }
  { name = $2; sub(/\(.*/, "", name) }
  name == "connect" || (name !~ path_calls && name !~ /^(sendto|sendmsg|write|writev)$/) { next }
  (root_at = index($0, "\"" fs_root "/")) > 0 {
    $0 = substr($0, 1, root_at) substr($0, root_at + 1 + length(fs_root))
  }
  { print }
' "$SESSIONS_RUN_DIR/trace" >"$SESSIONS_RUN_DIR/worker-trace" || fatal "cannot read the trace"
read_desk_trace "$SESSIONS_RUN_DIR/worker-trace" "$SESSIONS_RUN_DIR" "$END_SESSIONS_SAMPLES" \
  "$EXISTENCE_TESTS_PER_TRANSCRIPT" >"$WORKER_WORK_LINES" || fatal "cannot read the worker's trace"
sed -n 's/ turn=\([a-z]*\) .*/ turn=\1/p' "$SESSIONS_WORK_LINES" | sort | uniq -c | sed 's/^ */  Samples: /'
grep ' requests=' "$WORKER_WORK_LINES" | sort | uniq -c | sed 's/^ */  sessions samples: /'
grep '^turns=' "$SESSIONS_WORK_LINES" | sed 's/^/  sessions /'

# The figures the rows share, as in the cockpit work table. The sessions with a file; the reads of a full sample, each
# session's /proc status and, for the session without a file, its process's stat; and the stats beside those for the
# sessions at work: each session file's, the second look for the moved transcript, where it was found, and the one for
# the session without a file.
session_file_count=$((DESK_SESSION_COUNT - 1))
facts_files=$((DESK_SESSION_COUNT + 1))
facts_stats=$((session_file_count + 2))
# The pane of the session without a file, once.
expected_process_infos=1

sessions_line_count="$(wc -l <"$SESSIONS_RUN_DIR/sessions-lines")"
# Each row of a line has one idleFromProcessAge, and one memoryBytes, which is null when its process was not read.
rows_of_each_line="$(awk '{ unread = gsub(/"memoryBytes":null/, ""); print gsub(/"idleFromProcessAge":/, "") "/" unread }' \
  "$SESSIONS_RUN_DIR/sessions-lines" | sort -u | paste -s -d ' ')"
read -r desk_snapshots desk_process_infos _ 2>/dev/null <"$SESSIONS_RUN_DIR/snapshot-count"
traced_samples="$(grep -c ' requests=' "$WORKER_WORK_LINES")"
traced_process_infos="$(sed -n -E 's/.* process-info=([0-9]+) .*/\1/p' "$WORKER_WORK_LINES" \
  | awk '{ sum += $1 } END { print sum + 0 }')"
check "with the sessions, the program prints $END_SESSIONS_SAMPLES sessions samples within $RUN_LIMIT_SECONDS s, each of $DESK_SESSION_COUNT sessions whose memory is known, and the trace holds the requests the fake herdr counted" \
  "printed=$sessions_line_count sessions/unknown=$rows_of_each_line; desk: snapshots=${desk_snapshots:-none} process-info=${desk_process_infos:-none}; trace: samples=$traced_samples process-info=$traced_process_infos" \
  "printed=$END_SESSIONS_SAMPLES sessions/unknown=$DESK_SESSION_COUNT/0; desk: snapshots=$END_SESSIONS_SAMPLES process-info=$expected_process_infos; trace: samples=$((END_SESSIONS_SAMPLES - 1)) process-info=$expected_process_infos"
check "a sessions sample that takes the snapshot and the session files alone asks herdr once, lists their folder, stats each and reads those written since the last" \
  "$(work_of "$WORKER_WORK_LINES" tick "$LEAST_TICKS")" \
  "requests=1 process-info=0 read=0 listed=1 tested=0 stat=$session_file_count"
check "a full sessions sample also reads one /proc file a session, and stats the transcripts of the sessions at work, the moved one's a second time, where it was last found; for the session without a file it reads one more, and stats its transcript" \
  "$(work_of "$WORKER_WORK_LINES" full "$LEAST_FULL_SAMPLES")" \
  "requests=1 process-info=0 read=$facts_files listed=1 tested=0 stat=$facts_stats"
check "the sessions sample that finds a session opened in place of another is a full one that also checks the new session's process, and asks herdr nothing more" \
  "$(work_of "$WORKER_WORK_LINES" opened 1)" \
  "requests=1 process-info=0 read=$((facts_files + 1)) listed=1 tested=0 stat=$facts_stats"
check "the first sessions sample is a full one that also checks every session file's process, stats the moved transcript in the project directories in turn until it finds it, and asks herdr for the process of the session without a file" \
  "$(work_of "$WORKER_WORK_LINES" first 1)" \
  "requests=2 process-info=1 read=$((facts_files + session_file_count)) listed=2 tested=0 stat=$((session_file_count + 1 + moved_transcript_directory_place))"
check "with the sessions, the program starts one thread, the sessions worker ($SESSIONS_THREAD_NAME), at the first turn, right after its first Sample, and no process" \
  "$(started_by "$SESSIONS_WORK_LINES"); named $(sed -n 's/^named //p' "$SESSIONS_WORK_LINES" | paste -s -d ' ')" \
  "1 thread after Sample 1; named $SESSIONS_THREAD_NAME"

mains_online_path="$POWER_SUPPLIES_PATH/$MAINS_SUPPLY_NAME/online"
first_turn_supplies="$POWER_SUPPLIES_PATH,$POWER_SUPPLIES_PATH/$MAINS_SUPPLY_NAME,$POWER_SUPPLIES_PATH/$BATTERY_SUPPLY_NAME"
first_turn_supplies+=",$POWER_SUPPLIES_PATH/$MAINS_SUPPLY_NAME/type,$POWER_SUPPLIES_PATH/$BATTERY_SUPPLY_NAME/type"
first_turn_supplies+=",$mains_online_path"
check "at each turn that finds no sample running the loop's thread reads whether the mains supply gives power, once, and it never does while one runs; it lists the supplies, looks each link up and reads each one's type at the first turn alone" \
  "$(sed -n 's/^turns=//p' "$SESSIONS_WORK_LINES"); first: $(sorted_list "$(distinct_values "$SESSIONS_WORK_LINES" '[a-z]+ .* turn=first' supplies)"); others: $(distinct_values "$SESSIONS_WORK_LINES" '[a-z]+ .* turn=yes' supplies)" \
  "$END_SESSIONS_SAMPLES reads-while-sampling=0; first: $(sorted_list "$first_turn_supplies"); others: $mains_online_path"
turn_calls_bound=$((plain_calls_bound + MOST_CALLS_PER_FILE))
check "a plain Sample's own work is the same with the sessions: its ${#SAMPLE_FILES[@]} files, the time zone's, and at most $plain_calls_bound system calls, or $turn_calls_bound with a turn's read of the mains supply" \
  "opened: $(distinct_values "$SESSIONS_WORK_LINES" plain paths); looked at: $(distinct_values "$SESSIONS_WORK_LINES" plain looked-at); $(most_calls_verdict "$SESSIONS_WORK_LINES" no "$plain_calls_bound" "$LEAST_PLAIN_SAMPLES"); $(most_calls_verdict "$SESSIONS_WORK_LINES" yes "$turn_calls_bound" "$LEAST_PLAIN_SAMPLES_OF_A_TURN")" \
  "$sample_names; within; within"
check "with the sessions, the program opens, lists, stats and connects to nothing else once it samples: the Samples' files and the app scans' cgroups, the power supplies, the session files and transcripts under the home it was given, two files of each session's process, and the herdr socket it was given" \
  "$(sed -n 's/^elsewhere //p' "$SESSIONS_WORK_LINES" "$WORKER_WORK_LINES" | sort -u | paste -s -d ' ')" ""

if (( FAIL > 0 )); then
  sed 's/^/    program log: /' "$WORK_DIR/program.log"
  for run_log in program desk stand-in; do
    sed "s/^/    sessions run, $run_log log: /" "$SESSIONS_RUN_DIR/$run_log.log" 2>/dev/null
  done
fi

# This table's own total, 5 without the sessions and 9 with them. The guide states it.
EXPECTED_ROWS=14

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
if (( PASS + FAIL != EXPECTED_ROWS )); then
  printf '\033[1;31m✗\033[0m row total: expected %d, ran %d — a check did not run\n' \
    "$EXPECTED_ROWS" "$((PASS + FAIL))"
  FAIL=$((FAIL + 1))
fi
(( FAIL == 0 ))
