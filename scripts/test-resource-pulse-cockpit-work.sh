#!/usr/bin/env bash
#
# scripts/test-resource-pulse-cockpit-work.sh
# ===========================================
#
# State table for what the cockpit service does for one sessions sample, counted at the kernel: service/cockpit.js
# serving a changing desk of 42 Claude Code sessions, under strace. The counts are herdr requests, files read,
# directories listed, existence tests, stats and processes started. None of them moves with the host's load, so a
# change that adds work to a sample shows here where a CPU percentage would hide it. And they are the process's own
# system calls, so work that a new module does is counted without being wired to anything.
#
# The run is the fast copy of scripts/resource-pulse-cockpit-run-lib.sh on a private bus, its sessions source sampling
# every 100 ms for END_SNAPSHOTS samples, under the allocator settings resource-pulse-cockpit.service gives it (with
# more than one arena glibc opens files of its own).
#   - Two of the source's ages are divided as its timeouts are, the facts' and the garbage collection's, so every third
#     sample is a full one, as shipped. The other two, the process answers' and the compiled code's, are left as
#     shipped: in a run of seconds no answer gets old enough to be asked for again, and no code to be dropped.
#   - Every session but one has a session file of Claude Code's and a live process of its own, as on a desk in use. The
#     one without is read through herdr, as a teammate of an agent team is: the fake herdr
#     (gnome-shell/tests/fakeHerdrDesk.js) answers its pane with a live process in the foreground of a terminal of its
#     own, so the source remembers the answer.
#   - The home holds over a thousand idle projects, and the transcript of one session, at work for the whole run, is in
#     one of them, not where the source looks first.
#
# A sample's work is every counted call from its `session.snapshot` request to the next one. The samples judged are
# those before the snapshot at which the driver last read the desk's counts: the service takes another or two before the
# driver's stop reaches it, and the last is cut short. Each sample is one of:
#   - first: the service's first, which knows no session;
#   - tick: one that takes the snapshot and the session files alone;
#   - full: one that also reads every session's facts;
#   - opened: one that finds a session replaced by a new one, which has not been prompted yet.
# The desk replaces a session at a snapshot known beforehand, so which samples are opened is read from the desk's own
# constant; a sample is a tick when it names no /proc file. Every sample of a kind must do the same work, and the rows
# state it exactly: a saving must be written down here as well as a cost.
#
# Two parts of a sample's work follow the desk, which moves on meanwhile, and the desk writes both down for each
# snapshot: the session files written since the one before, each read once; and, in a sample that reads the facts, the
# sessions at work, whose transcripts are each tested for and stat'ed. They are taken off the counts, so what a row
# states is the same at every sample: a file not read, or a transcript stat'ed for a session at rest, still shows.
#
# What counts as the sessions source's: every path under the run's directory (its home, and its config, state and cache
# homes) but the network source's SSH sockets, every /proc/<pid>/ file but the service's own (the mounts source resolves
# /proc/self/mountinfo), and /proc/stat. A call that names no path (an fstat of an open file, a read, a close) is not
# counted: the open it follows is. What the service names besides, for the network and mounts sources' samples, falls
# into some sample or other by those sources' own timers, so it is not counted but held to OTHER_SOURCES_PATH_PATTERN,
# whatever the call: an open, a stat or an existence test. A statfs alone is left out: the mounts source makes one for
# each of the host's mounts.
#
# "Could not run" is exit 2, never a pass: a missing tool, no extension to copy, a copy that cannot be made, a strace
# that cannot trace a child here (a kernel.yama.ptrace_scope of 2 or more, a container without ptrace), a stand-in
# process that is not in a terminal's foreground, or a private bus that did not start. A run that does not reach
# END_SNAPSHOTS within RUN_LIMIT_SECONDS fails its rows instead. The table asserts its own row total. It runs for a few
# seconds.
#
# Requires: bash, gjs, strace, script (util-linux's, from bsdutils: the stand-in's terminal), timeout, setsid,
# dbus-run-session (Ubuntu: dbus-daemon) and gdbus. No network, no live bus.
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

