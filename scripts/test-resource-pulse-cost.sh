#!/usr/bin/env bash
#
# scripts/test-resource-pulse-cost.sh
# ===================================
#
# State table for scripts/resource-pulse-cost.sh, the script that measures the
# Resource Pulse shell extension's and its services' cost (RSS, CPU, tick
# median) from a /proc tree, and for scripts/resource-pulse-footprint.sh, which
# records that cost once an hour. Every row runs them over a fake PROC_ROOT (and
# SYS_ROOT) built in this run's temporary directory, with a systemctl stub: it
# never reads the live /proc of the processes it measures, and never the live
# user manager.
#
# "Could not run" is exit 2, never a pass. The table asserts its own row total.
# Its shared helpers and constants are scripts/resource-pulse-table-lib.sh's.
#
# Requires: bash, coreutils and util-linux's flock. The extension's lib/constants.js is read (as text) for the
# sampling interval. No gjs, no network, no root.
#
# Usage: scripts/test-resource-pulse-cost.sh

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="$(cd "$HERE/.." && pwd -P)"
TABLE_LIB="$HERE/resource-pulse-table-lib.sh"
# shellcheck source=SCRIPTDIR/resource-pulse-table-lib.sh
source "$TABLE_LIB" || { printf '\033[1;31mFATAL\033[0m: cannot source %s\n' "$TABLE_LIB" >&2; exit 2; }
start_table

[[ -d "$EXT_DIR" ]] || fatal "no extension directory at $EXT_DIR"

# The script this table's rows run.
COST_SCRIPT="$REPO_ROOT/scripts/resource-pulse-cost.sh"

printf '\nresource-pulse-cost.sh (fake PROC_ROOT)\n'
# make_fake_proc <root> <pid> <comm> <vmrss_kib> builds one process entry. Its
# stat carries clock ticks (utime 100, stime 50), which the cost script must
# never read for CPU: reading them, or falling back to them, gives a reading
# where a row expects a different one or exit 2.
make_fake_proc() {
  mkdir -p "$1/$2"
  printf '%s\n' "$3" >"$1/$2/comm"
  printf 'Name:\t%s\nVmRSS:\t%s kB\n' "$3" "$4" >"$1/$2/status"
  printf '%s (%s) S 1 1 1 0 -1 0 0 0 0 0 100 50 0 0 20 0 1 0 1 0 0\n' "$2" "$3" >"$1/$2/stat"
}
# write_fake_schedstat <root> <pid> <tid> <line> writes one thread's <root>/<pid>/task/<tid>/schedstat: the
# scheduler's time on a CPU (ns), time waiting (ns) and timeslices.
write_fake_schedstat() {
  mkdir -p "$1/$2/task/$3" && printf '%s\n' "$4" >"$1/$2/task/$3/schedstat"
}
ONE_SHELL_ROOT="$WIRING_TMP/proc-one"
TWO_SHELLS_ROOT="$WIRING_TMP/proc-two"
NO_SHELL_ROOT="$WIRING_TMP/proc-none"
FAKE_SHELL_RSS_KIB=400000
make_fake_proc "$ONE_SHELL_ROOT" 4242 gnome-shell "$FAKE_SHELL_RSS_KIB"
make_fake_proc "$ONE_SHELL_ROOT" 4300 bash 1000
make_fake_proc "$TWO_SHELLS_ROOT" 4242 gnome-shell "$FAKE_SHELL_RSS_KIB"
make_fake_proc "$TWO_SHELLS_ROOT" 4243 gnome-shell "$FAKE_SHELL_RSS_KIB"
make_fake_proc "$NO_SHELL_ROOT" 4300 bash 1000
cost_run() { # <proc root> <args...>; leaves COST_OUTPUT and COST_EXIT
  local proc_root="$1"; shift
  COST_OUTPUT="$(env -u GNOME_SHELL_PID PROC_ROOT="$proc_root" bash "$COST_SCRIPT" "$@" 2>&1)"
  COST_EXIT=$?
}
cost_run "$ONE_SHELL_ROOT" --rss-kib
check "cost: --rss-kib prints the VmRSS of the one gnome-shell" "$COST_OUTPUT" "$FAKE_SHELL_RSS_KIB"
cost_run "$ONE_SHELL_ROOT" --rss-check 380000
check "cost: growth inside the tolerance exits 0" "$COST_EXIT" 0
cost_run "$ONE_SHELL_ROOT" --rss-check 300000
check "cost: growth beyond the tolerance exits 1" "$COST_EXIT" 1
check "cost: a failed check prints both the baseline and the current number" \
  "$(grep -c -F '300000' <<<"$COST_OUTPUT")$(grep -c -F "$FAKE_SHELL_RSS_KIB" <<<"$COST_OUTPUT")" 11
cost_run "$TWO_SHELLS_ROOT" --rss-kib
check "cost: two gnome-shell candidates exit 2" "$COST_EXIT" 2
cost_run "$NO_SHELL_ROOT" --rss-kib
check "cost: no gnome-shell candidate exits 2" "$COST_EXIT" 2

# CPU comes from the scheduler's own nanosecond counters, one per thread
# (<proc>/<pid>/task/<tid>/schedstat, first field), never from stat's clock
# ticks. `sleep` is a stub on PATH: it records each call's argument and, on its
# Nth call, copies <steps dir>/<N>/ over the fake proc root, as that much of the
# window would move the counters on.
COST_STUB_BIN="$WIRING_TMP/cost-bin"
COST_SLEEP_CALLS="$WIRING_TMP/cost-sleep-calls"
COST_WINDOW_SECONDS=2
# shellcheck disable=SC2016  # The stub's own source: its variables expand when it runs.
install_stub "$COST_STUB_BIN" sleep '#!/usr/bin/env bash
printf "%s\n" "$*" >>"$COST_SLEEP_CALLS"
sleep_call_number=$(( $(wc -l <"$COST_SLEEP_CALLS") ))
step_dir="$COST_SLEEP_STEPS/$sleep_call_number"
if [[ -d "$step_dir" ]]; then cp -R "$step_dir/." "$COST_SLEEP_PROC_ROOT/"; fi'
# cost_steps_run <proc root> <steps dir> <args...> runs the cost script against
# a fake proc root (GNOME_SHELL_PID names its gnome-shell, 4242), the sleep stub
# moving it through the steps; leaves COST_OUTPUT, COST_EXIT and the sleep calls.
cost_steps_run() {
  local proc_root="$1" steps_dir="$2"
  shift 2
  : >"$COST_SLEEP_CALLS"
  COST_OUTPUT="$(PATH="$COST_STUB_BIN:$PATH" GNOME_SHELL_PID=4242 PROC_ROOT="$proc_root" \
    COST_SLEEP_CALLS="$COST_SLEEP_CALLS" COST_SLEEP_STEPS="$steps_dir" COST_SLEEP_PROC_ROOT="$proc_root" \
    bash "$COST_SCRIPT" "$@" 2>&1)"
  COST_EXIT=$?
}
# --cpu-percent over a fake window, two threads: 4 ms and 6 ms on a CPU before,
# each 5 ms more after, so 10 ms over 2 s is 0.500% of one core (one thread
# alone reads 0.250). The other two fields (time waiting, timeslices) move by
# other amounts, so reading the wrong field gives another number.
CPU_PROC_ROOT="$WIRING_TMP/proc-cpu"
CPU_SLEEP_STEPS="$WIRING_TMP/cost-cpu-steps"
make_fake_proc "$CPU_PROC_ROOT" 4242 gnome-shell "$FAKE_SHELL_RSS_KIB"
write_fake_schedstat "$CPU_PROC_ROOT" 4242 4242 '4000000 0 1'
write_fake_schedstat "$CPU_PROC_ROOT" 4242 4243 '6000000 0 1'
write_fake_schedstat "$CPU_SLEEP_STEPS/1" 4242 4242 '9000000 3000000 4'
write_fake_schedstat "$CPU_SLEEP_STEPS/1" 4242 4243 '11000000 8000000 9'
cost_steps_run "$CPU_PROC_ROOT" "$CPU_SLEEP_STEPS" --cpu-percent "$COST_WINDOW_SECONDS"
check "cost: --cpu-percent is every thread's Δ schedstat time on a CPU (ns) / the window × 100, over the window it was given" \
  "exit=$COST_EXIT percent=$COST_OUTPUT slept=$(tr '\n' ' ' <"$COST_SLEEP_CALLS")" \
  "exit=0 percent=0.500 slept=$COST_WINDOW_SECONDS "

