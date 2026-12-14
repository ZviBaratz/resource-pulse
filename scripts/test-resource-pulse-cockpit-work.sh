#!/usr/bin/env bash
#
# scripts/test-resource-pulse-cockpit-work.sh
# ===========================================
#
# State table for what the cockpit service does, counted at the kernel: service/cockpit.js sampling the network and
# the mounts with a watch held, under strace. The counts are files opened, directories listed, other calls that name a
# path, and processes started. None of them moves with the host's load, so a change that adds work to a sample shows
# here where a CPU percentage would hide it. And they are the process's own system calls, so work that a new module
# does is counted without being wired to anything.
#
# The run is the fast copy of scripts/resource-pulse-cockpit-run-lib.sh on a private bus, under the allocator settings
# resource-pulse-cockpit.service gives it (with more than one arena glibc opens files of its own). A watch is held, so
# the network source samples every 100 ms, and the mounts source every 300 ms. Its home holds the SSH control sockets'
# directory with a few names in it.
#
# A network sample opens /proc/net/route, and nothing else does, so the trace is cut into network samples at each open
# of it: a sample is every counted call from one such open to the next. The samples judged are the second to the one
# before the END_SAMPLES-th. The first is the service's start: it says on stderr that it serves the cockpit then, and
# GLib's log writer has glibc read the local time zone for the line's time. And the service takes another sample or two
# before the driver's stop reaches it, and the last is cut short. What the mounts source does falls into some network
# sample or other by its own timer, so it is not counted, but held, with whatever else the service names during the
# judged samples, to OTHER_SOURCES_PATH_PATTERN, whatever the call: an open, a stat or an existence test. A statfs alone
# is left out: the mounts source makes one for each of the host's mounts. A call that names no path (an fstat of an open
# file, a read, a close) is not counted: the open it follows is.
#
# "Could not run" is exit 2, never a pass: a missing tool, no extension to copy, a copy that cannot be made, a strace
# that cannot trace a child here (a kernel.yama.ptrace_scope of 2 or more, a container without ptrace), a private bus
# that did not start, or a service that never took its bus name. A run that does not reach END_SAMPLES within
# RUN_LIMIT_SECONDS fails its rows instead. The table asserts its own row total. It runs for a few seconds.
#
# Requires: bash, gjs, strace, timeout, setsid, dbus-run-session (Ubuntu: dbus-daemon) and gdbus. No network, no live
# bus.
#
# Usage: scripts/test-resource-pulse-cockpit-work.sh
#   RESOURCE_PULSE_EXT_DIR=<dir> runs a copy of the extension instead of the tree's (for a mutation trial).

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="$(cd "$HERE/.." && pwd -P)"
TABLE_LIB="$HERE/resource-pulse-table-lib.sh"
# shellcheck source=SCRIPTDIR/resource-pulse-table-lib.sh
source "$TABLE_LIB" || { printf '\033[1;31mFATAL\033[0m: cannot source %s\n' "$TABLE_LIB" >&2; exit 2; }
start_table

require_tools gjs strace timeout setsid dbus-run-session gdbus
[[ -d "$EXT_DIR" ]] || fatal "no extension at $EXT_DIR"
COCKPIT_RUN_LIB="$HERE/resource-pulse-cockpit-run-lib.sh"
# shellcheck source=SCRIPTDIR/resource-pulse-cockpit-run-lib.sh
source "$COCKPIT_RUN_LIB" || fatal "cannot source $COCKPIT_RUN_LIB"

# The run's length, in network samples.
END_SAMPLES=30
RUN_LIMIT_SECONDS=120
POLL_INTERVAL_SECONDS=0.1
# The least judged samples a run must hold for the network sample's row to say anything.
LEAST_SAMPLES=20
# How long the driver waits for strace to write the service's exit, in tenths of a second.
TRACE_END_WAIT_TENTHS=100
# The calls traced: those that name a file, and those that start or end a process.
TRACED_CALLS='%file,%process'
STRACE_PROBE_TIMEOUT_SECONDS=10
# The file the network source reads at each sample, and by whose opens the trace is cut into samples.
ROUTES_PATH='/proc/net/route'
# What the network and mounts sources name, and what the service may therefore name while it samples, its own
# /proc/<pid> written /proc/self: the routes; the mounts, and each part of that path as libmount resolves it; libmount's
# own table; and, where the kernel calls the root file system's device /dev/root, as on a virtual machine, the device's
# number under /sys and its node, by which libmount finds its name.
OTHER_SOURCES_PATH_PATTERN='^(/proc/net/route|/proc|/proc/self|/proc/self/mountinfo|/run/mount/utab'
OTHER_SOURCES_PATH_PATTERN+='|/sys/dev/block/[0-9]+:[0-9]+|/dev/[^/]+)$'

