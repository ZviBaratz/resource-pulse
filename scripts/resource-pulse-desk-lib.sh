#!/usr/bin/env bash
# shellcheck shell=bash
# shellcheck disable=SC2034  # Its constants and the names its functions set are read by the tables that source it.
#
# scripts/resource-pulse-desk-lib.sh
# ==================================
#
# What the tables share that run a program over a changing desk of Claude Code sessions: the cockpit service's memory
# and work tables (scripts/test-resource-pulse-cockpit-*.sh) and the compiled sampler's
# (scripts/test-resource-pulse-sampler-memory.sh, scripts/test-resource-pulse-sampler-work.sh).
# - The desk: the fake herdr that serves it (gnome-shell/tests/fakeHerdrDesk.js), on a socket of the run, with a home of
#   the run; and the processes that stand in for its sessions' claude processes.
# - A run's work, read from its trace: each sessions sample's herdr requests, files, listings, tests and stats.
# - The allocator settings a unit gives its service.
#
# Sourced, never run, after either of the two table libraries (scripts/resource-pulse-table-lib.sh,
# scripts/resource-pulse-sampler-table-lib.sh), whose fatal it uses. It owns no row, no total and no trap: what it
# starts, its caller ends (end_run_processes, or the cockpit's runs by their process group). Each thing it starts also
# ends by itself, past the lifetime its caller gives, so a table that was killed with no time for its trap leaves
# nothing for good.

DESK_SHAPE_MODULE="$REPO_ROOT/gnome-shell/tests/herdrDesk.js"
FAKE_DESK_MODULE="$REPO_ROOT/gnome-shell/tests/fakeHerdrDesk.js"
[[ -r "$DESK_SHAPE_MODULE" && -r "$FAKE_DESK_MODULE" ]] || fatal "no fake desk at $FAKE_DESK_MODULE"
# Where a run's desk listens, under the run's directory: where herdr's socket is under a config home of the run's.
DESK_SOCKET_RELATIVE_PATH='config/herdr/herdr.sock'
# How long to wait for the desk's socket, and for the stand-in's pid, in tenths of a second.
DESK_SOCKET_WAIT_TENTHS=50
STAND_IN_WAIT_TENTHS=50

# module_number <module> <constant>: the whole number the module gives the constant; "could not run" without one, so a
# renamed constant never reads as zero. It runs in a command substitution, so its caller passes its exit status on.
module_number() {
  local constant_value
  constant_value="$(sed -n -E "s/^(export )?const $2 = ([0-9]+);$/\\2/p" "$1")"
  [[ "$constant_value" =~ ^[0-9]+$ ]] || fatal "$1 gives $2 no whole number"
  printf '%s\n' "$constant_value"
}
DESK_SESSION_COUNT="$(module_number "$DESK_SHAPE_MODULE" DESK_SESSION_COUNT)" || exit 2
SESSION_CHURN_EVERY_SNAPSHOTS="$(module_number "$FAKE_DESK_MODULE" SESSION_CHURN_EVERY_SNAPSHOTS)" || exit 2

# unit_allocator_settings <unit file>: the GLIBC_TUNABLES the unit gives its service; empty when it gives none.
unit_allocator_settings() {
  sed -n 's/^Environment=GLIBC_TUNABLES=//p' "$1" | head -n 1
}

# ---------------------------------------------------------------------------
# The desk.
# ---------------------------------------------------------------------------

# What a run started in this shell, for end_run_processes: the functions below add theirs, and a table its own.
run_process_pids=()

# stand_in_state <pid>: ready when the process leads its terminal's foreground group, as a pane's claude does (a
# sessions sampler remembers no other); otherwise what it is.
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

# start_desk_processes <run dir> <session process count> <lifetime in seconds>: starts the processes a desk whose
# sessions have files names: one for each session that has a file, and for each the run opens, which are sleeps; and the
# stand-in for the claude process of the pane whose session has no file, a sleep that leads the foreground group of a
# terminal script makes for it. Sets session_pids, stand_in_pid, stand_in_terminal_pid (script's: the stand-in ends
# with its terminal) and stand_in, which is stand_in_state's word, or no-pid when the stand-in did not start.
start_desk_processes() {
  local run_dir="$1" session_process_count="$2" lifetime_seconds="$3" session_number attempt
  session_pids=()
  for (( session_number = 0; session_number < session_process_count; session_number++ )); do
    sleep "$lifetime_seconds" &
    session_pids+=("$!")
  done
  run_process_pids+=("${session_pids[@]}")
  env SHELL=/bin/sh script -qec "echo \$\$ >'$run_dir/stand-in-pid'; exec sleep $lifetime_seconds" /dev/null \
    </dev/null >>"$run_dir/stand-in.log" 2>&1 &
  stand_in_terminal_pid=$!
  run_process_pids+=("$stand_in_terminal_pid")
  for (( attempt = 0; attempt < STAND_IN_WAIT_TENTHS; attempt++ )); do
    [[ -s "$run_dir/stand-in-pid" ]] && break
    sleep 0.1
  done
  stand_in_pid=""
  { read -r stand_in_pid <"$run_dir/stand-in-pid"; } 2>/dev/null
  stand_in=no-pid
  [[ -n "$stand_in_pid" ]] && stand_in="$(stand_in_state "$stand_in_pid")"
}

