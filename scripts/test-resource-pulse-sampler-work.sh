#!/usr/bin/env bash
#
# scripts/test-resource-pulse-sampler-work.sh
# ===========================================
#
# State table for what the compiled Resource Pulse sampler (resource-pulse-sampler/) does for one Sample, counted at the
# kernel: the real debug program under strace, printing Samples of a fixture root (--print --fs-root, so it opens no
# bus). The counts are the files it opens, the directories it lists, its system calls and the processes and threads it
# starts. None of them moves with the host's load, so a change that adds work to a Sample shows here where a CPU
# percentage would hide it.
#
# A Sample's work is every call from the line before it to its own line: the program sleeps, reads and prints. The first
# Sample is not judged: it also reads what the program needs once (the CPU topology, the apps' names). A Sample that
# lists a directory holds an app scan, which walks the cgroups; the others are plain. The program takes an app scan
# every 30 Samples, and one about a second after its first.
#
# Every call that names a path is held exactly: a Sample's opens, and its other looks at a path by name. The count of all
# its system calls is held to a bound, since a Rust toolchain's standard library chooses how many it spends on reading a
# file: six when this was written (open, stat of the open file, seek, two reads, close), and the bound allows one more.
# Three kinds of call are left out of that count, so that it is the installed program's: the writes of the Sample's
# line, which only --print makes; the allocator's (MEMORY_CALLS), which come when its heap happens to grow; and the
# fcntl(F_GETFD) by which Rust's standard library checks a file before closing it, in a debug build alone.
#
# Its row helpers, the barrier and the build of the debug program are scripts/resource-pulse-sampler-table-lib.sh's.
# Nothing here touches the live session bus: every program run is behind BUS_BARRIER.
#
# "Could not run" is exit 2, never a pass: a missing cargo, strace, timeout, awk, find, sort or head, a strace that
# cannot trace a child here (a kernel.yama.ptrace_scope of 2 or more, a container without ptrace), or a program that
# could not be built, is fatal. The table asserts its own row total.
#
# Requires: bash, cargo, strace, timeout, awk, find, sort and head. Needs the network the first time (crates.io).
# Refuses to run as root (exit 2).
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
require_tools cargo strace timeout awk find sort head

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
# The calls that name a path, as an awk pattern.
PATH_CALLS='^(open|openat|openat2|stat|lstat|newfstatat|statx|statfs|access|faccessat|faccessat2|readlink|readlinkat)$'

timeout "$RUN_LIMIT_SECONDS" strace -q -e trace=execve -o "$WORK_DIR/strace-probe" true 2>"$WORK_DIR/strace-probe.log" \
  || fatal "strace cannot trace a child here: $(cat "$WORK_DIR/strace-probe.log")"
build_sampler_program