# --tick-median reads the main thread (its tid is the pid) once a tick, at the
# extension's SAMPLE_INTERVAL_SECONDS (read here from lib/constants.js, so the
# cost script's copy of it cannot drift unseen), and prints the median of its
# CPU per tick in ms. Five ticks of 3, 1, 40 (a collection), 1.5 and 2.5 ms: the
# median is 2.50 and the mean 9.60; the other thread's 100 ms a tick shows if
# every thread were read. A window under one tick is a usage error.
SAMPLE_INTERVAL_SECONDS_IN_CONSTANTS="$(sed -n 's/^export const SAMPLE_INTERVAL_SECONDS = \([0-9][0-9]*\);$/\1/p' \
  "$EXT_DIR/lib/constants.js" 2>/dev/null)"
[[ "$SAMPLE_INTERVAL_SECONDS_IN_CONSTANTS" =~ ^[1-9][0-9]*$ ]] \
  || fatal "cannot read SAMPLE_INTERVAL_SECONDS from $EXT_DIR/lib/constants.js"
TICK_PROC_ROOT="$WIRING_TMP/proc-tick"
TICK_SLEEP_STEPS="$WIRING_TMP/cost-tick-steps"
TICK_MAIN_THREAD_NANOSECONDS=(3000000 1000000 40000000 1500000 2500000)
TICK_OTHER_THREAD_NANOSECONDS=100000000
make_fake_proc "$TICK_PROC_ROOT" 4242 gnome-shell "$FAKE_SHELL_RSS_KIB"
write_fake_schedstat "$TICK_PROC_ROOT" 4242 4242 '1000000 0 1'
write_fake_schedstat "$TICK_PROC_ROOT" 4242 4243 '0 0 1'
tick_main_thread_total=1000000
tick_other_thread_total=0
expected_tick_sleeps=""
for tick_index in "${!TICK_MAIN_THREAD_NANOSECONDS[@]}"; do
  tick_main_thread_total=$((tick_main_thread_total + TICK_MAIN_THREAD_NANOSECONDS[tick_index]))
  tick_other_thread_total=$((tick_other_thread_total + TICK_OTHER_THREAD_NANOSECONDS))
  write_fake_schedstat "$TICK_SLEEP_STEPS/$((tick_index + 1))" 4242 4242 "$tick_main_thread_total 0 1"
  write_fake_schedstat "$TICK_SLEEP_STEPS/$((tick_index + 1))" 4242 4243 "$tick_other_thread_total 0 1"
  expected_tick_sleeps+="$SAMPLE_INTERVAL_SECONDS_IN_CONSTANTS "
done
tick_window_seconds=$(( ${#TICK_MAIN_THREAD_NANOSECONDS[@]} * SAMPLE_INTERVAL_SECONDS_IN_CONSTANTS ))
cost_steps_run "$TICK_PROC_ROOT" "$TICK_SLEEP_STEPS" --tick-median "$tick_window_seconds"
tick_median_summary="exit=$COST_EXIT median=$COST_OUTPUT slept=$(tr '\n' ' ' <"$COST_SLEEP_CALLS")"
# An even count, as perf's 30 ticks are: the first four ticks, 3, 1, 40 and 1.5 ms, sort to 1, 1.5, 3, 40, and the
# script reports the UPPER of the two middle ones, 3.00 (the lower would be 1.50, their mean 2.25).
write_fake_schedstat "$TICK_PROC_ROOT" 4242 4242 '1000000 0 1'
write_fake_schedstat "$TICK_PROC_ROOT" 4242 4243 '0 0 1'
cost_steps_run "$TICK_PROC_ROOT" "$TICK_SLEEP_STEPS" --tick-median $(( 4 * SAMPLE_INTERVAL_SECONDS_IN_CONSTANTS ))
tick_median_summary+=" even-count=$COST_EXIT/$COST_OUTPUT"
cost_steps_run "$TICK_PROC_ROOT" "$TICK_SLEEP_STEPS" --tick-median $((SAMPLE_INTERVAL_SECONDS_IN_CONSTANTS - 1))
tick_median_summary+=" under-one-tick=$COST_EXIT/$(grep -c -F 'needs at least one tick' <<<"$COST_OUTPUT")"
check "cost: --tick-median prints the median ms of the main thread's CPU per tick, read every SAMPLE_INTERVAL_SECONDS of lib/constants.js; under one tick is a usage error" \
  "$tick_median_summary" "exit=0 median=2.50 slept=$expected_tick_sleeps even-count=0/3.00 under-one-tick=2/1"

# A counter that cannot be read is exit 2, never a reading of 0: a thread
# listed with no schedstat (a kernel that keeps none), a process with no task
# directory, and a first field that is not a number, in both modes. Each case
# prints its exit and whether any number came out.
MISSING_SCHEDSTAT_PROC_ROOT="$WIRING_TMP/proc-no-schedstat"
NO_TASK_DIR_PROC_ROOT="$WIRING_TMP/proc-no-task-dir"
MALFORMED_SCHEDSTAT_PROC_ROOT="$WIRING_TMP/proc-malformed-schedstat"
NO_COST_STEPS="$WIRING_TMP/cost-no-steps"
make_fake_proc "$MISSING_SCHEDSTAT_PROC_ROOT" 4242 gnome-shell "$FAKE_SHELL_RSS_KIB"
mkdir -p "$MISSING_SCHEDSTAT_PROC_ROOT/4242/task/4242"
write_fake_schedstat "$MISSING_SCHEDSTAT_PROC_ROOT" 4242 4243 '6000000 0 1'
make_fake_proc "$NO_TASK_DIR_PROC_ROOT" 4242 gnome-shell "$FAKE_SHELL_RSS_KIB"
make_fake_proc "$MALFORMED_SCHEDSTAT_PROC_ROOT" 4242 gnome-shell "$FAKE_SHELL_RSS_KIB"
write_fake_schedstat "$MALFORMED_SCHEDSTAT_PROC_ROOT" 4242 4242 'n/a 0 1'
# unreadable_counter_verdict <proc root> <mode> prints exit/no-reading, or exit/the reading it printed.
unreadable_counter_verdict() {
  cost_steps_run "$1" "$NO_COST_STEPS" "$2" "$COST_WINDOW_SECONDS"
  if grep -q -E '^[0-9]+(\.[0-9]+)?$' <<<"$COST_OUTPUT"; then
    printf '%s/reading-%s' "$COST_EXIT" "$(grep -E '^[0-9]+(\.[0-9]+)?$' <<<"$COST_OUTPUT" | head -n 1)"
  else
    printf '%s/no-reading' "$COST_EXIT"
  fi
}
unreadable_counter_summary=""
for unreadable_mode in --cpu-percent --tick-median; do
  unreadable_counter_summary+="${unreadable_mode#--}:"
  unreadable_counter_summary+=" no-schedstat=$(unreadable_counter_verdict "$MISSING_SCHEDSTAT_PROC_ROOT" \
    "$unreadable_mode")"
  unreadable_counter_summary+=" no-task-dir=$(unreadable_counter_verdict "$NO_TASK_DIR_PROC_ROOT" "$unreadable_mode")"
  unreadable_counter_summary+=" malformed=$(unreadable_counter_verdict "$MALFORMED_SCHEDSTAT_PROC_ROOT" \
    "$unreadable_mode") "
done
check "cost: a schedstat that is missing, a process with no task dir and a counter that is not a number are exit 2 in both modes, never a reading" \
  "$unreadable_counter_summary" \
  "cpu-percent: no-schedstat=2/no-reading no-task-dir=2/no-reading malformed=2/no-reading tick-median: no-schedstat=2/no-reading no-task-dir=2/no-reading malformed=2/no-reading "

# --service measures the sampler service the same way, found by its unit's
# MainPID: a systemctl stub answers that one property and records the call,
# behind the barrier, so no real user manager is ever asked. The fake root
# holds a gnome-shell too, named by GNOME_SHELL_PID, which --service must never
# measure. The service's main thread goes from 10 ms to 28 ms on a CPU: 18 ms
# over 2 s is 0.900% of one core; gnome-shell's moves by 50 ms (2.500%), so
# measuring it instead shows.
SERVICE_PROC_ROOT="$WIRING_TMP/proc-service"
SERVICE_SLEEP_STEPS="$WIRING_TMP/cost-service-steps"
FAKE_SERVICE_PID=5151
# A healthy sampler's resident memory: the live reading after the switch to the compiled program.
FAKE_SERVICE_RSS_KIB=4004
# The budget for the sampler's resident memory, 8 MiB, written out.
SERVICE_RSS_BUDGET_KIB=8192
SERVICE_UNIT_NAME="resource-pulse.service"
FAKE_SCHEDSTAT_BEFORE='10000000 0 1'
make_fake_proc "$SERVICE_PROC_ROOT" 4242 gnome-shell "$FAKE_SHELL_RSS_KIB"
make_fake_proc "$SERVICE_PROC_ROOT" "$FAKE_SERVICE_PID" gjs "$FAKE_SERVICE_RSS_KIB"
write_fake_schedstat "$SERVICE_SLEEP_STEPS/1" "$FAKE_SERVICE_PID" "$FAKE_SERVICE_PID" '28000000 4000000 7'
write_fake_schedstat "$SERVICE_SLEEP_STEPS/1" 4242 4242 '60000000 9000000 11'
COST_SYSTEMCTL_STUB_BIN="$WIRING_TMP/cost-systemctl-bin"
COST_SYSTEMCTL_CALLS="$WIRING_TMP/cost-systemctl-calls"
# shellcheck disable=SC2016  # The stub's own source: its variables expand when it runs.
install_stub "$COST_SYSTEMCTL_STUB_BIN" systemctl '#!/usr/bin/env bash
printf "%s\n" "$*" >>"$COST_SYSTEMCTL_CALLS"
case "$*" in
  "--user show -p MainPID --value resource-pulse.service") printf "%s\n" "$COST_SERVICE_MAIN_PID" ;;
  "--user show -p MainPID --value resource-pulse-cockpit.service") printf "%s\n" "${COST_COCKPIT_MAIN_PID:-0}" ;;
  *) printf "unexpected systemctl call: %s\n" "$*" >&2; exit 64 ;;