# work_run_driver <run dir> <copy dir> <allocator settings>: the run, on the private bus dbus-run-session gave it; off
# such a bus it starts nothing and exits 2. Writes <run dir>/trace (strace's lines) and <run dir>/result (`samples=<the
# opens of the routes the trace held when the driver stopped> trace-ended=<yes or no>`), and stops everything it
# started, as it does as soon as the table (TABLE_PID) is gone. It runs in a shell of its own (start_cockpit_run), and
# reads only its arguments and what it is handed there.
work_run_driver() {
  local run_dir="$1" copy_dir="$2" allocator_settings="$3"
  require_own_private_bus "$run_dir"
  local attempt started_at=$SECONDS samples=0 trace_ended=no watch_pid
  local -a cockpit_service_environment
  set_cockpit_service_environment "$run_dir"
  # -D: strace is the service's grandchild, so the pid started here is the service's own, which a TERM reaches.
  # --seccomp-bpf: only the traced calls stop the service, so it keeps its pace on a slow host.
  env "${cockpit_service_environment[@]}" GLIBC_TUNABLES="$allocator_settings" \
    strace -D -f --seccomp-bpf -q -e trace="$TRACED_CALLS" -e signal=none -o "$run_dir/trace" \
    gjs -m "$copy_dir/service/cockpit.js" >>"$run_dir/service.log" 2>&1 &
  local service_pid=$!
  hold_cockpit_watch "$run_dir"
  while [[ -n "$watch_pid" ]] && (( SECONDS - started_at < RUN_LIMIT_SECONDS )) && kill -0 "$TABLE_PID" 2>/dev/null \
    && kill -0 "$service_pid" 2>/dev/null; do
    samples="$(grep -c -E "^[0-9]+ +open(at|at2)?\\(.*\"$ROUTES_PATH\"" "$run_dir/trace" 2>/dev/null)"
    (( ${samples:-0} >= END_SAMPLES )) && break
    sleep "$POLL_INTERVAL_SECONDS"
  done
  kill "$watch_pid" "$service_pid" 2>/dev/null
  for (( attempt = 0; attempt < TRACE_END_WAIT_TENTHS; attempt++ )); do
    grep -q -E "^$service_pid +\+\+\+ " "$run_dir/trace" 2>/dev/null && { trace_ended=yes; break; }
    sleep 0.1
  done
  printf 'samples=%s trace-ended=%s\n' "${samples:-0}" "$trace_ended" >"$run_dir/result"
  wait 2>/dev/null
  return 0
}

