#!/usr/bin/env bash
#
# scripts/test-resource-pulse-sampler-memory.sh
# =============================================
#
# State table for the compiled Resource Pulse sampler's memory while it samples the Claude Code sessions: the real debug
# program (resource-pulse-sampler/) over a changing desk of 42 sessions for END_SESSIONS_SAMPLES sessions samples, its
# anonymous memory read as it goes.
#
# The program prints (--print --with-sessions) over the fixture root, so it opens no bus, and ticks every
# TICK_INTERVAL_MS instead of every 2 s. It takes a sessions sample on every fifth tick, as while a client watches them,
# and its ages of what it remembers keep their ratios to the tick, so a run is over five hours' work in a few minutes.
# The desk is the cockpit memory table's (scripts/resource-pulse-desk-lib.sh, gnome-shell/tests/fakeHerdrDesk.js): a
# session's status changes every third snapshot and a session is replaced every twentieth; the snapshots have the size
# herdr's have for a desk this full, about 90 KB; herdr answers no foreground process, so a full sample asks for all 42;
# and the home holds the files of 42 sessions herdr does not show and over a thousand idle projects, which are searched
# for a transcript that is not where the program looks first.
#
# It runs twice, one run after the other, each with a desk, a socket and a home of its own:
#   - with the allocator settings resource-pulse.service gives the program (its Environment=GLIBC_TUNABLES=), so the
#     rows judge what ships;
#   - with glibc's defaults (GLIBC_TUNABLES removed).
# glibc's older variables (LEGACY_MALLOC_VARIABLES) are removed from both. The settings make little difference to this
# program: with the defaults, which can give the sessions worker an arena of its own, the debug program held 40 to 72 KiB
# more. So the row on the second run says no more than that it stays within the same bounds.
#
# What is read, about twice a second, against how many sessions samples the program has printed: the anonymous memory of
# the program this table started, and of no other process, by its /proc/<pid>/smaps_rollup, which counts its pages as it
# is read. (RssAnon in its status is a running count, which some kernels let lag behind.) What the kernel moved to swap
# is counted with what is resident: the unit gives the program no swap, but a run here can be swapped on a busy host,
# and would then read too low. Two figures are judged, each from medians over MEASURE_WINDOW_SAMPLES samples: the last
# window's, and how far it is above that of the window that starts the second half of the run.
#
# A run ends at its last sessions sample, however many turns that takes. A turn that finds the sample before it still
# running is skipped, as it is in use, and a host slower than the tick allows for skips some: it takes longer, and the
# work for each sample is no less. The age at which the facts are reread is a time, so skipped turns only make the
# samples that reread them more frequent: with none skipped, they are every third one and each that finds a session
# replaced, 665 of 1900, and the row holds the run to one in three. A sample that rereads the facts asks herdr for the
# process of each of the 42 sessions, and the fake herdr counts those requests. The skipped turns are printed: a sample
# says when it was taken, so they are the turns from the first to the last less the samples.
#
# "Could not run" is exit 2, never a pass: a missing tool, a program that could not be built, a unit without allocator
# settings, or a fake herdr that did not start, is fatal. A run that does not print its samples within RUN_LIMIT_SECONDS
# fails its rows instead. The table asserts its own row total. It runs for about five minutes.
#
# A table that is stopped leaves nothing behind: its exit trap ends what it started before it removes their directories.
# After a KILL of the table alone, which runs no trap, the desk ends at PROCESS_LIFETIME_SECONDS, and so does the reader
# of the program's lines, at whose end the program ends.
#
# Requires: bash, cargo, gjs (the fake herdr), timeout, mkfifo, awk, grep and sort. Needs the network the first time
# (crates.io). Refuses to run as root (exit 2).
#
# Usage: scripts/test-resource-pulse-sampler-memory.sh
#   RESOURCE_PULSE_SAMPLER_PROGRAM=<path> runs that program instead of building the tree's debug one: the release
#   program, for its figures, or a changed one, for a mutation trial.
#   CARGO_TARGET_DIR, CARGO_BUILD_JOBS   as for scripts/test-resource-pulse-sampler.sh

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="$(cd "$HERE/.." && pwd -P)"
SAMPLER_TABLE_LIB="$HERE/resource-pulse-sampler-table-lib.sh"
# shellcheck source=SCRIPTDIR/resource-pulse-sampler-table-lib.sh
source "$SAMPLER_TABLE_LIB" || { printf '\033[1;31mFATAL\033[0m: cannot source %s\n' "$SAMPLER_TABLE_LIB" >&2; exit 2; }
start_sampler_table
require_tools cargo gjs timeout mkfifo awk grep sort
DESK_LIB="$HERE/resource-pulse-desk-lib.sh"
# shellcheck source=SCRIPTDIR/resource-pulse-desk-lib.sh
source "$DESK_LIB" || fatal "cannot source $DESK_LIB"
# start_sampler_table's exit trap, with the run ended first.
trap 'end_run_processes; rm -rf "$WORK_DIR"' EXIT