esac
exit "${COST_SYSTEMCTL_EXIT:-0}"'
# cost_service_run <MainPID answer> <args...> [-- with COST_SYSTEMCTL_EXIT in the
# caller's environment]; leaves COST_OUTPUT, COST_EXIT and the systemctl calls.
# Each run starts the service's and gnome-shell's counters from "before", which
# the sleep stub moves on.
cost_service_run() {
  local main_pid_answer="$1"
  shift
  if ! write_fake_schedstat "$SERVICE_PROC_ROOT" "$FAKE_SERVICE_PID" "$FAKE_SERVICE_PID" "$FAKE_SCHEDSTAT_BEFORE" ||
    ! write_fake_schedstat "$SERVICE_PROC_ROOT" 4242 4242 "$FAKE_SCHEDSTAT_BEFORE"; then
    fatal "cannot reset the fake service's and gnome-shell's schedstat"
  fi
  : >"$COST_SYSTEMCTL_CALLS"
  : >"$COST_SLEEP_CALLS"
  COST_OUTPUT="$(env "${LIVE_SETTINGS_BARRIER[@]}" PATH="$COST_STUB_BIN:$COST_SYSTEMCTL_STUB_BIN:$PATH" \
    GNOME_SHELL_PID=4242 PROC_ROOT="$SERVICE_PROC_ROOT" COST_SYSTEMCTL_CALLS="$COST_SYSTEMCTL_CALLS" \
    COST_SERVICE_MAIN_PID="$main_pid_answer" COST_SLEEP_CALLS="$COST_SLEEP_CALLS" \
    COST_SLEEP_STEPS="$SERVICE_SLEEP_STEPS" COST_SLEEP_PROC_ROOT="$SERVICE_PROC_ROOT" \
    bash "$COST_SCRIPT" "$@" 2>&1)"
  COST_EXIT=$?
}
SERVICE_MAIN_PID_CALL="--user show -p MainPID --value $SERVICE_UNIT_NAME;"
cost_service_run "$FAKE_SERVICE_PID" --service --rss-kib
check "cost: --service --rss-kib prints the service's VmRSS, found by its unit's MainPID, never gnome-shell's" \
  "exit=$COST_EXIT rss=$COST_OUTPUT calls=[$(tr '\n' ';' <"$COST_SYSTEMCTL_CALLS")]" \
  "exit=0 rss=$FAKE_SERVICE_RSS_KIB calls=[$SERVICE_MAIN_PID_CALL]"
cost_service_run "$FAKE_SERVICE_PID" --service --cpu-percent "$COST_WINDOW_SECONDS"
check "cost: --service --cpu-percent measures the service's own schedstat over the window, as for gnome-shell" \
  "exit=$COST_EXIT percent=$COST_OUTPUT slept=$(tr '\n' ' ' <"$COST_SLEEP_CALLS")" \
  "exit=0 percent=0.900 slept=$COST_WINDOW_SECONDS "
cost_unmeasurable_summary=""
cost_service_run 0 --service --rss-kib
cost_unmeasurable_summary+="not-running=$COST_EXIT/$(grep -c -F 'is not running' <<<"$COST_OUTPUT")"
cost_service_run '' --service --rss-kib
cost_unmeasurable_summary+=" empty=$COST_EXIT/$(grep -c -F 'MainPID is not a number' <<<"$COST_OUTPUT")"
COST_SYSTEMCTL_EXIT=1 cost_service_run "$FAKE_SERVICE_PID" --service --rss-kib
cost_unmeasurable_summary+=" no-manager=$COST_EXIT/$(grep -c -F 'systemctl --user show' <<<"$COST_OUTPUT")"
check "cost: --service exits 2 and says why when the service is not running, its MainPID is unreadable, or systemctl fails" \
  "$cost_unmeasurable_summary" "not-running=2/1 empty=2/1 no-manager=2/1"