# The trace, read: one line a judged network sample, `network routes-other=<n> sockets-listed=<n> sockets-other=<n>`,
# where routes-other counts the calls on the routes' path but the open that starts the sample, sockets-listed the
# listings of the SSH sockets' directory, and sockets-other every other call that names a path under that directory.
# Then `spawned <call>` for each process the service started, in its whole life, and `elsewhere <path>` for each other
# path that a call but a statfs named during the judged samples. The judged samples start at the second open of the
# routes and end at the open of number <end_samples>. A call strace saw interrupted has two lines,
# `... <unfinished ...>` and `<... resumed>`: the first names the call and its path, so it is the one counted. The
# trace starts with the service's own execve, by its pid.
# shellcheck disable=SC2016  # awk's own fields and variables.
NETWORK_TRACE_READER='
function end_sample() {
  printf "network routes-other=%d sockets-listed=%d sockets-other=%d\n", routes_other, sockets_listed, sockets_other
  routes_other = sockets_listed = sockets_other = 0
}
FNR == 1 { program_proc = "/proc/" $1 }
{ call = $0; sub(/^[0-9]+ +/, "", call) }
call ~ /^(<\.\.\.|\+\+\+|---)/ { next }
{ name = call; sub(/\(.*/, "", name) }
name ~ /^(execve|execveat)$/ { if (execve_count++ > 0) print "spawned " name; next }
name ~ /^(fork|vfork|clone|clone3)$/ { if (call !~ /CLONE_THREAD/) print "spawned " name; next }
sample_number >= end_samples { next }
{
  if (!match(call, /"[^"]*"/) || RLENGTH == 2) next
  path = substr(call, RSTART + 1, RLENGTH - 2)
  is_open = (name ~ /^(open|openat|openat2|creat)$/)
}
is_open && path == routes_path { if (sample_number > 1) end_sample(); sample_number++; next }
sample_number <= 1 { next }
{
  if (path == program_proc || index(path, program_proc "/") == 1)
    path = "/proc/self" substr(path, length(program_proc) + 1)
  if (path == routes_path) routes_other++
  else if (path == sockets_path && is_open && call ~ /O_DIRECTORY/) sockets_listed++
  else if (path == sockets_path || index(path, sockets_path "/") == 1) sockets_other++
  else if (name != "statfs") elsewhere[path] = 1
}
END { for (path in elsewhere) print "elsewhere " path }
'

# sample_work_of <work lines> <least>: the work of the run's judged samples, from what NETWORK_TRACE_READER printed:
# the one line they all share, or each different line, joined by " | "; "only <n> samples" when the run has fewer than
# <least>.
sample_work_of() {
  local sample_count
  sample_count="$(grep -c -- '^network ' "$1")"
  if (( sample_count < $2 )); then
    printf 'only %s samples\n' "$sample_count"
  else
    sed -n 's/^network //p' "$1" | sort -u | awk '{ printf "%s%s", separator, $0; separator = " | " }'
  fi
}

# Can strace trace a child here, in the way the run does? Asked first: without it every count would read zero.
strace_probe_path="$WIRING_TMP/strace-probe"
timeout "$STRACE_PROBE_TIMEOUT_SECONDS" strace -D -f --seccomp-bpf -q -e trace=execve -o "$strace_probe_path" true \
  2>"$strace_probe_path.log"
for (( probe_attempt = 0; probe_attempt < STRACE_PROBE_TIMEOUT_SECONDS * 10; probe_attempt++ )); do
  grep -q '+++ exited' "$strace_probe_path" 2>/dev/null && break
  sleep 0.1
done
grep -q 'execve(' "$strace_probe_path" 2>/dev/null \
  || fatal "strace cannot trace a child here: $(cat "$strace_probe_path.log")"

printf '\nservice/cockpit.js over %d network samples with a watch held, under strace\n' "$END_SAMPLES"
FAST_COPY_DIR="$WIRING_TMP/fast-extension"
copy_summary="$(make_fast_copy "$FAST_COPY_DIR")" || exit 2
check "the copy's scheduler takes its whole-second timeouts as ${MILLISECONDS_PER_COPY_SECOND} ms ones, and its two collection intervals are divided by $SPEED_FACTOR, each found once" \
  "$copy_summary" "$(fast_copy_summary_as_intended)"

WORK_RUN_DIR="$WIRING_TMP/work"
WORK_LINES_PATH="$WIRING_TMP/work-lines"
start_cockpit_run "$WORK_RUN_DIR" "$RUN_LIMIT_SECONDS" work_run_driver END_SAMPLES="$END_SAMPLES" \
  POLL_INTERVAL_SECONDS="$POLL_INTERVAL_SECONDS" TRACE_END_WAIT_TENTHS="$TRACE_END_WAIT_TENTHS" \
  TRACED_CALLS="$TRACED_CALLS" ROUTES_PATH="$ROUTES_PATH" -- \
  "$WORK_RUN_DIR" "$FAST_COPY_DIR" "$(unit_allocator_settings "$COCKPIT_UNIT")"
wait "$cockpit_run_pid"
# The run has ended, so its pid may name another process from here on.
cockpit_run_groups=()
require_run_started "$WORK_RUN_DIR" work
run_result="$(cat "$WORK_RUN_DIR/result" 2>/dev/null)"
awk -v routes_path="$ROUTES_PATH" -v sockets_path="$WORK_RUN_DIR/$SSH_SOCKETS_RELATIVE_PATH" \
  -v end_samples="$END_SAMPLES" "$NETWORK_TRACE_READER" "$WORK_RUN_DIR/trace" >"$WORK_LINES_PATH" \
  || fatal "cannot read the trace"
printf '  %s\n' "$run_result"
grep '^network ' "$WORK_LINES_PATH" | sort | uniq -c | sed 's/^ */  samples: /'

run_samples="$(sed -n -E 's/^samples=([0-9]+) .*/\1/p' <<<"$run_result")"
if (( ${run_samples:-0} >= END_SAMPLES )); then run_length=reached; else run_length="samples=${run_samples:-none}"; fi
trace_ended="$(grep -o -E 'trace-ended=[a-z]+' <<<"$run_result")"
traced_samples="$(grep -c '^network ' "$WORK_LINES_PATH")"
check "the run reaches $END_SAMPLES network samples within $RUN_LIMIT_SECONDS s, and the trace holds each judged one whole" \
  "$run_length; trace: samples=$traced_samples $trace_ended" \
  "reached; trace: samples=$((END_SAMPLES - 2)) trace-ended=yes"
check "a network sample opens the routes once and lists the SSH sockets' directory once, by name: nothing in it is opened or looked at" \
  "$(sample_work_of "$WORK_LINES_PATH" "$LEAST_SAMPLES")" "routes-other=0 sockets-listed=1 sockets-other=0"
check "the service starts no process, from its start to its end" \
  "$run_length $trace_ended; $(sed -n 's/^spawned //p' "$WORK_LINES_PATH" | sort | uniq -c | tr -s ' \n' ' ')" \
  "reached trace-ended=yes; "
unexpected_paths="$(sed -n 's/^elsewhere //p' "$WORK_LINES_PATH" | grep -v -E -- "$OTHER_SOURCES_PATH_PATTERN" | sort \
  | tr '\n' ' ')"
check "it opens, tests and stats nothing else while it samples but what the network and mounts sources read: the routes, the mounts and the SSH sockets' directory" \
  "$run_length $trace_ended; $unexpected_paths" "reached trace-ended=yes; "

if (( FAIL > 0 )); then
  for run_log in service watch bus; do
    sed "s/^/    $run_log log: /" "$WORK_RUN_DIR/$run_log.log" 2>/dev/null
  done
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