# start_fake_desk <run dir> <lifetime in seconds> [<claude pid> <session pids>]: starts the fake herdr on the run's
# herdr socket, whose folder is there already, with the pids fakeHerdrDesk.js takes, and waits for the socket: it fails
# when none came. Sets desk_pid. The desk makes its home at <run dir>/home, and writes its counts to <run
# dir>/snapshot-count and what it was at each snapshot to <run dir>/snapshot-count.desk.
#
# The desk needs no bus, and reaches none, whatever its caller runs behind: both bus addresses and the runtime directory
# name nothing. Nor does it look for one: GIO_USE_VFS=local keeps GIO, which the desk writes its files with, from
# loading gvfs, which asks for the session bus, and GIO_USE_MEMORY_MONITOR=psi has GJS watch the host's memory by the
# kernel's pressure files and not by the system bus. An older GLib has no such monitor, says so in desk.log, and asks
# the address that names nothing.
start_fake_desk() {
  local run_dir="$1" lifetime_seconds="$2" desk_socket="$1/$DESK_SOCKET_RELATIVE_PATH" attempt
  shift 2
  # --foreground: the desk stays in its starter's process group, which the cockpit's runs are ended by.
  timeout --foreground "$lifetime_seconds" \
    env GSETTINGS_BACKEND=memory GIO_USE_VFS=local GIO_USE_MEMORY_MONITOR=psi \
    DBUS_SESSION_BUS_ADDRESS="unix:path=$run_dir/no-session-bus" \
    DBUS_SYSTEM_BUS_ADDRESS="unix:path=$run_dir/no-system-bus" XDG_RUNTIME_DIR="$run_dir/no-runtime-directory" \
    gjs -m "$FAKE_DESK_MODULE" "$desk_socket" "$run_dir/home" "$run_dir/snapshot-count" "$@" >>"$run_dir/desk.log" 2>&1 &
  desk_pid=$!
  run_process_pids+=("$desk_pid")
  for (( attempt = 0; attempt < DESK_SOCKET_WAIT_TENTHS; attempt++ )); do
    [[ -S "$desk_socket" ]] && return 0
    sleep 0.1
  done
  return 1
}

# is_job_running <pid>: whether a process this shell started in the background still runs, by the shell's own word: the
# pid of one that has ended may name another process by now.
is_job_running() {
  local running_pid
  for running_pid in $(jobs -pr); do
    [[ "$running_pid" == "$1" ]] && return 0
  done
  return 1
}