cost_service_usage_summary=""
cost_service_run "$FAKE_SERVICE_PID" --service --rss-check 50000
cost_service_usage_summary+="rss-check=$COST_EXIT/$(grep -c -E -- "--service --rss-kib must read at most ${SERVICE_RSS_BUDGET_KIB}\$" <<<"$COST_OUTPUT")"
cost_service_run "$FAKE_SERVICE_PID" --service
cost_service_usage_summary+=" alone=$COST_EXIT/$(grep -c -F 'usage:' <<<"$COST_OUTPUT")"
check "cost: --service --rss-check is refused, naming the sampler's own budget ($SERVICE_RSS_BUDGET_KIB KiB), and --service alone is a usage error" \
  "$cost_service_usage_summary calls=$(wc -l <"$COST_SYSTEMCTL_CALLS")" "rss-check=2/1 alone=2/1 calls=0"
# --service anywhere on the line: after the mode, it must still measure the
# service, never silently gnome-shell.
cost_flag_order_summary=""
cost_service_run "$FAKE_SERVICE_PID" --rss-kib --service
cost_flag_order_summary+="rss-kib=$COST_EXIT/$COST_OUTPUT"
cost_service_run "$FAKE_SERVICE_PID" --cpu-percent "$COST_WINDOW_SECONDS" --service
cost_flag_order_summary+=" cpu-percent=$COST_EXIT/$COST_OUTPUT"
check "cost: --service after the mode still measures the service" \
  "$cost_flag_order_summary" "rss-kib=0/$FAKE_SERVICE_RSS_KIB cpu-percent=0/0.900"
# --cockpit measures resource-pulse-cockpit.service the same way, by its own unit's MainPID:
# the fake root holds the sampler's process as well as gnome-shell, and the
# stub answers both units, so measuring either neighbour shows as its number.
FAKE_COCKPIT_PID=6161
FAKE_COCKPIT_RSS_KIB=31000
# The budget for the cockpit's resident memory, 48 MiB, written out.
COCKPIT_RSS_BUDGET_KIB=49152
make_fake_proc "$SERVICE_PROC_ROOT" "$FAKE_COCKPIT_PID" gjs "$FAKE_COCKPIT_RSS_KIB"
COST_COCKPIT_MAIN_PID="$FAKE_COCKPIT_PID" cost_service_run "$FAKE_SERVICE_PID" --cockpit --rss-kib
check "cost: --cockpit --rss-kib prints resource-pulse-cockpit.service's VmRSS, found by its own unit's MainPID, never the sampler's or gnome-shell's" \
  "exit=$COST_EXIT rss=$COST_OUTPUT calls=[$(tr '\n' ';' <"$COST_SYSTEMCTL_CALLS")]" \
  "exit=0 rss=$FAKE_COCKPIT_RSS_KIB calls=[--user show -p MainPID --value resource-pulse-cockpit.service;]"
cost_cockpit_usage_summary=""
COST_COCKPIT_MAIN_PID="$FAKE_COCKPIT_PID" cost_service_run "$FAKE_SERVICE_PID" --cockpit --rss-check 30000
cost_cockpit_usage_summary+="rss-check=$COST_EXIT/$(grep -c -E -- "--cockpit --rss-kib must read at most ${COCKPIT_RSS_BUDGET_KIB}\$" <<<"$COST_OUTPUT")"
COST_COCKPIT_MAIN_PID="$FAKE_COCKPIT_PID" cost_service_run "$FAKE_SERVICE_PID" --service --cockpit --rss-kib
cost_cockpit_usage_summary+=" both-flags=$COST_EXIT/$(grep -c -F 'usage:' <<<"$COST_OUTPUT")"
check "cost: --cockpit --rss-check is refused, naming the cockpit's own budget ($COCKPIT_RSS_BUDGET_KIB KiB), and --service with --cockpit is a usage error" \
  "$cost_cockpit_usage_summary calls=$(wc -l <"$COST_SYSTEMCTL_CALLS")" "rss-check=2/1 both-flags=2/1 calls=0"
# Anything left over is a usage error, never ignored.
cost_leftover_summary=""
cost_service_run "$FAKE_SERVICE_PID" --rss-kib --serivce
cost_leftover_summary+="misspelt-flag=$COST_EXIT/$(grep -c -F 'usage:' <<<"$COST_OUTPUT")"
cost_service_run "$FAKE_SERVICE_PID" --service --cpu-percent "$COST_WINDOW_SECONDS" 60
cost_leftover_summary+=" extra-number=$COST_EXIT/$(grep -c -F 'usage:' <<<"$COST_OUTPUT")"
cost_run "$ONE_SHELL_ROOT" --rss-check 380000 extra
cost_leftover_summary+=" rss-check-extra=$COST_EXIT/$(grep -c -F 'usage:' <<<"$COST_OUTPUT")"
check "cost: an unknown or leftover argument is a usage error (exit 2), never ignored" \
  "$cost_leftover_summary calls=$(wc -l <"$COST_SYSTEMCTL_CALLS")" \
  "misspelt-flag=2/1 extra-number=2/1 rss-check-extra=2/1 calls=0"
# Spelled by pieces so this row's own source is not what it finds in the script.
FORBIDDEN_READS_PATTERN="cmd""line|env""iron\\b|pgre""p|\\bps -"
check "cost: the script never reads an argument list or environment, or runs ps" \
  "$(grep -c -E "$FORBIDDEN_READS_PATTERN" "$COST_SCRIPT" 2>/dev/null)" 0