SAMPLER_UNIT="$REPO_ROOT/systemd/resource-pulse.service"
# The run's length, in sessions samples, and the windows its figures are medians over: the last one, and the one that
# starts the run's second half.
END_SESSIONS_SAMPLES=1900
MEASURE_WINDOW_SAMPLES=300
SECOND_HALF_FIRST_SAMPLE=$((END_SESSIONS_SAMPLES / 2))
LAST_WINDOW_FIRST_SAMPLE=$((END_SESSIONS_SAMPLES - MEASURE_WINDOW_SAMPLES))
# How fast the program ticks, and how many ticks there are to a sessions turn while a client watches. The debug
# program's longest sample of this desk takes about 65 ms on an 8-core laptop, less than the 80 ms from one turn to the
# next, so hardly a turn is skipped there.
TICK_INTERVAL_MS=16
TICKS_PER_SESSIONS_TURN=5
SESSIONS_TURN_USEC=$((TICKS_PER_SESSIONS_TURN * TICK_INTERVAL_MS * 1000))
# The longest a run may take to print its samples: almost four times what it takes with no turn skipped (152 s).
RUN_LIMIT_SECONDS=600
# What a run starts ends by itself after this long, whatever became of the table.
PROCESS_LIFETIME_SECONDS=$((RUN_LIMIT_SECONDS + 60))
READING_INTERVAL_SECONDS=0.5
# The least samples of a run that reread the facts: see the header.
LEAST_FULL_SAMPLES=$((END_SESSIONS_SAMPLES / 3))
# The bounds, against what four runs of the debug program read on an 8-core laptop, in KiB:
#   - over the last window it held 1036 to 1068 with the unit's settings and 1104 to 1108 with glibc's defaults (the
#     release program, in one run, 784 and 876). The bound is over a third above the highest of them, since another
#     glibc can keep its heap otherwise;
#   - from window to window that grew by 0 to 8 with the settings in three runs and by 56 in the fourth, and by 4 to 12
#     with the defaults (the release program by 8 and 28). Within the second half of the first three runs the medians
#     over 100 samples lay up to 36 apart, and single readings up to 168. The bound is over twice the most that it grew.
#     From the middle of one window to the middle of the other are 650 samples, 1.8 hours at the watched pace, so it is
#     about 70 KiB an hour there.
# A program changed to leave 1 KiB behind at each sample held more than 3000 over the last window and grew by more than
# 800.
ANON_MAX_KIB=1536
ANON_GROWTH_MAX_KIB=128
# glibc's malloc variables from before GLIBC_TUNABLES, which it still obeys: removed, so a host that sets one changes
# neither run.
LEGACY_MALLOC_VARIABLES=(MALLOC_ARENA_MAX MALLOC_ARENA_TEST MALLOC_MMAP_MAX_ MALLOC_MMAP_THRESHOLD_ MALLOC_PERTURB_
  MALLOC_TOP_PAD_ MALLOC_TRIM_THRESHOLD_)
# The start of a sessions sample's line, up to the time it was taken.
SESSIONS_LINE_START_PATTERN='^\{"sessions":\{"sampledAtUsec":[0-9]+'
# How much of a program's name /proc/<pid>/comm gives.
PROCESS_NAME_LENGTH=15

if [[ -n "${RESOURCE_PULSE_SAMPLER_PROGRAM:-}" ]]; then
  PROGRAM_PATH="$RESOURCE_PULSE_SAMPLER_PROGRAM"
  [[ -x "$PROGRAM_PATH" ]] || fatal "no program at $PROGRAM_PATH (RESOURCE_PULSE_SAMPLER_PROGRAM)"
else
  build_sampler_program
fi
program_file_name="$(basename "$PROGRAM_PATH")"
PROGRAM_PROCESS_NAME="${program_file_name:0:PROCESS_NAME_LENGTH}"