# end_run_processes: ends those of run_process_pids that still run, and waits for them. The shell's own line about each
# job it ends is left out.
end_run_processes() {
  local started_pid
  local -a running_pids=()
  for started_pid in "${run_process_pids[@]}"; do
    is_job_running "$started_pid" && running_pids+=("$started_pid")
  done
  run_process_pids=()
  (( ${#running_pids[@]} > 0 )) || return 0
  { kill "${running_pids[@]}"; wait "${running_pids[@]}"; } 2>/dev/null
  return 0
}

# moved_transcript_place <home>: how many project directories a search in name order looks in before it finds the one
# transcript the desk puts in another project's directory than its session's, its own included. It runs in a command
# substitution, so its caller passes its exit status on.
moved_transcript_place() {
  local projects_dir="$1/.claude/projects" moved_transcript_dir place_line
  moved_transcript_dir="$(find "$projects_dir" -path '*-an-idle-branch-*.jsonl' -printf '%h\n')"
  place_line="$(find "$projects_dir" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | LC_ALL=C sort \
    | grep -n -F -x -- "${moved_transcript_dir##*/}")"
  [[ "${place_line%%:*}" =~ ^[0-9]+$ ]] || fatal "no moved transcript among the projects of $projects_dir"
  printf '%s\n' "${place_line%%:*}"
}

# ---------------------------------------------------------------------------
# A run's work, read from its trace.
#
# A sample's work is every counted call from its `session.snapshot` request to the next one. Each sample is one of:
#   - first: the run's first, which knows no session;
#   - tick: one that takes the snapshot and the session files alone;
#   - full: one that also reads every session's facts;
#   - opened: one that finds a session replaced by a new one, which has not been prompted yet.
# The desk replaces a session at a snapshot known beforehand, so which samples are opened is read from the desk's own
# constant; a sample is a tick when it names no /proc file. Every sample of a kind must do the same work, and the
# tables' rows state it exactly: a saving must be written down there as well as a cost.
#
# Two parts of a sample's work follow the desk, which moves on meanwhile, and the desk writes both down for each
# snapshot: the session files written since the one before, each read once; and, in a sample that reads the facts, the
# sessions at work, whose transcripts are each looked for. They are taken off the counts, so what a row states is the
# same at every sample: a file not read, or a transcript looked for of a session at rest, still shows.
# ---------------------------------------------------------------------------

# The trace, read: one line a judged sample, `<kind> requests=<n> process-info=<n> read=<n> listed=<n> tested=<n>
# stat=<n>`, where requests counts every herdr request, process-info those that ask for a pane's process, read the files
# opened, listed the directories opened, tested the existence tests and stat the other calls that name a path; read,
# tested and stat are less what the desk's changes make, by the desk's lines, the first file read. Then `spawned <call>`
# for each process the program started, in its whole life, and `elsewhere <path>` for each path outside the sessions'
# that a call but a statfs named during the judged samples: the sessions' are those under run_dir but not in
# excluded_directory (one of the run's that is not theirs, empty for none), every /proc/<pid>/ file but the program's
# own, and /proc/stat. The judged samples end at the request of number <end_snapshots>. A look for a transcript that is
# there is existence_tests_per_transcript tests and one stat. A call strace saw interrupted has two lines,
# `... <unfinished ...>` and `<... resumed>`: the first names the call and its path, so it is the one counted. A trace
# of the whole program starts with its own execve, by the program's pid.
# shellcheck disable=SC2016  # awk's own fields and variables.
DESK_TRACE_READER='
function kind_of_sample() {
  if (sample_number == 1) return "first"
  if (sample_number % churn_every == 0) return "opened"
  return has_proc_call ? "full" : "tick"
}
function end_sample(   transcripts) {
  transcripts = has_proc_call ? busy_sessions[sample_number] : 0
  printf "%s requests=%d process-info=%d read=%d listed=%d tested=%d stat=%d\n", kind_of_sample(),
    requests, process_infos, opened - written_files[sample_number], listed,
    tested - transcripts * existence_tests_per_transcript, statted - transcripts
  requests = process_infos = opened = listed = tested = statted = has_proc_call = 0
}
FNR == NR { busy_sessions[$1] = $2; written_files[$1] = $3; next }
FNR == 1 { program_proc = "/proc/" $1 }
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
  if (path == program_proc || index(path, program_proc "/") == 1)
    path = "/proc/self" substr(path, length(program_proc) + 1)
  is_excluded = (excluded_directory != "" && index(path, run_dir "/" excluded_directory) == 1)
  is_sessions = (index(path, run_dir "/") == 1 && !is_excluded) || path ~ /^\/proc\/([0-9]+\/.|stat$)/
  if (!is_sessions) { if (name != "statfs") elsewhere[path] = 1; next }
  if (path ~ /^\/proc\//) has_proc_call = 1
  if (is_open && call ~ /O_DIRECTORY/) listed++
  else if (is_open) opened++
  else if (name ~ /^(access|faccessat|faccessat2)$/) tested++
  else statted++
}
END { for (path in elsewhere) print "elsewhere " path }
'

# read_desk_trace <trace> <run dir> <end snapshots> <existence tests per transcript> [<excluded directory>]: the trace
# read by DESK_TRACE_READER, with the desk's lines of that run.
read_desk_trace() {
  awk -v run_dir="$2" -v end_snapshots="$3" -v existence_tests_per_transcript="$4" -v excluded_directory="${5:-}" \
    -v churn_every="$SESSION_CHURN_EVERY_SNAPSHOTS" "$DESK_TRACE_READER" "$2/snapshot-count.desk" "$1"
}

# work_of <work lines> <kind> <least>: the work of the run's samples of that kind, from what read_desk_trace printed:
# the one line they all share, or each different line, joined by " | "; "only <n> samples" when the run has fewer than
# <least>.
work_of() {
  local sample_count
  sample_count="$(grep -c -- "^$2 " "$1")"
  if (( sample_count < $3 )); then
    printf 'only %s samples\n' "$sample_count"
  else
    sed -n "s/^$2 //p" "$1" | sort -u | awk '{ printf "%s%s", separator, $0; separator = " | " }'
  fi
}