printf '\nresource-pulse-footprint.sh (fake PROC_ROOT and SYS_ROOT, systemctl and git stubs)\n'
# Every row runs the recorder over a fake /proc and /sys of this run, with a
# systemctl stub that answers its one `show` from FOOTPRINT_SHOW_ANSWER and a git
# stub that answers `describe` for the fixture checkout alone: it never asks the
# live user manager, and writes its log under a state home of this run.
require_tools flock seq
FOOTPRINT_SCRIPT="$REPO_ROOT/scripts/resource-pulse-footprint.sh"
FOOTPRINT_PROC_ROOT="$WIRING_TMP/footprint-proc"
FOOTPRINT_SYS_ROOT="$WIRING_TMP/footprint-sys"
FOOTPRINT_HOME="$WIRING_TMP/footprint-home"
FOOTPRINT_STATE_HOME="$WIRING_TMP/footprint-state"
FOOTPRINT_LOG="$FOOTPRINT_STATE_HOME/resource-pulse/footprint.tsv"
FOOTPRINT_SET_ASIDE_LOG="$FOOTPRINT_STATE_HOME/resource-pulse/footprint.old.tsv"
FOOTPRINT_CHECKOUT="$WIRING_TMP/footprint-checkout"
FOOTPRINT_CHECKOUT_VERSION="v9.8.7-3-gabc1234"
FOOTPRINT_SHOW_ANSWER="$WIRING_TMP/footprint-show-answer"
FOOTPRINT_CALLS="$WIRING_TMP/footprint-calls"
FOOTPRINT_STUB_BIN="$WIRING_TMP/footprint-bin"
FOOTPRINT_SHOW_CALL="systemctl --user show -p Id,ActiveState,MainPID,ActiveEnterTimestamp,CPUUsageNSec,ControlGroup --timestamp=unix resource-pulse.service resource-pulse-cockpit.service org.gnome.Shell@*.service"
FOOTPRINT_GIT_CALL="git -C $FOOTPRINT_CHECKOUT describe --tags --always"
FOOTPRINT_SAMPLER_PID=5151
FOOTPRINT_COCKPIT_PID=6161
FOOTPRINT_SHELL_PID=4242
FOOTPRINT_SAMPLER_CGROUP="/user.slice/background.slice/resource-pulse.service"
FOOTPRINT_COCKPIT_CGROUP="/user.slice/background.slice/resource-pulse-cockpit.service"
FOOTPRINT_SAMPLER_SINCE=1700000000
FOOTPRINT_COCKPIT_SINCE=1700000001
FOOTPRINT_SHELL_SINCE=1699999990
FOOTPRINT_BOOT_ID="11111111-2222-3333-4444-555555555555"
FOOTPRINT_OTHER_BOOT_ID="66666666-7777-8888-9999-000000000000"
# The two readings of the hour rows, an hour apart: the sampler spends 1.8216 s
# of CPU in it (0.0506 % of one core, rounded to 0.051), the cockpit service
# 3.6 s (0.100 %).
FOOTPRINT_UPTIME_FIRST="1000.00 7000.00"
FOOTPRINT_UPTIME_HOUR_LATER="4600.00 30000.00"
# Five minutes after the first: under the ten minutes a CPU figure needs.
FOOTPRINT_UPTIME_FIVE_MINUTES_LATER="1300.00 9000.00"
# An uptime under the first line's, on the same boot id: never an interval.
FOOTPRINT_UPTIME_EARLIER="500.00 2000.00"
FOOTPRINT_SAMPLER_CPU_NS_FIRST=4000000000
FOOTPRINT_SAMPLER_CPU_NS_HOUR_LATER=5821600000
FOOTPRINT_COCKPIT_CPU_NS_FIRST=9000000000
FOOTPRINT_COCKPIT_CPU_NS_HOUR_LATER=12600000000
# docs/guide.md's resident budgets, written out: the sampler 8 MiB, the cockpit service 48 MiB.
FOOTPRINT_SAMPLER_RSS_BUDGET_KIB=8192
FOOTPRINT_COCKPIT_RSS_BUDGET_KIB=49152
# shellcheck disable=SC2016  # The stubs' own source: their variables expand when they run.
install_stub "$FOOTPRINT_STUB_BIN" systemctl '#!/usr/bin/env bash
printf "systemctl %s\n" "$*" >>"$FOOTPRINT_CALLS"
[[ "${FOOTPRINT_SYSTEMCTL_EXIT:-0}" == 0 ]] || exit "$FOOTPRINT_SYSTEMCTL_EXIT"
cat "$FOOTPRINT_SHOW_ANSWER"'
# shellcheck disable=SC2016
install_stub "$FOOTPRINT_STUB_BIN" git '#!/usr/bin/env bash
printf "git %s\n" "$*" >>"$FOOTPRINT_CALLS"
[[ "$*" == "-C $FOOTPRINT_CHECKOUT describe --tags --always" ]] || exit 128
printf "%s\n" "$FOOTPRINT_CHECKOUT_VERSION"'
mkdir -p "$FOOTPRINT_CHECKOUT" "$FOOTPRINT_HOME/.claude/sessions" "$FOOTPRINT_PROC_ROOT/sys/kernel/random" \
  "$FOOTPRINT_SYS_ROOT/power/suspend_stats" || fatal "cannot build the footprint fixture"
# Three sessions' files, one of them unreadable, which counts all the same since
# none is opened, and two lock files that never count.
for footprint_session_file in 101.json 202.json 303.json 101.abc123.key 202.def456.key; do
  : >"$FOOTPRINT_HOME/.claude/sessions/$footprint_session_file" || fatal "cannot write a footprint session file"