require_tools gjs strace script timeout setsid dbus-run-session gdbus
[[ -d "$EXT_DIR" ]] || fatal "no extension at $EXT_DIR"
COCKPIT_RUN_LIB="$HERE/resource-pulse-cockpit-run-lib.sh"
# shellcheck source=SCRIPTDIR/resource-pulse-cockpit-run-lib.sh
source "$COCKPIT_RUN_LIB" || fatal "cannot source $COCKPIT_RUN_LIB"

DESK_SHAPE_MODULE="$REPO_ROOT/gnome-shell/tests/herdrDesk.js"
# The sessions source's ages (service/sources/sessions.js) the copy divides: see the header for the two it does not.
DIVIDED_AGE_NAMES=(SESSION_FACTS_MAX_AGE_SECONDS GARBAGE_COLLECTION_INTERVAL_SECONDS)
# The run's length, in sessions samples: past the first replaced session and its transcript, short of the second.
END_SNAPSHOTS=40
RUN_LIMIT_SECONDS=120
POLL_INTERVAL_SECONDS=0.1
# How long the driver waits for the stand-in's pid, and for strace to write the service's exit, in tenths of a second.
STAND_IN_WAIT_TENTHS=50
# How many sessions the run may open in place of others, each with a process of its own.
MOST_OPENED_SESSIONS=4
TRACE_END_WAIT_TENTHS=100
# The calls traced: those that name a file, those that start or end a process, and the sends, which carry herdr's
# requests. TRACED_TEXT_LENGTH is enough of a send's text to hold a request's method.
TRACED_CALLS='%file,%process,sendto,sendmsg,write,writev'
TRACED_TEXT_LENGTH=100
STRACE_PROBE_TIMEOUT_SECONDS=10
# The least samples of a kind that a run must hold for its row to say anything.
LEAST_TICKS=10
LEAST_FULL_SAMPLES=5
# What the network and mounts sources name, and what the service may therefore name beside the sessions source's, its
# own /proc/<pid> written /proc/self: the routes; the mounts, and each part of that path as libmount resolves it;
# libmount's own table; and, where the kernel calls the root file system's device /dev/root, as on a virtual machine,
# the device's number under /sys and its node, by which libmount finds its name.
OTHER_SOURCES_PATH_PATTERN='^(/proc/net/route|/proc|/proc/self|/proc/self/mountinfo|/run/mount/utab'
OTHER_SOURCES_PATH_PATTERN+='|/sys/dev/block/[0-9]+:[0-9]+|/dev/[^/]+)$'
# Where, under the run's directory, the network source counts SSH control sockets.
SSH_DIRECTORY_RELATIVE_PATH='home/.ssh/'

# module_number <module> <constant>: the whole number the module gives the constant; "could not run" without one, so a
# renamed constant never reads as zero.
module_number() {
  local constant_value
  constant_value="$(sed -n -E "s/^(export )?const $2 = ([0-9]+);$/\\2/p" "$1")"
  [[ "$constant_value" =~ ^[0-9]+$ ]] || fatal "$1 gives $2 no whole number"
  printf '%s\n' "$constant_value"
}
DESK_SESSION_COUNT="$(module_number "$DESK_SHAPE_MODULE" DESK_SESSION_COUNT)" || exit 2
SESSION_CHURN_EVERY_SNAPSHOTS="$(module_number "$FAKE_DESK_MODULE" SESSION_CHURN_EVERY_SNAPSHOTS)" || exit 2

# stand_in_state <pid>: ready when the process leads its terminal's foreground group, as a pane's claude does (the
# sessions source remembers no other); otherwise what it is.
stand_in_state() {
  local stat_line
  local -a stat_fields=()
  { read -r stat_line <"/proc/$1/stat"; } 2>/dev/null || { printf 'gone\n'; return; }
  # After the command's closing parenthesis: state ppid pgrp session tty_nr tpgid.
  read -r -a stat_fields <<<"${stat_line##*) }"
  if [[ "${stat_fields[2]}" == "${stat_fields[5]}" ]]; then
    printf 'ready\n'
  else
    printf 'pgrp:%s,tpgid:%s\n' "${stat_fields[2]}" "${stat_fields[5]}"
  fi
}
export -f stand_in_state