# start_memory_run <run name> <allocator settings, empty for glibc's defaults>: starts a desk and the program over it,
# in a directory of the run's, and sets program_pid. <run dir>/sampled-at gets the start of each sessions sample's line
# as it is printed; at the run's last one its reader ends, and so the program, at its next line.
start_memory_run() {
  local run_dir="$WORK_DIR/$1" allocator_settings="$2" legacy_malloc_variable
  local no_data_dir="$run_dir/no-data" desk_socket="$run_dir/$DESK_SOCKET_RELATIVE_PATH"
  local -a allocator_environment=(-u GLIBC_TUNABLES)
  for legacy_malloc_variable in "${LEGACY_MALLOC_VARIABLES[@]}"; do
    allocator_environment+=(-u "$legacy_malloc_variable")
  done
  [[ -z "$allocator_settings" ]] || allocator_environment+=("GLIBC_TUNABLES=$allocator_settings")
  mkdir -p "$no_data_dir" "$(dirname "$desk_socket")" || fatal "cannot create $run_dir"
  mkfifo "$run_dir/printed-lines" || fatal "cannot make $run_dir/printed-lines"
  : >"$run_dir/readings"
  start_fake_desk "$run_dir" "$PROCESS_LIFETIME_SECONDS" \
    || fatal "the $1 run's fake herdr did not start: $(cat "$run_dir/desk.log")"
  timeout "$PROCESS_LIFETIME_SECONDS" \
    grep --line-buffered -oE -m "$END_SESSIONS_SAMPLES" "$SESSIONS_LINE_START_PATTERN" \
    <"$run_dir/printed-lines" >"$run_dir/sampled-at" &
  run_process_pids+=("$!")
  # No timeout around the program, so that $! is its own pid.
  env "${allocator_environment[@]}" "${BUS_BARRIER[@]}" HOME="$no_data_dir" XDG_DATA_HOME="$no_data_dir" \
    XDG_DATA_DIRS="$no_data_dir" "$PROGRAM_PATH" --print --fs-root "$PROGRAM_FIXTURE_ROOT" \
    --tick-interval-ms "$TICK_INTERVAL_MS" --with-sessions --sessions-home "$run_dir/home" \
    --herdr-socket "$desk_socket" >"$run_dir/printed-lines" 2>>"$run_dir/program.log" &
  program_pid=$!
  run_process_pids+=("$program_pid")
}

# add_memory_reading <run name> <program pid>: adds `<sessions samples printed> <anonymous KiB>` to the run's readings,
# unless the process is not the program yet (env, which becomes it) or has ended.
add_memory_reading() {
  local process_name="" anon_kib
  { read -r process_name <"/proc/$2/comm"; } 2>/dev/null
  [[ "$process_name" == "$PROGRAM_PROCESS_NAME" ]] || return 0
  anon_kib="$(awk '/^(Anonymous|Swap):/ { anon_kib += $2 } END { print anon_kib + 0 }' "/proc/$2/smaps_rollup" \
    2>/dev/null)"
  (( ${anon_kib:-0} > 0 )) || return 0
  printf '%d %d\n' "$(printed_samples "$1")" "$anon_kib" >>"$WORK_DIR/$1/readings"
}

# make_memory_run <run name> <allocator settings, empty for glibc's defaults>: one run, from its start to the program's
# end or RUN_LIMIT_SECONDS, read as it goes; then everything it started is ended.
make_memory_run() {
  local program_pid started_at
  start_memory_run "$1" "$2"
  started_at=$SECONDS
  while is_job_running "$program_pid" && (( SECONDS - started_at < RUN_LIMIT_SECONDS )); do
    add_memory_reading "$1" "$program_pid"
    sleep "$READING_INTERVAL_SECONDS"
  done
  end_run_processes
}

# printed_samples <run name>: how many sessions samples the run has printed.
printed_samples() {
  wc -l <"$WORK_DIR/$1/sampled-at"
}

# skipped_turns <run name>: the sessions turns from the run's first sample to its last, less the samples.
skipped_turns() {
  awk -F : -v turn_usec="$SESSIONS_TURN_USEC" 'NR == 1 { first_usec = $NF } { last_usec = $NF }
    END { if (NR > 0) printf "%d\n", (last_usec - first_usec) / turn_usec + 1.5 - NR }' "$WORK_DIR/$1/sampled-at"
}

# full_samples <run name>: how many of the run's samples reread the facts, by the fake herdr's count of requests.
full_samples() {
  local process_infos=0
  read -r _ process_infos _ 2>/dev/null <"$WORK_DIR/$1/snapshot-count"
  printf '%d\n' "$((process_infos / DESK_SESSION_COUNT))"
}

# window_median_kib <run name> <first sample>: the median anonymous memory over the MEASURE_WINDOW_SAMPLES samples from
# that one on; empty when none was read.
window_median_kib() {
  awk -v first="$2" -v last="$(($2 + MEASURE_WINDOW_SAMPLES))" '$1 >= first && $1 <= last { print $2 }' \
    "$WORK_DIR/$1/readings" | sort -n | awk '{ values[NR] = $1 } END { if (NR > 0) print values[int((NR + 1) / 2)] }'
}

# last_window_kib <run name>: the median over the run's last window.
last_window_kib() {
  window_median_kib "$1" "$LAST_WINDOW_FIRST_SAMPLE"
}