done
chmod 000 "$FOOTPRINT_HOME/.claude/sessions/303.json"
# footprint_process <pid> <name> <VmRSS KiB> <VmHWM KiB> [<RssAnon KiB> <VmSwap KiB>]: one process's
# status, its lines in the kernel's order, RssAnon and VmSwap only when given.
footprint_process() {
  local anon_and_swap_lines=""
  [[ $# -ge 6 ]] && printf -v anon_and_swap_lines 'RssAnon:\t%8d kB\nVmSwap:\t%8d kB\n' "$5" "$6"
  if ! mkdir -p "$FOOTPRINT_PROC_ROOT/$1" \
    || ! printf 'Name:\t%s\nVmHWM:\t%8d kB\nVmRSS:\t%8d kB\n%s' "$2" "$4" "$3" "$anon_and_swap_lines" \
      >"$FOOTPRINT_PROC_ROOT/$1/status"; then
    fatal "cannot write the footprint process $1"
  fi
}
# footprint_cgroup <control group> <memory.current B> <anon B> <file B> <memory.peak B>
footprint_cgroup() {
  local cgroup_dir="$FOOTPRINT_SYS_ROOT/fs/cgroup$1"
  if ! mkdir -p "$cgroup_dir" || ! printf '%s\n' "$2" >"$cgroup_dir/memory.current" \
    || ! printf 'anon %s\nfile %s\nkernel 4096\nshmem 0\n' "$3" "$4" >"$cgroup_dir/memory.stat" \
    || ! printf '%s\n' "$5" >"$cgroup_dir/memory.peak"; then
    fatal "cannot write the footprint cgroup $1"
  fi
}
# footprint_clock <uptime line> <boot id> <suspends>
footprint_clock() {
  if ! printf '%s\n' "$1" >"$FOOTPRINT_PROC_ROOT/uptime" \
    || ! printf '%s\n' "$2" >"$FOOTPRINT_PROC_ROOT/sys/kernel/random/boot_id" \
    || ! printf '%s\n' "$3" >"$FOOTPRINT_SYS_ROOT/power/suspend_stats/success"; then
    fatal "cannot write the footprint clock"
  fi
}
# footprint_unit_block <Id> <ActiveState> <MainPID> <since> <CPUUsageNSec> <ControlGroup>: one unit's
# block of the show answer, in systemd's own order of the keys, not the order asked.
footprint_unit_block() {
  local since_value="@$4"
  [[ "$4" == "" ]] && since_value=""
  printf 'ActiveState=%s\nActiveEnterTimestamp=%s\nMainPID=%s\nId=%s\nControlGroup=%s\nCPUUsageNSec=%s\n\n' \
    "$2" "$since_value" "$3" "$1" "$6" "$5"
}
# footprint_show <sampler CPU ns> <cockpit CPU ns> [<cockpit since>]: the show answer with all three units active.
footprint_show() {
  { footprint_unit_block resource-pulse.service active "$FOOTPRINT_SAMPLER_PID" "$FOOTPRINT_SAMPLER_SINCE" "$1" \
      "$FOOTPRINT_SAMPLER_CGROUP"
    footprint_unit_block resource-pulse-cockpit.service active "$FOOTPRINT_COCKPIT_PID" \
      "${3:-$FOOTPRINT_COCKPIT_SINCE}" "$2" "$FOOTPRINT_COCKPIT_CGROUP"
    footprint_unit_block org.gnome.Shell@ubuntu.service active "$FOOTPRINT_SHELL_PID" "$FOOTPRINT_SHELL_SINCE" \
      '[not set]' /user.slice/session.slice/org.gnome.Shell@ubuntu.service
  } >"$FOOTPRINT_SHOW_ANSWER" || fatal "cannot write the footprint show answer"
}
footprint_process "$FOOTPRINT_SAMPLER_PID" resource-pulse- 4004 4100
footprint_process "$FOOTPRINT_COCKPIT_PID" gjs 31000 33000
# GNOME Shell with most of its memory swapped out: little resident, much in swap.
footprint_process "$FOOTPRINT_SHELL_PID" gnome-shell 400000 512000 97689 168243
footprint_cgroup "$FOOTPRINT_SAMPLER_CGROUP" 2097152 1048576 524288 3145728
footprint_cgroup "$FOOTPRINT_COCKPIT_CGROUP" 25165824 19922944 3145728 26214400
# footprint_run [<args>...]: runs the recorder; leaves FOOTPRINT_OUTPUT (stderr) and FOOTPRINT_EXIT.
footprint_run() {
  FOOTPRINT_OUTPUT="$(env -u CLAUDE_CONFIG_DIR "${LIVE_SETTINGS_BARRIER[@]}" PATH="$FOOTPRINT_STUB_BIN:$PATH" \
    HOME="$FOOTPRINT_HOME" XDG_STATE_HOME="$FOOTPRINT_STATE_HOME" RESOURCE_PULSE_ROOT="$FOOTPRINT_CHECKOUT" \
    PROC_ROOT="$FOOTPRINT_PROC_ROOT" SYS_ROOT="$FOOTPRINT_SYS_ROOT" FOOTPRINT_CALLS="$FOOTPRINT_CALLS" \
    FOOTPRINT_SHOW_ANSWER="$FOOTPRINT_SHOW_ANSWER" FOOTPRINT_CHECKOUT="$FOOTPRINT_CHECKOUT" \
    FOOTPRINT_CHECKOUT_VERSION="$FOOTPRINT_CHECKOUT_VERSION" bash "$FOOTPRINT_SCRIPT" "$@" 2>&1 >/dev/null)"
  FOOTPRINT_EXIT=$?
}
# footprint_last_columns <column>...: "name=value" for each named column of the log's last line, by its header.
footprint_last_columns() {
  local header_fields=() last_fields=() column index summary=""
  IFS=$'\t' read -r -a header_fields <"$FOOTPRINT_LOG" || { printf 'no-log'; return 0; }
  IFS=$'\t' read -r -a last_fields <<<"$(tail -n 1 "$FOOTPRINT_LOG")"
  for column in "$@"; do
    for index in "${!header_fields[@]}"; do
      [[ "${header_fields[$index]}" == "$column" ]] && summary+="$column=${last_fields[$index]-} "
    done
  done
  printf '%s' "${summary% }"
}
# footprint_fresh_log: removes the log, so the next run is a first one.
footprint_fresh_log() { rm -f "$FOOTPRINT_LOG" "$FOOTPRINT_SET_ASIDE_LOG" "$FOOTPRINT_CALLS"; }
FOOTPRINT_MEMORY_COLUMNS=(claude_sessions checkout sampler_rss_kib sampler_mem_kib sampler_anon_kib sampler_file_kib
  sampler_peak_kib cockpit_rss_kib cockpit_mem_kib cockpit_anon_kib cockpit_file_kib cockpit_peak_kib shell_since
  shell_rss_kib shell_hwm_kib shell_anon_kib shell_swap_kib)
FOOTPRINT_CPU_COLUMNS=(interval_s sampler_cpu_pct cockpit_cpu_pct breaches)

footprint_fresh_log
footprint_clock "$FOOTPRINT_UPTIME_FIRST" "$FOOTPRINT_BOOT_ID" 3
footprint_show "$FOOTPRINT_SAMPLER_CPU_NS_FIRST" "$FOOTPRINT_COCKPIT_CPU_NS_FIRST"
footprint_run
footprint_first_header="$(head -n 1 "$FOOTPRINT_LOG" 2>/dev/null | cut -f 1-3 | tr '\t' ',')"
check "footprint: a first run writes the column names and one line: each service's resident memory and its cgroup's memory in KiB, GNOME Shell's resident, anonymous and swapped-out memory, the sessions' files counted by name, the checkout's version" \
  "exit=$FOOTPRINT_EXIT lines=$(wc -l <"$FOOTPRINT_LOG") header=$footprint_first_header $(footprint_last_columns "${FOOTPRINT_MEMORY_COLUMNS[@]}")" \
  "exit=0 lines=2 header=time,epoch_s,boot claude_sessions=3 checkout=$FOOTPRINT_CHECKOUT_VERSION sampler_rss_kib=4004 sampler_mem_kib=2048 sampler_anon_kib=1024 sampler_file_kib=512 sampler_peak_kib=3072 cockpit_rss_kib=31000 cockpit_mem_kib=24576 cockpit_anon_kib=19456 cockpit_file_kib=3072 cockpit_peak_kib=25600 shell_since=$FOOTPRINT_SHELL_SINCE shell_rss_kib=400000 shell_hwm_kib=512000 shell_anon_kib=97689 shell_swap_kib=168243"
check "footprint: a first run has no interval and no CPU figure yet, asks systemd once for the three units and git once about its own checkout, and says nothing" \
  "$(footprint_last_columns "${FOOTPRINT_CPU_COLUMNS[@]}" sampler_cpu_ns) calls=[$(tr '\n' ';' <"$FOOTPRINT_CALLS")] said=[$FOOTPRINT_OUTPUT]" \
  "interval_s=- sampler_cpu_pct=- cockpit_cpu_pct=- breaches=- sampler_cpu_ns=$FOOTPRINT_SAMPLER_CPU_NS_FIRST calls=[$FOOTPRINT_SHOW_CALL;$FOOTPRINT_GIT_CALL;] said=[]"
footprint_clock "$FOOTPRINT_UPTIME_HOUR_LATER" "$FOOTPRINT_BOOT_ID" 3
footprint_show "$FOOTPRINT_SAMPLER_CPU_NS_HOUR_LATER" "$FOOTPRINT_COCKPIT_CPU_NS_HOUR_LATER"
footprint_run
check "footprint: an hour later, on the same boot with no suspend between, each service's CPU since the line before is a % of one core, to the nearest thousandth (1.8216 s and 3.6 s of 3600 s)" \
  "exit=$FOOTPRINT_EXIT lines=$(wc -l <"$FOOTPRINT_LOG") $(footprint_last_columns "${FOOTPRINT_CPU_COLUMNS[@]}")" \
  "exit=0 lines=3 interval_s=3600.00 sampler_cpu_pct=0.051 cockpit_cpu_pct=0.100 breaches=-"
# Each case reads an hour after the first line: a suspend between, a new boot,
# and the cockpit service restarted (its own figure unknown, the sampler's kept);
# or only five minutes after it; or at an uptime under the first's on the same boot id.
footprint_unknown_summary=""
for footprint_case in suspended rebooted restarted too-soon uptime-earlier; do
  footprint_fresh_log
  footprint_clock "$FOOTPRINT_UPTIME_FIRST" "$FOOTPRINT_BOOT_ID" 3
  footprint_show "$FOOTPRINT_SAMPLER_CPU_NS_FIRST" "$FOOTPRINT_COCKPIT_CPU_NS_FIRST"
  footprint_run
  case "$footprint_case" in
    suspended) footprint_clock "$FOOTPRINT_UPTIME_HOUR_LATER" "$FOOTPRINT_BOOT_ID" 4 ;;
    rebooted) footprint_clock "$FOOTPRINT_UPTIME_HOUR_LATER" "$FOOTPRINT_OTHER_BOOT_ID" 3 ;;
    restarted) footprint_clock "$FOOTPRINT_UPTIME_HOUR_LATER" "$FOOTPRINT_BOOT_ID" 3 ;;
    too-soon) footprint_clock "$FOOTPRINT_UPTIME_FIVE_MINUTES_LATER" "$FOOTPRINT_BOOT_ID" 3 ;;
    uptime-earlier) footprint_clock "$FOOTPRINT_UPTIME_EARLIER" "$FOOTPRINT_BOOT_ID" 3 ;;
  esac
  footprint_cockpit_since="$FOOTPRINT_COCKPIT_SINCE"
  [[ "$footprint_case" == restarted ]] && footprint_cockpit_since=$((FOOTPRINT_COCKPIT_SINCE + 1800))
  footprint_show "$FOOTPRINT_SAMPLER_CPU_NS_HOUR_LATER" "$FOOTPRINT_COCKPIT_CPU_NS_HOUR_LATER" "$footprint_cockpit_since"
  footprint_run
  footprint_unknown_summary+="$footprint_case:exit=$FOOTPRINT_EXIT $(footprint_last_columns interval_s sampler_cpu_pct cockpit_cpu_pct)|"