# work_run_driver <run dir> <copy dir> <allocator settings>: the run, on the private bus dbus-run-session gave it; off
# such a bus it starts nothing and exits 2. Writes <run dir>/trace (strace's lines) and <run dir>/result (`snapshots=
# process-info= churns= stand-in=<stand_in_state's word> trace-ended=<yes or no>`, the first three the desk's own
# counts), and stops everything it started, as it does as soon as the table (TABLE_PID) is gone. It runs in a shell of
# its own (start_cockpit_run), and reads only its arguments and what it is handed there.
work_run_driver() {
  local run_dir="$1" copy_dir="$2" allocator_settings="$3"
  require_own_private_bus "$run_dir"
  local attempt stand_in_pid="" stand_in=no-pid started_at=$SECONDS
  local snapshots=0 process_infos=0 churns=0 trace_ended=no desk_pid watch_pid session_number
  local -a session_pids=()
  # A process for each session that has a file, and for each the run opens: they end with the run, or by themselves past
  # its limit.
  for (( session_number = 0; session_number < DESK_SESSION_COUNT + MOST_OPENED_SESSIONS; session_number++ )); do
    sleep "$((RUN_LIMIT_SECONDS * 2))" &
    session_pids+=("$!")
  done
  # The stand-in for the claude process of the pane whose session has no file: a sleep that leads the foreground group
  # of a terminal script makes for it. It ends with its terminal when script does, and by itself past the run's limit.
  env SHELL=/bin/sh script -qec "echo \$\$ >'$run_dir/stand-in-pid'; exec sleep $((RUN_LIMIT_SECONDS * 2))" /dev/null \
    </dev/null >>"$run_dir/stand-in.log" 2>&1 &
  local stand_in_terminal_pid=$!
  for (( attempt = 0; attempt < STAND_IN_WAIT_TENTHS; attempt++ )); do
    [[ -s "$run_dir/stand-in-pid" ]] && break
    sleep 0.1
  done
  { read -r stand_in_pid <"$run_dir/stand-in-pid"; } 2>/dev/null
  [[ -n "$stand_in_pid" ]] && stand_in="$(stand_in_state "$stand_in_pid")"
  if [[ "$stand_in" == ready ]]; then
    start_fake_desk "$run_dir" "$stand_in_pid" "$(IFS=,; printf '%s' "${session_pids[*]}")"
    local -a cockpit_service_environment
    set_cockpit_service_environment "$run_dir"
    # -D: strace is the service's grandchild, so the pid started here is the service's own, which a TERM reaches.
    # --seccomp-bpf: only the traced calls stop the service, so it keeps its pace on a slow host.
    env "${cockpit_service_environment[@]}" GLIBC_TUNABLES="$allocator_settings" \
      strace -D -f --seccomp-bpf -q -s "$TRACED_TEXT_LENGTH" -e trace="$TRACED_CALLS" -e signal=none \
      -o "$run_dir/trace" \
      gjs -m "$copy_dir/service/cockpit.js" >>"$run_dir/service.log" 2>&1 &
    local service_pid=$!
    hold_cockpit_watch "$run_dir"
    while (( SECONDS - started_at < RUN_LIMIT_SECONDS )) && kill -0 "$TABLE_PID" 2>/dev/null \
      && kill -0 "$service_pid" 2>/dev/null; do
      # The count file is not there until the desk's first count.
      { read -r snapshots process_infos churns <"$run_dir/snapshot-count"; } 2>/dev/null || snapshots=0
      (( snapshots >= END_SNAPSHOTS )) && break
      sleep "$POLL_INTERVAL_SECONDS"
    done
    kill "$watch_pid" "$service_pid" 2>/dev/null
    for (( attempt = 0; attempt < TRACE_END_WAIT_TENTHS; attempt++ )); do
      grep -q -E "^$service_pid +\+\+\+ " "$run_dir/trace" 2>/dev/null && { trace_ended=yes; break; }
      sleep 0.1
    done
    kill "$desk_pid" 2>/dev/null
  fi
  printf 'snapshots=%s process-info=%s churns=%s stand-in=%s trace-ended=%s\n' "$snapshots" "${process_infos:-0}" \
    "${churns:-0}" "$stand_in" "$trace_ended" >"$run_dir/result"
  kill "$stand_in_terminal_pid" "${session_pids[@]}" 2>/dev/null
  wait 2>/dev/null
  return 0
}