# The trace, read: one line a judged Sample, `<plain or scan> opened=<n> listed=<n> calls=<n> looked-at=<the paths named
# and not opened> paths=<the files opened, under the fixture root, in order>`, each list separated by commas, and `started <call>` for each process or thread the program
# started. A call strace saw interrupted has a second line, `<... resumed>`, which is not counted.
# shellcheck disable=SC2016  # awk's own fields and variables.
TRACE_READER='
{ call = $0; sub(/^[0-9]+ +/, "", call) }
call ~ /^(<\.\.\.|\+\+\+|---)/ { next }
{ name = call; sub(/\(.*/, "", name) }
name ~ /^(execve|execveat)$/ { if (execve_count++ > 0) print "started " name; next }
name ~ /^(fork|vfork|clone|clone3)$/ { print "started " name; next }
name == "write" && call ~ /^write\(1, "\{/ {
  sample_number++
  if (sample_number > 1)
    printf "%s opened=%d listed=%d calls=%d looked-at=%s paths=%s\n", (listed > 0 ? "scan" : "plain"), opened, listed,
      calls, looked_at, paths
  opened = listed = calls = 0
  looked_at = paths = ""
  next
}
name == "write" && call ~ /^write\(1, / { next }
name ~ memory_calls { next }
name == "fcntl" && call ~ /F_GETFD\)/ { next }
{ calls++ }
name ~ path_calls {
  # A stat of an open file names the empty path.
  if (!match(call, /"[^"]*"/) || RLENGTH == 2) next
  path = substr(call, RSTART + 1, RLENGTH - 2)
  if (index(path, fs_root "/") == 1) path = substr(path, length(fs_root) + 1)
  if (name !~ /^open/) { looked_at = looked_at (looked_at == "" ? "" : ",") path; next }
  if (call ~ /O_DIRECTORY/) { listed++; next }
  opened++
  paths = paths (paths == "" ? "" : ",") path
}
'

printf '\nthe program over %d Samples of a fixture root, under strace\n' "$PRINTED_SAMPLE_COUNT"
# No data directory holds a .desktop file, so the host's are never read; head closes the pipe, which ends the program.
NO_DATA_DIR="$WORK_DIR/no-data"
mkdir -p "$NO_DATA_DIR" || fatal "cannot create $NO_DATA_DIR"
off_bus env -u TZ HOME="$NO_DATA_DIR" XDG_DATA_HOME="$NO_DATA_DIR" XDG_DATA_DIRS="$NO_DATA_DIR" \
  timeout "$RUN_LIMIT_SECONDS" strace -f -q -e signal=none -o "$WORK_DIR/trace" \
  "$PROGRAM_PATH" --print --fs-root "$PROGRAM_FIXTURE_ROOT" --tick-interval-ms "$TICK_INTERVAL_MS" \
  2>"$WORK_DIR/program.log" | head -n "$PRINTED_SAMPLE_COUNT" >"$WORK_DIR/samples"
awk -v fs_root="$PROGRAM_FIXTURE_ROOT" -v memory_calls="$MEMORY_CALLS" -v path_calls="$PATH_CALLS" \
  "$TRACE_READER" "$WORK_DIR/trace" \
  >"$WORK_DIR/work-lines" || fatal "cannot read the trace"
sed 's/ looked-at=.*//' "$WORK_DIR/work-lines" | sort | uniq -c | sed 's/^ */  Samples: /'

# distinct_values <kind> <field>: every value the field has among the run's Samples of that kind, joined by " | ".
distinct_values() {
  sed -n -E "s/^$1 .*\\b$2=([^ ]*).*/\\1/p" "$WORK_DIR/work-lines" | sort -u \
    | awk '{ printf "%s%s", separator, $0; separator = " | " }'
}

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

sample_paths="$(IFS=,; printf '%s' "${SAMPLE_FILES[*]}")"
check "a plain Sample opens its ${#SAMPLE_FILES[@]} files, once each, looks at the time zone's once, and names no other path" \
  "opened: $(distinct_values plain paths); looked at: $(distinct_values plain looked-at)" \
  "opened: $sample_paths; looked at: $TIME_ZONE_PATH"

most_plain_calls="$(sed -n -E 's/^plain .* calls=([0-9]+) .*/\1/p' "$WORK_DIR/work-lines" | sort -n | tail -n 1)"
plain_calls_bound=$((MOST_CALLS_PER_FILE * ${#SAMPLE_FILES[@]} + OTHER_CALLS))
if [[ -n "$most_plain_calls" ]] && (( most_plain_calls <= plain_calls_bound )); then
  plain_calls_verdict=within
else
  plain_calls_verdict="${most_plain_calls:-none}"
fi
check "a plain Sample takes at most $plain_calls_bound system calls: $MOST_CALLS_PER_FILE a file, its sleep and the look at the time zone" \
  "$plain_calls_verdict" within

app_cgroup_count="$(find "$PROGRAM_FIXTURE_ROOT/sys/fs/cgroup" -name memory.current | wc -l)"
scan_opened=$((${#SAMPLE_FILES[@]} + SCAN_SLICE_FILES + SCAN_FILES_PER_APP_CGROUP * app_cgroup_count))
check "a Sample with an app scan also lists $SCAN_LISTED_DIRECTORIES directories, and opens $SCAN_SLICE_FILES files for the slices and $SCAN_FILES_PER_APP_CGROUP for each of the $app_cgroup_count apps' cgroups" \
  "opened=$(distinct_values scan opened) listed=$(distinct_values scan listed)" \
  "opened=$scan_opened listed=$SCAN_LISTED_DIRECTORIES"

check "the program starts no process and no thread" \
  "$(sed -n 's/^started //p' "$WORK_DIR/work-lines" | sort | uniq -c | tr -s ' \n' ' ')" ""

if (( FAIL > 0 )); then
  sed 's/^/    program log: /' "$WORK_DIR/program.log"
fi

# This table's own total. The guide states it.
EXPECTED_ROWS=5

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
if (( PASS + FAIL != EXPECTED_ROWS )); then
  printf '\033[1;31m✗\033[0m row total: expected %d, ran %d — a check did not run\n' \
    "$EXPECTED_ROWS" "$((PASS + FAIL))"
  FAIL=$((FAIL + 1))
fi
(( FAIL == 0 ))