# growth_kib <run name>: that median less the one over the window that starts the run's second half; empty without both.
growth_kib() {
  local half_kib last_kib
  half_kib="$(window_median_kib "$1" "$SECOND_HALF_FIRST_SAMPLE")"
  last_kib="$(last_window_kib "$1")"
  [[ -n "$half_kib" && -n "$last_kib" ]] && printf '%d\n' "$((last_kib - half_kib))"
}

# desk_snapshots <run name>: the snapshots the desk answered with. The program prints a sample without sessions while
# herdr is not there, so a desk that died would otherwise leave a run of samples that cost nothing.
desk_snapshots() {
  local snapshots=0
  read -r snapshots _ 2>/dev/null <"$WORK_DIR/$1/snapshot-count"
  printf '%d\n' "${snapshots:-0}"
}

# work_verdict <run name>: complete when the run printed all its samples, the desk answered each, and enough of them
# reread the facts; otherwise the three counts.
work_verdict() {
  local samples snapshots full
  samples="$(printed_samples "$1")"
  snapshots="$(desk_snapshots "$1")"
  full="$(full_samples "$1")"
  if (( samples == END_SESSIONS_SAMPLES && snapshots >= END_SESSIONS_SAMPLES && full >= LEAST_FULL_SAMPLES )); then
    printf 'complete\n'
  else
    printf 'samples=%d snapshots=%d full=%d\n' "$samples" "$snapshots" "$full"
  fi
}

# bound_verdict <KiB> <most KiB>: within when the first is at most the second, else the first; none without one.
bound_verdict() {
  if [[ -z "$1" ]]; then printf 'none\n'
  elif (( $1 <= $2 )); then printf 'within\n'
  else printf '%d KiB\n' "$1"
  fi
}

printf '\nthe program over %d sessions samples of a changing %d-session desk, with a tick every %d ms\n' \
  "$END_SESSIONS_SAMPLES" "$DESK_SESSION_COUNT" "$TICK_INTERVAL_MS"
UNIT_ALLOCATOR_SETTINGS="$(unit_allocator_settings "$SAMPLER_UNIT")"
[[ -n "$UNIT_ALLOCATOR_SETTINGS" ]] || fatal "$SAMPLER_UNIT gives the program no allocator settings"
RUN_NAMES=(unit defaults)
make_memory_run unit "$UNIT_ALLOCATOR_SETTINGS"
make_memory_run defaults ""

for run_name in "${RUN_NAMES[@]}"; do
  printf '  %s: %d samples, %d with the facts reread, %s turns skipped\n' "$run_name" "$(printed_samples "$run_name")" \
    "$(full_samples "$run_name")" "$(skipped_turns "$run_name")"
  printf '    anonymous %s KiB over the last window, %s KiB more than at the start of the second half\n' \
    "$(last_window_kib "$run_name")" "$(growth_kib "$run_name")"
done
check "with resource-pulse.service's allocator settings ($UNIT_ALLOCATOR_SETTINGS), the program prints $END_SESSIONS_SAMPLES sessions samples within $RUN_LIMIT_SECONDS s, the desk answers each, and at least one in three of them rereads the facts" \
  "$(work_verdict unit)" complete
check "with them, its anonymous memory is at most $ANON_MAX_KIB KiB over the last $MEASURE_WINDOW_SAMPLES samples" \
  "$(bound_verdict "$(last_window_kib unit)" "$ANON_MAX_KIB")" within
check "with them, its anonymous memory does not keep climbing: from the $MEASURE_WINDOW_SAMPLES samples after sample $SECOND_HALF_FIRST_SAMPLE to the last $MEASURE_WINDOW_SAMPLES it grows by at most $ANON_GROWTH_MAX_KIB KiB" \
  "$(bound_verdict "$(growth_kib unit)" "$ANON_GROWTH_MAX_KIB")" within
defaults_level_verdict="$(bound_verdict "$(last_window_kib defaults)" "$ANON_MAX_KIB")"
defaults_growth_verdict="$(bound_verdict "$(growth_kib defaults)" "$ANON_GROWTH_MAX_KIB")"
check "with glibc's defaults it does the same work within the same two bounds" \
  "$(work_verdict defaults), level $defaults_level_verdict, growth $defaults_growth_verdict" \
  "complete, level within, growth within"

if (( FAIL > 0 )); then
  for run_name in "${RUN_NAMES[@]}"; do
    for run_log in program desk; do
      sed "s/^/    $run_name $run_log log: /" "$WORK_DIR/$run_name/$run_log.log"
    done
  done
fi

# This table's own total. The guide states it.
EXPECTED_ROWS=4

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
if (( PASS + FAIL != EXPECTED_ROWS )); then
  printf '\033[1;31m✗\033[0m row total: expected %d, ran %d — a check did not run\n' \
    "$EXPECTED_ROWS" "$((PASS + FAIL))"
  FAIL=$((FAIL + 1))
fi
(( FAIL == 0 ))