# The trace, read: one line a judged sample, `<kind> requests=<n> process-info=<n> read=<n> listed=<n> tested=<n>
# stat=<n>`, where requests counts every herdr request, process-info those that ask for a pane's process, read the files
# opened, listed the directories opened, tested the existence tests and stat the other calls that name a path; read,
# tested and stat are less what the desk's changes make (see the header), by the desk's lines, the first file read. Then
# `spawned <call>` for each process the service started, in its whole life, and `elsewhere <path>` for each path outside
# the sessions source's that a call but a statfs named during the judged samples. The judged samples end at the request
# of number <end_snapshots>. A call strace saw interrupted has two lines, `... <unfinished ...>` and `<... resumed>`:
# the first names the call and its path, so it is the one counted. The first line is gjs's own execve, by the service's
# pid.
# shellcheck disable=SC2016  # awk's own fields and variables.
TRACE_READER='
function kind_of_sample() {
  if (sample_number == 1) return "first"
  if (sample_number % churn_every == 0) return "opened"
  return has_proc_call ? "full" : "tick"
}
function end_sample(   transcripts) {
  transcripts = has_proc_call ? busy_sessions[sample_number] : 0
  printf "%s requests=%d process-info=%d read=%d listed=%d tested=%d stat=%d\n", kind_of_sample(),
    requests, process_infos, opened - written_files[sample_number], listed, tested - transcripts, statted - transcripts
  requests = process_infos = opened = listed = tested = statted = has_proc_call = 0
}
FNR == NR { busy_sessions[$1] = $2; written_files[$1] = $3; next }
FNR == 1 { service_proc = "/proc/" $1 }
{ call = $0; sub(/^[0-9]+ +/, "", call) }
call ~ /^(<\.\.\.|\+\+\+|---)/ { next }
{ name = call; sub(/\(.*/, "", name) }
name ~ /^(execve|execveat)$/ { if (execve_count++ > 0) print "spawned " name; next }
name ~ /^(fork|vfork|clone|clone3)$/ { if (call !~ /CLONE_THREAD/) print "spawned " name; next }
name ~ /^(sendto|sendmsg|write|writev)$/ {
  if (sample_number == end_snapshots) next
  if (call !~ /method\\":\\"/) next
  if (call ~ /method\\":\\"session\.snapshot/) { if (sample_number > 0) end_sample(); sample_number++ }
  if (call ~ /method\\":\\"pane\.process_info/) process_infos++
  requests++
  next
}
sample_number == 0 || sample_number == end_snapshots { next }
{
  if (!match(call, /"[^"]*"/) || RLENGTH == 2) next
  path = substr(call, RSTART + 1, RLENGTH - 2)
  is_open = (name ~ /^(open|openat|openat2|creat)$/)
  if (path == service_proc || index(path, service_proc "/") == 1)
    path = "/proc/self" substr(path, length(service_proc) + 1)
  is_sessions = (index(path, run_dir "/") == 1 && index(path, run_dir "/" ssh_directory) != 1) ||
    path ~ /^\/proc\/([0-9]+\/.|stat$)/
  if (!is_sessions) { if (name != "statfs") elsewhere[path] = 1; next }
  if (path ~ /^\/proc\//) has_proc_call = 1
  if (is_open && call ~ /O_DIRECTORY/) listed++
  else if (is_open) opened++
  else if (name ~ /^(access|faccessat|faccessat2)$/) tested++
  else statted++
}
END { for (path in elsewhere) print "elsewhere " path }
'

# work_of <kind> <least>: the work of the run's samples of that kind: the one line they all share, or each different
# line, joined by " | "; "only <n> samples" when the run has fewer than <least>.
work_of() {
  local sample_count
  sample_count="$(grep -c -- "^$1 " "$WORK_LINES_PATH")"
  if (( sample_count < $2 )); then
    printf 'only %s samples\n' "$sample_count"
  else
    sed -n "s/^$1 //p" "$WORK_LINES_PATH" | sort -u | awk '{ printf "%s%s", separator, $0; separator = " | " }'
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

printf '\nservice/cockpit.js over %d sessions samples of a changing %d-session desk, under strace\n' \
  "$END_SNAPSHOTS" "$DESK_SESSION_COUNT"
FAST_COPY_DIR="$WIRING_TMP/fast-extension"
copy_summary="$(make_fast_copy "$FAST_COPY_DIR" "${DIVIDED_AGE_NAMES[@]}")" || exit 2
check "the copy's scheduler takes its whole-second timeouts as ${MILLISECONDS_PER_COPY_SECOND} ms ones, and its sessions source's facts and garbage collection ages are divided by $SPEED_FACTOR, each found once" \
  "$copy_summary" "$(fast_copy_summary_as_intended "${DIVIDED_AGE_NAMES[@]}")"

WORK_RUN_DIR="$WIRING_TMP/work"
WORK_LINES_PATH="$WIRING_TMP/work-lines"
# What the desk was at each snapshot, as fakeHerdrDesk.js writes it.
DESK_LINES_PATH="$WORK_RUN_DIR/snapshot-count.desk"
start_cockpit_run "$WORK_RUN_DIR" "$RUN_LIMIT_SECONDS" work_run_driver END_SNAPSHOTS="$END_SNAPSHOTS" \
  POLL_INTERVAL_SECONDS="$POLL_INTERVAL_SECONDS" STAND_IN_WAIT_TENTHS="$STAND_IN_WAIT_TENTHS" \
  TRACE_END_WAIT_TENTHS="$TRACE_END_WAIT_TENTHS" TRACED_CALLS="$TRACED_CALLS" \
  DESK_SESSION_COUNT="$DESK_SESSION_COUNT" MOST_OPENED_SESSIONS="$MOST_OPENED_SESSIONS" \
  TRACED_TEXT_LENGTH="$TRACED_TEXT_LENGTH" -- "$WORK_RUN_DIR" "$FAST_COPY_DIR" "$(unit_allocator_settings)"
wait "$cockpit_run_pid"
# The run has ended, so its pid may name another process from here on.
cockpit_run_groups=()
[[ -e "$WORK_RUN_DIR/bus-is-up" ]] || fatal "the run had no private bus: $(cat "$WORK_RUN_DIR/bus.log" 2>/dev/null)"
run_result="$(cat "$WORK_RUN_DIR/result" 2>/dev/null)"
[[ "$run_result" == *" stand-in=ready "* ]] \
  || fatal "the panes' stand-in process is not in its terminal's foreground: ${run_result:-the run wrote no result}"
desk_snapshots="$(sed -n -E 's/^snapshots=([0-9]+) .*/\1/p' <<<"$run_result")"
awk -v end_snapshots="$desk_snapshots" -v run_dir="$WORK_RUN_DIR" -v ssh_directory="$SSH_DIRECTORY_RELATIVE_PATH" \
  -v churn_every="$SESSION_CHURN_EVERY_SNAPSHOTS" \
  "$TRACE_READER" "$DESK_LINES_PATH" "$WORK_RUN_DIR/trace" >"$WORK_LINES_PATH" || fatal "cannot read the trace"
printf '  %s\n' "$run_result"
grep ' requests=' "$WORK_LINES_PATH" | sort | uniq -c | sed 's/^ */  samples: /'

# What the home holds, as the run left it, so the rows' figures follow the desk's: how many project directories a search
# in name order looks in before the moved transcript is found, its own included.
PROJECTS_DIR="$WORK_RUN_DIR/home/.claude/projects"
project_directory_names="$(find "$PROJECTS_DIR" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | LC_ALL=C sort)"
moved_transcript_directory_name="$(find "$PROJECTS_DIR" -path '*-an-idle-branch-*.jsonl' -printf '%h\n')"
moved_transcript_directory_name="${moved_transcript_directory_name##*/}"
moved_transcript_place="$(grep -n -F -x -- "$moved_transcript_directory_name" <<<"$project_directory_names")"
moved_transcript_place="${moved_transcript_place%%:*}"
[[ "$moved_transcript_place" =~ ^[0-9]+$ ]] || fatal "no moved transcript among the projects of $PROJECTS_DIR"
# The figures the rows share. The sessions with a file; the reads of a full sample, each session's /proc status and, for
# the session without a file, its process's stat; the tests beside those for the sessions at work, the second look for
# the moved transcript, where it was found, and the one for the session without a file; and the stats, each session file
# and that session's transcript.
session_file_count=$((DESK_SESSION_COUNT - 1))
facts_files=$((DESK_SESSION_COUNT + 1))
known_transcript_tests=2
facts_stats=$((session_file_count + 1))

desk_process_infos="$(sed -n -E 's/.* process-info=([0-9]+) .*/\1/p' <<<"$run_result")"
if (( desk_snapshots >= END_SNAPSHOTS )); then run_length=reached; else run_length="snapshots=$desk_snapshots"; fi
trace_ended="$(grep -o -E 'trace-ended=[a-z]+' <<<"$run_result")"
traced_samples="$(grep -c ' requests=' "$WORK_LINES_PATH")"
traced_process_infos="$(sed -n -E 's/.* process-info=([0-9]+) .*/\1/p' "$WORK_LINES_PATH" \
  | awk '{ sum += $1 } END { print sum + 0 }')"
# The pane of the session without a file, once.
expected_process_infos=1
check "the run reaches $END_SNAPSHOTS samples within $RUN_LIMIT_SECONDS s, and the trace holds the requests the fake herdr counted" \
  "$run_length; desk: process-info=$desk_process_infos; trace: samples=$traced_samples process-info=$traced_process_infos $trace_ended" \
  "reached; desk: process-info=$expected_process_infos; trace: samples=$((desk_snapshots - 1)) process-info=$expected_process_infos trace-ended=yes"
check "a sample that takes the snapshot and the session files alone asks herdr once, lists their folder, stats each and reads those written since the last" \
  "$(work_of tick "$LEAST_TICKS")" "requests=1 process-info=0 read=0 listed=1 tested=0 stat=$session_file_count"
check "a full sample also reads one /proc file a session, and stats the transcripts of the sessions at work, each where it was last found; for the session without a file it reads one more, and stats its transcript" \
  "$(work_of full "$LEAST_FULL_SAMPLES")" \
  "requests=1 process-info=0 read=$facts_files listed=1 tested=$known_transcript_tests stat=$facts_stats"
check "the sample that finds a session opened in place of another is a full one that also checks the new session's process, and asks herdr nothing more" \
  "$(work_of opened 1)" \
  "requests=1 process-info=0 read=$((facts_files + 1)) listed=1 tested=$known_transcript_tests stat=$facts_stats"
check "the service's first sample is a full one that also checks every session file's process, searches the project directories for the moved transcript, and asks herdr for the process of the session without a file" \
  "$(work_of first 1)" \
  "requests=2 process-info=1 read=$((facts_files + session_file_count)) listed=2 tested=$((moved_transcript_place + 1)) stat=$facts_stats"
check "the service starts no process, from its start to its end" \
  "$(sed -n 's/^spawned //p' "$WORK_LINES_PATH" | sort | uniq -c | tr -s ' \n' ' ')" ""
unexpected_paths="$(sed -n 's/^elsewhere //p' "$WORK_LINES_PATH" \
  | grep -v -E -- "$OTHER_SOURCES_PATH_PATTERN" \
  | grep -v -F -- "$WORK_RUN_DIR/$SSH_DIRECTORY_RELATIVE_PATH" | sort | tr '\n' ' ')"
check "it opens, tests and stats nothing else while it samples but what the network and mounts sources read: the routes, the mounts and the SSH sockets' directory" \
  "$unexpected_paths" ""

if (( FAIL > 0 )); then
  for run_log in service desk watch stand-in bus; do
    sed "s/^/    $run_log log: /" "$WORK_RUN_DIR/$run_log.log" 2>/dev/null
  done
fi

# This table's own total. The guide states it.
EXPECTED_ROWS=8

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
if (( PASS + FAIL != EXPECTED_ROWS )); then
  printf '\033[1;31m✗\033[0m row total: expected %d, ran %d — a check did not run\n' \
    "$EXPECTED_ROWS" "$((PASS + FAIL))"
  FAIL=$((FAIL + 1))
fi
(( FAIL == 0 ))