done
check "footprint: a suspend between the two lines, a new boot, or an uptime that went back leaves the interval and both CPU figures unknown; a service restarted since has none of its own, and the other keeps its figure; five minutes after the line before, the interval is kept and neither has one" \
  "$footprint_unknown_summary" \
  "suspended:exit=0 interval_s=- sampler_cpu_pct=- cockpit_cpu_pct=-|rebooted:exit=0 interval_s=- sampler_cpu_pct=- cockpit_cpu_pct=-|restarted:exit=0 interval_s=3600.00 sampler_cpu_pct=0.051 cockpit_cpu_pct=-|too-soon:exit=0 interval_s=300.00 sampler_cpu_pct=- cockpit_cpu_pct=-|uptime-earlier:exit=0 interval_s=- sampler_cpu_pct=- cockpit_cpu_pct=-|"
# Each resident budget is "at most" and each CPU budget "under". At a resident
# budget exactly, and a thousandth under each CPU budget (3.564 s and 5.364 s of
# an hour), nothing breaks; one KiB over each resident budget, and each CPU
# figure at its budget exactly (3.6 s and 5.4 s), all four break.
footprint_budget_summary=""
for footprint_case in at-budget over-budget; do
  footprint_fresh_log
  footprint_clock "$FOOTPRINT_UPTIME_FIRST" "$FOOTPRINT_BOOT_ID" 3
  footprint_show "$FOOTPRINT_SAMPLER_CPU_NS_FIRST" "$FOOTPRINT_COCKPIT_CPU_NS_FIRST"
  footprint_run
  footprint_clock "$FOOTPRINT_UPTIME_HOUR_LATER" "$FOOTPRINT_BOOT_ID" 3
  if [[ "$footprint_case" == at-budget ]]; then
    footprint_process "$FOOTPRINT_COCKPIT_PID" gjs "$FOOTPRINT_COCKPIT_RSS_BUDGET_KIB" 50000
    footprint_process "$FOOTPRINT_SAMPLER_PID" resource-pulse- "$FOOTPRINT_SAMPLER_RSS_BUDGET_KIB" 8192
    footprint_show $((FOOTPRINT_SAMPLER_CPU_NS_FIRST + 3564000000)) $((FOOTPRINT_COCKPIT_CPU_NS_FIRST + 5364000000))
  else
    footprint_process "$FOOTPRINT_COCKPIT_PID" gjs $((FOOTPRINT_COCKPIT_RSS_BUDGET_KIB + 1)) 50000
    footprint_process "$FOOTPRINT_SAMPLER_PID" resource-pulse- $((FOOTPRINT_SAMPLER_RSS_BUDGET_KIB + 1)) 8193
    footprint_show $((FOOTPRINT_SAMPLER_CPU_NS_FIRST + 3600000000)) $((FOOTPRINT_COCKPIT_CPU_NS_FIRST + 5400000000))
  fi
  footprint_run
  footprint_budget_said="$(grep -c -E '(over its budget of (8192|49152) KiB|not under its budget of 0\.1[05]0 % of one core)$' <<<"$FOOTPRINT_OUTPUT")"
  footprint_budget_summary+="$footprint_case:exit=$FOOTPRINT_EXIT lines=$(wc -l <"$FOOTPRINT_LOG") $(footprint_last_columns sampler_cpu_pct cockpit_cpu_pct breaches) said=$footprint_budget_said|"
done
footprint_process "$FOOTPRINT_SAMPLER_PID" resource-pulse- 4004 4100
footprint_process "$FOOTPRINT_COCKPIT_PID" gjs 31000 33000
check "footprint: a line that breaks a budget (resident memory over it, CPU not under it) is recorded, names each budget it breaks, says each on stderr and exits 1; resident memory at its budget, and CPU just under, break none" \
  "$footprint_budget_summary" \
  "at-budget:exit=0 lines=3 sampler_cpu_pct=0.099 cockpit_cpu_pct=0.149 breaches=- said=0|over-budget:exit=1 lines=3 sampler_cpu_pct=0.100 cockpit_cpu_pct=0.150 breaches=sampler_rss_kib>8192,cockpit_rss_kib>49152,sampler_cpu_pct>=0.100,cockpit_cpu_pct>=0.150 said=4|"
# The cockpit service stopped, and GNOME Shell's unit not active. systemd keeps
# a stopped unit's last start and CPU count, so only its state says it is not running.
footprint_fresh_log
footprint_clock "$FOOTPRINT_UPTIME_FIRST" "$FOOTPRINT_BOOT_ID" 3
{ footprint_unit_block resource-pulse.service active "$FOOTPRINT_SAMPLER_PID" "$FOOTPRINT_SAMPLER_SINCE" \
    "$FOOTPRINT_SAMPLER_CPU_NS_FIRST" "$FOOTPRINT_SAMPLER_CGROUP"
  footprint_unit_block resource-pulse-cockpit.service inactive "$FOOTPRINT_COCKPIT_PID" "$FOOTPRINT_COCKPIT_SINCE" \
    "$FOOTPRINT_COCKPIT_CPU_NS_FIRST" "$FOOTPRINT_COCKPIT_CGROUP"
  footprint_unit_block org.gnome.Shell@ubuntu.service inactive "$FOOTPRINT_SHELL_PID" "$FOOTPRINT_SHELL_SINCE" \
    8812000 /user.slice/session.slice/org.gnome.Shell@ubuntu.service
} >"$FOOTPRINT_SHOW_ANSWER"
footprint_run
check "footprint: a service that is not running, and no active GNOME Shell unit, leave their columns '-' and break no budget" \
  "exit=$FOOTPRINT_EXIT $(footprint_last_columns sampler_rss_kib cockpit_since cockpit_cpu_ns cockpit_rss_kib cockpit_mem_kib shell_since shell_rss_kib shell_anon_kib shell_swap_kib breaches)" \
  "exit=0 sampler_rss_kib=4004 cockpit_since=- cockpit_cpu_ns=- cockpit_rss_kib=- cockpit_mem_kib=- shell_since=- shell_rss_kib=- shell_anon_kib=- shell_swap_kib=- breaches=-"
footprint_not_recorded_summary=""
footprint_fresh_log
FOOTPRINT_SYSTEMCTL_EXIT=1 footprint_run
footprint_not_recorded_summary+="no-manager=$FOOTPRINT_EXIT/$(grep -c -F 'nothing recorded' <<<"$FOOTPRINT_OUTPUT")/$([[ -e "$FOOTPRINT_LOG" ]] && echo log || echo no-log)"
footprint_run --now
footprint_not_recorded_summary+=" argument=$FOOTPRINT_EXIT/$(grep -c -F 'usage:' <<<"$FOOTPRINT_OUTPUT")/$([[ -e "$FOOTPRINT_LOG" ]] && echo log || echo no-log)"
check "footprint: no answer from systemctl, or any argument, records nothing and exits 2" \
  "$footprint_not_recorded_summary" "no-manager=2/1/no-log argument=2/1/no-log"
# A log written under other columns, and an oversized one.
footprint_show "$FOOTPRINT_SAMPLER_CPU_NS_FIRST" "$FOOTPRINT_COCKPIT_CPU_NS_FIRST"
footprint_fresh_log
mkdir -p "${FOOTPRINT_LOG%/*}" && printf 'time\tolder_column\n2026-01-01T00:00:00+0000\t7\n' >"$FOOTPRINT_LOG"
footprint_run
check "footprint: a log under other columns is set aside as footprint.old.tsv, said on stderr, and a new one starts with the column names" \
  "exit=$FOOTPRINT_EXIT old=$(tail -n 1 "$FOOTPRINT_SET_ASIDE_LOG" | cut -f 2) lines=$(wc -l <"$FOOTPRINT_LOG") interval=$(footprint_last_columns interval_s) said=$(grep -c -F 'footprint.old.tsv' <<<"$FOOTPRINT_OUTPUT")" \
  "exit=0 old=7 lines=2 interval=interval_s=- said=1"
# A log the version before shell_anon_kib and shell_swap_kib wrote: the same
# columns but those two, with a line of that width an hour before this run's.
FOOTPRINT_EARLIER_COLUMN_COUNT=28
footprint_fresh_log
footprint_clock "$FOOTPRINT_UPTIME_FIRST" "$FOOTPRINT_BOOT_ID" 3
footprint_show "$FOOTPRINT_SAMPLER_CPU_NS_FIRST" "$FOOTPRINT_COCKPIT_CPU_NS_FIRST"
footprint_run
footprint_full_header_line="$(head -n 1 "$FOOTPRINT_LOG")"
footprint_earlier_header_line="$(cut -f "1-$FOOTPRINT_EARLIER_COLUMN_COUNT" <<<"$footprint_full_header_line")"
footprint_earlier_reading_line="$(tail -n 1 "$FOOTPRINT_LOG" | cut -f "1-$FOOTPRINT_EARLIER_COLUMN_COUNT")"
printf '%s\n%s\n' "$footprint_earlier_header_line" "$footprint_earlier_reading_line" >"$FOOTPRINT_LOG"
footprint_clock "$FOOTPRINT_UPTIME_HOUR_LATER" "$FOOTPRINT_BOOT_ID" 3
footprint_show "$FOOTPRINT_SAMPLER_CPU_NS_HOUR_LATER" "$FOOTPRINT_COCKPIT_CPU_NS_HOUR_LATER"
footprint_run
footprint_widths="$(awk -F'\t' '{ printf "%s%d", (NR > 1 ? "," : ""), NF }' "$FOOTPRINT_LOG")"
footprint_widened_summary="exit=$FOOTPRINT_EXIT widths=$footprint_widths"
footprint_widened_summary+=" header=$([[ "$(head -n 1 "$FOOTPRINT_LOG")" == "$footprint_full_header_line" ]] && echo full)"
footprint_widened_summary+=" earlier-line=$([[ "$(sed -n 2p "$FOOTPRINT_LOG")" == "$footprint_earlier_reading_line" ]] && echo kept)"
footprint_widened_summary+=" set-aside=$([[ -e "$FOOTPRINT_SET_ASIDE_LOG" ]] && echo yes || echo no)"
footprint_widened_summary+=" $(footprint_last_columns "${FOOTPRINT_CPU_COLUMNS[@]}" shell_swap_kib)"
footprint_widened_summary+=" said=$(grep -c -F 'shell_anon_kib shell_swap_kib too' <<<"$FOOTPRINT_OUTPUT")"
check "footprint: a log written before shell_anon_kib and shell_swap_kib is kept, its column names widened in place and its earlier line as it was; the line before, of the earlier width, still gives the interval and both CPU figures" \
  "$footprint_widened_summary" \
  "exit=0 widths=30,$FOOTPRINT_EARLIER_COLUMN_COUNT,30 header=full earlier-line=kept set-aside=no interval_s=3600.00 sampler_cpu_pct=0.051 cockpit_cpu_pct=0.100 breaches=- shell_swap_kib=168243 said=1"
# Which first lines are widened: one that names the leading columns through
# breaches and one more is; one that stops short of breaches, or whose last name
# is cut short, is set aside.
footprint_header_width_summary=""
for footprint_case in width-29 width-27 name-cut-short; do
  footprint_fresh_log
  case "$footprint_case" in
    width-29) footprint_case_header="$(cut -f 1-29 <<<"$footprint_full_header_line")" ;;
    width-27) footprint_case_header="$(cut -f 1-27 <<<"$footprint_full_header_line")" ;;
    name-cut-short) footprint_case_header="$footprint_earlier_header_line"$'\tshell_anon' ;;
  esac
  printf '%s\n' "$footprint_case_header" >"$FOOTPRINT_LOG"
  footprint_run
  footprint_header_width_summary+="$footprint_case:exit=$FOOTPRINT_EXIT"
  footprint_header_width_summary+=" set-aside=$([[ -e "$FOOTPRINT_SET_ASIDE_LOG" ]] && echo yes || echo no)"
  footprint_header_width_summary+=" header=$([[ "$(head -n 1 "$FOOTPRINT_LOG")" == "$footprint_full_header_line" ]] && echo full)"
  footprint_header_width_summary+=" said=[$(grep -o -E 'names [a-z_ ]+ too' <<<"$FOOTPRINT_OUTPUT")]|"
done
check "footprint: a first line naming the columns through breaches and more, but not all, is widened, naming only those added since; one that stops before breaches, or ends in a name cut short, is set aside" \
  "$footprint_header_width_summary" \
  "width-29:exit=0 set-aside=no header=full said=[names shell_swap_kib too]|width-27:exit=0 set-aside=yes header=full said=[]|name-cut-short:exit=0 set-aside=yes header=full said=[]|"
footprint_header_line="$(head -n 1 "$FOOTPRINT_LOG")"
{ printf '%s\n' "$footprint_header_line"; seq -f 'oldest-%g' 1 9000; } >"$FOOTPRINT_LOG"
footprint_run
check "footprint: past 9000 lines the oldest are dropped, down to the column names and the newest 8760" \
  "exit=$FOOTPRINT_EXIT lines=$(wc -l <"$FOOTPRINT_LOG") header=$([[ "$(head -n 1 "$FOOTPRINT_LOG")" == "$footprint_header_line" ]] && echo kept) second=$(sed -n 2p "$FOOTPRINT_LOG") last-is-a-reading=$(tail -n 1 "$FOOTPRINT_LOG" | cut -f 8)" \
  "exit=0 lines=8761 header=kept second=oldest-242 last-is-a-reading=3"
# Spelled by pieces so this row's own source is not what it finds in the script.
check "footprint: the script never reads an argument list or environment, runs ps, or opens a session's file" \
  "$(grep -c -E "$FORBIDDEN_READS_PATTERN|\\.ke""y|<[^<]*SESSIONS_DIR" "$FOOTPRINT_SCRIPT" 2>/dev/null)" 0

EXPECTED_ROWS=30

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
if (( PASS + FAIL != EXPECTED_ROWS )); then
  printf '\033[1;31m✗\033[0m row total: expected %d, ran %d — a check did not run\n' \
    "$EXPECTED_ROWS" "$((PASS + FAIL))"
  FAIL=$((FAIL + 1))
fi
(( FAIL == 0 ))
