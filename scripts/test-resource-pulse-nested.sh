#!/usr/bin/env bash
#
# scripts/test-resource-pulse-nested.sh
# =====================================
#
# State table for the Resource Pulse nested-shell harness (scripts/resource-pulse-nested.sh), first of four: what
# it decides before anything starts. Its usage; eval's refusals and its lookup of the live run (a run not live,
# ended, marked or with a reused pid passes nowhere); scenario; and perf: its refusals, its count of the shell's
# major collections, its verdicts on the counts and on the cockpit as drawn, its probe and read-cockpit answers, and
# what its exit puts back; and perf --pointer's states: the sweep's path over the CPU plot, the pointer's moves and
# the pointer verdict. The harness starts no gnome-shell here: busctl, gsettings, gnome-shell and jq are
# recording stubs, its base directory is empty, and a process a row signals is a sacrificial session of the row's.
# The other three: scripts/test-resource-pulse-nested-runs.sh, -nested-check.sh and -nested-signals.sh.
#
# "Could not run" is exit 2, never a pass: a missing find, timeout, setsid or jq, or a fixture that could not be
# laid out, is fatal. The table asserts its own row total.
#
# Its shared helpers and constants are scripts/resource-pulse-table-lib.sh's, and the nested harness's fixtures
# (its stubs, its run directories, the sacrificial sessions, the fake gnome-shell)
# scripts/resource-pulse-nested-table-lib.sh's.
#
# Requires: bash, find, timeout, setsid (util-linux) and jq. No network, no gnome-shell.
#
# Usage: scripts/test-resource-pulse-nested.sh

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="$(cd "$HERE/.." && pwd -P)"
TABLE_LIB="$HERE/resource-pulse-table-lib.sh"
# shellcheck source=SCRIPTDIR/resource-pulse-table-lib.sh
source "$TABLE_LIB" || { printf '\033[1;31mFATAL\033[0m: cannot source %s\n' "$TABLE_LIB" >&2; exit 2; }
start_table
NESTED_TABLE_LIB="$HERE/resource-pulse-nested-table-lib.sh"
# shellcheck source=SCRIPTDIR/resource-pulse-nested-table-lib.sh
source "$NESTED_TABLE_LIB" || fatal "cannot source $NESTED_TABLE_LIB"

require_tools find timeout setsid jq
start_nested_harness

printf '\nresource-pulse-nested.sh (hermetic: no gnome-shell, nothing is started)\n'
check "nested: the script parses (bash -n)" "$(bash -n "$NESTED_SCRIPT" 2>&1; printf 'rc=%d' $?)" "rc=0"

nested_run
no_subcommand_exit=$NESTED_EXIT
nested_run launch
check "nested: no subcommand and an unknown one both exit 2, say why, and create nothing" \
  "$no_subcommand_exit:$NESTED_EXIT:$(grep -c -F "unknown subcommand: 'launch'" <<<"$NESTED_OUTPUT"):$(find "$NESTED_BASE" -mindepth 1 | wc -l)" \
  "2:2:1:0"

# The usage block, as a usage error prints it: whole lines, so a line that merely mentions an option is not enough.
nested_run
usage_summary="start=$(grep -c -x -F 'usage: scripts/resource-pulse-nested.sh start [--gc-log] [--replay] [--monitor-size <width>x<height>]' <<<"$NESTED_OUTPUT")"
usage_summary+=" start-scale=$(grep -c -x -F '           [--monitor-scale <scale>] [--no-cockpit] [--checks <fixture|gate>]' <<<"$NESTED_OUTPUT")"
usage_summary+=" scenario=$(grep -c -x -F '       scripts/resource-pulse-nested.sh scenario <idle|light|busy|strained>' <<<"$NESTED_OUTPUT")"
usage_summary+=" checks=$(grep -c -x -F '       scripts/resource-pulse-nested.sh checks <state>' <<<"$NESTED_OUTPUT")"
check "nested: the usage lists start's --gc-log, --replay, --monitor-size, --monitor-scale, --no-cockpit and --checks, and the scenario and checks requests" "$usage_summary" \
  "start=1 start-scale=1 scenario=1 checks=1"

nested_run eval '1 + 1'
check "nested: eval with no run refuses (exit 2) and never calls busctl" \
  "$NESTED_EXIT:$(nested_stub_call_count):$(grep -c -F 'no live run' <<<"$NESTED_OUTPUT")" "2:0:1"

# A run directory whose recorded address is the LIVE session bus: the address
# check, not the run lookup, must be what refuses it.
TAMPERED_SUFFIX="Tamper01"
TAMPERED_RUN="$NESTED_BASE/rpn.$TAMPERED_SUFFIX"
mkdir -p "$TAMPERED_RUN/state" && chmod 700 "$TAMPERED_RUN"
printf '%s\n' "$TAMPERED_SUFFIX" >"$TAMPERED_RUN/.resource-pulse-nested"
printf '%s\n' "unix:path=/run/user/$(id -u)/bus" >"$TAMPERED_RUN/state/session.addr"
# Named, not looked for: looking skips a run with no live supervisor, which this one has none of.
NESTED_RUN_DIR="$TAMPERED_RUN" nested_run eval '1 + 1'
check "nested: a run whose recorded address is not its private bus is refused before busctl" \
  "$NESTED_EXIT:$(nested_stub_call_count):$(grep -c -F "not this run's private session bus" <<<"$NESTED_OUTPUT")" "2:0:1"
rm -rf "$TAMPERED_RUN"

# A run whose recorded address IS its private bus, but which is not live: eval
# and screenshot must refuse unless the supervisor runs and the recorded
# gnome-shell runs in the run's own session under that name. Each case below
# defeats one requirement; the last meets them all and so reaches busctl (the
# stub), which proves the fixture is otherwise good.
STALE_SUFFIX="Stale001"
STALE_RUN="$NESTED_BASE/rpn.$STALE_SUFFIX"
mkdir -p "$STALE_RUN/state" && chmod 700 "$STALE_RUN"
printf '%s\n' "$STALE_SUFFIX" >"$STALE_RUN/.resource-pulse-nested"
printf '%s\n' "unix:path=$STALE_RUN/bus/session.sock,guid=0123456789abcdef" >"$STALE_RUN/state/session.addr"
# A process whose comm is gnome-shell in this session, recorded as a run's gnome-shell, makes the run live: the
# nested table library's long-lived fake gnome-shell.
start_long_lived_fake_shell
fake_shell_pid=$LONG_LIVED_FAKE_SHELL_PID
# eval_stale_run <supervisor> <session> <gnome-shell pid> prints refused or reached-busctl.
eval_stale_run() {
  printf 'supervisor=%s\nsupervisor-starttime=%s\nsession=%s\ngnome-shell=%s\ngnome-shell-starttime=%s\n' \
    "$1" "$(starttime_of "$1")" "$2" "$3" "$(starttime_of "$3")" >"$STALE_RUN/state/run.values"
  NESTED_RUN_DIR="$STALE_RUN" nested_run eval '1 + 1'
  if [[ $NESTED_EXIT == 2 && $(nested_stub_call_count) == 0 ]]; then printf refused
  elif (( $(nested_stub_call_count) > 0 )); then printf reached-busctl
  else printf 'exit-%s' "$NESTED_EXIT"; fi
}
stale_summary="supervisor-gone=$(eval_stale_run "$NEVER_RUNNING_PID" "$test_session_id" "$fake_shell_pid")"
stale_summary+=" other-session=$(eval_stale_run "$$" "$NEVER_RUNNING_PID" "$fake_shell_pid")"
stale_summary+=" not-gnome-shell=$(eval_stale_run "$$" "$test_session_id" "$$")"
stale_summary+=" live=$(eval_stale_run "$$" "$test_session_id" "$fake_shell_pid")"
check "nested: eval refuses a run that is not live: supervisor gone, shell in another session, or not gnome-shell" \
  "$stale_summary" "supervisor-gone=refused other-session=refused not-gnome-shell=refused live=reached-busctl"

# A run that ended without `stop` (its lifetime ran out, or it crashed) next to
# a live one: looking for the live run must skip it, not report "several live
# runs" and steer the user to stop the ended one.
ENDED_RUN="$NESTED_BASE/rpn.Ended001"
make_run_dir "$ENDED_RUN" "launcher=$NEVER_RUNNING_PID" "session=$NEVER_RUNNING_PID" "supervisor=$NEVER_RUNNING_PID"
eval_stale_run "$$" "$test_session_id" "$fake_shell_pid" >/dev/null
nested_run eval '1 + 1'
check "nested: looking for the live run skips one whose supervisor and launcher are gone" \
  "$NESTED_EXIT:$(nested_stub_call_count):$(grep -c -F 'several live runs' <<<"$NESTED_OUTPUT")" "2:1:0"
rm -rf "$ENDED_RUN"

# A run marked ended (its supervisor's exit) or stopped, whose recorded
# processes still look live (the same pids and start times as the live run):
# only the marker can make looking for a live run skip it.
mv "$STALE_RUN" "$NESTED_BASE/rpn.Marked01"
MARKED_ENDED_RUN="$NESTED_BASE/rpn.Marked01"
: >"$MARKED_ENDED_RUN/state/ended"
printf '%s\n' Marked01 >"$MARKED_ENDED_RUN/.resource-pulse-nested"
MARKED_STOPPED_RUN="$NESTED_BASE/rpn.Marked02"
cp -a "$MARKED_ENDED_RUN" "$MARKED_STOPPED_RUN"
rm -f "$MARKED_STOPPED_RUN/state/ended"
: >"$MARKED_STOPPED_RUN/state/stopped"
printf '%s\n' Marked02 >"$MARKED_STOPPED_RUN/.resource-pulse-nested"
nested_run eval '1 + 1'
check "nested: looking for the live run skips a run marked ended or stopped, however live its pids look" \
  "$NESTED_EXIT:$(nested_stub_call_count):$(grep -c -F 'no live run' <<<"$NESTED_OUTPUT")" "2:0:1"
rm -rf "$MARKED_ENDED_RUN" "$MARKED_STOPPED_RUN"

# A pid can be reused once its process ends. A recorded process counts only
# while the same pid runs with the start time recorded for it, so a different
# start time (a reused pid) must never pass: (a) stop leaves a session led by
# a `timeout` it did not record; (b) eval refuses a shell it did not record;
# (c) looking for a live run skips a run whose supervisor is someone else.
reused_pid_session_id="$(start_sacrificial_session timeout 60 sleep 60)"
for _ in 1 2 3 4 5 6 7 8 9 10; do
  [[ "$(cat "/proc/$reused_pid_session_id/comm" 2>/dev/null)" == timeout ]] && break
  sleep 0.1
done
reused_pid_starttime="$(starttime_of "$reused_pid_session_id")"
REUSED_PID_RUN="$NESTED_BASE/rpn.ReusePid"
make_run_dir "$REUSED_PID_RUN" "launcher=$reused_pid_session_id" "launcher-starttime=$((reused_pid_starttime + 1))" \
  "session=$reused_pid_session_id" "supervisor=$reused_pid_session_id" \
  "supervisor-starttime=$((reused_pid_starttime + 1))"
NESTED_RUN_DIR="$REUSED_PID_RUN" nested_run stop
reused_pid_summary="stop=$(is_running "$reused_pid_session_id" && printf left-running || printf signalled)"
kill_sacrifice "$reused_pid_session_id" timeout "$reused_pid_starttime"
SHELL_REUSED_RUN="$NESTED_BASE/rpn.ShellPid"
make_run_dir "$SHELL_REUSED_RUN" "supervisor=$$" "supervisor-starttime=$(starttime_of "$$")" "session=$test_session_id" \
  "gnome-shell=$fake_shell_pid" "gnome-shell-starttime=$(( $(starttime_of "$fake_shell_pid") + 1 ))"
printf '%s\n' "unix:path=$SHELL_REUSED_RUN/bus/session.sock,guid=0123456789abcdef" >"$SHELL_REUSED_RUN/state/session.addr"
NESTED_RUN_DIR="$SHELL_REUSED_RUN" nested_run eval '1 + 1'
reused_pid_summary+=" eval=$([[ $NESTED_EXIT == 2 && $(nested_stub_call_count) == 0 ]] && printf refused || printf 'exit-%s' "$NESTED_EXIT")"
SUPERVISOR_REUSED_RUN="$NESTED_BASE/rpn.SupvPid1"
make_run_dir "$SUPERVISOR_REUSED_RUN" "supervisor=$$" "supervisor-starttime=$(( $(starttime_of "$$") + 1 ))" \
  "session=$test_session_id" "gnome-shell=$fake_shell_pid" "gnome-shell-starttime=$(starttime_of "$fake_shell_pid")"
printf '%s\n' "unix:path=$SUPERVISOR_REUSED_RUN/bus/session.sock,guid=0123456789abcdef" \
  >"$SUPERVISOR_REUSED_RUN/state/session.addr"
rm -rf "$SHELL_REUSED_RUN"
nested_run eval '1 + 1'
reused_pid_summary+=" discovery=$(grep -c -F 'no live run' <<<"$NESTED_OUTPUT")"
check "nested: a recorded pid with another start time (a reused pid) passes nowhere: stop, eval, or looking for a run" \
  "$reused_pid_summary" "stop=left-running eval=refused discovery=1"
rm -rf "$REUSED_PID_RUN" "$SUPERVISOR_REUSED_RUN"

# `scenario` takes exactly one of three words, and refuses any other before it
# looks for a run. Each case prints exit/its own message/whether it looked.
# scenario_word_verdict <needle> <args...>
scenario_word_verdict() {
  local scenario_needle="$1"
  shift
  nested_run scenario "$@"
  printf '%s/%s/%s' "$NESTED_EXIT" "$(grep -c -F "$scenario_needle" <<<"$NESTED_OUTPUT")" \
    "$(grep -c -F 'no live run' <<<"$NESTED_OUTPUT")"
}
scenario_word_summary="heavy=$(scenario_word_verdict "not a scenario: 'heavy'" heavy)"
scenario_word_summary+=" upper-case=$(scenario_word_verdict "not a scenario: 'IDLE'" IDLE)"
scenario_word_summary+=" empty=$(scenario_word_verdict "not a scenario: ''" '')"
scenario_word_summary+=" two-words=$(scenario_word_verdict 'scenario takes one word' idle light)"
scenario_word_summary+=" no-word=$(scenario_word_verdict 'scenario takes one word')"
# The list the request accepts, read by sourcing the script: a fifth word added there fails this row.
# shellcheck disable=SC2016  # Expanded by the child bash.
scenario_word_summary+=" words=[$(bash -c 'source "$1" || exit 99; printf "%s " "${REPLAY_SCENARIO_NAMES[@]}"' \
  scenario-words "$NESTED_SCRIPT")]"
check "nested: scenario takes exactly idle, light, busy or strained, and refuses any other word (exit 2) before looking for a run" \
  "$scenario_word_summary" \
  "heavy=2/1/0 upper-case=2/1/0 empty=2/1/0 two-words=2/1/0 no-word=2/1/0 words=[idle light busy strained ]"

# `scenario idle` on a run recorded with the given values; each case defeats
# one requirement: replay=1 recorded, the run live (its supervisor, and its
# gnome-shell in its session), and its replay service running. The last meets
# them all and so writes the word, which proves the fixture otherwise good.
# The file holds the word, then a token new to each request, so the replay
# service restarts even for the word already playing: asked again, the same
# word must come with a new token, and no staging file may be left behind.
SCENARIO_RUN="$NESTED_BASE/rpn.Scenari1"
SCENARIO_FILE="$SCENARIO_RUN/run/rp-scenario"
# scenario_file_summary prints the scenario file's first field and whether a request token follows it, or none.
scenario_file_summary() {
  local scenario_word="" request_id=""
  [[ -e "$SCENARIO_FILE" ]] || { printf none; return 0; }
  read -r scenario_word request_id _ <"$SCENARIO_FILE"
  printf '%s+%s' "$scenario_word" "$([[ -n "$request_id" ]] && printf token || printf no-token)"
}
# scenario_run_verdict <needle> <run values...> prints exit/needle count/what the file holds.
scenario_run_verdict() {
  local scenario_needle="$1"
  shift
  rm -rf "$SCENARIO_RUN"
  make_run_dir "$SCENARIO_RUN" "$@"
  mkdir -p "$SCENARIO_RUN/run"
  NESTED_RUN_DIR="$SCENARIO_RUN" nested_run scenario idle
  printf '%s/%s/%s' "$NESTED_EXIT" "$(grep -c -F "$scenario_needle" <<<"$NESTED_OUTPUT")" "$(scenario_file_summary)"
}
live_supervisor_values=("supervisor=$$" "supervisor-starttime=$(starttime_of "$$")")
live_shell_values=("session=$test_session_id" "gnome-shell=$fake_shell_pid"
  "gnome-shell-starttime=$(starttime_of "$fake_shell_pid")")
live_service_values=("service=$$" "service-starttime=$(starttime_of "$$")")
scenario_run_summary="no-replay=$(scenario_run_verdict 'was not started with --replay' \
  "${live_supervisor_values[@]}" "${live_shell_values[@]}" "${live_service_values[@]}")"
scenario_run_summary+=" not-live=$(scenario_run_verdict 'is not live' "supervisor=$NEVER_RUNNING_PID" \
  "${live_shell_values[@]}" "${live_service_values[@]}" replay=1)"
scenario_run_summary+=" service-gone=$(scenario_run_verdict 'replay service is not running' \
  "${live_supervisor_values[@]}" "${live_shell_values[@]}" "service=$NEVER_RUNNING_PID" replay=1)"
scenario_run_summary+=" live=$(scenario_run_verdict 'replay service takes' \
  "${live_supervisor_values[@]}" "${live_shell_values[@]}" "${live_service_values[@]}" replay=1)"
first_scenario_request="$(cat "$SCENARIO_FILE" 2>/dev/null)"
NESTED_RUN_DIR="$SCENARIO_RUN" nested_run scenario idle
scenario_run_summary+=" again=$NESTED_EXIT/$(scenario_file_summary)"
scenario_run_summary+="/$([[ -n "$first_scenario_request" && "$(cat "$SCENARIO_FILE" 2>/dev/null)" != "$first_scenario_request" ]] && printf new-request || printf same-request)"
scenario_run_summary+=" staging-left=$(find "$SCENARIO_RUN/run" -mindepth 1 -name 'rp-scenario.*' | wc -l)"
check "nested: scenario refuses a run without replay=1, one not live and one whose replay service is gone (exit 2); a live replay run gets the word and a new request token in run/rp-scenario" \
  "$scenario_run_summary" \
  "no-replay=2/1/none not-live=2/1/none service-gone=2/1/none live=0/1/idle+token again=0/idle+token/new-request staging-left=0"
rm -rf "$SCENARIO_RUN"
# `checks <state>`: the state's name is checked against the checks states file (the real jq, so these runs put no stub
# first on PATH; nothing they reach starts a shell), before any run is looked for: with none live, a name the file
# holds goes on to "no live run", and any other word is a usage error naming the states.
CHECKS_STATES_FILE="$REPO_ROOT/gnome-shell/tests/fixtures/checks/nested-states.json"
# checks_request_run <args...> runs the script's `checks` with the real tools; leaves CHECKS_OUTPUT and CHECKS_EXIT.
checks_request_run() {
  CHECKS_OUTPUT="$(env -u RESOURCE_PULSE_NESTED_DIR "${LIVE_SETTINGS_BARRIER[@]}" \
    ${NESTED_RUN_DIR:+RESOURCE_PULSE_NESTED_DIR="$NESTED_RUN_DIR"} RESOURCE_PULSE_NESTED_BASE="$NESTED_BASE" \
    bash "$NESTED_SCRIPT" checks "$@" 2>&1)"
  CHECKS_EXIT=$?
}
# checks_word_verdict <needle> <words...> prints exit/needle count/whether it looked for a run.
checks_word_verdict() {
  local checks_needle="$1"
  shift
  checks_request_run "$@"
  printf '%s/%s/%s' "$CHECKS_EXIT" "$(grep -c -F -e "$checks_needle" <<<"$CHECKS_OUTPUT")" \
    "$(grep -c -F 'no live run' <<<"$CHECKS_OUTPUT")"
}
checks_word_summary="running=$(checks_word_verdict 'no live run' running)"
checks_word_summary+=" unreadable=$(checks_word_verdict 'no live run' unreadable)"
checks_word_summary+=" unknown=$(checks_word_verdict "not a checks state: 'busy' (one of: running running-long-label two-running between held held-long idle no-gate unreadable)" busy)"
checks_word_summary+=" upper-case=$(checks_word_verdict "not a checks state: 'RUNNING'" RUNNING)"
checks_word_summary+=" filter=$(checks_word_verdict "not a checks state: '.running'" .running)"
checks_word_summary+=" two-words=$(checks_word_verdict 'checks takes one word' running idle)"
checks_word_summary+=" no-word=$(checks_word_verdict 'checks takes one word')"
checks_word_summary+=" states=[$(jq -r 'keys_unsorted | join(" ")' "$CHECKS_STATES_FILE")]"
check "nested: checks takes a state the checks states file names (running, running-long-label, two-running, between, held, held-long, idle, no-gate or unreadable), and refuses any other word (exit 2) before looking for a run" \
  "$checks_word_summary" \
  "running=2/1/1 unreadable=2/1/1 unknown=2/1/0 upper-case=2/1/0 filter=2/1/0 two-words=2/1/0 no-word=2/1/0 states=[running running-long-label two-running between held held-long idle no-gate unreadable]"

# `checks held` on a run recorded with the given values; each case defeats one requirement: checks=fixture recorded,
# the run live, and its service running. The last meets them all and so rewrites the run's checks fixture in one
# rename (no staging file left), stamped from now, and prints what it wrote.
CHECKS_RUN="$NESTED_BASE/rpn.ChecksR1"
CHECKS_RUN_FIXTURE="$CHECKS_RUN/state/checks-fixture.json"
CHECKS_RUN_FIRST_TEXT='{"isGateInstalled": false}'
CHECKS_REQUEST_OUTPUT_FILE="$WIRING_TMP/checks-request-output"
# checks_run_verdict <needle> <run values...> prints exit/needle count/whether the fixture was rewritten.
checks_run_verdict() {
  local checks_needle="$1"
  shift
  rm -rf "$CHECKS_RUN"
  make_run_dir "$CHECKS_RUN" "$@"
  printf '%s\n' "$CHECKS_RUN_FIRST_TEXT" >"$CHECKS_RUN_FIXTURE"
  NESTED_RUN_DIR="$CHECKS_RUN" checks_request_run held
  printf '%s\n' "$CHECKS_OUTPUT" >"$CHECKS_REQUEST_OUTPUT_FILE"
  printf '%s/%s/%s' "$CHECKS_EXIT" "$(grep -c -F "$checks_needle" <<<"$CHECKS_OUTPUT")" \
    "$([[ "$(cat "$CHECKS_RUN_FIXTURE")" == "$CHECKS_RUN_FIRST_TEXT" ]] && printf kept || printf rewritten)"
}
checks_run_summary="no-checks=$(checks_run_verdict 'was not started with --checks fixture' \
  "${live_supervisor_values[@]}" "${live_shell_values[@]}" "${live_service_values[@]}" replay=1)"
checks_run_summary+=" gate=$(checks_run_verdict 'was not started with --checks fixture' \
  "${live_supervisor_values[@]}" "${live_shell_values[@]}" "${live_service_values[@]}" checks=gate)"
checks_run_summary+=" not-live=$(checks_run_verdict 'is not live' "supervisor=$NEVER_RUNNING_PID" \
  "${live_shell_values[@]}" "${live_service_values[@]}" checks=fixture)"
checks_run_summary+=" service-gone=$(checks_run_verdict 'service is not running' \
  "${live_supervisor_values[@]}" "${live_shell_values[@]}" "service=$NEVER_RUNNING_PID" checks=fixture)"
checks_before_usec="$(nested_call current_time_usec)"
checks_run_summary+=" live=$(checks_run_verdict 'the service takes it at its next tick' \
  "${live_supervisor_values[@]}" "${live_shell_values[@]}" "${live_service_values[@]}" checks=fixture)"
checks_after_usec="$(nested_call current_time_usec)"
# The hold's start, 180 s before a now between the two clocks read around the request; the state's other fields as
# the states file has them, with no offset left; and the file printed as written.
checks_run_summary+=" hold-stamped=$(jq --argjson before "$checks_before_usec" --argjson after "$checks_after_usec" \
  '.hold.sinceUsec >= $before - 180000000 and .hold.sinceUsec <= $after - 180000000' "$CHECKS_RUN_FIXTURE" 2>&1)"
checks_run_summary+=" rest-as-file=$(jq -n --slurpfile written "$CHECKS_RUN_FIXTURE" --slurpfile states "$CHECKS_STATES_FILE" \
  '($written[0] | del(.. | .sinceUsec?, .arrivedAtUsec?, .startedAtUsec?, .endedAtUsec?, .hourLastMinuteUsec?))
    == ($states[0].held | del(.. | .sinceSecondsAgo?, .arrivedAtSecondsAgo?, .startedAtSecondsAgo?,
      .endedAtSecondsAgo?, .hourLastMinuteSecondsAgo?))' 2>&1)"
checks_run_summary+=" offsets-left=$(grep -c 'SecondsAgo' "$CHECKS_RUN_FIXTURE")"
checks_run_summary+=" printed=$(jq -n --argjson printed "$(sed -n '/^{/,/^}/p' "$CHECKS_REQUEST_OUTPUT_FILE")" \
  --slurpfile written "$CHECKS_RUN_FIXTURE" '$printed == $written[0]' 2>&1)"
checks_run_summary+=" staging-left=$(find "$CHECKS_RUN/state" -mindepth 1 -name 'checks-fixture.json.*' | wc -l)"
checks_run_summary+=" private=$(stat -c %a "$CHECKS_RUN_FIXTURE")"
check "nested: checks refuses a run without checks=fixture (none, or gate), one not live and one whose service is gone (exit 2), writing nothing; a live --checks fixture run gets the state's checks stamped from now in one rename, printed" \
  "$checks_run_summary" \
  "no-checks=2/1/kept gate=2/1/kept not-live=2/1/kept service-gone=2/1/kept live=0/1/rewritten hold-stamped=true rest-as-file=true offsets-left=0 printed=true staging-left=0 private=600"
rm -rf "$CHECKS_RUN"

# The stamp, at a fixed now, for every kind of offset: each <name>SecondsAgo becomes <name>Usec, now less that many
# seconds, at any depth; the hour's last minute is floored to the start of its minute; a null offset stays null; the
# unreadable state is null; a name the file does not hold writes nothing and leaves the file as it was.
STAMP_RUN="$WIRING_TMP/stamp-run"
# A whole minute, and a time 25.5 s into the same minute.
STAMP_NOW_USEC=1800000000000000
STAMP_MID_MINUTE_NOW_USEC=1800000025500000
mkdir -p "$STAMP_RUN/state" || fatal "cannot lay out $STAMP_RUN"
# stamped_state_field <state> <jq path> [now] writes the state at now (STAMP_NOW_USEC by default) and prints the field.
stamped_state_field() {
  nested_call write_run_checks_fixture "$STAMP_RUN" "$1" "${3:-$STAMP_NOW_USEC}" || { printf 'exit-%s' "$?"; return; }
  jq -c "$2" "$STAMP_RUN/state/checks-fixture.json" 2>&1
}
stamp_summary="started=$(stamped_state_field running '.running[0].startedAtUsec')"
stamp_summary+=" arrived=$(stamped_state_field running '.waiting[0].arrivedAtUsec')"
stamp_summary+=" ended=$(stamped_state_field idle '.latest.endedAtUsec')"
stamp_summary+=" hold=$(stamped_state_field held-long '.hold.sinceUsec')"
stamp_summary+=" minute=$(stamped_state_field between '.hourLastMinuteUsec')"
stamp_summary+=" mid-minute=$(stamped_state_field between '.hourLastMinuteUsec' "$STAMP_MID_MINUTE_NOW_USEC")"
stamp_summary+="/$(stamped_state_field between '.latest.endedAtUsec' "$STAMP_MID_MINUTE_NOW_USEC")"
stamp_summary+=" null-minute=$(stamped_state_field no-gate '.hourLastMinuteUsec')"
stamp_summary+=" unreadable=$(stamped_state_field unreadable '.')"
stamped_state_field held '.' >/dev/null
held_text="$(cat "$STAMP_RUN/state/checks-fixture.json")"
stamp_summary+=" unknown=$(nested_call write_run_checks_fixture "$STAMP_RUN" busy "$STAMP_NOW_USEC" && printf written || printf refused)"
stamp_summary+="/$([[ "$(cat "$STAMP_RUN/state/checks-fixture.json")" == "$held_text" ]] && printf kept || printf changed)"
stamp_summary+=" staging-left=$(find "$STAMP_RUN/state" -mindepth 1 -name 'checks-fixture.json.*' | wc -l)"
check "nested: the checks fixture's stamp turns each offset in seconds of a state (running, waiting, ended, held, the hour's last minute) into its time in microseconds before now, the hour's last minute floored to the start of its minute and no other time, keeps a null one null and the unreadable state null, and refuses a name the file does not hold, leaving the fixture as it was (needs jq)" \
  "$stamp_summary" \
  "started=1799999905000000 arrived=1799999660000000 ended=1799999580000000 hold=1799999640000000 minute=1800000000000000 mid-minute=1800000000000000/1800000005500000 null-minute=null unreadable=null unknown=refused/kept staging-left=0"
rm -rf "$STAMP_RUN"

# `perf` acts only on a live run started with --gc-log and --replay whose
# replay service runs, with gnome-calculator on PATH, and a shell log holding a
# collection line of the run's gnome-shell (the GC log is on). Each case below
# defeats one requirement; the last meets them all and so reaches busctl (the
# stub), which proves the fixture otherwise good. No case may start
# gnome-calculator (its stub records any call). Each prints exit/its own
# message/busctl calls/gnome-calculator calls.
PERF_RUN="$NESTED_BASE/rpn.PerfRun1"
PERF_CALCULATOR_STUB_BIN="$WIRING_TMP/perf-calculator-bin"
PERF_CALCULATOR_CALLS="$WIRING_TMP/perf-calculator-calls"
# The real gnome-calculator is in /usr/bin beside every tool, so the case
# without it runs on a PATH of the stubs and only what perf runs before it looks
# for gnome-calculator.
PERF_MINIMAL_BIN="$WIRING_TMP/perf-minimal-bin"
mkdir -p "$PERF_MINIMAL_BIN" || fatal "cannot create $PERF_MINIMAL_BIN"
for perf_minimal_tool in bash readlink dirname stat; do
  ln -sf "$(command -v "$perf_minimal_tool")" "$PERF_MINIMAL_BIN/$perf_minimal_tool" \
    || fatal "cannot link $perf_minimal_tool into $PERF_MINIMAL_BIN"
done
# Its calls file is written into its source: a launch under `env -i` would carry no variable naming it.
install_stub "$PERF_CALCULATOR_STUB_BIN" gnome-calculator \
  "$(printf '#!/bin/bash\nprintf "gnome-calculator %%s\\n" "$*" >>%q' "$PERF_CALCULATOR_CALLS")"
PERF_STUBBED_PATH="$PERF_CALCULATOR_STUB_BIN:$NESTED_STUB_BIN:$PATH"
# The case without jq: gnome-calculator's stub, busctl's stub alone (the stub dir holds a jq stub too), and the
# minimal tools; jq is the next tool perf looks for.
PERF_BUSCTL_ONLY_BIN="$WIRING_TMP/perf-busctl-only-bin"
if ! mkdir -p "$PERF_BUSCTL_ONLY_BIN" || ! ln -sf "$NESTED_STUB_BIN/busctl" "$PERF_BUSCTL_ONLY_BIN/busctl"; then
  fatal "cannot lay out $PERF_BUSCTL_ONLY_BIN"
fi
PERF_WITHOUT_JQ_PATH="$PERF_CALCULATOR_STUB_BIN:$PERF_BUSCTL_ONLY_BIN:$PERF_MINIMAL_BIN"
# A collection line of the run's gnome-shell, and a log with none: only another process's line, and a word.
PERF_COLLECTING_LOG="MinorGC:   $fake_shell_pid 0x5f2aea7ebe60   0.015299 OUT_OF_NURSERY         8.1%    256    512"
PERF_SILENT_LOG="$(printf 'gnome-shell started\nMajorGC:   %s 0x5f2aea7ebe60  10.918717 MEM_PRESSURE\n' \
  "$NEVER_RUNNING_PID")"
# The words perf_refusal_verdict passes `perf` after its name: none, unless a row sets them for its own calls.
PERF_REFUSAL_ARGUMENTS=()
# The cockpit fixture perf_refusal_verdict's run gets, as start writes one, whose layout perf reads as each pass
# starts; and one with no layout, which perf refuses. Perf reads it with the real jq, so a case that must get past
# that read puts it before the stubs (PERF_REAL_JQ_PATH): the stubbed busctl still fails the first Eval.
PERF_FIXTURE_TEMPLATE_RUN="$WIRING_TMP/perf-fixture-template"
PERF_REAL_JQ_BIN="$WIRING_TMP/perf-real-jq-bin"
if ! mkdir -p "$PERF_FIXTURE_TEMPLATE_RUN/state" "$PERF_REAL_JQ_BIN" ||
  ! : >"$PERF_FIXTURE_TEMPLATE_RUN/state/run.values" ||
  ! nested_call write_run_cockpit_fixture "$PERF_FIXTURE_TEMPLATE_RUN" 3600 1800000000000000 ||
  ! jq '.state.layout = null' "$PERF_FIXTURE_TEMPLATE_RUN/state/cockpit-fixture.json" \
    >"$PERF_FIXTURE_TEMPLATE_RUN/state/no-layout.json" ||
  ! ln -sf "$(command -v jq)" "$PERF_REAL_JQ_BIN/jq"; then
  fatal "cannot lay out $PERF_FIXTURE_TEMPLATE_RUN"
fi
PERF_REAL_JQ_PATH="$PERF_CALCULATOR_STUB_BIN:$PERF_REAL_JQ_BIN:$NESTED_STUB_BIN:$PATH"
PERF_RUN_FIXTURE_SOURCE="$PERF_FIXTURE_TEMPLATE_RUN/state/cockpit-fixture.json"
# perf_refusal_verdict <needle> <PATH> <shell log> [run values...] prints exit/needle count/busctl
# calls/gnome-calculator calls for `perf` (with PERF_REFUSAL_ARGUMENTS) on the fixture run made with these values,
# named; with no values there is no run, and none is named.
perf_refusal_verdict() {
  local perf_needle="$1" perf_path="$2" perf_shell_log="$3" perf_output perf_exit
  shift 3
  rm -rf "$PERF_RUN"
  : >"$NESTED_STUB_CALLS"
  : >"$PERF_CALCULATOR_CALLS"
  if (( $# > 0 )); then
    make_run_dir "$PERF_RUN" "$@"
    mkdir -p "$PERF_RUN/log" "$PERF_RUN/run" || fatal "cannot lay out $PERF_RUN"
    printf '%s\n' "unix:path=$PERF_RUN/bus/session.sock,guid=0123456789abcdef" >"$PERF_RUN/state/session.addr"
    printf '%s\n' "$perf_shell_log" >"$PERF_RUN/log/shell.log"
    cp -- "$PERF_RUN_FIXTURE_SOURCE" "$PERF_RUN/state/cockpit-fixture.json" || fatal "cannot lay out $PERF_RUN"
  fi
  perf_output="$(env -u RESOURCE_PULSE_NESTED_DIR "${LIVE_SETTINGS_BARRIER[@]}" \
    ${1:+RESOURCE_PULSE_NESTED_DIR="$PERF_RUN"} PATH="$perf_path" NESTED_STUB_CALLS="$NESTED_STUB_CALLS" \
    RESOURCE_PULSE_NESTED_BASE="$NESTED_BASE" bash "$NESTED_SCRIPT" perf "${PERF_REFUSAL_ARGUMENTS[@]}" 2>&1)"
  perf_exit=$?
  printf '%s/%s/%s/%s' "$perf_exit" "$(grep -c -F "$perf_needle" <<<"$perf_output")" \
    "$(grep -c '^busctl ' "$NESTED_STUB_CALLS")" "$(wc -l <"$PERF_CALCULATOR_CALLS")"
}
perf_live_run_values=("${live_supervisor_values[@]}" "${live_shell_values[@]}" "${live_service_values[@]}")
nested_run perf now
perf_refusal_summary="extra-argument=$NESTED_EXIT/$(grep -c -F 'perf takes no argument but --pointer' <<<"$NESTED_OUTPUT")"
perf_refusal_summary+=" no-run=$(perf_refusal_verdict 'no live run' "$PERF_STUBBED_PATH" '')"
perf_refusal_summary+=" not-live=$(perf_refusal_verdict 'is not live' "$PERF_STUBBED_PATH" "$PERF_COLLECTING_LOG" \
  "supervisor=$NEVER_RUNNING_PID" "${live_shell_values[@]}" "${live_service_values[@]}" gc-log=1 replay=1)"
perf_refusal_summary+=" no-gc-log=$(perf_refusal_verdict 'was not started with --gc-log' "$PERF_STUBBED_PATH" \
  "$PERF_COLLECTING_LOG" "${perf_live_run_values[@]}" replay=1)"
perf_refusal_summary+=" no-replay=$(perf_refusal_verdict 'was not started with --replay' "$PERF_STUBBED_PATH" \
  "$PERF_COLLECTING_LOG" "${perf_live_run_values[@]}" gc-log=1)"
perf_refusal_summary+=" service-gone=$(perf_refusal_verdict 'replay service is not running' "$PERF_STUBBED_PATH" \
  "$PERF_COLLECTING_LOG" "${live_supervisor_values[@]}" "${live_shell_values[@]}" "service=$NEVER_RUNNING_PID" \
  gc-log=1 replay=1)"
perf_refusal_summary+=" no-calculator=$(perf_refusal_verdict 'gnome-calculator is required' \
  "$NESTED_STUB_BIN:$PERF_MINIMAL_BIN" "$PERF_COLLECTING_LOG" "${perf_live_run_values[@]}" gc-log=1 replay=1)"
perf_refusal_summary+=" no-jq=$(perf_refusal_verdict 'jq is required' "$PERF_WITHOUT_JQ_PATH" \
  "$PERF_COLLECTING_LOG" "${perf_live_run_values[@]}" gc-log=1 replay=1)"
perf_refusal_summary+=" gc-log-silent=$(perf_refusal_verdict 'holds no collection line' "$PERF_STUBBED_PATH" \
  "$PERF_SILENT_LOG" "${perf_live_run_values[@]}" gc-log=1 replay=1)"
PERF_RUN_FIXTURE_SOURCE="$PERF_FIXTURE_TEMPLATE_RUN/state/no-layout.json"
perf_refusal_summary+=" no-layout=$(perf_refusal_verdict "refusing: cannot read the cards the run's fixture lays out" \
  "$PERF_REAL_JQ_PATH" "$PERF_COLLECTING_LOG" "${perf_live_run_values[@]}" gc-log=1 replay=1)"
PERF_RUN_FIXTURE_SOURCE="$PERF_FIXTURE_TEMPLATE_RUN/state/cockpit-fixture.json"
perf_refusal_summary+=" all-met=$(perf_refusal_verdict 'the Eval call failed' "$PERF_REAL_JQ_PATH" \
  "$PERF_COLLECTING_LOG" "${perf_live_run_values[@]}" gc-log=1 replay=1)"
perf_refusal_summary+=" usage=$(grep -c -x -F '       scripts/resource-pulse-nested.sh perf [--pointer]' <<<"$NESTED_OUTPUT")"
check "nested: perf refuses (exit 2), before busctl and without starting gnome-calculator, a run that is not live, one without gc-log=1 or replay=1, a stopped replay service, no gnome-calculator or jq on PATH, a silent GC log and a fixture with no layout to read its cards from" \
  "$perf_refusal_summary" \
  "extra-argument=2/1 no-run=2/1/0/0 not-live=2/1/0/0 no-gc-log=2/1/0/0 no-replay=2/1/0/0 service-gone=2/1/0/0 no-calculator=2/1/0/0 no-jq=2/1/0/0 gc-log-silent=2/1/0/0 no-layout=2/1/0/0 all-met=2/1/1/0 usage=1"

# perf --pointer adds the pointer states, which point at the cockpit's monitor tile: it is perf's one option, taken
# once and alone (anything else is a usage error before any run is looked for), and a run started with --no-cockpit
# has no monitor tile to point at, so it is refused there before busctl and gnome-calculator. A run that meets every
# need reaches the nested shell (busctl, the stub, fails its first Eval), which proves the option taken.
PERF_POINTER_USAGE_NEEDLE='perf takes no argument but --pointer'
nested_run perf --pointer now
perf_pointer_usage_summary="second-word=$NESTED_EXIT/$(grep -c -F "$PERF_POINTER_USAGE_NEEDLE" <<<"$NESTED_OUTPUT")"
perf_pointer_usage_summary+="/$(nested_stub_call_count)"
nested_run perf --pointer --pointer
perf_pointer_usage_summary+=" twice=$NESTED_EXIT/$(grep -c -F "$PERF_POINTER_USAGE_NEEDLE" <<<"$NESTED_OUTPUT")"
nested_run perf --cursor
perf_pointer_usage_summary+=" other-option=$NESTED_EXIT/$(grep -c -F "$PERF_POINTER_USAGE_NEEDLE" <<<"$NESTED_OUTPUT")"
PERF_REFUSAL_ARGUMENTS=(--pointer)
perf_pointer_usage_summary+=" card-alone=$(perf_refusal_verdict \
  "refusing: perf --pointer points at the cockpit's monitor tile, and the run started no cockpit service (--no-cockpit)" \
  "$PERF_STUBBED_PATH" "$PERF_COLLECTING_LOG" "${perf_live_run_values[@]}" gc-log=1 replay=1 no-cockpit=1)"
perf_pointer_usage_summary+=" all-met=$(perf_refusal_verdict 'the Eval call failed' "$PERF_REAL_JQ_PATH" \
  "$PERF_COLLECTING_LOG" "${perf_live_run_values[@]}" gc-log=1 replay=1)"
PERF_REFUSAL_ARGUMENTS=()
check "nested: perf takes one option, --pointer, once and alone (a second word, a second --pointer or another option is a usage error, exit 2, before any run is looked for); --pointer refuses a run started with --no-cockpit before busctl and gnome-calculator, and reaches the nested shell in a run that meets every need" \
  "$perf_pointer_usage_summary" \
  "second-word=2/1/0 twice=2/1 other-option=2/1 card-alone=2/1/0/0 all-met=2/1/1/0"
rm -rf "$PERF_RUN"
kill "$fake_shell_pid" 2>/dev/null
wait "$fake_shell_pid" 2>/dev/null

# perf counts a window's major collections in the shell's log (SpiderMonkey's
# MajorGC: lines, as `start --gc-log` makes it write them): only the lines past
# the byte offset the window began at, and only those whose PID column is the
# nested shell's, never the column header, a MinorGC: line, another process's
# line or one that merely mentions MajorGC:. A log it cannot read is a failure,
# never a count of 0.
PERF_GC_LOG="$WIRING_TMP/perf-gc-shell.log"
PERF_GC_SHELL_PID=3353150
PERF_GC_HEADER='MajorGC: PID     Runtime        Timestamp  Reason               States FSNR SizeKB'
perf_gc_line() { printf '%s:   %s 0x5f2aea7ebe60  %s %s         0 -> 0 F N      5772\n' "$1" "$2" "$3" "$4"; }
{
  printf '%s\n' "$PERF_GC_HEADER"
  perf_gc_line MajorGC "$PERF_GC_SHELL_PID" 1.002 MEM_PRESSURE
} >"$PERF_GC_LOG"
perf_gc_window_offset="$(stat -c %s "$PERF_GC_LOG")"
{
  printf '%s\n' "$PERF_GC_HEADER"
  perf_gc_line MajorGC "$PERF_GC_SHELL_PID" 10.918 MEM_PRESSURE
  perf_gc_line MinorGC "$PERF_GC_SHELL_PID" 11.002 OUT_OF_NURSERY
  perf_gc_line MajorGC 3353318 12.500 ALLOC_TRIGGER
  printf 'JS LOG: resource-pulse: MajorGC:   %s seen\n' "$PERF_GC_SHELL_PID"
  perf_gc_line MajorGC "$PERF_GC_SHELL_PID" 20.950 MEM_PRESSURE
} >>"$PERF_GC_LOG"
perf_gc_summary="window=$(nested_call count_major_collections_since "$PERF_GC_LOG" "$perf_gc_window_offset" \
  "$PERF_GC_SHELL_PID")"
perf_gc_summary+=" whole-log=$(nested_call count_major_collections_since "$PERF_GC_LOG" 0 "$PERF_GC_SHELL_PID")"
if nested_call count_major_collections_since "$WIRING_TMP/no-such-shell.log" 0 "$PERF_GC_SHELL_PID" >/dev/null 2>&1
then perf_gc_summary+=" unreadable=passed"
else perf_gc_summary+=" unreadable=failed"; fi
check "nested: perf counts the MajorGC: lines of the shell's own pid past the window's start, never the header, a MinorGC: line or another process's; an unreadable log fails" \
  "$perf_gc_summary" "window=2 whole-log=3 unreadable=failed"

# perf's verdict, a pure function of the counts. The disabled state shows 4
# major collections and 2 frames; each enabled state is "<major collections>
# <frames> <Samples> <top-bar paints> <card redirect>" and ten fade words: the
# mark's, the plates' and the bay's fades, fading changes and most fade frames,
# then the frozen fades. In perf's order (no fade in these):
# covered-idle, covered-busy, topbar-hidden-covered, visible-busy. The in-budget
# counts sit on every bound's edge, and the disabled state's frames are above
# zero, so a comparison off by one either way, or a frame bound that leaves the
# disabled state's frames out, moves a row: the disabled state's own collections
# on their absolute bound, 4; an enabled state's 4 + 1 = 5; frames 30 Samples +
# 2 + 2 = 34, and covered-idle's 2 + 3 = 5; no top-bar paint while hidden.
PERF_VERDICT_DISABLED_MAJORS=4
PERF_VERDICT_DISABLED_FRAMES=2
PERF_VERDICT_DISABLED_COUNTS=("$PERF_VERDICT_DISABLED_MAJORS" "$PERF_VERDICT_DISABLED_FRAMES")
PERF_VERDICT_EDGE_MAJORS=5
PERF_VERDICT_STATE_NAMES=(covered-idle covered-busy topbar-hidden-covered visible-busy)
# The ten words after the redirect: no fade of any kind, no fading change, no fade's frames, no frozen fade.
PERF_VERDICT_NO_FADES='0 0 0 0 0 0 0 0 0 0'
# The seven after the mark's three: no fade of a plate or the bay, and no frozen fade.
PERF_VERDICT_NO_COCKPIT_FADES='0 0 0 0 0 0 0'
PERF_VERDICT_EDGE_RECORDS=("$PERF_VERDICT_EDGE_MAJORS 5 30 0 ALWAYS $PERF_VERDICT_NO_FADES"
  "$PERF_VERDICT_EDGE_MAJORS 34 30 30 ALWAYS $PERF_VERDICT_NO_FADES"
  "$PERF_VERDICT_EDGE_MAJORS 34 30 0 ALWAYS $PERF_VERDICT_NO_FADES"
  "$PERF_VERDICT_EDGE_MAJORS 34 30 60 ALWAYS $PERF_VERDICT_NO_FADES")
# perf_verdict_run <records...> runs the verdict on the disabled counts and these records; leaves
# PERF_VERDICT_OUTPUT and PERF_VERDICT_EXIT.
perf_verdict_run() {
  PERF_VERDICT_OUTPUT="$(nested_call perf_count_verdict "${PERF_VERDICT_DISABLED_COUNTS[@]}" "$@" 2>&1)"
  PERF_VERDICT_EXIT=$?
}
# perf_breach_verdict <state index> <record> <needle> runs the verdict with one state's record replaced, and prints
# exit/needle count/whether the line names exactly one broken budget.
perf_breach_verdict() {
  local -a breach_records=("${PERF_VERDICT_EDGE_RECORDS[@]}")
  breach_records[$1]="$2"
  perf_verdict_run "${breach_records[@]}"
  printf '%s/%s/%s' "$PERF_VERDICT_EXIT" "$(grep -c -F "$3" <<<"$PERF_VERDICT_OUTPUT")" \
    "$(grep -c -F 'FAIL: 1 count budget broken: ' <<<"$PERF_VERDICT_OUTPUT")"
}
perf_verdict_run "${PERF_VERDICT_EDGE_RECORDS[@]}"
check "nested: perf's verdict passes (exit 0) counts on every budget's edge, in one line" \
  "exit=$PERF_VERDICT_EXIT lines=$(wc -l <<<"$PERF_VERDICT_OUTPUT") [$PERF_VERDICT_OUTPUT]" \
  "exit=0 lines=1 [perf: PASS: every count within its budget]"

# The disabled state's own collections one past their absolute bound: a defect that outlives disable() raises
# the disabled state with the enabled ones, and every relative budget then holds. Only this budget breaks: the
# enabled states' 5 stay within 5 + 1.
PERF_VERDICT_DISABLED_COUNTS=($((PERF_VERDICT_DISABLED_MAJORS + 1)) "$PERF_VERDICT_DISABLED_FRAMES")
perf_disabled_breach_needle="disabled-collections: disabled had 5 major collections, more than 4: something outlives"
perf_disabled_breach_needle+=" disable(), or the run is not idle"
perf_verdict_run "${PERF_VERDICT_EDGE_RECORDS[@]}"
PERF_VERDICT_DISABLED_COUNTS=("$PERF_VERDICT_DISABLED_MAJORS" "$PERF_VERDICT_DISABLED_FRAMES")
check "nested: perf's verdict fails (exit 1) a disabled state with one more major collection than its absolute bound of 4, naming only that budget" \
  "$PERF_VERDICT_EXIT/$(grep -c -F "$perf_disabled_breach_needle" <<<"$PERF_VERDICT_OUTPUT")/$(grep -c -F 'FAIL: 1 count budget broken: ' <<<"$PERF_VERDICT_OUTPUT")" \
  "1/1/1"

perf_collections_summary=""
perf_frames_summary=""
perf_redirect_summary=""
for perf_state_index in "${!PERF_VERDICT_STATE_NAMES[@]}"; do
  perf_state_name="${PERF_VERDICT_STATE_NAMES[perf_state_index]}"
  read -r _ edge_frames edge_samples edge_paints _ <<<"${PERF_VERDICT_EDGE_RECORDS[perf_state_index]}"
  collections_breach_needle="collections: $perf_state_name had 6 major collections, more than the disabled state's"
  collections_breach_needle+=" 4 plus 1"
  perf_collections_summary+=" $perf_state_name=$(perf_breach_verdict "$perf_state_index" \
    "6 $edge_frames $edge_samples $edge_paints ALWAYS $PERF_VERDICT_NO_FADES" "$collections_breach_needle")"
  # One frame past Samples + 2 + 2. In covered-idle that is with no Sample at all, so that its own tighter bound
  # (the disabled state's 2 frames + 3) still holds and only this one breaks.
  if [[ "$perf_state_name" == covered-idle ]]; then
    frames_breach_record="$PERF_VERDICT_EDGE_MAJORS 5 0 0 ALWAYS $PERF_VERDICT_NO_FADES"
  else frames_breach_record="$PERF_VERDICT_EDGE_MAJORS 35 30 $edge_paints ALWAYS $PERF_VERDICT_NO_FADES"; fi
  read -r _ breach_frames breach_samples _ _ <<<"$frames_breach_record"
  frames_breach_needle="frames-per-sample: $perf_state_name drew $breach_frames frames, more than its"
  frames_breach_needle+=" $breach_samples Samples plus the disabled state's 2 frames plus 2"
  perf_frames_summary+=" $perf_state_name=$(perf_breach_verdict "$perf_state_index" "$frames_breach_record" \
    "$frames_breach_needle")"
  perf_redirect_summary+=" $perf_state_name=$(perf_breach_verdict "$perf_state_index" \
    "$PERF_VERDICT_EDGE_MAJORS $edge_frames $edge_samples $edge_paints 0 $PERF_VERDICT_NO_FADES" \
    "card-redirect: $perf_state_name found the card's offscreen redirect 0, not ALWAYS")"
done
check "nested: perf's verdict fails (exit 1) one more major collection than the disabled state's + 1 in any enabled state, naming it" \
  "$perf_collections_summary" " covered-idle=1/1/1 covered-busy=1/1/1 topbar-hidden-covered=1/1/1 visible-busy=1/1/1"
check "nested: perf's verdict fails (exit 1) one more frame than Samples + the disabled state's frames + 2 in any enabled state, naming it" \
  "$perf_frames_summary" " covered-idle=1/1/1 covered-busy=1/1/1 topbar-hidden-covered=1/1/1 visible-busy=1/1/1"
covered_idle_breach_needle="covered-idle-frames: covered-idle drew 6 frames, more than the disabled state's 2 frames"
covered_idle_breach_needle+=" plus 3"
check "nested: perf's verdict fails (exit 1) covered-idle at one more frame than the disabled state's frames + 3, naming it" \
  "$(perf_breach_verdict 0 "$PERF_VERDICT_EDGE_MAJORS 6 30 0 ALWAYS $PERF_VERDICT_NO_FADES" \
    "$covered_idle_breach_needle")" "1/1/1"
hidden_paint_breach_needle="hidden-topbar-paints: topbar-hidden-covered painted the top bar while it was hidden"
hidden_paint_breach_needle+=" (top-bar paints 1, allowed 0)"
check "nested: perf's verdict fails (exit 1) one top-bar paint while the top bar is hidden, naming it" \
  "$(perf_breach_verdict 2 "$PERF_VERDICT_EDGE_MAJORS 34 30 1 ALWAYS $PERF_VERDICT_NO_FADES" \
    "$hidden_paint_breach_needle")" "1/1/1"
check "nested: perf's verdict fails (exit 1) a card whose offscreen redirect is not ALWAYS in any enabled state, naming it" \
  "$perf_redirect_summary" " covered-idle=1/1/1 covered-busy=1/1/1 topbar-hidden-covered=1/1/1 visible-busy=1/1/1"

# Counts it cannot judge are exit 2, never a pass or a breach: a state missing,
# a count that is not a whole number, a record short or long by a field, and a
# visible-busy window in which the probe counted no frame, no Sample or no
# paint, where each must happen (a probe that is not counting reads as clean).
# perf_unjudgeable_verdict <records...> prints exit/whether it said it could not judge.
perf_unjudgeable_verdict() {
  perf_verdict_run "$@"
  printf '%s/%s' "$PERF_VERDICT_EXIT" "$(grep -c -F 'perf: could not judge the counts: ' <<<"$PERF_VERDICT_OUTPUT")"
}
PERF_VERDICT_OTHER_EDGE_RECORDS=("${PERF_VERDICT_EDGE_RECORDS[@]:1}")
perf_unjudgeable_summary="state-missing=$(perf_unjudgeable_verdict "${PERF_VERDICT_EDGE_RECORDS[@]:0:3}")"
perf_unjudgeable_summary+=" not-a-number=$(perf_unjudgeable_verdict "5 x 30 0 ALWAYS $PERF_VERDICT_NO_FADES" \
  "${PERF_VERDICT_OTHER_EDGE_RECORDS[@]}")"
# A leading zero, which bash arithmetic would read as octal (08 is not a number to it).
perf_unjudgeable_summary+=" leading-zero=$(perf_unjudgeable_verdict "5 08 30 0 ALWAYS $PERF_VERDICT_NO_FADES" \
  "${PERF_VERDICT_OTHER_EDGE_RECORDS[@]}")"
perf_unjudgeable_summary+=" short-record=$(perf_unjudgeable_verdict "5 5 30 0 ALWAYS ${PERF_VERDICT_NO_FADES% 0}" \
  "${PERF_VERDICT_OTHER_EDGE_RECORDS[@]}")"
perf_unjudgeable_summary+=" long-record=$(perf_unjudgeable_verdict "5 5 30 0 ALWAYS $PERF_VERDICT_NO_FADES 9" \
  "${PERF_VERDICT_OTHER_EDGE_RECORDS[@]}")"
for perf_dead_counter in frames Samples paints; do
  case "$perf_dead_counter" in
    frames) perf_dead_record="5 0 30 60 ALWAYS $PERF_VERDICT_NO_FADES" ;;
    Samples) perf_dead_record="5 34 0 60 ALWAYS $PERF_VERDICT_NO_FADES" ;;
    paints) perf_dead_record="5 34 30 0 ALWAYS $PERF_VERDICT_NO_FADES" ;;
  esac
  perf_unjudgeable_summary+=" visible-busy-no-$perf_dead_counter=$(perf_unjudgeable_verdict \
    "${PERF_VERDICT_EDGE_RECORDS[@]:0:3}" "$perf_dead_record")"
done
PERF_VERDICT_DISABLED_COUNTS=("$PERF_VERDICT_DISABLED_MAJORS" '')
perf_unjudgeable_summary+=" disabled-frames-empty=$(perf_unjudgeable_verdict "${PERF_VERDICT_EDGE_RECORDS[@]}")"
PERF_VERDICT_DISABLED_COUNTS=("$PERF_VERDICT_DISABLED_MAJORS" "$PERF_VERDICT_DISABLED_FRAMES")
check "nested: perf's verdict cannot judge (exit 2, never 0 or 1) a missing state, a count that is not a whole number, a record of the wrong length, or a visible-busy window with no frame, Sample or paint" \
  "$perf_unjudgeable_summary" \
  "state-missing=2/1 not-a-number=2/1 leading-zero=2/1 short-record=2/1 long-record=2/1 visible-busy-no-frames=2/1 visible-busy-no-Samples=2/1 visible-busy-no-paints=2/1 disabled-frames-empty=2/1"

# The top bar's mark's fades. Each fade the probe counts adds PERF_FADE_FRAMES_ALLOWANCE frames to its state's frame
# bound (Samples + 2 + 2, or covered-idle's 2 + 3) and is held to it on its own; each must match a change of the
# mark's face that the extension's rule says fades; none may come with the top bar hidden. In covered-busy (30
# Samples, a frame bound of 34) unless a row names another state; each breach row breaks only the budget it names.
PERF_FADE_ALLOWANCE="$(nested_constant PERF_FADE_FRAMES_ALLOWANCE)"
PERF_FADE_COVERED_BUSY_FRAME_BOUND=34
PERF_FADE_ONE_FADE_FRAMES=$(( PERF_FADE_COVERED_BUSY_FRAME_BOUND + PERF_FADE_ALLOWANCE ))
PERF_FADE_TWO_FADES_FRAMES=$(( PERF_FADE_COVERED_BUSY_FRAME_BOUND + 2 * PERF_FADE_ALLOWANCE ))
PERF_FADE_THREE_FADES_FRAMES=$(( PERF_FADE_COVERED_BUSY_FRAME_BOUND + 3 * PERF_FADE_ALLOWANCE ))
PERF_FADE_PASS_NEEDLE='perf: PASS: every count within its budget'
# What a frame bound's breach says when it allows for a fade: a breach with no fade counted never says it.
PERF_FADE_ALLOWANCE_NAMED_NEEDLE=' for each of its '
PERF_FADE_COVERED_BUSY_FRAMES_NEEDLE="frames-per-sample: covered-busy drew"
# perf_fade_words_verdict <state index> <frames> <fade words> <needle>: perf_breach_verdict with that state's frames
# and ten fade words, its other words as on the edge.
perf_fade_words_verdict() {
  local -a edge_words
  read -r -a edge_words <<<"${PERF_VERDICT_EDGE_RECORDS[$1]}"
  perf_breach_verdict "$1" "${edge_words[0]} $2 ${edge_words[2]} ${edge_words[3]} ALWAYS $3" "$4"
}
# perf_fade_verdict <state index> <frames> <fades> <fading changes> <most fade frames> <needle>: perf_fade_words_verdict
# with those three words for the mark, and no fade of a plate or the bay.
perf_fade_verdict() {
  perf_fade_words_verdict "$1" "$2" "$3 $4 $5 $PERF_VERDICT_NO_COCKPIT_FADES" "$6"
}
# perf_fades_frames_needle <frames> <fades> <fades by kind>: the frames breach covered-busy must print with that many
# fades, of those kinds.
perf_fades_frames_needle() {
  printf '%s %s frames, more than its 30 Samples plus the disabled state'"'"'s 2 frames plus 2 plus %s for each of' \
    "$PERF_FADE_COVERED_BUSY_FRAMES_NEEDLE" "$1" "$PERF_FADE_ALLOWANCE"
  printf ' its %s fades (%s)' "$2" "$3"
}
# perf_fade_frames_needle <frames> <fades>: perf_fades_frames_needle with that many fades, all of the mark.
perf_fade_frames_needle() {
  perf_fades_frames_needle "$1" "$2" "$2 of the top bar's mark"
}
# perf_unmatched_fades_needle <fades> <fading changes>: the breach of fades with too few changes that fade.
perf_unmatched_fades_needle() {
  printf "unmatched-fades: covered-busy counted %s fades of the top bar's mark, more than its %s changes" "$1" "$2"
  printf ' of the'
  printf " mark's face that fade: a fade the extension's rule does not make"
}
one_fade_summary="at-the-bound=$(perf_fade_verdict 1 "$PERF_FADE_ONE_FADE_FRAMES" 1 1 "$PERF_FADE_ALLOWANCE" \
  "$PERF_FADE_PASS_NEEDLE")"
one_fade_summary+=" one-frame-more=$(perf_fade_verdict 1 "$((PERF_FADE_ONE_FADE_FRAMES + 1))" 1 1 \
  "$PERF_FADE_ALLOWANCE" "$(perf_fade_frames_needle "$((PERF_FADE_ONE_FADE_FRAMES + 1))" 1)")"
check "nested: perf's verdict passes one fade of the mark with its fading change at the frame bound plus one fade's allowance, and fails one frame more, naming the fade's allowance" \
  "$one_fade_summary" "at-the-bound=0/1/0 one-frame-more=1/1/1"

two_fades_summary="two-changes=$(perf_fade_verdict 1 "$PERF_FADE_TWO_FADES_FRAMES" 2 2 "$PERF_FADE_ALLOWANCE" \
  "$PERF_FADE_PASS_NEEDLE")"
two_fades_summary+=" one-frame-more=$(perf_fade_verdict 1 "$((PERF_FADE_TWO_FADES_FRAMES + 1))" 2 2 \
  "$PERF_FADE_ALLOWANCE" "$(perf_fade_frames_needle "$((PERF_FADE_TWO_FADES_FRAMES + 1))" 2)")"
two_fades_summary+=" one-change=$(perf_fade_verdict 1 "$PERF_FADE_TWO_FADES_FRAMES" 2 1 "$PERF_FADE_ALLOWANCE" \
  "$(perf_unmatched_fades_needle 2 1)")"
two_fades_summary+=" no-change=$(perf_fade_verdict 1 "$PERF_FADE_ONE_FADE_FRAMES" 1 0 "$PERF_FADE_ALLOWANCE" \
  "$(perf_unmatched_fades_needle 1 0)")"
check "nested: perf's verdict passes two fades with two fading changes within two allowances (one frame more fails), and fails two fades with one fading change, and one fade with none, naming the fade the rule does not make" \
  "$two_fades_summary" "two-changes=0/1/0 one-frame-more=1/1/1 one-change=1/1/1 no-change=1/1/1"

# A fading change St draws with no fade, as with the top bar hidden or the animations off, is no breach; and the
# frames are allowed for each fade counted, never for a change: a change with no fade earns no frames.
no_fade_frames_needle="$PERF_FADE_COVERED_BUSY_FRAMES_NEEDLE $((PERF_FADE_COVERED_BUSY_FRAME_BOUND + 1)) frames, more"
no_fade_frames_needle+=" than its 30 Samples plus the disabled state's 2 frames plus 2"
fewer_fades_summary="one-fade-two-changes=$(perf_fade_verdict 1 "$PERF_FADE_ONE_FADE_FRAMES" 1 2 \
  "$PERF_FADE_ALLOWANCE" "$PERF_FADE_PASS_NEEDLE")"
fewer_fades_summary+=" no-fade-one-change=$(perf_fade_verdict 1 "$PERF_FADE_COVERED_BUSY_FRAME_BOUND" 0 1 0 \
  "$PERF_FADE_PASS_NEEDLE")"
no_fade_one_change_record="$PERF_VERDICT_EDGE_MAJORS $((PERF_FADE_COVERED_BUSY_FRAME_BOUND + 1)) 30 30 ALWAYS"
no_fade_one_change_record+=" 0 1 0 $PERF_VERDICT_NO_COCKPIT_FADES"
perf_verdict_run "${PERF_VERDICT_EDGE_RECORDS[0]}" "$no_fade_one_change_record" "${PERF_VERDICT_EDGE_RECORDS[@]:2}"
fewer_fades_summary+=" no-fade-one-frame-more=$PERF_VERDICT_EXIT"
fewer_fades_summary+="/$(grep -c -F "$no_fade_frames_needle" <<<"$PERF_VERDICT_OUTPUT")"
fewer_fades_summary+="/$(grep -c -F 'FAIL: 1 count budget broken: ' <<<"$PERF_VERDICT_OUTPUT")"
fewer_fades_summary+="/$(grep -c -F "$PERF_FADE_ALLOWANCE_NAMED_NEEDLE" <<<"$PERF_VERDICT_OUTPUT")"
check "nested: perf's verdict passes fewer fades than fading changes (a change St drew with no fade, as with the top bar hidden or the animations off): one fade with two changes, and none with one at the frame bound; one frame over it fails, naming no fade, since frames are allowed for each fade counted, never for a change" \
  "$fewer_fades_summary" "one-fade-two-changes=0/1/0 no-fade-one-change=0/1/0 no-fade-one-frame-more=1/1/1/0"

# A fade's frames with no fade counted are frames over the bound, its line naming no fade.
perf_verdict_run "${PERF_VERDICT_EDGE_RECORDS[0]}" \
  "$PERF_VERDICT_EDGE_MAJORS $PERF_FADE_ONE_FADE_FRAMES 30 30 ALWAYS $PERF_VERDICT_NO_FADES" \
  "${PERF_VERDICT_EDGE_RECORDS[@]:2}"
uncounted_fade_needle="$PERF_FADE_COVERED_BUSY_FRAMES_NEEDLE $PERF_FADE_ONE_FADE_FRAMES frames, more than its 30"
uncounted_fade_needle+=" Samples plus the disabled state's 2 frames plus 2"
check "nested: perf's verdict fails (exit 1) a fade's frames over the frame bound with no fade counted, as it fails any frames over it, naming no fade" \
  "$PERF_VERDICT_EXIT/$(grep -c -F "$uncounted_fade_needle" <<<"$PERF_VERDICT_OUTPUT")/$(grep -c -F "$PERF_FADE_ALLOWANCE_NAMED_NEEDLE" <<<"$PERF_VERDICT_OUTPUT")" \
  "1/1/0"

covered_idle_fade_frames=$(( 5 + PERF_FADE_ALLOWANCE ))
covered_idle_fade_needle="covered-idle-frames: covered-idle drew $((covered_idle_fade_frames + 1)) frames, more than"
covered_idle_fade_needle+=" the disabled state's 2 frames plus 3 plus $PERF_FADE_ALLOWANCE for each of its 1 fades"
covered_idle_fade_needle+=" (1 of the top bar's mark)"
covered_idle_fade_summary="at-the-bound=$(perf_fade_verdict 0 "$covered_idle_fade_frames" 1 1 "$PERF_FADE_ALLOWANCE" \
  "$PERF_FADE_PASS_NEEDLE")"
covered_idle_fade_summary+=" one-frame-more=$(perf_fade_verdict 0 "$((covered_idle_fade_frames + 1))" 1 1 \
  "$PERF_FADE_ALLOWANCE" "$covered_idle_fade_needle")"
check "nested: perf's verdict holds covered-idle with one fade to the disabled state's frames + 3 plus one fade's allowance, and fails one frame more, naming it" \
  "$covered_idle_fade_summary" "at-the-bound=0/1/0 one-frame-more=1/1/1"

long_fade_needle="fade-frames: one fade of the top bar's mark in covered-busy drew $((PERF_FADE_ALLOWANCE + 1))"
long_fade_needle+=" frames, more than $PERF_FADE_ALLOWANCE"
check "nested: perf's verdict fails (exit 1) one fade that drew more frames than its allowance, inside the window's bound, naming it" \
  "$(perf_fade_verdict 1 "$PERF_FADE_ONE_FADE_FRAMES" 1 1 "$((PERF_FADE_ALLOWANCE + 1))" "$long_fade_needle")" "1/1/1"

hidden_fade_needle="hidden-topbar-fades: topbar-hidden-covered faded the top bar's mark while the top bar was hidden"
hidden_fade_needle+=" (fades 1, allowed 0)"
check "nested: perf's verdict fails (exit 1) a fade of the mark counted while the top bar is hidden, naming it" \
  "$(perf_fade_verdict 2 "$PERF_FADE_ONE_FADE_FRAMES" 1 1 "$PERF_FADE_ALLOWANCE" "$hidden_fade_needle")" "1/1/1"

# The caption plates' and the waiting bay's fades, beside the mark's. Each fade of any kind adds one allowance to the
# frame bound, whose breach names how many of each kind faded; each kind is matched with its own fading changes, never
# another kind's, and held to its own longest fade (13 frames pass, 14 fail); a plate's or the bay's fade that started
# while frozen is a breach; and one with the top bar hidden is not, since only the mark is on the top bar. The fade
# words: the mark's three, the plates' three, the bay's three, then the frozen fades.
PERF_PLATE_FADE_WORDS='0 0 0 1 1 12 0 0 0 0'
PERF_BAY_FADE_WORDS="0 0 0 0 0 0 1 1 $PERF_FADE_ALLOWANCE 0"
PERF_EVERY_KIND_FADE_WORDS='1 1 12 1 1 12 1 1 12 0'
PERF_EVERY_KIND_NAMED="1 of the top bar's mark, 1 of the caption plates, 1 of the waiting bay"
cockpit_fade_bound_summary="plate=$(perf_fade_words_verdict 1 "$PERF_FADE_ONE_FADE_FRAMES" \
  "$PERF_PLATE_FADE_WORDS" "$PERF_FADE_PASS_NEEDLE")"
cockpit_fade_bound_summary+=" plate-one-frame-more=$(perf_fade_words_verdict 1 "$((PERF_FADE_ONE_FADE_FRAMES + 1))" \
  "$PERF_PLATE_FADE_WORDS" \
  "$(perf_fades_frames_needle "$((PERF_FADE_ONE_FADE_FRAMES + 1))" 1 '1 of the caption plates')")"
cockpit_fade_bound_summary+=" bay=$(perf_fade_words_verdict 1 "$PERF_FADE_ONE_FADE_FRAMES" "$PERF_BAY_FADE_WORDS" \
  "$PERF_FADE_PASS_NEEDLE")"
cockpit_fade_bound_summary+=" bay-one-frame-more=$(perf_fade_words_verdict 1 "$((PERF_FADE_ONE_FADE_FRAMES + 1))" \
  "$PERF_BAY_FADE_WORDS" "$(perf_fades_frames_needle "$((PERF_FADE_ONE_FADE_FRAMES + 1))" 1 '1 of the waiting bay')")"
cockpit_fade_bound_summary+=" every-kind=$(perf_fade_words_verdict 1 "$PERF_FADE_THREE_FADES_FRAMES" \
  "$PERF_EVERY_KIND_FADE_WORDS" "$PERF_FADE_PASS_NEEDLE")"
cockpit_fade_bound_summary+=" every-kind-one-frame-more=$(perf_fade_words_verdict 1 \
  "$((PERF_FADE_THREE_FADES_FRAMES + 1))" "$PERF_EVERY_KIND_FADE_WORDS" \
  "$(perf_fades_frames_needle "$((PERF_FADE_THREE_FADES_FRAMES + 1))" 3 "$PERF_EVERY_KIND_NAMED")")"
check "nested: perf's verdict allows one fade's frames for each fade of a caption plate or the waiting bay as for the mark's: one of each kind at the frame bound plus its allowances passes, one frame more fails, naming how many of each kind faded" \
  "$cockpit_fade_bound_summary" \
  "plate=0/1/0 plate-one-frame-more=1/1/1 bay=0/1/0 bay-one-frame-more=1/1/1 every-kind=0/1/0 every-kind-one-frame-more=1/1/1"

# perf_kind_unmatched_needle <kind's fades> <its fading changes> <kind noun> <changes noun>: the unmatched-fades breach
# covered-busy must print for that kind.
perf_kind_unmatched_needle() {
  printf 'unmatched-fades: covered-busy counted %s fades of %s, more than its %s %s that fade:' "$1" "$3" "$2" "$4"
  printf " a fade the extension's rule does not make"
}
PERF_PLATES_NOUN='the caption plates'
PERF_PLATE_CHANGES_NOUN="changes of the plates' cells"
cockpit_unmatched_summary="plate=$(perf_fade_words_verdict 1 "$PERF_FADE_ONE_FADE_FRAMES" '0 0 0 1 0 12 0 0 0 0' \
  "$(perf_kind_unmatched_needle 1 0 "$PERF_PLATES_NOUN" "$PERF_PLATE_CHANGES_NOUN")")"
cockpit_unmatched_summary+=" bay=$(perf_fade_words_verdict 1 "$PERF_FADE_ONE_FADE_FRAMES" '0 0 0 0 0 0 1 0 12 0' \
  "$(perf_kind_unmatched_needle 1 0 'the waiting bay' 'changes of the bay')")"
# A fade of one kind with a fading change of another: the totals match, and each kind fails on its own.
cockpit_unmatched_summary+=" mark-fade-plate-change=$(perf_fade_words_verdict 1 "$PERF_FADE_ONE_FADE_FRAMES" \
  '1 0 12 0 1 0 0 0 0 0' "$(perf_unmatched_fades_needle 1 0)")"
cockpit_unmatched_summary+=" plate-fade-bay-change=$(perf_fade_words_verdict 1 "$PERF_FADE_ONE_FADE_FRAMES" \
  '0 0 0 1 0 12 0 1 0 0' "$(perf_kind_unmatched_needle 1 0 "$PERF_PLATES_NOUN" "$PERF_PLATE_CHANGES_NOUN")")"
check "nested: perf's verdict matches each kind's fades with that kind's fading changes alone: a fade of a caption plate or of the waiting bay with no change of it that fades fails, naming the kind, and so does one whose only fading change is another kind's" \
  "$cockpit_unmatched_summary" "plate=1/1/1 bay=1/1/1 mark-fade-plate-change=1/1/1 plate-fade-bay-change=1/1/1"

cockpit_long_fade_summary="plate=$(perf_fade_words_verdict 1 "$PERF_FADE_ONE_FADE_FRAMES" \
  "0 0 0 1 1 $((PERF_FADE_ALLOWANCE + 1)) 0 0 0 0" \
  "fade-frames: one fade of the caption plates in covered-busy drew $((PERF_FADE_ALLOWANCE + 1)) frames, more than 13")"
cockpit_long_fade_summary+=" bay=$(perf_fade_words_verdict 1 "$PERF_FADE_ONE_FADE_FRAMES" \
  "0 0 0 0 0 0 1 1 $((PERF_FADE_ALLOWANCE + 1)) 0" \
  "fade-frames: one fade of the waiting bay in covered-busy drew $((PERF_FADE_ALLOWANCE + 1)) frames, more than 13")"
check "nested: perf's verdict fails (exit 1) one fade of a caption plate or of the waiting bay that drew more frames than its allowance, inside the window's bound, naming the kind" \
  "$cockpit_long_fade_summary" "plate=1/1/1 bay=1/1/1"

frozen_fade_needle="frozen-fades: covered-busy started 1 fades of a caption plate or the waiting bay while it was"
frozen_fade_needle+=" frozen, where a frozen part draws only at its reveal (allowed 0)"
cockpit_frozen_summary="frozen=$(perf_fade_words_verdict 1 "$PERF_FADE_ONE_FADE_FRAMES" '0 0 0 1 1 12 0 0 0 1' \
  "$frozen_fade_needle")"
# The top bar hidden: its edge record draws 34 frames for 30 Samples and no paint.
cockpit_frozen_summary+=" hidden-topbar=$(perf_fade_words_verdict 2 "$PERF_FADE_TWO_FADES_FRAMES" \
  '0 0 0 1 1 12 1 1 12 0' "$PERF_FADE_PASS_NEEDLE")"
check "nested: perf's verdict fails (exit 1) a fade of a caption plate or the waiting bay that started while it was frozen, naming it, and passes a plate's and the bay's fades with the top bar hidden, which hides only the mark" \
  "$cockpit_frozen_summary" "frozen=1/1/1 hidden-topbar=0/1/0"

# perf_fade_unjudgeable_of <fade words>: covered-busy's record with those ten words.
perf_fade_unjudgeable_of() {
  perf_unjudgeable_verdict "${PERF_VERDICT_EDGE_RECORDS[0]}" "$PERF_VERDICT_EDGE_MAJORS 34 30 30 ALWAYS $1" \
    "${PERF_VERDICT_EDGE_RECORDS[@]:2}"
}
fade_unjudgeable_summary="fades=$(perf_fade_unjudgeable_of "x 0 0 $PERF_VERDICT_NO_COCKPIT_FADES")"
fade_unjudgeable_summary+=" fading-changes=$(perf_fade_unjudgeable_of "0 x 0 $PERF_VERDICT_NO_COCKPIT_FADES")"
fade_unjudgeable_summary+=" most-fade-frames=$(perf_fade_unjudgeable_of "0 0 x $PERF_VERDICT_NO_COCKPIT_FADES")"
fade_unjudgeable_summary+=" leading-zero=$(perf_fade_unjudgeable_of "01 1 1 $PERF_VERDICT_NO_COCKPIT_FADES")"
fade_unjudgeable_summary+=" plate-fades=$(perf_fade_unjudgeable_of '0 0 0 x 0 0 0 0 0 0')"
fade_unjudgeable_summary+=" plate-most-fade-frames=$(perf_fade_unjudgeable_of '0 0 0 0 0 x 0 0 0 0')"
fade_unjudgeable_summary+=" bay-fading-changes=$(perf_fade_unjudgeable_of '0 0 0 0 0 0 0 x 0 0')"
fade_unjudgeable_summary+=" frozen-fades=$(perf_fade_unjudgeable_of '0 0 0 0 0 0 0 0 0 x')"
check "nested: perf's verdict cannot judge (exit 2, never 0 or 1) a record whose fades, fading changes or most fade frames, of any kind, or whose frozen fades, is not a whole number" \
  "$fade_unjudgeable_summary" \
  "fades=2/1 fading-changes=2/1 most-fade-frames=2/1 leading-zero=2/1 plate-fades=2/1 plate-most-fade-frames=2/1 bay-fading-changes=2/1 frozen-fades=2/1"

animations_clause_summary="on=[$(nested_call perf_animations_clause true)]"
animations_clause_summary+=" off=[$(nested_call perf_animations_clause false)]"
check "nested: perf's header says whether St's animations are on in the run, and so whether the fades of the mark, the plates and the bay are drawn and counted" \
  "$animations_clause_summary" \
  "on=[; St's animations are on, so the fades of the mark, the plates and the bay are drawn and counted] off=[; St's animations are off, so no fade of the mark, a plate or the bay is drawn or counted]"

# record_perf_state's line and record for an enabled state whose window lit the ring by one fade of 12 frames, with
# every other fade word its own number, so that each word's place is held.
PERF_FADE_STATE_ANSWER='{"mode":"enabled","frames":46,"samples":30,"topbarPaints":60,"cardRedirect":"ALWAYS",'
PERF_FADE_STATE_ANSWER+='"markFace":"ring","markFades":1,"markFadingChanges":1,"markMostFadeFrames":12,'
PERF_FADE_STATE_ANSWER+='"plateFades":2,"plateFadingChanges":3,"plateMostFadeFrames":11,'
PERF_FADE_STATE_ANSWER+='"bayFades":4,"bayFadingChanges":5,"bayMostFadeFrames":10,"frozenFades":6,'
PERF_FADE_STATE_ANSWER+='"isCardVisible":true,"isIndicatorMapped":true}'
PERF_FADE_STATE_LINE_WORDS='card-redirect=ALWAYS mark=ring mark-fades=1 mark-fading-changes=1 mark-most-fade-frames=12'
PERF_FADE_STATE_LINE_WORDS+=' plate-fades=2 plate-fading-changes=3 plate-most-fade-frames=11 bay-fades=4'
PERF_FADE_STATE_LINE_WORDS+=' bay-fading-changes=5 bay-most-fade-frames=10 frozen-fades=6'
# shellcheck disable=SC2016  # Expanded by the child bash.
fade_state_output="$(bash -c 'source "$1" || exit 99; PERF_WINDOW_MAJOR_COLLECTIONS=5
  record_perf_state visible-busy "$2"; printf "record=[%s] records=%s\n" "${PERF_ENABLED_STATE_RECORDS[0]}" \
  "${#PERF_ENABLED_STATE_RECORDS[@]}"' fade-state "$NESTED_SCRIPT" "$PERF_FADE_STATE_ANSWER" 2>&1)"
fade_state_summary="line=$(grep -c -F "$PERF_FADE_STATE_LINE_WORDS" \
  <<<"$fade_state_output") $(grep -F 'record=[' <<<"$fade_state_output")"
check "nested: perf's state line names the mark's face at the window's end, and the fades, fading changes and most fade frames of the mark, the plates and the bay, and the frozen fades; its record carries those ten counts after the card's redirect, in that order, as one record" \
  "$fade_state_summary" "line=1 record=[5 46 30 60 ALWAYS 1 1 12 2 3 11 4 5 10 6] records=1"

# What a probe answer must show before perf takes the request for done: a JSON
# object, no refusal, and the mode the request ran in (.attached after an
# attach, .mode after a read) the one expected. An answer lost on the way (empty,
# null) must fail at the attach, not nine minutes later at the verdict. Each case
# prints the check's status; only the four real answers succeed. This row runs
# the real jq (the stub is only for runs of the script): without jq it fails.
# perf_probe_answer_status <request> <expected mode> <answer> prints the check's status.
perf_probe_answer_status() {
  nested_call is_successful_perf_probe_answer "$1" "$2" "$3" 2>/dev/null
  printf '%s' "$?"
}
PERF_ENABLED_READ_ANSWER='{"mode":"enabled","frames":2,"samples":3,"topbarPaints":3,"cardRedirect":"ALWAYS"}'
perf_answer_summary="attached-enabled=$(perf_probe_answer_status attach-enabled enabled \
  '{"attached":"enabled","reattached":true}')"
perf_answer_summary+=" attached-disabled=$(perf_probe_answer_status attach-disabled disabled \
  '{"attached":"disabled","counts":"frames only: with the extension disabled there is no client"}')"
perf_answer_summary+=" read-enabled=$(perf_probe_answer_status read enabled "$PERF_ENABLED_READ_ANSWER")"
perf_answer_summary+=" read-disabled=$(perf_probe_answer_status read disabled '{"mode":"disabled","frames":1}')"
perf_answer_summary+=" empty=$(perf_probe_answer_status attach-enabled enabled '')"
perf_answer_summary+=" null=$(perf_probe_answer_status attach-enabled enabled 'null')"
perf_answer_summary+=" empty-object=$(perf_probe_answer_status attach-enabled enabled '{}')"
perf_answer_summary+=" other-mode=$(perf_probe_answer_status attach-enabled enabled '{"attached":"disabled"}')"
perf_answer_summary+=" read-with-attach-sign=$(perf_probe_answer_status read enabled '{"attached":"enabled"}')"
perf_answer_summary+=" read-other-mode=$(perf_probe_answer_status read disabled "$PERF_ENABLED_READ_ANSWER")"
perf_answer_summary+=" refused=$(perf_probe_answer_status attach-enabled enabled \
  '{"refused":"missing the card","missing":["card"]}')"
perf_answer_summary+=" not-an-object=$(perf_probe_answer_status attach-enabled enabled '"enabled"')"
perf_empty_answer_output="$(nested_call is_successful_perf_probe_answer attach-enabled enabled '' 2>&1)"
perf_answer_summary+=" says-why=$(grep -c -F 'shows no sign that it ran' <<<"$perf_empty_answer_output")"
check "nested: perf takes a probe answer for done only when it shows the mode it ran in; an empty, null, refused or other answer fails at once (needs jq)" \
  "$perf_answer_summary" \
  "attached-enabled=0 attached-disabled=0 read-enabled=0 read-disabled=0 empty=1 null=1 empty-object=1 other-mode=1 read-with-attach-sign=1 read-other-mode=1 refused=1 not-an-object=1 says-why=1"

# perf takes an enabled state's counts only when the probe's two facts, read at
# the end of its window, show the state set up as it is named: the card covered
# (not visible) in the three covered states and visible in visible-busy; the top
# bar's indicator unmapped in topbar-hidden-covered and mapped in the other three.
# A window that did not maximize or minimize, or a top bar not hidden or not shown
# again, would otherwise report its counts under the wrong name. A mismatch is
# exit 2, naming the state and what was expected, with no line of readings: never
# a pass and never a breach. So is a fact that is not true or false (null, or the
# string "false"). Each case prints exit/its needle's count/the state's readings
# lines, from record_perf_state on a read answer with in-budget counts. This row
# runs the real jq: without it, it fails.
PERF_SETUP_ANSWER_COUNTS='"mode":"enabled","frames":34,"samples":30,"topbarPaints":30,"cardRedirect":"ALWAYS",'
PERF_SETUP_ANSWER_COUNTS+='"markFace":"none","markFades":0,"markFadingChanges":0,"markMostFadeFrames":0,'
PERF_SETUP_ANSWER_COUNTS+='"plateFades":0,"plateFadingChanges":0,"plateMostFadeFrames":0,"bayFades":0,'
PERF_SETUP_ANSWER_COUNTS+='"bayFadingChanges":0,"bayMostFadeFrames":0,"frozenFades":0'
# perf_setup_verdict <state> <isCardVisible, as JSON> <isIndicatorMapped, as JSON> <needle> prints the case.
perf_setup_verdict() {
  local setup_state="$1" setup_needle="$4" setup_answer setup_output setup_exit
  setup_answer="{$PERF_SETUP_ANSWER_COUNTS,\"isCardVisible\":$2,\"isIndicatorMapped\":$3}"
  setup_output="$(nested_call record_perf_state "$setup_state" "$setup_answer" 2>&1)"
  setup_exit=$?
  printf '%s/%s/%s' "$setup_exit" "$(grep -c -F "$setup_needle" <<<"$setup_output")" \
    "$(grep -c -F "$setup_state: cpu=" <<<"$setup_output")"
}
# perf_setup_mismatch_needle <state> <what was expected, and found> prints the line a mismatch must print.
perf_setup_mismatch_needle() { printf 'perf: could not measure %s: it was not set up as named: %s' "$1" "$2"; }
PERF_SETUP_PROBLEM_NEEDLE='perf: could not measure'
PERF_SETUP_CARD_COVERED_MISMATCH='expected the card covered (not visible), and it counts as visible'
PERF_SETUP_CARD_VISIBLE_MISMATCH='expected the card visible, and it counts as covered'
PERF_SETUP_INDICATOR_UNMAPPED_MISMATCH='expected the top bar indicator unmapped (hidden), and it is mapped'
PERF_SETUP_INDICATOR_MAPPED_MISMATCH='expected the top bar indicator mapped (shown), and it is unmapped'
PERF_SETUP_NOT_A_FACT_NEEDLE="perf: could not measure covered-busy: the probe's facts are not true or false"
perf_setup_summary="set-up:"
perf_setup_summary+=" $(perf_setup_verdict covered-idle false true "$PERF_SETUP_PROBLEM_NEEDLE")"
perf_setup_summary+=" $(perf_setup_verdict covered-busy false true "$PERF_SETUP_PROBLEM_NEEDLE")"
perf_setup_summary+=" $(perf_setup_verdict topbar-hidden-covered false false "$PERF_SETUP_PROBLEM_NEEDLE")"
perf_setup_summary+=" $(perf_setup_verdict visible-busy true true "$PERF_SETUP_PROBLEM_NEEDLE")"
perf_setup_summary+=" card-visible-while-covered:"
perf_setup_summary+=" $(perf_setup_verdict covered-idle true true \
  "$(perf_setup_mismatch_needle covered-idle "$PERF_SETUP_CARD_COVERED_MISMATCH")")"
perf_setup_summary+=" $(perf_setup_verdict covered-busy true true \
  "$(perf_setup_mismatch_needle covered-busy "$PERF_SETUP_CARD_COVERED_MISMATCH")")"
perf_setup_summary+=" $(perf_setup_verdict topbar-hidden-covered true false \
  "$(perf_setup_mismatch_needle topbar-hidden-covered "$PERF_SETUP_CARD_COVERED_MISMATCH")")"
perf_setup_summary+=" card-covered-in-visible-busy:"
perf_setup_summary+=" $(perf_setup_verdict visible-busy false true \
  "$(perf_setup_mismatch_needle visible-busy "$PERF_SETUP_CARD_VISIBLE_MISMATCH")")"
perf_setup_summary+=" indicator-mapped-while-hidden:"
perf_setup_summary+=" $(perf_setup_verdict topbar-hidden-covered false true \
  "$(perf_setup_mismatch_needle topbar-hidden-covered "$PERF_SETUP_INDICATOR_UNMAPPED_MISMATCH")")"
perf_setup_summary+=" indicator-unmapped-while-shown:"
perf_setup_summary+=" $(perf_setup_verdict covered-idle false false \
  "$(perf_setup_mismatch_needle covered-idle "$PERF_SETUP_INDICATOR_MAPPED_MISMATCH")")"
perf_setup_summary+=" $(perf_setup_verdict covered-busy false false \
  "$(perf_setup_mismatch_needle covered-busy "$PERF_SETUP_INDICATOR_MAPPED_MISMATCH")")"
perf_setup_summary+=" $(perf_setup_verdict visible-busy true false \
  "$(perf_setup_mismatch_needle visible-busy "$PERF_SETUP_INDICATOR_MAPPED_MISMATCH")")"
perf_setup_summary+=" not-a-fact:"
perf_setup_summary+=" $(perf_setup_verdict covered-busy null true "$PERF_SETUP_NOT_A_FACT_NEEDLE")"
perf_setup_summary+=" $(perf_setup_verdict covered-busy '"false"' true "$PERF_SETUP_NOT_A_FACT_NEEDLE")"
expected_perf_setup_summary="set-up: 0/0/1 0/0/1 0/0/1 0/0/1 card-visible-while-covered: 2/1/0 2/1/0 2/1/0"
expected_perf_setup_summary+=" card-covered-in-visible-busy: 2/1/0 indicator-mapped-while-hidden: 2/1/0"
expected_perf_setup_summary+=" indicator-unmapped-while-shown: 2/1/0 2/1/0 2/1/0 not-a-fact: 2/1/0 2/1/0"
check "nested: perf takes an enabled state's counts only when the probe shows it set up as named (the card covered in the covered states and visible in visible-busy, the indicator unmapped only in topbar-hidden-covered); a mismatch, or a fact that is not true or false, is exit 2 naming the state and what was expected (needs jq)" \
  "$perf_setup_summary" "$expected_perf_setup_summary"

# Every nested run draws the cockpit's layer, so after each enabled state's read
# perf asks the probe's read-cockpit for the cockpit's facts at the end of the
# window: the card ids that can be seen, the ids the layer draws (null with no
# layer), each part's offscreen redirect, and the fallback timeouts armed. Its
# answer is taken for done like a read's: the enabled mode, and no refusal.
# This row runs the real jq.
PERF_COCKPIT_DESIGNED_REDIRECTS_JSON='{"layer":"NONE","system":"ALWAYS","apps":"ALWAYS","connections":"ALWAYS",'
PERF_COCKPIT_DESIGNED_REDIRECTS_JSON+='"sessions":"ALWAYS","plate-0":"ALWAYS","plate-1":"ALWAYS"}'
PERF_DRAWN_CARD_IDS_JSON='["apps","connections","sessions","system"]'
PERF_READ_COCKPIT_ANSWER="{\"mode\":\"enabled\",\"visibleCardIds\":[],\"layerCardIds\":$PERF_DRAWN_CARD_IDS_JSON,"
PERF_READ_COCKPIT_ANSWER+="\"cockpitRedirects\":$PERF_COCKPIT_DESIGNED_REDIRECTS_JSON,\"armedCockpitTimers\":[]}"
perf_cockpit_answer_summary="read-cockpit=$(perf_probe_answer_status read-cockpit enabled "$PERF_READ_COCKPIT_ANSWER")"
perf_cockpit_answer_summary+=" attach-sign=$(perf_probe_answer_status read-cockpit enabled '{"attached":"enabled"}')"
perf_cockpit_answer_summary+=" disabled-mode=$(perf_probe_answer_status read-cockpit enabled '{"mode":"disabled","frames":1}')"
perf_cockpit_answer_summary+=" refused=$(perf_probe_answer_status read-cockpit enabled \
  '{"refused":"cannot read the cockpit facts","missing":["layerPacing"]}')"
check "nested: perf takes a read-cockpit answer for done only when it shows the enabled mode; an attach's sign, another mode or a refusal fails at once (needs jq)" \
  "$perf_cockpit_answer_summary" "read-cockpit=0 attach-sign=1 disabled-mode=1 refused=1"

# Every nested run serves the fixture, so an enabled state is set up as named
# only when the layer draws the fixture's cards (no layer is no cockpit drawn,
# and a part of them is not the cockpit either), no tile of it can be seen in
# the covered states, and every one in visible-busy. A mismatch, or facts that
# are not of their types, is exit 2 naming the state and what was expected,
# with no cockpit line: never a pass and never a breach. Each case prints
# exit/its needle's count/the state's cockpit lines, from
# record_perf_cockpit_state. The
# fixture's cards perf expects are the checkout fixture's own: its layout's ids
# that this release draws, as check cockpit's composition step reads them. This
# row runs the real jq.
# perf_cockpit_setup_verdict <state> <visibleCardIds JSON> <layerCardIds JSON> <needle> prints the case.
perf_cockpit_setup_verdict() {
  local setup_redirects_json="$PERF_COCKPIT_DESIGNED_REDIRECTS_JSON" setup_answer setup_output setup_exit
  [[ "$3" == null ]] && setup_redirects_json=null
  setup_answer="{\"mode\":\"enabled\",\"visibleCardIds\":$2,\"layerCardIds\":$3,"
  setup_answer+="\"cockpitRedirects\":$setup_redirects_json,\"armedCockpitTimers\":[]}"
  setup_output="$(nested_call record_perf_cockpit_state "$1" "$setup_answer" 2>&1)"
  setup_exit=$?
  printf '%s/%s/%s' "$setup_exit" "$(grep -c -F "$4" <<<"$setup_output")" \
    "$(grep -c -F "$1: cockpit " <<<"$setup_output")"
}
PERF_COCKPIT_SETUP_NOT_SET_UP='it was not set up as named:'
PERF_COCKPIT_SEEN_WHILE_COVERED="perf: could not measure covered-busy: it was not set up as named: expected no tile"
PERF_COCKPIT_SEEN_WHILE_COVERED+=" of the cockpit visible, and sessions can be seen"
PERF_COCKPIT_PARTLY_COVERED="perf: could not measure visible-busy: it was not set up as named: expected every tile of"
PERF_COCKPIT_PARTLY_COVERED+=" the cockpit visible (apps,connections,sessions,system), and only apps,system can be seen"
PERF_COCKPIT_NONE_SEEN="perf: could not measure visible-busy: it was not set up as named: expected every tile of"
PERF_COCKPIT_NONE_SEEN+=" the cockpit visible (apps,connections,sessions,system), and none can be seen"
PERF_COCKPIT_NO_LAYER_DRAWN="perf: could not measure covered-idle: it was not set up as named: expected the layer to"
PERF_COCKPIT_NO_LAYER_DRAWN+=" draw the fixture's cards (apps,connections,sessions,system), and there is no layer:"
PERF_COCKPIT_NO_LAYER_DRAWN+=" the cockpit is not drawn"
PERF_COCKPIT_PART_DRAWN="perf: could not measure covered-busy: it was not set up as named: expected the layer to draw"
PERF_COCKPIT_PART_DRAWN+=" the fixture's cards (apps,connections,sessions,system), and it draws apps,system"
PERF_COCKPIT_NOT_OF_TYPES="perf: could not measure covered-busy: the probe's cockpit facts are not of their types"
perf_cockpit_setup_summary="set-up:"
perf_cockpit_setup_summary+=" $(perf_cockpit_setup_verdict covered-idle '[]' "$PERF_DRAWN_CARD_IDS_JSON" \
  "$PERF_COCKPIT_SETUP_NOT_SET_UP")"
perf_cockpit_setup_summary+=" $(perf_cockpit_setup_verdict covered-busy '[]' "$PERF_DRAWN_CARD_IDS_JSON" \
  "$PERF_COCKPIT_SETUP_NOT_SET_UP")"
perf_cockpit_setup_summary+=" $(perf_cockpit_setup_verdict topbar-hidden-covered '[]' "$PERF_DRAWN_CARD_IDS_JSON" \
  "$PERF_COCKPIT_SETUP_NOT_SET_UP")"
perf_cockpit_setup_summary+=" $(perf_cockpit_setup_verdict visible-busy "$PERF_DRAWN_CARD_IDS_JSON" \
  "$PERF_DRAWN_CARD_IDS_JSON" "$PERF_COCKPIT_SETUP_NOT_SET_UP")"
perf_cockpit_setup_summary+=" tile-seen-while-covered: $(perf_cockpit_setup_verdict covered-busy '["sessions"]' \
  "$PERF_DRAWN_CARD_IDS_JSON" "$PERF_COCKPIT_SEEN_WHILE_COVERED")"
perf_cockpit_setup_summary+=" partly-covered: $(perf_cockpit_setup_verdict visible-busy '["apps","system"]' \
  "$PERF_DRAWN_CARD_IDS_JSON" "$PERF_COCKPIT_PARTLY_COVERED")"
# Every tile drawn and none of them seen: perf's uncover did not land.
perf_cockpit_setup_summary+=" none-seen: $(perf_cockpit_setup_verdict visible-busy '[]' "$PERF_DRAWN_CARD_IDS_JSON" \
  "$PERF_COCKPIT_NONE_SEEN")"
perf_cockpit_setup_summary+=" no-layer: $(perf_cockpit_setup_verdict covered-idle '[]' null \
  "$PERF_COCKPIT_NO_LAYER_DRAWN")"
perf_cockpit_setup_summary+=" $(perf_cockpit_setup_verdict visible-busy '["system"]' null "$PERF_COCKPIT_SETUP_NOT_SET_UP")"
perf_cockpit_setup_summary+=" part-drawn: $(perf_cockpit_setup_verdict covered-busy '[]' '["apps","system"]' \
  "$PERF_COCKPIT_PART_DRAWN")"
perf_cockpit_setup_summary+=" $(perf_cockpit_setup_verdict visible-busy '["apps","system"]' '["apps","system"]' \
  "$PERF_COCKPIT_SETUP_NOT_SET_UP")"
perf_cockpit_setup_summary+=" not-of-types: $(perf_cockpit_setup_verdict covered-busy '"none"' \
  "$PERF_DRAWN_CARD_IDS_JSON" "$PERF_COCKPIT_NOT_OF_TYPES")"
perf_cockpit_setup_summary+=" $(perf_cockpit_setup_verdict covered-busy '[]' '"apps"' "$PERF_COCKPIT_NOT_OF_TYPES")"
# Numbers, which jq's join would write out as words: only the type check refuses them.
perf_cockpit_setup_summary+=" $(perf_cockpit_setup_verdict covered-busy '[1]' "$PERF_DRAWN_CARD_IDS_JSON" \
  "$PERF_COCKPIT_NOT_OF_TYPES")"
# perf_fixture_drawn_cards_word prints "same" when perf's expected cards are what the checkout's fixture lays out of the
# cards this release draws (check cockpit's COMPOSITION_OPTIONS_JQ over it), else both.
perf_fixture_drawn_cards_word() {
  # shellcheck disable=SC2016  # Expanded by the child bash.
  bash -c '
    source "$1" || exit 99
    fixture_word="$(jq -r --argjson known "$COCKPIT_KNOWN_CARD_IDS_JSON" "$COMPOSITION_OPTIONS_JQ | .expectedCardIds | join(\",\")" \
      "$COCKPIT_FIXTURE_TEMPLATE")" || exit 99
    if [[ "$fixture_word" == "$PERF_FIXTURE_DRAWN_CARD_IDS_WORD" ]]; then printf same
    else printf "%s, not %s" "$PERF_FIXTURE_DRAWN_CARD_IDS_WORD" "$fixture_word"; fi
  ' fixture-drawn-cards "$NESTED_SCRIPT"
}
perf_cockpit_setup_summary+=" fixture-cards=$(perf_fixture_drawn_cards_word)"
check "nested: perf takes an enabled state's cockpit as set up only when the layer draws the fixture's cards (no layer, or a part of them, is not the cockpit drawn), no tile of it can be seen in the covered states and every one in visible-busy (none seen there is an uncover that did not land); a mismatch, or facts not of their types, is exit 2 naming the state and what was expected (needs jq)" \
  "$perf_cockpit_setup_summary" \
  "set-up: 0/0/1 0/0/1 0/0/1 0/0/1 tile-seen-while-covered: 2/1/0 partly-covered: 2/1/0 none-seen: 2/1/0 no-layer: 2/1/0 2/1/0 part-drawn: 2/1/0 2/1/0 not-of-types: 2/1/0 2/1/0 2/1/0 fixture-cards=same"
# What a perf pass expects the layer to draw comes from the run's fixture as it is when the pass starts
# (load_perf_fixture_cards): a run started with no --checks (its fixture written by start from the checkout's) expects
# what it always did; one started with --checks the checks tile too; and the same run's fixture, edited to drop the
# tile between two passes, has the second pass expect it no more. Each pass is a bash of its own, as each perf is.
PERF_LIST_RUN="$WIRING_TMP/perf-list-run"
if ! mkdir -p "$PERF_LIST_RUN/state" || ! : >"$PERF_LIST_RUN/state/run.values"; then
  fatal "cannot lay out $PERF_LIST_RUN"
fi
nested_call write_run_cockpit_fixture "$PERF_LIST_RUN" 3600 1800000000000000 || fatal "cannot write $PERF_LIST_RUN's fixture"
# perf_pass_lists <state for check_perf_cockpit_setup's drawn word> prints the pass's word, tiles, plates and parts,
# then whether a visible-busy state drawing and showing that word is taken as set up; or how the load failed.
perf_pass_lists() {
  # shellcheck disable=SC2016  # Expanded by the child bash.
  bash -c '
    source "$1" || exit 99
    load_perf_fixture_cards "$2" || { printf "load-failed"; exit 0; }
    printf "word=%s tiles=[%s] plates=[%s] parts=[%s]" "$PERF_FIXTURE_DRAWN_CARD_IDS_WORD" "${PERF_TILE_CARD_IDS[*]}" \
      "${PERF_FIXTURE_PLATE_PART_NAMES[*]}" "${PERF_REDIRECT_PART_NAMES[*]}"
    check_perf_cockpit_setup visible-busy "$3" "$3" >/dev/null && printf " %s:set-up" "$3" || printf " %s:not" "$3"
  ' perf-lists "$NESTED_SCRIPT" "$PERF_LIST_RUN" "$1"
}
# The lists a sourced script holds before any pass sets them: the run without --checks's, as a row below holds.
# shellcheck disable=SC2016  # Expanded by the child bash.
perf_source_lists="$(bash -c 'source "$1" || exit 99
  printf "word=%s tiles=[%s] plates=[%s] parts=[%s]" "$PERF_FIXTURE_DRAWN_CARD_IDS_WORD" "${PERF_TILE_CARD_IDS[*]}" \
    "${PERF_FIXTURE_PLATE_PART_NAMES[*]}" "${PERF_REDIRECT_PART_NAMES[*]}"' source-lists "$NESTED_SCRIPT")"
WITHOUT_CHECKS_WORD='apps,connections,sessions,system'
WITH_CHECKS_WORD='apps,checks,connections,sessions,system'
no_checks_lists="$(perf_pass_lists "$WITHOUT_CHECKS_WORD")"
perf_lists_summary="no-checks: $no_checks_lists"
perf_lists_summary+=" as-sourced=$([[ "$no_checks_lists" == "$perf_source_lists "* ]] && printf same || printf "[%s]" "$perf_source_lists")"
printf 'checks=fixture\n' >>"$PERF_LIST_RUN/state/run.values"
nested_call add_checks_card_to_run_cockpit_fixture "$PERF_LIST_RUN" || fatal "cannot lay the checks tile out in $PERF_LIST_RUN"
perf_lists_summary+=" checks: $(perf_pass_lists "$WITH_CHECKS_WORD")"
perf_lists_summary+=" checks-old-word: $(perf_pass_lists "$WITHOUT_CHECKS_WORD")"
if ! jq '(.state.layout.groups[] | select(.id == "agents") | .cards) -= ["checks"]' \
  "$PERF_LIST_RUN/state/cockpit-fixture.json" >"$PERF_LIST_RUN/state/dropped.json" ||
  ! mv "$PERF_LIST_RUN/state/dropped.json" "$PERF_LIST_RUN/state/cockpit-fixture.json"; then
  fatal "cannot drop the checks tile from $PERF_LIST_RUN's fixture"
fi
perf_lists_summary+=" dropped: $(perf_pass_lists "$WITH_CHECKS_WORD")"
jq '.state.layout = null' "$PERF_LIST_RUN/state/cockpit-fixture.start.json" >"$PERF_LIST_RUN/state/cockpit-fixture.json" \
  || fatal "cannot write a fixture with no layout in $PERF_LIST_RUN"
perf_lists_summary+=" no-layout: $(perf_pass_lists "$WITHOUT_CHECKS_WORD")"
# perf loads them in a run with a cockpit, after its refusals and before it acts on the run (read from its definition,
# whole lines), and says in its header what it judges by.
perf_definition="$(nested_call declare -f perf_subcommand)"
# shellcheck disable=SC2016  # Needles: the script's own lines, read as text.
perf_load_line="$(grep -n -F '        load_perf_fixture_cards "$run_dir" || die' <<<"$perf_definition" | cut -d: -f1)"
perf_traps_line="$(grep -n -x -F '    install_perf_exit_traps;' <<<"$perf_definition" | cut -d: -f1)"
perf_lists_summary+=" loaded-before-acting=$([[ -n "$perf_load_line" && -n "$perf_traps_line" ]] && (( perf_load_line < perf_traps_line )) && printf yes || printf no)"
# shellcheck disable=SC2016  # A needle: the script's own line, read as text.
perf_lists_summary+=" only-with-a-cockpit=$(grep -c -x -F '    if [[ "$PERF_IS_CARD_ALONE" != true ]]; then' <<<"$perf_definition")"
perf_lists_summary+=" header=[$(PERF_FIXTURE_DRAWN_CARD_IDS_WORD="$WITH_CHECKS_WORD" bash -c 'source "$1" || exit 99
  PERF_FIXTURE_DRAWN_CARD_IDS_WORD="$2"; perf_fixture_cards_clause' header "$NESTED_SCRIPT" "$WITH_CHECKS_WORD")]"
check "nested: each perf pass takes the cards to judge from the run's fixture as the pass starts: without --checks as before, with it the checks tile among the tiles (its old word then not set up), and after the tile is dropped from the fixture the second pass judges without it; a fixture with no layout is no list; perf loads them before acting, in a run with a cockpit, and names them in its header (needs jq)" \
  "$perf_lists_summary" \
  "no-checks: word=apps,connections,sessions,system tiles=[system apps connections sessions] plates=[plate-0 plate-1] parts=[layer system apps connections sessions plate-0 plate-1] apps,connections,sessions,system:set-up as-sourced=same checks: word=apps,checks,connections,sessions,system tiles=[system apps connections sessions checks] plates=[plate-0 plate-1] parts=[layer system apps connections sessions checks plate-0 plate-1] apps,checks,connections,sessions,system:set-up checks-old-word: word=apps,checks,connections,sessions,system tiles=[system apps connections sessions checks] plates=[plate-0 plate-1] parts=[layer system apps connections sessions checks plate-0 plate-1] apps,connections,sessions,system:not dropped: word=apps,connections,sessions,system tiles=[system apps connections sessions] plates=[plate-0 plate-1] parts=[layer system apps connections sessions plate-0 plate-1] apps,checks,connections,sessions,system:not no-layout: load-failed loaded-before-acting=yes only-with-a-cockpit=1 header=[; the cockpit is judged by the cards the run's fixture lays out as this pass starts: apps,checks,connections,sessions,system]"
rm -rf "$PERF_LIST_RUN"

# A perf pass that expects the checks tile and finds a state not set up says why when the run's checks fixture names
# no gate (checks no-gate), which the extension draws without the tile the fixture names; it adds nothing for a state
# whose gate is installed, the unreadable state, a run without --checks fixture (no fixture path), or a state that is
# set up. Each case prints exit/the note's count/the state's cockpit lines. The states are the states file's own, as
# start or `checks <state>` stamps them; this row runs the real jq.
PERF_NO_GATE_NOTE="perf: the run's checks fixture names no gate (checks no-gate), so the cockpit is laid out without"
PERF_NO_GATE_NOTE+=" the checks tile its fixture names: serve a state whose gate is installed, or drop the tile from"
PERF_NO_GATE_NOTE+=" state/cockpit-fixture.json to judge without it"
PERF_NO_GATE_DIR="$WIRING_TMP/perf-no-gate"
mkdir -p "$PERF_NO_GATE_DIR" || fatal "cannot lay out $PERF_NO_GATE_DIR"
for checks_state_name in no-gate running unreadable; do
  nested_call stamped_checks_state "$checks_state_name" 1800000000000000 >"$PERF_NO_GATE_DIR/$checks_state_name.json" \
    || fatal "cannot stamp the checks state $checks_state_name"
done
PERF_WITH_CHECKS_DRAWN_JSON='["apps","checks","connections","sessions","system"]'
# perf_no_gate_verdict <checks fixture path, or empty> <layerCardIds JSON, also the ids seen> prints the case, for
# visible-busy in a pass that expects the checks tile.
perf_no_gate_verdict() {
  local no_gate_answer no_gate_output no_gate_exit
  no_gate_answer="{\"mode\":\"enabled\",\"visibleCardIds\":$2,\"layerCardIds\":$2,"
  no_gate_answer+="\"cockpitRedirects\":$PERF_COCKPIT_DESIGNED_REDIRECTS_JSON,\"armedCockpitTimers\":[]}"
  # shellcheck disable=SC2016  # Expanded by the child bash.
  no_gate_output="$(bash -c 'source "$1" || exit 99
    PERF_FIXTURE_DRAWN_CARD_IDS_WORD="$2"
    PERF_CHECKS_FIXTURE_PATH="$3"
    record_perf_cockpit_state visible-busy "$4"' no-gate "$NESTED_SCRIPT" "$WITH_CHECKS_WORD" "$1" "$no_gate_answer" 2>&1)"
  no_gate_exit=$?
  printf '%s/%s/%s' "$no_gate_exit" "$(grep -c -x -F "$PERF_NO_GATE_NOTE" <<<"$no_gate_output")" \
    "$(grep -c -F "visible-busy: cockpit " <<<"$no_gate_output")"
}
perf_no_gate_summary="no-gate: $(perf_no_gate_verdict "$PERF_NO_GATE_DIR/no-gate.json" "$PERF_DRAWN_CARD_IDS_JSON")"
perf_no_gate_summary+=" gate-installed: $(perf_no_gate_verdict "$PERF_NO_GATE_DIR/running.json" "$PERF_DRAWN_CARD_IDS_JSON")"
perf_no_gate_summary+=" unreadable: $(perf_no_gate_verdict "$PERF_NO_GATE_DIR/unreadable.json" "$PERF_DRAWN_CARD_IDS_JSON")"
perf_no_gate_summary+=" no-checks-fixture: $(perf_no_gate_verdict "" "$PERF_DRAWN_CARD_IDS_JSON")"
perf_no_gate_summary+=" set-up: $(perf_no_gate_verdict "$PERF_NO_GATE_DIR/no-gate.json" "$PERF_WITH_CHECKS_DRAWN_JSON")"
# perf sets the path only in a run with a cockpit whose checks are served from its checks fixture (its own lines).
# shellcheck disable=SC2016  # A needle: the script's own line, read as text.
perf_no_gate_summary+=" set-in-perf=$(grep -A1 -x -F '        if is_checks_fixture_run "$run_dir"; then' <<<"$perf_definition" \
  | grep -c -x -F '            PERF_CHECKS_FIXTURE_PATH="$run_dir/$CHECKS_FIXTURE_RELATIVE_PATH";')"
rm -rf "$PERF_NO_GATE_DIR"
check "nested: perf's refusal of a state not set up adds that the run's checks fixture names no gate, so the cockpit is laid out without the checks tile, only when it does: not for a state whose gate is installed, the unreadable state, a run without a checks fixture, or a state set up (needs jq)" \
  "$perf_no_gate_summary" \
  "no-gate: 2/1/0 gate-installed: 2/0/0 unreadable: 2/0/0 no-checks-fixture: 2/0/0 set-up: 0/0/1 set-in-perf=1"

# The harness's known card ids are the extension's own (lib/constants.js COCKPIT_DRAWN_CARD_IDS), in its order: a card
# the extension starts to draw that the harness does not know would be left out of every list perf and check judge.
EXTENSION_CONSTANTS_FILE="$REPO_ROOT/gnome-shell/extensions/resource-pulse@zvibaratz.github.io/lib/constants.js"
extension_drawn_ids_json="$(sed -n "s/^export const COCKPIT_DRAWN_CARD_IDS = \(\[.*\]\);$/\1/p" "$EXTENSION_CONSTANTS_FILE" \
  | tr "'" '"' | jq -c . 2>&1)"
harness_known_ids_json="$(nested_constant_text COCKPIT_KNOWN_CARD_IDS_JSON | jq -c . 2>&1)"
check "nested: the harness's known card ids (COCKPIT_KNOWN_CARD_IDS_JSON) are the extension's COCKPIT_DRAWN_CARD_IDS, in its order, the checks card among them (needs jq)" \
  "harness=$harness_known_ids_json same=$([[ -n "$extension_drawn_ids_json" && "$extension_drawn_ids_json" == "$harness_known_ids_json" ]] && printf yes || printf 'no: %s' "$extension_drawn_ids_json")" \
  'harness=["system","apps","connections","sessions","checks"] same=yes'

# perf on a card-alone run (--no-cockpit): an enabled state is set up as named only with no layer, and a layer is exit
# 2 naming the state and what it draws. Its end judges the counts and the one cockpit budget the card has with no
# layer, the fallback timers (the cover check's fallback is the card's own): the cockpit line says the layer's budgets
# were not judged, and perf's status is the worse of the count verdict's and the fallback verdict's. A cockpit run with
# no cockpit record could not judge the cockpit (exit 2).
# card_alone_setup_of <state> <drawn word>: check_perf_card_alone_setup's exit/whether it named the state and what its
# layer draws.
card_alone_setup_of() {
  local setup_output
  setup_output="$(nested_call check_perf_card_alone_setup "$1" "$2" 2>&1)"
  printf '%s/%s' "$?" "$(grep -c -F "perf: could not measure $1: it was not set up as named: expected no layer, since the run started no cockpit service (--no-cockpit), and it draws '$2'" <<<"$setup_output")"
}
PERF_LAYER_NOT_JUDGED_LINE="perf: cockpit: the layer's budgets not judged: the run started no cockpit service"
PERF_LAYER_NOT_JUDGED_LINE+=" (--no-cockpit), so no state drew a layer"
# perf_judge_of <card alone: true|false> <fallback words, space-separated> <enabled records...>: judge_perf_run on the
# edge disabled counts, those records, those fallbacks and no cockpit record; prints exit/count PASS/layer not judged/
# fallbacks PASS/fallbacks FAIL/could not judge the cockpit or the fallbacks.
perf_judge_of() {
  local judge_output judge_exit
  # shellcheck disable=SC2016  # Expanded by the child bash.
  judge_output="$(bash -c 'source "$1" || exit 99; PERF_IS_CARD_ALONE="$2"; read -r -a PERF_CARD_ALONE_FALLBACK_RECORDS <<<"$3"
    PERF_DISABLED_MAJOR_COLLECTIONS="$4"; PERF_DISABLED_FRAMES="$5"; shift 5; PERF_ENABLED_STATE_RECORDS=("$@")
    PERF_COCKPIT_STATE_RECORDS=(); judge_perf_run' \
    perf-judge "$NESTED_SCRIPT" "$1" "$2" "$PERF_VERDICT_DISABLED_MAJORS" "$PERF_VERDICT_DISABLED_FRAMES" "${@:3}" 2>&1)"
  judge_exit=$?
  printf '%s/%s/%s/%s/%s/%s' "$judge_exit" "$(grep -c -F 'perf: PASS: every count within its budget' <<<"$judge_output")" \
    "$(grep -c -x -F "$PERF_LAYER_NOT_JUDGED_LINE" <<<"$judge_output")" \
    "$(grep -c -x -F 'perf: fallbacks: PASS: no fallback armed while Samples flowed' <<<"$judge_output")" \
    "$(grep -c -x -F 'perf: fallbacks: FAIL: 1 budget broken: fallback-timers: visible-busy found cover-fallback armed while Samples flowed: each is one-shot, armed only with the sampler silent' <<<"$judge_output")" \
    "$(grep -c -E '^perf: could not judge the (cockpit|fallbacks): ' <<<"$judge_output")"
}
PERF_CARD_ALONE_BREACH_RECORDS=("${PERF_VERDICT_EDGE_RECORDS[@]}")
PERF_CARD_ALONE_BREACH_RECORDS[0]="$PERF_VERDICT_EDGE_MAJORS 6 30 0 ALWAYS $PERF_VERDICT_NO_FADES"
PERF_NO_FALLBACKS='none none none none'
card_alone_summary="no-layer=$(card_alone_setup_of covered-idle no-layer)"
card_alone_summary+=" layer=$(card_alone_setup_of visible-busy apps,system)"
card_alone_summary+=" empty=$(card_alone_setup_of covered-busy '')"
card_alone_summary+=" card-alone=$(perf_judge_of true "$PERF_NO_FALLBACKS" "${PERF_VERDICT_EDGE_RECORDS[@]}")"
card_alone_summary+=" card-alone-armed=$(perf_judge_of true 'none none none cover-fallback' "${PERF_VERDICT_EDGE_RECORDS[@]}")"
card_alone_summary+=" card-alone-breach=$(perf_judge_of true "$PERF_NO_FALLBACKS" "${PERF_CARD_ALONE_BREACH_RECORDS[@]}")"
card_alone_summary+=" fallbacks-missing=$(perf_judge_of true 'none' "${PERF_VERDICT_EDGE_RECORDS[@]}")"
# A record that is not one plain word (a ';' in it) could not be judged: exit 2, not a breach.
card_alone_summary+=" fallbacks-malformed=$(perf_judge_of true 'none none none bad;word' "${PERF_VERDICT_EDGE_RECORDS[@]}")"
# Two states armed: one FAIL line naming both, its noun plural.
fallbacks_twice_output="$(nested_call perf_card_alone_fallback_verdict cover-fallback none none cover-fallback 2>&1)"
card_alone_summary+=" fallbacks-twice=$?/$(grep -c -E \
  '^perf: fallbacks: FAIL: 2 budgets broken: fallback-timers: covered-idle found cover-fallback .*; fallback-timers: visible-busy found cover-fallback ' \
  <<<"$fallbacks_twice_output")"
card_alone_summary+=" cockpit-run=$(perf_judge_of false '' "${PERF_VERDICT_EDGE_RECORDS[@]}")"
check "nested: perf takes a card-alone run's enabled state as set up only with no layer (a layer is exit 2 naming the state and what it draws), and judges such a run by its counts and its fallback timers, saying the layer's budgets were not judged" \
  "$card_alone_summary" \
  "no-layer=0/0 layer=2/1 empty=2/1 card-alone=0/1/1/1/0/0 card-alone-armed=1/1/1/0/1/0 card-alone-breach=1/0/1/1/0/0 fallbacks-missing=2/1/1/0/0/1 fallbacks-malformed=2/1/1/0/0/1 fallbacks-twice=1/1 cockpit-run=2/1/0/0/0/1"

# perf's cockpit verdict, a pure function of each enabled state's record
# "<redirects> <armed fallbacks>": the layer draws through no texture of its
# own, each tile (the monitor's, the system card's, among them) and each
# group's caption plate through its own,
# and no fallback timeout is armed while Samples flow (each is one-shot, armed
# only with the sampler silent). Records in perf's order: covered-idle,
# covered-busy, topbar-hidden-covered, visible-busy.
PERF_COCKPIT_TILE_REDIRECTS='system:ALWAYS,apps:ALWAYS,connections:ALWAYS,sessions:ALWAYS'
PERF_COCKPIT_PLATE_REDIRECTS='plate-0:ALWAYS,plate-1:ALWAYS'
PERF_COCKPIT_DESIGNED_REDIRECTS="layer:NONE,$PERF_COCKPIT_TILE_REDIRECTS,$PERF_COCKPIT_PLATE_REDIRECTS"
PERF_COCKPIT_DESIGNED_RECORDS=("$PERF_COCKPIT_DESIGNED_REDIRECTS none" "$PERF_COCKPIT_DESIGNED_REDIRECTS none"
  "$PERF_COCKPIT_DESIGNED_REDIRECTS none" "$PERF_COCKPIT_DESIGNED_REDIRECTS none")
# perf_cockpit_verdict_case <state index> <record> <needle> runs the verdict with one state's record replaced, and
# prints exit/needle count/whether the line names exactly one broken budget.
perf_cockpit_verdict_case() {
  local -a case_records=("${PERF_COCKPIT_DESIGNED_RECORDS[@]}")
  local case_output case_exit
  case_records[$1]="$2"
  case_output="$(nested_call perf_cockpit_verdict "${case_records[@]}" 2>&1)"
  case_exit=$?
  printf '%s/%s/%s' "$case_exit" "$(grep -c -F "$3" <<<"$case_output")" \
    "$(grep -c -F 'perf: cockpit: FAIL: 1 cockpit budget broken: ' <<<"$case_output")"
}
perf_cockpit_pass_output="$(nested_call perf_cockpit_verdict "${PERF_COCKPIT_DESIGNED_RECORDS[@]}" 2>&1)"
perf_cockpit_verdict_summary="designed=$?/$(wc -l <<<"$perf_cockpit_pass_output")/$(grep -c -F 'perf: cockpit: PASS: ' \
  <<<"$perf_cockpit_pass_output")"
perf_cockpit_verdict_summary+=" tile=$(perf_cockpit_verdict_case 1 \
  "layer:NONE,system:ALWAYS,apps:1,connections:ALWAYS,sessions:ALWAYS,$PERF_COCKPIT_PLATE_REDIRECTS none" \
  "cockpit-redirect: covered-busy found apps's offscreen redirect 1, not ALWAYS")"
# The monitor's tile draws through its own texture like any other: the none the v2 card's wrapper kept is a breach.
perf_cockpit_verdict_summary+=" monitor-tile=$(perf_cockpit_verdict_case 3 \
  "layer:NONE,system:NONE,apps:ALWAYS,connections:ALWAYS,sessions:ALWAYS,$PERF_COCKPIT_PLATE_REDIRECTS none" \
  "cockpit-redirect: visible-busy found system's offscreen redirect NONE, not ALWAYS")"
perf_cockpit_verdict_summary+=" plate=$(perf_cockpit_verdict_case 2 \
  "layer:NONE,$PERF_COCKPIT_TILE_REDIRECTS,plate-0:ALWAYS,plate-1:NONE none" \
  "cockpit-redirect: topbar-hidden-covered found plate-1's offscreen redirect NONE, not ALWAYS")"
# A plate the fixture does not lay out is judged too, by the plates' pattern: a layer that drew one more.
perf_cockpit_verdict_summary+=" plate-more=$(perf_cockpit_verdict_case 2 \
  "$PERF_COCKPIT_DESIGNED_REDIRECTS,plate-12:NONE none" \
  "cockpit-redirect: topbar-hidden-covered found plate-12's offscreen redirect NONE, not ALWAYS")"
perf_cockpit_verdict_summary+=" layer=$(perf_cockpit_verdict_case 0 \
  "layer:ALWAYS,$PERF_COCKPIT_TILE_REDIRECTS,$PERF_COCKPIT_PLATE_REDIRECTS none" \
  "cockpit-redirect: covered-idle found layer's offscreen redirect ALWAYS, not NONE")"
perf_cockpit_verdict_summary+=" armed=$(perf_cockpit_verdict_case 3 "$PERF_COCKPIT_DESIGNED_REDIRECTS layer-pacing-fallback" \
  'fallback-timers: visible-busy found layer-pacing-fallback armed while Samples flowed')"
# perf_cockpit_unjudgeable <records...> prints exit/whether it said it could not judge.
perf_cockpit_unjudgeable() {
  local unjudgeable_output
  unjudgeable_output="$(nested_call perf_cockpit_verdict "$@" 2>&1)"
  printf '%s/%s' "$?" "$(grep -c -F 'perf: could not judge the cockpit: ' <<<"$unjudgeable_output")"
}
PERF_COCKPIT_OTHER_RECORDS=("${PERF_COCKPIT_DESIGNED_RECORDS[@]:1}")
perf_cockpit_verdict_summary+=" state-missing=$(perf_cockpit_unjudgeable "${PERF_COCKPIT_DESIGNED_RECORDS[@]:0:3}")"
perf_cockpit_verdict_summary+=" one-word=$(perf_cockpit_unjudgeable "$PERF_COCKPIT_DESIGNED_REDIRECTS" \
  "${PERF_COCKPIT_OTHER_RECORDS[@]}")"
perf_cockpit_verdict_summary+=" unknown-part=$(perf_cockpit_unjudgeable \
  "$PERF_COCKPIT_DESIGNED_REDIRECTS,weather:ALWAYS none" "${PERF_COCKPIT_OTHER_RECORDS[@]}")"
# The layer's own id for a plate holds a colon, and a name that only begins like a plate's is no plate.
perf_cockpit_verdict_summary+=" plate-by-its-layer-id=$(perf_cockpit_unjudgeable \
  "layer:NONE,$PERF_COCKPIT_TILE_REDIRECTS,plate:0:ALWAYS,plate-1:ALWAYS none" "${PERF_COCKPIT_OTHER_RECORDS[@]}")"
perf_cockpit_verdict_summary+=" not-a-plate=$(perf_cockpit_unjudgeable \
  "$PERF_COCKPIT_DESIGNED_REDIRECTS,plate-x:ALWAYS none" "${PERF_COCKPIT_OTHER_RECORDS[@]}")"
perf_cockpit_verdict_summary+=" not-a-pair=$(perf_cockpit_unjudgeable 'layer:NONE,system none' \
  "${PERF_COCKPIT_OTHER_RECORDS[@]}")"
# A cockpit record that reads no layer drawn, or no redirect for one part, judges nothing of it: never a pass.
PERF_COCKPIT_NOTHING_DRAWN_NEEDLE='perf: could not judge the cockpit: covered-idle drew no layer'
PERF_COCKPIT_NO_SESSIONS_NEEDLE='perf: could not judge the cockpit: covered-idle'"'"'s record reads no redirect for sessions'
PERF_COCKPIT_NO_LAYER_NEEDLE='perf: could not judge the cockpit: covered-idle'"'"'s record reads no redirect for layer'
PERF_COCKPIT_NO_PLATE_NEEDLE='perf: could not judge the cockpit: covered-idle'"'"'s record reads no redirect for plate-1'
# perf_cockpit_unjudgeable_naming <needle> <records...> prints exit/whether that reason was given.
perf_cockpit_unjudgeable_naming() {
  local unjudgeable_needle="$1" unjudgeable_output
  shift
  unjudgeable_output="$(nested_call perf_cockpit_verdict "$@" 2>&1)"
  printf '%s/%s' "$?" "$(grep -c -F "$unjudgeable_needle" <<<"$unjudgeable_output")"
}
perf_cockpit_verdict_summary+=" nothing-drawn=$(perf_cockpit_unjudgeable_naming "$PERF_COCKPIT_NOTHING_DRAWN_NEEDLE" \
  'no-layer none' "${PERF_COCKPIT_OTHER_RECORDS[@]}")"
perf_cockpit_verdict_summary+=" armed-with-nothing-drawn=$(perf_cockpit_unjudgeable_naming \
  "$PERF_COCKPIT_NOTHING_DRAWN_NEEDLE" 'no-layer cover-fallback' "${PERF_COCKPIT_OTHER_RECORDS[@]}")"
perf_cockpit_verdict_summary+=" no-sessions=$(perf_cockpit_unjudgeable_naming "$PERF_COCKPIT_NO_SESSIONS_NEEDLE" \
  "layer:NONE,system:ALWAYS,apps:ALWAYS,connections:ALWAYS,$PERF_COCKPIT_PLATE_REDIRECTS none" \
  "${PERF_COCKPIT_OTHER_RECORDS[@]}")"
perf_cockpit_verdict_summary+=" no-layer=$(perf_cockpit_unjudgeable_naming "$PERF_COCKPIT_NO_LAYER_NEEDLE" \
  "$PERF_COCKPIT_TILE_REDIRECTS,$PERF_COCKPIT_PLATE_REDIRECTS none" "${PERF_COCKPIT_OTHER_RECORDS[@]}")"
perf_cockpit_verdict_summary+=" no-plate=$(perf_cockpit_unjudgeable_naming "$PERF_COCKPIT_NO_PLATE_NEEDLE" \
  "layer:NONE,$PERF_COCKPIT_TILE_REDIRECTS,plate-0:ALWAYS none" "${PERF_COCKPIT_OTHER_RECORDS[@]}")"
check "nested: perf's cockpit verdict passes (exit 0, one line) the cockpit's redirects as wanted and no armed fallback, and fails (exit 1) a tile (the monitor's among them) or a caption plate not drawn through its texture, the layer drawn through one, or an armed fallback, naming it; a record it cannot read, one with no layer drawn, with a part it does not know (a plate by the layer's own id among them) or with no redirect for a part (a plate of the fixture's among them), is exit 2" \
  "$perf_cockpit_verdict_summary" \
  "designed=0/1/1 tile=1/1/1 monitor-tile=1/1/1 plate=1/1/1 plate-more=1/1/1 layer=1/1/1 armed=1/1/1 state-missing=2/1 one-word=2/1 unknown-part=2/1 plate-by-its-layer-id=2/1 not-a-plate=2/1 not-a-pair=2/1 nothing-drawn=2/1 armed-with-nothing-drawn=2/1 no-sessions=2/1 no-layer=2/1 no-plate=2/1"

# perf ends with both verdicts, each its own line, and the worse status: a
# broken budget (1) before a count or a record it could not judge (2), and
# either before a pass (0). Run on the readings' globals as perf leaves them.
# perf_run_judgement <count records: "edge" or "breach" or "unjudgeable"> <cockpit records: "designed" or "armed" or
# "unjudgeable"> prints exit/its lines.
perf_run_judgement() {
  # shellcheck disable=SC2016  # Expanded by the child bash.
  bash -c '
    source "$1" || exit 99
    PERF_DISABLED_MAJOR_COLLECTIONS=4
    PERF_DISABLED_FRAMES=2
    no_fades="0 0 0 0 0 0 0 0 0 0"
    case "$2" in
      edge) PERF_ENABLED_STATE_RECORDS=("5 5 30 0 ALWAYS $no_fades" "5 34 30 30 ALWAYS $no_fades"
        "5 34 30 0 ALWAYS $no_fades" "5 34 30 60 ALWAYS $no_fades") ;;
      breach) PERF_ENABLED_STATE_RECORDS=("5 5 30 0 ALWAYS $no_fades" "6 34 30 30 ALWAYS $no_fades"
        "5 34 30 0 ALWAYS $no_fades" "5 34 30 60 ALWAYS $no_fades") ;;
      unjudgeable) PERF_ENABLED_STATE_RECORDS=("5 5 30 0 ALWAYS $no_fades") ;;
    esac
    designed="layer:NONE,system:ALWAYS,apps:ALWAYS,connections:ALWAYS,sessions:ALWAYS,plate-0:ALWAYS,plate-1:ALWAYS"
    case "$3" in
      designed) PERF_COCKPIT_STATE_RECORDS=("$designed none" "$designed none" "$designed none" "$designed none") ;;
      armed) PERF_COCKPIT_STATE_RECORDS=("$designed none" "$designed none" "$designed none" "$designed cover-fallback") ;;
      unjudgeable) PERF_COCKPIT_STATE_RECORDS=("$designed none") ;;
    esac
    judgement_output="$(judge_perf_run)"
    judgement_exit=$?
    printf "%s/%s" "$judgement_exit" "$(grep -c -E "^perf: (PASS|FAIL|could not judge the counts)" <<<"$judgement_output")"
    printf "+%s" "$(grep -c -E "^perf: (cockpit: (PASS|FAIL)|could not judge the cockpit)" <<<"$judgement_output")"
  ' perf-judgement "$NESTED_SCRIPT" "$1" "$2"
}
perf_judgement_summary="both-pass=$(perf_run_judgement edge designed)"
perf_judgement_summary+=" counts-breach=$(perf_run_judgement breach designed)"
perf_judgement_summary+=" cockpit-breach=$(perf_run_judgement edge armed)"
perf_judgement_summary+=" breach-and-unjudgeable=$(perf_run_judgement breach unjudgeable)"
perf_judgement_summary+=" unjudgeable-and-breach=$(perf_run_judgement unjudgeable armed)"
perf_judgement_summary+=" unjudgeable-counts=$(perf_run_judgement unjudgeable designed)"
perf_judgement_summary+=" unjudgeable-cockpit=$(perf_run_judgement edge unjudgeable)"
check "nested: perf prints its count verdict and its cockpit verdict and exits with the worse: a broken budget (1) before a verdict it could not judge (2), either before a pass (0)" \
  "$perf_judgement_summary" \
  "both-pass=0/1+1 counts-breach=1/1+1 cockpit-breach=1/1+1 breach-and-unjudgeable=1/1+1 unjudgeable-and-breach=1/1+1 unjudgeable-counts=2/1+1 unjudgeable-cockpit=2/1+1"

# Each enabled state's cockpit facts are read after its counts, at the end of
# the window, with no eval during it; the disabled state has no cockpit to
# read. One state measured with every step stubbed: the probe's requests in
# order, and how many cockpit records each state left.
# perf_measure_requests <state> <scenario> prints the probe's requests, then the number of cockpit records.
PERF_MEASURE_REQUESTS="$WIRING_TMP/perf-measure-requests"
perf_measure_requests() {
  : >"$PERF_MEASURE_REQUESTS"
  # shellcheck disable=SC2016  # Expanded by the child bash.
  bash -c '
    source "$1" || exit 99
    requests_path="$2"
    read_cockpit_answer="$4"
    request_perf_scenario() { :; }
    run_perf_step() { :; }
    sleep() { :; }
    measure_perf_window() { PERF_WINDOW_CPU_PERCENT=1.000; PERF_WINDOW_TICK_MEDIAN_MS=1.000; PERF_WINDOW_MAJOR_COLLECTIONS=1; }
    run_perf_probe() {
      printf "%s " "$2" >>"$requests_path"
      case "$2" in
        attach-disabled) printf "%s\n" "{\"attached\":\"disabled\"}" ;;
        attach-enabled) printf "%s\n" "{\"attached\":\"enabled\",\"reattached\":true}" ;;
        read) printf "%s\n" "{\"mode\":\"$3\",\"frames\":3,\"samples\":30,\"topbarPaints\":30,\"cardRedirect\":\"ALWAYS\",\"isCardVisible\":false,\"isIndicatorMapped\":true}" ;;
        read-cockpit) printf "%s\n" "$read_cockpit_answer" ;;
      esac
    }
    measure_perf_state /nonexistent-run unix:path=/nonexistent 1 "$3" busy >/dev/null 2>&1
    printf "%s" "$(<"$requests_path")"
    printf "records=%s" "${#PERF_COCKPIT_STATE_RECORDS[@]}"
  ' perf-measure "$NESTED_SCRIPT" "$PERF_MEASURE_REQUESTS" "$1" "$PERF_READ_COCKPIT_ANSWER"
}
check "nested: perf reads each enabled state's cockpit (read-cockpit) after its counts, and the disabled state's not at all" \
  "covered-busy=[$(perf_measure_requests covered-busy)] disabled=[$(perf_measure_requests disabled)]" \
  "covered-busy=[attach-enabled read read-cockpit records=1] disabled=[attach-disabled read records=0]"

# The same state in a card-alone run (PERF_IS_CARD_ALONE): with no layer, measure_perf_state keeps no cockpit record
# and the state's armed fallbacks for the fallback verdict; with a layer it stops with exit 2, naming the state, and
# keeps nothing. Without the card-alone setup check, a --no-cockpit run drawing a layer would pass as the card alone.
PERF_CARD_ALONE_ANSWER='{"mode":"enabled","visibleCardIds":[],"layerCardIds":null,"cockpitRedirects":null,'
PERF_CARD_ALONE_ANSWER+='"armedCockpitTimers":["cover-fallback"]}'
PERF_CARD_ALONE_LAYER_NEEDLE='perf: could not measure covered-busy: it was not set up as named: expected no layer'
# perf_card_alone_measure_of <read-cockpit answer> prints measure_perf_state's exit in a card-alone run, then the
# cockpit records it kept, the fallbacks it kept, and whether it named the state drawing a layer.
perf_card_alone_measure_of() {
  local measure_output
  # shellcheck disable=SC2016  # Expanded by the child bash.
  measure_output="$(bash -c '
    source "$1" || exit 99
    read_cockpit_answer="$2"
    PERF_IS_CARD_ALONE=true
    request_perf_scenario() { :; }
    run_perf_step() { :; }
    sleep() { :; }
    measure_perf_window() { PERF_WINDOW_CPU_PERCENT=1.000; PERF_WINDOW_TICK_MEDIAN_MS=1.000; PERF_WINDOW_MAJOR_COLLECTIONS=1; }
    run_perf_probe() {
      case "$2" in
        attach-enabled) printf "%s\n" "{\"attached\":\"enabled\",\"reattached\":true}" ;;
        read) printf "%s\n" "{\"mode\":\"$3\",\"frames\":3,\"samples\":30,\"topbarPaints\":30,\"cardRedirect\":\"ALWAYS\",\"isCardVisible\":false,\"isIndicatorMapped\":true}" ;;
        read-cockpit) printf "%s\n" "$read_cockpit_answer" ;;
      esac
    }
    trap '"'"'printf "exit=%s cockpit-records=%s fallbacks=[%s]" "$?" "${#PERF_COCKPIT_STATE_RECORDS[@]}" "${PERF_CARD_ALONE_FALLBACK_RECORDS[*]}"'"'"' EXIT
    measure_perf_state /nonexistent-run unix:path=/nonexistent 1 covered-busy busy
  ' perf-card-alone-measure "$NESTED_SCRIPT" "$1" 2>&1)"
  printf '%s named=%s' "$(grep -o -E 'exit=[0-9]+ cockpit-records=[0-9]+ fallbacks=\[[^]]*\]' <<<"$measure_output")" \
    "$(grep -c -F "$PERF_CARD_ALONE_LAYER_NEEDLE" <<<"$measure_output")"
}
check "nested: in a card-alone run perf keeps an enabled state's armed fallbacks and no cockpit record when it draws no layer, and stops with exit 2, naming the state, when it draws one" \
  "no-layer=[$(perf_card_alone_measure_of "$PERF_CARD_ALONE_ANSWER")] layer=[$(perf_card_alone_measure_of "$PERF_READ_COCKPIT_ANSWER")]" \
  "no-layer=[exit=0 cockpit-records=0 fallbacks=[cover-fallback] named=0] layer=[exit=2 cockpit-records=0 fallbacks=[] named=1]"

# perf's exit (end_perf_run, its EXIT trap) on a fixture, from inside one bash
# that plays perf: two children of it stand in for the window (recorded with
# no start time, as when it could not be read) and the background measurement
# job, and busctl is the stub, which fails every call, so each restore step
# fails. Every step must still run: both children ended, and busctl asked once
# to enable the extension and once to show the top bar. A recorded window that
# is not perf's child (a process of another session) must be left alone. And
# perf installs it as its EXIT trap.
PERF_CLEANUP_ADDRESS="unix:path=$WIRING_TMP/perf-cleanup/bus/session.sock"
# perf_cleanup_verdict <own-child | the pid of a process that is not its child> prints, for the window then the
# measurement job, ended or left-running, then end_perf_run's status.
perf_cleanup_verdict() {
  : >"$NESTED_STUB_CALLS"
  # shellcheck disable=SC2016  # Expanded by the child bash, which plays perf.
  env "${LIVE_SETTINGS_BARRIER[@]}" PATH="$NESTED_STUB_BIN:$PATH" NESTED_STUB_CALLS="$NESTED_STUB_CALLS" \
    bash -c '
      source "$1" || exit 99
      sleep 300 &
      own_window_pid=$!
      sleep 300 &
      PERF_COST_JOB_PID=$!
      cost_job_pid=$PERF_COST_JOB_PID
      if [[ "$2" == own-child ]]; then PERF_WINDOW_PID=$own_window_pid; else PERF_WINDOW_PID=$2; fi
      PERF_WINDOW_STARTTIME=""
      PERF_ADDRESS="$3"
      end_perf_run 2>/dev/null
      cleanup_status=$?
      # A child ended by a signal is a zombie until reaped, which read_stat_fields does not count as running.
      process_fate() {
        local poll
        for poll in 1 2 3 4 5 6 7 8 9 10; do
          read_stat_fields /proc "$1" || { printf ended; return 0; }
          sleep 0.1
        done
        printf left-running
      }
      printf "window=%s cost-job=%s status=%s" "$(process_fate "$PERF_WINDOW_PID")" \
        "$(process_fate "$cost_job_pid")" "$cleanup_status"
      kill "$own_window_pid" "$cost_job_pid" 2>/dev/null
    ' perf-cleanup "$NESTED_SCRIPT" "$1" "$PERF_CLEANUP_ADDRESS"
}
perf_cleanup_summary="own-child: $(perf_cleanup_verdict own-child)"
perf_cleanup_summary+=" busctl=$(grep -c '^busctl ' "$NESTED_STUB_CALLS")"
perf_cleanup_summary+=" enable=$(grep -c -F 'Main.extensionManager.enableExtension(' "$NESTED_STUB_CALLS")"
perf_cleanup_summary+=" show=$(grep -c -F 'indicator?.show()' "$NESTED_STUB_CALLS")"
other_session_process_id="$(start_sacrificial_session sleep 60)"
other_session_process_starttime="$(starttime_of "$other_session_process_id")"
perf_cleanup_summary+=" not-a-child: $(perf_cleanup_verdict "$other_session_process_id")"
kill_sacrifice "$other_session_process_id" sleep "$other_session_process_starttime"
perf_cleanup_summary+=" installed=$(grep -c -x -F '    trap end_perf_run EXIT' "$NESTED_SCRIPT")"
# The line above sits in install_perf_exit_traps: perf_subcommand must call it (no other row runs perf that far).
perf_cleanup_summary+=" called-by-perf=$(awk '/^perf_subcommand\(\) \{/,/^}/' "$NESTED_SCRIPT" \
  | grep -c -x -F '    install_perf_exit_traps')"
check "nested: perf's exit ends its window (by pid when its start time is unknown, only if it is perf's child) and its measurement job, then asks to enable the extension and show the top bar, each step despite a failed one; perf installs it" \
  "$perf_cleanup_summary" \
  "own-child: window=ended cost-job=ended status=0 busctl=2 enable=1 show=1 not-a-child: window=left-running cost-job=ended status=0 installed=1 called-by-perf=1"

# perf's header names the run's monitor size and scale, since the guide's figures are for the default size at scale 1.
# Read from scratch runs:
# perf itself never gets that far in this table.
PERF_HEADER_RUN="$WIRING_TMP/perf-header-run"
# perf_header_of [run.values lines...]: perf_header_line of a scratch run recording those lines, or exit-<status>.
perf_header_of() {
  rm -rf "$PERF_HEADER_RUN"
  mkdir -p "$PERF_HEADER_RUN/state" || fatal "cannot create $PERF_HEADER_RUN"
  printf '%s\n' "$@" >"$PERF_HEADER_RUN/state/run.values" || fatal "cannot write $PERF_HEADER_RUN's run values"
  nested_call perf_header_line "$PERF_HEADER_RUN" 4242 || printf 'exit-%s' "$?"
}
PERF_CARD_ALONE_HEADER_NEEDLE=', monitor 3072x1920 at scale 1; the card alone, no cockpit service (--no-cockpit); each state:'
check "nested: perf's header names the run's monitor size and scale, the defaults with none recorded, and the card alone in a run started with --no-cockpit" \
  "default=$(perf_header_of | grep -c -F ', monitor 3072x1920 at scale 1; each state: its scenario,') recorded=$(perf_header_of monitor-size=1536x960 | grep -c -F ', monitor 1536x960 at scale 1; each state: its scenario,') scaled=$(perf_header_of monitor-size=3840x2160 monitor-scale=2 | grep -c -F ', monitor 3840x2160 at scale 2; each state: its scenario,') not-a-scale=$(perf_header_of 'monitor-scale=2;id') card-alone=$(perf_header_of no-cockpit=1 | grep -c -F "$PERF_CARD_ALONE_HEADER_NEEDLE") cockpit-run=$(perf_header_of | grep -c -F 'the card alone')" \
  "default=1 recorded=1 scaled=1 not-a-scale=exit-1 card-alone=1 cockpit-run=0"

# perf --pointer's sweep crosses the monitor tile's CPU plot left to right through each of its slots. A slot is a
# Sample's place as the extension reads the pointer over the plot: the Sample nearest the pointer's x, round(x / width
# × 149) from the plot's left edge, the plot drawing lib/constants.js CARD_HISTORY_SAMPLES (150) Samples a slot apart.
# The sweep goes from a third of a slot in from the plot's left edge to a third of a slot in from its right, at
# mid-height, a third of a slot a step: 445 steps, each slot crossed into once and no point on a slot's edge, so 149
# slots crossed, one step every PERF_SWEEP_STEP_INTERVAL_MS, ending inside the window. Its control makes the same
# steps, as many and as fast, down the rest point's column (x=4, off the cockpit), centred on the rest point; a column
# that would start within PERF_CONTROL_SWEEP_TOP_CLEARANCE_PX of the stage's top, where the top bar is, has no path.
# Nor has a plot with no width or no height, one narrower than a pixel a slot (149 px: its slots' draws could not be
# told apart), or a word that is not a number. The parked pointer stands at the centre of the plot's middle slot, 75
# of 0 to 149: 75/149 of the width in from the left edge, at mid-height, half a slot from either of its edges, so no
# rounding of its place can move it to the next slot; the same plots have no parked point. The header names the four
# pointer states.
# perf_sweep_path_of <x> <y> <width> <height>: perf_sweep_path's words, or exit-<status>.
perf_sweep_path_of() { nested_call perf_sweep_path "$@" || printf 'exit-%s' "$?"; }
# perf_control_sweep_path_of <rest x> <rest y> <step px>: perf_control_sweep_path's words, or exit-<status>.
perf_control_sweep_path_of() { nested_call perf_control_sweep_path "$@" || printf 'exit-%s' "$?"; }
# perf_sweep_slots_crossed_of <plot x> <plot width> <first x> <last x>: perf_sweep_slots_crossed's count, or
# exit-<status>.
perf_sweep_slots_crossed_of() { nested_call perf_sweep_slots_crossed "$@" || printf 'exit-%s' "$?"; }
# perf_parked_point_of <x> <y> <width> <height>: perf_parked_point's words, or exit-<status>.
perf_parked_point_of() { nested_call perf_parked_point "$@" || printf 'exit-%s' "$?"; }
# perf_parked_slot_of <plot x> <plot width> <parked x>: the slot the parked point is in by the extension's rule, and
# its distance from the slot's nearer edge, in slots.
perf_parked_slot_of() {
  awk -v plot_x="$1" -v plot_width="$2" -v parked_x="$3" -v slot_count="$lib_card_history_samples" 'BEGIN {
    position = (parked_x - plot_x) / plot_width * (slot_count - 1)
    slot = int(position + 0.5)
    centre_distance = position - slot
    if (centre_distance < 0)
      centre_distance = -centre_distance
    printf "slot=%d edge-distance=%.2f", slot, 0.5 - centre_distance
  }'
}
lib_card_history_samples="$(sed -n -E 's/^export const CARD_HISTORY_SAMPLES = ([0-9]+);$/\1/p' \
  "$EXT_DIR/lib/constants.js")"
# Read as text, so that a script without them fails this row rather than stopping the table.
perf_plot_slot_count="$(nested_constant_text PERF_PLOT_SLOT_COUNT)"
perf_sweep_step_count="$(nested_constant_text PERF_SWEEP_STEP_COUNT)"
perf_sweep_step_interval_ms="$(nested_constant_text PERF_SWEEP_STEP_INTERVAL_MS)"
perf_sweep_duration_ms=$(( ${perf_sweep_step_count:-0} * ${perf_sweep_step_interval_ms:-0} ))
# perf_sweep_slot_walk_of <plot x> <plot width> <the sweep's path words...>: the slot under each point of the path, by
# the extension's rule and its own Sample count, as first=<slot> last=<slot> changes=<steps that crossed into another
# slot> most-a-step=<the most slots one step crossed> nearest-edge=<the least distance of a point from a slot's edge,
# in slots>.
perf_sweep_slot_walk_of() {
  awk -v plot_x="$1" -v plot_width="$2" -v start_x="$3" -v step_px="$5" -v step_count="${perf_sweep_step_count:-0}" \
    -v slot_count="$lib_card_history_samples" '
    BEGIN {
      nearest_edge = 1
      for (step_index = 0; step_index <= step_count; step_index++) {
        position = (start_x + step_index * step_px - plot_x) / plot_width * (slot_count - 1)
        slot = int(position + 0.5)
        edge_distance = position - int(position) - 0.5
        if (edge_distance < 0)
          edge_distance = -edge_distance
        if (edge_distance < nearest_edge)
          nearest_edge = edge_distance
        if (step_index == 0) {
          first_slot = slot
        } else if (slot != previous_slot) {
          changes++
          if (slot - previous_slot > most_a_step)
            most_a_step = slot - previous_slot
        }
        previous_slot = slot
      }
      printf "first=%d last=%d changes=%d most-a-step=%d nearest-edge=%.2f", first_slot, previous_slot, changes,
        most_a_step, nearest_edge
    }'
}
PERF_POINTER_CLAUSE="; with --pointer, four more states with the cockpit visible and busy input: pointer-away (the"
PERF_POINTER_CLAUSE+=" pointer off the cockpit), pointer-parked (on the centre of the middle slot of the monitor tile's"
PERF_POINTER_CLAUSE+=" CPU plot),"
PERF_POINTER_CLAUSE+=" pointer-sweep-control (down a column off the cockpit, in the sweep's steps) and pointer-sweep"
PERF_POINTER_CLAUSE+=" (across that plot left to right through each of its 150 slots, a third of a slot a step, 445"
PERF_POINTER_CLAUSE+=" steps one every 100 ms)"
sweep_path_text="$(perf_sweep_path_of 1200 400 750 80)"
read -r -a sweep_path_words <<<"$sweep_path_text"
fractional_path_text="$(perf_sweep_path_of 1200.5 400 700 81)"
read -r -a fractional_path_words <<<"$fractional_path_text"
sweep_path_summary="path=[$sweep_path_text] walk=[$(perf_sweep_slot_walk_of 1200 750 "${sweep_path_words[@]}")]"
sweep_path_summary+=" fractional=[$fractional_path_text]"
sweep_path_summary+=" fractional-walk=[$(perf_sweep_slot_walk_of 1200.5 700 "${fractional_path_words[@]}")]"
sweep_path_summary+=" no-width=[$(perf_sweep_path_of 1200 400 0 80)]"
sweep_path_summary+=" no-height=[$(perf_sweep_path_of 1200 400 750 0)]"
sweep_path_summary+=" not-a-number=[$(perf_sweep_path_of 1200 400 wide 80)]"
sweep_path_summary+=" under-a-pixel-a-slot=[$(perf_sweep_path_of 1200 400 148 80)]"
sweep_path_summary+=" a-pixel-a-slot=[$(perf_sweep_path_of 1200 400 149 80)]"
parked_point_text="$(perf_parked_point_of 1200 400 750 80)"
sweep_path_summary+=" parked=[$parked_point_text]"
sweep_path_summary+=" parked-slot=[$(perf_parked_slot_of 1200 750 "${parked_point_text%% *}")]"
fractional_parked_text="$(perf_parked_point_of 1200.5 400 700 81)"
sweep_path_summary+=" fractional-parked=[$fractional_parked_text]"
sweep_path_summary+=" fractional-parked-slot=[$(perf_parked_slot_of 1200.5 700 "${fractional_parked_text%% *}")]"
sweep_path_summary+=" parked-under-a-pixel-a-slot=[$(perf_parked_point_of 1200 400 148 80)]"
sweep_path_summary+=" parked-no-height=[$(perf_parked_point_of 1200 400 750 0)]"
sweep_path_summary+=" parked-not-a-number=[$(perf_parked_point_of 1200 400 wide 80)]"
sweep_path_summary+=" control=[$(perf_control_sweep_path_of 4 960 1.678)]"
sweep_path_summary+=" control-at-the-top-bar=[$(perf_control_sweep_path_of 4 400 1.678)]"
sweep_path_summary+=" control-not-a-number=[$(perf_control_sweep_path_of 4 960 wide)]"
sweep_path_summary+=" slots=$([[ "$perf_plot_slot_count" == "$lib_card_history_samples" ]] && printf the-extensions \
  || printf "'%s' not '%s'" "$perf_plot_slot_count" "$lib_card_history_samples")"
sweep_path_summary+=" steps=$perf_sweep_step_count"
sweep_slots_crossed="$(perf_sweep_slots_crossed_of 1200 750 "${sweep_path_words[0]}" "${sweep_path_words[3]}")"
sweep_path_summary+=" slots-crossed=$sweep_slots_crossed"
sweep_path_summary+=" inside-the-window=$(( perf_sweep_duration_ms > 0 &&
  perf_sweep_duration_ms < $(nested_constant PERF_WINDOW_SECONDS) * 1000 ))"
sweep_path_summary+=" clause=$([[ "$(nested_call perf_pointer_clause)" == "$PERF_POINTER_CLAUSE" ]] && printf named \
  || printf "'%s'" "$(nested_call perf_pointer_clause)")"
expected_sweep_path_summary="path=[1201.678 440 1.677852349 1948.322 440]"
expected_sweep_path_summary+=" walk=[first=0 last=149 changes=149 most-a-step=1 nearest-edge=0.17]"
expected_sweep_path_summary+=" fractional=[1202.066 440.5 1.565995526 1898.934 440.5]"
expected_sweep_path_summary+=" fractional-walk=[first=0 last=149 changes=149 most-a-step=1 nearest-edge=0.17]"
expected_sweep_path_summary+=" no-width=[exit-1] no-height=[exit-1] not-a-number=[exit-1]"
expected_sweep_path_summary+=" under-a-pixel-a-slot=[exit-1] a-pixel-a-slot=[1200.333 440 0.333333333 1348.666 440]"
expected_sweep_path_summary+=" parked=[1577.517 440]"
expected_sweep_path_summary+=" parked-slot=[slot=75 edge-distance=0.50]"
expected_sweep_path_summary+=" fractional-parked=[1552.849 440.5] fractional-parked-slot=[slot=75 edge-distance=0.50]"
expected_sweep_path_summary+=" parked-under-a-pixel-a-slot=[exit-1] parked-no-height=[exit-1]"
expected_sweep_path_summary+=" parked-not-a-number=[exit-1]"
expected_sweep_path_summary+=" control=[4 586.645 1.678 4 1333.355] control-at-the-top-bar=[exit-1]"
expected_sweep_path_summary+=" control-not-a-number=[exit-1] slots=the-extensions steps=445 slots-crossed=149"
expected_sweep_path_summary+=" inside-the-window=1 clause=named"
check "nested: perf --pointer's sweep crosses the CPU plot a third of a slot a step, from a third of a slot in from its left edge to a third in from its right, at mid-height, so that by the extension's rule (the Sample nearest the pointer, round(x / width × 149)) each step crosses at most one slot, none on a slot's edge, 149 in all, in 445 steps that end inside the window; its control takes the same steps down the rest point's column, centred on it, none for a column reaching the top bar; the parked pointer stands at the centre of the middle slot, half a slot from its edges; a plot with no width or height, narrower than a pixel a slot, or not a number, has no path and no parked point; the header names the four states" \
  "$sweep_path_summary" "$expected_sweep_path_summary"

# The shell puts each point of the sweep at the start plus its index times the step, so the step's rounding is
# multiplied by the index: rounded to a thousandth of a pixel, it put the last point of a plot 158, 162 or 175 px wide
# in slot 148 (for 158 px, 157.438 px in, round(148.47)). The step goes to a billionth instead, so on those plots the
# walk still ends in slot 149, one slot a step at most, none near a slot's edge, and the slots the path crosses, from
# its first and last points' slots (perf_sweep_slots_crossed), are 149. A plot with no width, or a word that is not a
# number, has no count.
narrow_sweep_summary=""
for narrow_plot_width in 158 162 175; do
  read -r -a narrow_path_words <<<"$(perf_sweep_path_of 1200 400 "$narrow_plot_width" 80)"
  narrow_slot_walk="$(perf_sweep_slot_walk_of 1200 "$narrow_plot_width" "${narrow_path_words[@]}")"
  narrow_slots_crossed="$(perf_sweep_slots_crossed_of 1200 "$narrow_plot_width" "${narrow_path_words[0]}" \
    "${narrow_path_words[3]}")"
  narrow_sweep_summary+="$narrow_plot_width=[$narrow_slot_walk crossed=$narrow_slots_crossed] "
done
narrow_sweep_summary+="no-width=[$(perf_sweep_slots_crossed_of 1200 0 1201 1300)]"
narrow_sweep_summary+=" not-a-number=[$(perf_sweep_slots_crossed_of 1200 wide 1201 1300)]"
expected_narrow_walk="first=0 last=149 changes=149 most-a-step=1 nearest-edge=0.17 crossed=149"
expected_narrow_sweep_summary="158=[$expected_narrow_walk] 162=[$expected_narrow_walk] 175=[$expected_narrow_walk]"
expected_narrow_sweep_summary+=" no-width=[exit-1] not-a-number=[exit-1]"
check "nested: perf --pointer's sweep over a narrow CPU plot (158, 162 and 175 px, where a step rounded to a thousandth ended in slot 148) still ends in slot 149, one slot a step at most and none near an edge, and the slots crossed taken from its first and last points are 149; a plot with no width or a word that is not a number has no count" \
  "$narrow_sweep_summary" "$expected_narrow_sweep_summary"

# perf's pointer verdict, a pure function of the disabled state's two counts, visible-busy's count record (as
# perf_count_verdict's), and each pointer state's record: its count record, its cockpit record (as
# perf_cockpit_verdict's), then the steps its pointer made within the window, the slots of the CPU plot it crossed and
# the draws the moment under it made at the pointer, outside a Sample's refresh ('-' for the two states off the cockpit,
# where they are not counted).
# In perf's order: pointer-away, pointer-parked, pointer-sweep-control, pointer-sweep. Each is held to every count and
# cockpit budget an enabled state is, and three to a bound against a reference state of the same run, on the frames
# each drew beyond its Samples: pointer-away's at most visible-busy's plus 1, pointer-parked's at most pointer-away's
# plus 2, and pointer-sweep's at most the control's plus one for each slot its pointer crossed, which takes the place of
# the sweep's own frame bound. The control's own frame bound is raised by one frame for each step its pointer made (a
# headless monitor may draw the cursor at every motion). On the edges here, with visible-busy drawing no frame beyond
# its 30 Samples: pointer-away 1 beyond them (31 frames), pointer-parked 3 (33), the control 30 + 2 + 2 + 445 = 479
# (449 beyond), and pointer-sweep 449 + 149 = 598 beyond (628).
PERF_POINTER_WANTED_COCKPIT="$PERF_COCKPIT_DESIGNED_REDIRECTS none"
PERF_POINTER_VISIBLE_BUSY_EDGE_RECORD="$PERF_VERDICT_EDGE_MAJORS 30 30 60 ALWAYS $PERF_VERDICT_NO_FADES"
PERF_POINTER_VERDICT_VISIBLE_BUSY_RECORD="$PERF_POINTER_VISIBLE_BUSY_EDGE_RECORD"
# pointer_record_of <frames> <steps made> <slots crossed> <moment draws> [<fade words>]: a pointer state's record with
# 30 Samples, 60 top-bar paints, the card's redirect and the cockpit's parts as wanted, and no fade unless given.
pointer_record_of() {
  printf '%s %s 30 60 ALWAYS %s %s %s %s %s' "$PERF_VERDICT_EDGE_MAJORS" "$1" "${5:-$PERF_VERDICT_NO_FADES}" \
    "$PERF_POINTER_WANTED_COCKPIT" "$2" "$3" "$4"
}
PERF_POINTER_EDGE_RECORDS=("$(pointer_record_of 31 0 0 -)" "$(pointer_record_of 33 0 0 0)"
  "$(pointer_record_of 479 445 0 -)" "$(pointer_record_of 628 445 149 149)")
PERF_POINTER_PASS_LINE='perf: pointer: PASS: every budget held with the pointer away, parked, sweeping off the cockpit'
PERF_POINTER_PASS_LINE+=' and sweeping the CPU plot'
# perf_pointer_verdict_run <records...>: the verdict on the edge disabled counts, PERF_POINTER_VERDICT_VISIBLE_BUSY_RECORD
# and these records; leaves PERF_POINTER_VERDICT_OUTPUT and PERF_POINTER_VERDICT_EXIT.
perf_pointer_verdict_run() {
  PERF_POINTER_VERDICT_OUTPUT="$(nested_call perf_pointer_verdict "${PERF_VERDICT_DISABLED_COUNTS[@]}" \
    "$PERF_POINTER_VERDICT_VISIBLE_BUSY_RECORD" "$@" 2>&1)"
  PERF_POINTER_VERDICT_EXIT=$?
}
# perf_pointer_breach_in <needle> <records...>: the verdict on these records, as exit/needle count/whether the line
# names exactly one broken budget.
perf_pointer_breach_in() {
  local breach_needle="$1"
  shift
  perf_pointer_verdict_run "$@"
  printf '%s/%s/%s' "$PERF_POINTER_VERDICT_EXIT" "$(grep -c -F "$breach_needle" <<<"$PERF_POINTER_VERDICT_OUTPUT")" \
    "$(grep -c -F 'perf: pointer: FAIL: 1 pointer budget broken: ' <<<"$PERF_POINTER_VERDICT_OUTPUT")"
}
# perf_pointer_breach_of <state index> <record> <needle>: perf_pointer_breach_in on the edge records with one state's
# record replaced.
perf_pointer_breach_of() {
  local -a breach_records=("${PERF_POINTER_EDGE_RECORDS[@]}")
  breach_records[$1]="$2"
  perf_pointer_breach_in "$3" "${breach_records[@]}"
}
perf_pointer_verdict_run "${PERF_POINTER_EDGE_RECORDS[@]}"
pointer_frames_summary="edge=$PERF_POINTER_VERDICT_EXIT/$(wc -l <<<"$PERF_POINTER_VERDICT_OUTPUT")"
pointer_frames_summary+="/$(grep -c -x -F "$PERF_POINTER_PASS_LINE" <<<"$PERF_POINTER_VERDICT_OUTPUT")"
PERF_POINTER_FRAMES_NEEDLE_TAIL="Samples plus the disabled state's 2 frames plus 2"
pointer_frames_summary+=" away=$(perf_pointer_breach_of 0 "$(pointer_record_of 32 0 0 -)" \
  "frames-over-visible-busy: pointer-away drew 2 frames beyond its 30 Samples, more than visible-busy's 0 plus 1")"
pointer_frames_summary+=" parked=$(perf_pointer_breach_of 1 "$(pointer_record_of 34 0 0 0)" \
  "frames-over-pointer-away: pointer-parked drew 4 frames beyond its 30 Samples, more than pointer-away's 1 plus 2")"
pointer_frames_summary+=" control=$(perf_pointer_breach_of 2 "$(pointer_record_of 480 445 0 -)" \
  "frames-per-sample: pointer-sweep-control drew 480 frames, more than its 30 $PERF_POINTER_FRAMES_NEEDLE_TAIL plus 445 for the 445 steps its pointer made")"
pointer_frames_summary+=" sweep=$(perf_pointer_breach_of 3 "$(pointer_record_of 629 445 149 149)" \
  "frames-over-pointer-sweep-control: pointer-sweep drew 599 frames beyond its 30 Samples, more than pointer-sweep-control's 449 plus 149 for the 149 slots of the CPU plot its pointer crossed")"
check "nested: perf's pointer verdict passes (exit 0, one line) the pointer states on every bound's edge: pointer-away's frames beyond its Samples at most visible-busy's plus 1, pointer-parked's at most pointer-away's plus 2, the control's frame bound raised by one frame a step its pointer made, and pointer-sweep's frames beyond its Samples at most the control's plus one a slot crossed, in place of its own frame bound; one frame more in any state fails (exit 1), naming the state and its bound" \
  "$pointer_frames_summary" "edge=0/1/1 away=1/1/1 parked=1/1/1 control=1/1/1 sweep=1/1/1"

# pointer-away and pointer-parked keep an enabled state's own frame bound (30 Samples + 2 + 2 = 34) beside the one
# against their reference: with visible-busy drawing 4 frames beyond its Samples, pointer-away's 35 frames are within
# visible-busy's plus 1 and over its own bound; so are pointer-parked's 35 after a pointer-away of 34. A fade a state
# counted beyond its reference's raises its bound against the reference too, by PERF_FADE_FRAMES_ALLOWANCE: a
# pointer-away with one plate fade may draw 1 + 13 frames beyond its Samples (44 frames), and one more fails. The
# reference's own fades are in its frames already, so only the fades beyond them are allowed for: a pointer-parked
# with the same one fade as that pointer-away (14 beyond its Samples) may draw 14 + 2 beyond its own (46 frames), and
# one more fails with no fade clause; with two fades it may draw 13 more for the one beyond (59 frames), and one more
# fails, naming the fade beyond the reference's.
PERF_POINTER_ONE_PLATE_FADE='0 0 0 1 1 12 0 0 0 0'
PERF_POINTER_VERDICT_VISIBLE_BUSY_RECORD="$PERF_VERDICT_EDGE_MAJORS 34 30 60 ALWAYS $PERF_VERDICT_NO_FADES"
pointer_own_bound_summary="away-own-bound=$(perf_pointer_breach_of 0 "$(pointer_record_of 35 0 0 -)" \
  "frames-per-sample: pointer-away drew 35 frames, more than its 30 $PERF_POINTER_FRAMES_NEEDLE_TAIL")"
pointer_own_bound_summary+=" parked-own-bound=$(perf_pointer_breach_in \
  "frames-per-sample: pointer-parked drew 35 frames, more than its 30 $PERF_POINTER_FRAMES_NEEDLE_TAIL" \
  "$(pointer_record_of 34 0 0 -)" "$(pointer_record_of 35 0 0 0)" "${PERF_POINTER_EDGE_RECORDS[@]:2}")"
PERF_POINTER_VERDICT_VISIBLE_BUSY_RECORD="$PERF_POINTER_VISIBLE_BUSY_EDGE_RECORD"
perf_pointer_verdict_run "$(pointer_record_of 44 0 0 - "$PERF_POINTER_ONE_PLATE_FADE")" \
  "${PERF_POINTER_EDGE_RECORDS[@]:1}"
pointer_own_bound_summary+=" away-fade-edge=$PERF_POINTER_VERDICT_EXIT"
pointer_own_bound_summary+=" away-fade-one-more=$(perf_pointer_breach_of 0 \
  "$(pointer_record_of 45 0 0 - "$PERF_POINTER_ONE_PLATE_FADE")" \
  "frames-over-visible-busy: pointer-away drew 15 frames beyond its 30 Samples, more than visible-busy's 0 plus 1 plus 13 for each of its 1 fades (1 of the caption plates)")"
PERF_POINTER_TWO_PLATE_FADES='0 0 0 2 2 12 0 0 0 0'
PERF_POINTER_AWAY_FADE_EDGE_RECORD="$(pointer_record_of 44 0 0 - "$PERF_POINTER_ONE_PLATE_FADE")"
# perf_pointer_parked_fade_of <frames> <fade words> <whole FAIL line, or empty for a pass>: the verdict on the faded
# pointer-away's edge, this pointer-parked and the edge sweeps, as exit/whether its one line is the one given.
perf_pointer_parked_fade_of() {
  perf_pointer_verdict_run "$PERF_POINTER_AWAY_FADE_EDGE_RECORD" "$(pointer_record_of "$1" 0 0 0 "$2")" \
    "${PERF_POINTER_EDGE_RECORDS[@]:2}"
  printf '%s/%s' "$PERF_POINTER_VERDICT_EXIT" "$(grep -c -x -F "${3:-$PERF_POINTER_PASS_LINE}" \
    <<<"$PERF_POINTER_VERDICT_OUTPUT")"
}
PERF_POINTER_PARKED_FAIL_LEAD='perf: pointer: FAIL: 1 pointer budget broken: frames-over-pointer-away: pointer-parked'
pointer_own_bound_summary+=" parked-same-fade-edge=$(perf_pointer_parked_fade_of 46 "$PERF_POINTER_ONE_PLATE_FADE")"
pointer_own_bound_summary+=" parked-same-fade-one-more=$(perf_pointer_parked_fade_of 47 "$PERF_POINTER_ONE_PLATE_FADE" \
  "$PERF_POINTER_PARKED_FAIL_LEAD drew 17 frames beyond its 30 Samples, more than pointer-away's 14 plus 2")"
pointer_own_bound_summary+=" parked-fade-beyond-edge=$(perf_pointer_parked_fade_of 59 "$PERF_POINTER_TWO_PLATE_FADES")"
pointer_own_bound_summary+=" parked-fade-beyond-one-more=$(perf_pointer_parked_fade_of 60 \
  "$PERF_POINTER_TWO_PLATE_FADES" \
  "$PERF_POINTER_PARKED_FAIL_LEAD drew 30 frames beyond its 30 Samples, more than pointer-away's 14 plus 2 plus 13 for each of its 1 fades beyond pointer-away's 1")"
expected_pointer_own_bound_summary="away-own-bound=1/1/1 parked-own-bound=1/1/1 away-fade-edge=0"
expected_pointer_own_bound_summary+=" away-fade-one-more=1/1/1 parked-same-fade-edge=0/1 parked-same-fade-one-more=1/1"
expected_pointer_own_bound_summary+=" parked-fade-beyond-edge=0/1 parked-fade-beyond-one-more=1/1"
check "nested: perf's pointer verdict keeps pointer-away's and pointer-parked's own frame bound beside the one against their reference, one frame over it failing (exit 1) though within the reference's; and a fade a state counted beyond its reference's raises its bound against the reference by 13 frames, the reference's own fades being in its frames already" \
  "$pointer_own_bound_summary" "$expected_pointer_own_bound_summary"

# The pointer states are held to the other budgets of an enabled state as well, the control among them: its major
# collections, its fades, the card's redirect, each part's redirect of the cockpit and no armed fallback.
pointer_budgets_summary="collections=$(perf_pointer_breach_of 1 \
  "6 33 30 60 ALWAYS $PERF_VERDICT_NO_FADES $PERF_POINTER_WANTED_COCKPIT 0 0 0" \
  "collections: pointer-parked had 6 major collections, more than the disabled state's 4 plus 1")"
pointer_budgets_summary+=" control-collections=$(perf_pointer_breach_of 2 \
  "6 479 30 60 ALWAYS $PERF_VERDICT_NO_FADES $PERF_POINTER_WANTED_COCKPIT 445 0 -" \
  "collections: pointer-sweep-control had 6 major collections, more than the disabled state's 4 plus 1")"
pointer_budgets_summary+=" unmatched-fade=$(perf_pointer_breach_of 1 "$(pointer_record_of 46 0 0 0 '0 0 0 1 0 12 0 0 0 0')" \
  'unmatched-fades: pointer-parked counted 1 fades of the caption plates')"
pointer_budgets_summary+=" card-redirect=$(perf_pointer_breach_of 0 \
  "$PERF_VERDICT_EDGE_MAJORS 31 30 60 0 $PERF_VERDICT_NO_FADES $PERF_POINTER_WANTED_COCKPIT 0 0 -" \
  "card-redirect: pointer-away found the card's offscreen redirect 0, not ALWAYS")"
pointer_budgets_summary+=" tile-redirect=$(perf_pointer_breach_of 3 \
  "$PERF_VERDICT_EDGE_MAJORS 628 30 60 ALWAYS $PERF_VERDICT_NO_FADES layer:NONE,system:1,apps:ALWAYS,connections:ALWAYS,sessions:ALWAYS,$PERF_COCKPIT_PLATE_REDIRECTS none 445 149 149" \
  "cockpit-redirect: pointer-sweep found system's offscreen redirect 1, not ALWAYS")"
pointer_budgets_summary+=" fallback=$(perf_pointer_breach_of 0 \
  "$PERF_VERDICT_EDGE_MAJORS 31 30 60 ALWAYS $PERF_VERDICT_NO_FADES $PERF_COCKPIT_DESIGNED_REDIRECTS cover-fallback 0 0 -" \
  'fallback-timers: pointer-away found cover-fallback armed while Samples flowed')"
check "nested: perf's pointer verdict fails (exit 1) a pointer state's major collections (the control's too), a fade the extension's rule does not make, the card's or a tile's offscreen redirect not as wanted, and a fallback armed, each naming the state" \
  "$pointer_budgets_summary" \
  "collections=1/1/1 control-collections=1/1/1 unmatched-fade=1/1/1 card-redirect=1/1/1 tile-redirect=1/1/1 fallback=1/1/1"

# The moment draws at the pointer (outside a Sample's refresh, which draws the same slot again and is not counted) only
# as the pointer crosses into another slot of the plot: pointer-parked's, whose pointer stays on one slot, never, and
# pointer-sweep's once for each of the 149 slots its pointer crossed, never more (only a dismiss, which perf does not
# judge, makes it draw a slot again), and one fewer where the shell merged motions across two slot edges. A draw more
# in either fails (exit 1), naming the state and its draws; the sweep's 148 passes (149, the edge records', too).
pointer_moment_summary="parked-drew=$(perf_pointer_breach_of 1 "$(pointer_record_of 33 0 0 1)" \
  "moment-draws: pointer-parked's moment drew 1 times at the pointer, where its pointer stayed on one slot of the CPU plot")"
pointer_moment_summary+=" sweep-one-over=$(perf_pointer_breach_of 3 "$(pointer_record_of 628 445 149 150)" \
  "moment-draws: pointer-sweep's moment drew 150 times at the pointer, more than once for each of the 149 slots of the CPU plot its pointer crossed")"
perf_pointer_verdict_run "${PERF_POINTER_EDGE_RECORDS[@]:0:3}" "$(pointer_record_of 628 445 149 148)"
pointer_moment_summary+=" sweep-one-short=$PERF_POINTER_VERDICT_EXIT"
check "nested: perf's pointer verdict fails (exit 1) a pointer-parked whose moment drew at the pointer at all and a pointer-sweep whose moment drew more than once a slot its pointer crossed, naming the state and its draws; a sweep's moment that drew one fewer than the slots crossed passes" \
  "$pointer_moment_summary" "parked-drew=1/1/1 sweep-one-over=1/1/1 sweep-one-short=0"

# What the pointer verdict cannot judge is exit 2 and one line, never a pass or a breach: a state missing, a record of
# the wrong length, a count, the steps or the slots not a whole number, the disabled state's counts not whole numbers,
# visible-busy's record one the count verdict cannot judge, a pointer state's window with no frame, Sample or paint
# (the probe not counting), a cockpit record that reads no layer, a still pointer that made a step or crossed a slot, a
# control that made no step or crossed a slot of the plot, a sweep that made no step or crossed no slot, the moment's
# draws not a whole number on the plot or counted off the cockpit, and a sweep whose moment drew more than one fewer
# than the slots crossed (none, or 147 of 149: the moment did not draw at each slot, or the shell merged the
# pointer's motions, so the draws do not show one a slot).
# perf_pointer_unjudgeable_of <records...>: exit/whether it said it could not judge.
perf_pointer_unjudgeable_of() {
  perf_pointer_verdict_run "$@"
  printf '%s/%s' "$PERF_POINTER_VERDICT_EXIT" \
    "$(grep -c -F 'perf: pointer: could not judge: ' <<<"$PERF_POINTER_VERDICT_OUTPUT")"
}
# perf_pointer_unjudgeable_with <state index> <record>: perf_pointer_unjudgeable_of on the edge records with one state's
# record replaced.
perf_pointer_unjudgeable_with() {
  local -a unjudgeable_records=("${PERF_POINTER_EDGE_RECORDS[@]}")
  unjudgeable_records[$1]="$2"
  perf_pointer_unjudgeable_of "${unjudgeable_records[@]}"
}
pointer_unjudgeable_summary="state-missing=$(perf_pointer_unjudgeable_of "${PERF_POINTER_EDGE_RECORDS[@]:0:3}")"
pointer_unjudgeable_summary+=" short-record=$(perf_pointer_unjudgeable_with 3 "${PERF_POINTER_EDGE_RECORDS[3]% 149}")"
pointer_unjudgeable_summary+=" steps-not-a-number=$(perf_pointer_unjudgeable_with 2 "$(pointer_record_of 479 4x5 0 -)")"
pointer_unjudgeable_summary+=" slots-not-a-number=$(perf_pointer_unjudgeable_with 3 "$(pointer_record_of 628 445 1x9 149)")"
pointer_unjudgeable_summary+=" frames-not-a-number=$(perf_pointer_unjudgeable_with 0 "$(pointer_record_of x 0 0 -)")"
pointer_unjudgeable_summary+=" no-frame=$(perf_pointer_unjudgeable_with 1 "$(pointer_record_of 0 0 0 0)")"
pointer_unjudgeable_summary+=" no-layer=$(perf_pointer_unjudgeable_with 3 \
  "$PERF_VERDICT_EDGE_MAJORS 628 30 60 ALWAYS $PERF_VERDICT_NO_FADES no-layer none 445 149 149")"
pointer_unjudgeable_summary+=" parked-stepped=$(perf_pointer_unjudgeable_with 1 "$(pointer_record_of 33 5 0 0)")"
pointer_unjudgeable_summary+=" away-crossed-some=$(perf_pointer_unjudgeable_with 0 "$(pointer_record_of 31 0 5 -)")"
pointer_unjudgeable_summary+=" control-no-step=$(perf_pointer_unjudgeable_with 2 "$(pointer_record_of 34 0 0 -)")"
pointer_unjudgeable_summary+=" control-crossed-some=$(perf_pointer_unjudgeable_with 2 "$(pointer_record_of 479 445 3 -)")"
pointer_unjudgeable_summary+=" sweep-no-step=$(perf_pointer_unjudgeable_with 3 "$(pointer_record_of 628 0 149 149)")"
pointer_unjudgeable_summary+=" sweep-crossed-none=$(perf_pointer_unjudgeable_with 3 "$(pointer_record_of 628 445 0 1)")"
pointer_unjudgeable_summary+=" moment-not-a-number=$(perf_pointer_unjudgeable_with 1 "$(pointer_record_of 33 0 0 1x)")"
pointer_unjudgeable_summary+=" parked-moment-not-counted=$(perf_pointer_unjudgeable_with 1 \
  "$(pointer_record_of 33 0 0 -)")"
pointer_unjudgeable_summary+=" away-moment-counted=$(perf_pointer_unjudgeable_with 0 "$(pointer_record_of 31 0 0 0)")"
pointer_unjudgeable_summary+=" sweep-moment-still=$(perf_pointer_unjudgeable_with 3 \
  "$(pointer_record_of 628 445 149 0)")"
pointer_unjudgeable_summary+=" sweep-moment-two-short=$(perf_pointer_unjudgeable_with 3 \
  "$(pointer_record_of 628 445 149 147)")"
PERF_POINTER_VERDICT_VISIBLE_BUSY_RECORD="$PERF_VERDICT_EDGE_MAJORS 0 30 60 ALWAYS $PERF_VERDICT_NO_FADES"
pointer_unjudgeable_summary+=" visible-busy-no-frame=$(perf_pointer_unjudgeable_of "${PERF_POINTER_EDGE_RECORDS[@]}")"
PERF_POINTER_VERDICT_VISIBLE_BUSY_RECORD="$PERF_POINTER_VISIBLE_BUSY_EDGE_RECORD"
PERF_VERDICT_DISABLED_COUNTS=("$PERF_VERDICT_DISABLED_MAJORS" '')
pointer_unjudgeable_summary+=" disabled-frames-empty=$(perf_pointer_unjudgeable_of "${PERF_POINTER_EDGE_RECORDS[@]}")"
PERF_VERDICT_DISABLED_COUNTS=("$PERF_VERDICT_DISABLED_MAJORS" "$PERF_VERDICT_DISABLED_FRAMES")
expected_pointer_unjudgeable_summary="state-missing=2/1 short-record=2/1 steps-not-a-number=2/1"
expected_pointer_unjudgeable_summary+=" slots-not-a-number=2/1 frames-not-a-number=2/1 no-frame=2/1 no-layer=2/1"
expected_pointer_unjudgeable_summary+=" parked-stepped=2/1 away-crossed-some=2/1 control-no-step=2/1"
expected_pointer_unjudgeable_summary+=" control-crossed-some=2/1 sweep-no-step=2/1 sweep-crossed-none=2/1"
expected_pointer_unjudgeable_summary+=" moment-not-a-number=2/1 parked-moment-not-counted=2/1 away-moment-counted=2/1"
expected_pointer_unjudgeable_summary+=" sweep-moment-still=2/1 sweep-moment-two-short=2/1"
expected_pointer_unjudgeable_summary+=" visible-busy-no-frame=2/1 disabled-frames-empty=2/1"
check "nested: perf's pointer verdict cannot judge (exit 2, never 0 or 1) a missing state, a record of the wrong length, a count, the steps or the slots not a whole number, a window with no frame, a cockpit record with no layer, a still pointer that moved, a control that made no step or crossed the plot, a sweep that made no step or crossed no slot, the moment's draws not a whole number on the plot or counted off it, a sweep whose moment drew more than one fewer than the slots crossed, visible-busy's record one it cannot judge, or empty disabled counts" \
  "$pointer_unjudgeable_summary" "$expected_pointer_unjudgeable_summary"

# The pointer states are set up as visible-busy is: the card counting as visible, the top bar shown, and every tile
# of the cockpit seen; anything else is exit 2 naming the state, as for the other states. Their records are kept apart
# from the enabled states', for the pointer verdict.
pointer_setup_summary="state-set-up:"
for pointer_state_name in pointer-away pointer-parked pointer-sweep-control pointer-sweep; do
  pointer_setup_summary+=" $(perf_setup_verdict "$pointer_state_name" true true "$PERF_SETUP_PROBLEM_NEEDLE")"
done
pointer_setup_summary+=" card-covered: $(perf_setup_verdict pointer-parked false true \
  "$(perf_setup_mismatch_needle pointer-parked "$PERF_SETUP_CARD_VISIBLE_MISMATCH")")"
pointer_setup_summary+=" indicator-unmapped: $(perf_setup_verdict pointer-sweep true false \
  "$(perf_setup_mismatch_needle pointer-sweep "$PERF_SETUP_INDICATOR_MAPPED_MISMATCH")")"
pointer_setup_summary+=" cockpit-set-up:"
for pointer_state_name in pointer-away pointer-parked pointer-sweep-control pointer-sweep; do
  pointer_setup_summary+=" $(perf_cockpit_setup_verdict "$pointer_state_name" "$PERF_DRAWN_CARD_IDS_JSON" \
    "$PERF_DRAWN_CARD_IDS_JSON" "$PERF_COCKPIT_SETUP_NOT_SET_UP")"
done
pointer_setup_summary+=" none-seen: $(perf_cockpit_setup_verdict pointer-away '[]' "$PERF_DRAWN_CARD_IDS_JSON" \
  "perf: could not measure pointer-away: it was not set up as named: expected every tile of the cockpit visible")"
# shellcheck disable=SC2016  # Expanded by the child bash.
pointer_setup_summary+=" kept-apart=[$(bash -c 'source "$1" || exit 99; PERF_WINDOW_MAJOR_COLLECTIONS=5
  record_perf_state pointer-sweep "$2" >/dev/null && record_perf_cockpit_state pointer-sweep "$3" >/dev/null
  printf "enabled=%s cockpit=%s pointer-counts=%s pointer-cockpits=%s" "${#PERF_ENABLED_STATE_RECORDS[@]}" \
    "${#PERF_COCKPIT_STATE_RECORDS[@]}" "${#PERF_POINTER_COUNT_RECORDS[@]}" "${#PERF_POINTER_COCKPIT_RECORDS[@]}"' \
  kept-apart "$NESTED_SCRIPT" "{$PERF_SETUP_ANSWER_COUNTS,\"isCardVisible\":true,\"isIndicatorMapped\":true}" \
  "{\"mode\":\"enabled\",\"visibleCardIds\":$PERF_DRAWN_CARD_IDS_JSON,\"layerCardIds\":$PERF_DRAWN_CARD_IDS_JSON,\"cockpitRedirects\":$PERF_COCKPIT_DESIGNED_REDIRECTS_JSON,\"armedCockpitTimers\":[]}" 2>&1)]"
check "nested: perf takes a pointer state as set up only as visible-busy is (the card visible, the top bar shown, every tile of the cockpit seen), a mismatch exit 2 naming the state, and keeps its records apart from the enabled states' (needs jq)" \
  "$pointer_setup_summary" \
  "state-set-up: 0/0/1 0/0/1 0/0/1 0/0/1 card-covered: 2/1/0 indicator-unmapped: 2/1/0 cockpit-set-up: 0/0/1 0/0/1 0/0/1 0/0/1 none-seen: 2/1/0 kept-apart=[enabled=0 cockpit=0 pointer-counts=1 pointer-cockpits=1]"

# How perf measures a pointer state, every step stubbed but the harness's own: its busy scenario; the pointer put where
# the state names and waited for there (pointer-away at the rest point; pointer-parked at the centre of the middle slot
# of the monitor tile's CPU plot, found as check cockpit's pointer-part gives it; the control at the top of its column,
# its steps the sweep's, taken from the plot; pointer-sweep a third of a slot in from the plot's left edge); after the
# warm-up, the CPU plot's hover read as the state names (hovered on the plot, not hovered off the cockpit); on the plot
# alone (pointer-parked, pointer-sweep), the moment's draws at the pointer counted from then (moment-probe.js), before
# the probe is attached, the moment shown; for the two sweeps alone, the sweep started then, before the window, down or
# to the right; the window; the probe's two reads; on the plot, the moment's draws read, the moment still shown; the
# pointer's end read (still where it was put, or the sweep done, every step within the window, at its last point); and
# the plot's hover again. The pointer's line names where it was, its steps and the slots it crossed, on the plot its
# moment's draws, and for pointer-sweep its CPU over the control's. A count read ends perf's need to end it at its exit
# (moment-attached=false).
PERF_POINTER_MEASURE_REQUESTS="$WIRING_TMP/perf-pointer-measure-requests"
PERF_POINTER_PART_ANSWER='{"verdict":"ok","detail":"the CPU plot","x":1575,"y":440,"isShown":true,"sessionId":null,'
PERF_POINTER_PART_ANSWER+='"rect":{"x":1200,"y":400,"width":750,"height":80}}'
PERF_POINTER_READ_ANSWER="{$PERF_SETUP_ANSWER_COUNTS,\"isCardVisible\":true,\"isIndicatorMapped\":true}"
PERF_POINTER_READ_COCKPIT_ANSWER="{\"mode\":\"enabled\",\"visibleCardIds\":$PERF_DRAWN_CARD_IDS_JSON,"
PERF_POINTER_READ_COCKPIT_ANSWER+="\"layerCardIds\":$PERF_DRAWN_CARD_IDS_JSON,"
PERF_POINTER_READ_COCKPIT_ANSWER+="\"cockpitRedirects\":$PERF_COCKPIT_DESIGNED_REDIRECTS_JSON,\"armedCockpitTimers\":[]}"
PERF_POINTER_SWEEP_DONE_ANSWER='{"verdict":"ok","detail":"done","stepsMade":445,"stepCount":445,"isDone":true,'
PERF_POINTER_SWEEP_DONE_ANSWER+='"lastStepAfterStartMs":44500}'
PERF_POINTER_MOMENT_STILL_ANSWER='{"verdict":"ok","detail":"drew 0 times","pointerDraws":0,"dismisses":0,'
PERF_POINTER_MOMENT_STILL_ANSWER+='"isShown":true}'
PERF_POINTER_MOMENT_SWEPT_ANSWER='{"verdict":"ok","detail":"drew 149 times","pointerDraws":149,"dismisses":0,'
PERF_POINTER_MOMENT_SWEPT_ANSWER+='"isShown":true}'
# perf_pointer_measure_of <state> [<request>[.<call number>]=<answer>...]: measure_perf_pointer_state with every other
# step stubbed and every in-shell request answered ok (pointer-part with the plot above, sweep-read with the sweep
# done within the window, attach-moment with the moment shown, read-moment with no draw), but those given, the
# control's CPU kept at 0.750 % and each state's at 1.000 %; prints exit=<status> requests=[...]
# motion=[<steps> <slots> <moment draws>]
# moment-attached=<whether perf's exit is to end the count> records=<count records>/<cockpit records>, then its
# output's lines.
perf_pointer_measure_of() {
  : >"$PERF_POINTER_MEASURE_REQUESTS"
  # shellcheck disable=SC2016  # Expanded by the child bash.
  PERF_POINTER_PART_ANSWER="$PERF_POINTER_PART_ANSWER" PERF_POINTER_READ_ANSWER="$PERF_POINTER_READ_ANSWER" \
    PERF_POINTER_READ_COCKPIT_ANSWER="$PERF_POINTER_READ_COCKPIT_ANSWER" \
    PERF_POINTER_SWEEP_DONE_ANSWER="$PERF_POINTER_SWEEP_DONE_ANSWER" \
    PERF_POINTER_MOMENT_STILL_ANSWER="$PERF_POINTER_MOMENT_STILL_ANSWER" bash -c '
    source "$1" || exit 99
    requests_path="$2"
    state_name="$3"
    shift 3
    declare -A answer_overrides=()
    for answer_override in "$@"; do answer_overrides["${answer_override%%=*}"]="${answer_override#*=}"; done
    declare -A call_counts=()
    PERF_POINTER_REST_POINT="4 960"
    PERF_POINTER_CONTROL_CPU_PERCENT=0.750
    request_perf_scenario() { printf "scenario-%s " "$2" >>"$requests_path"; }
    sleep() { :; }
    measure_perf_window() {
      printf "window " >>"$requests_path"
      PERF_WINDOW_CPU_PERCENT=1.000; PERF_WINDOW_TICK_MEDIAN_MS=1.000; PERF_WINDOW_MAJOR_COLLECTIONS=5
    }
    run_perf_probe() {
      printf "%s " "$2" >>"$requests_path"
      case "$2" in
        attach-enabled) printf "%s\n" "{\"attached\":\"enabled\",\"reattached\":true}" ;;
        read) printf "%s\n" "$PERF_POINTER_READ_ANSWER" ;;
        read-cockpit) printf "%s\n" "$PERF_POINTER_READ_COCKPIT_ANSWER" ;;
      esac
    }
    ask_nested() {
      local request="$3" options_json="${4:-{\}}" request_words answer
      call_counts["$request"]=$(( ${call_counts["$request"]:-0} + 1 ))
      case "$request" in
        pointer-part) request_words="pointer-part($(jq -r .part <<<"$options_json"))"
          answer="$PERF_POINTER_PART_ANSWER" ;;
        part-hover) request_words="part-hover($(jq -r "[.part, .isHovered] | map(tostring) | join(\",\")" \
            <<<"$options_json"))"
          answer="{\"verdict\":\"ok\",\"detail\":\"as asked\"}" ;;
        sweep) request_words="sweep($(jq -r "[.x, .y, .stepPx, .stepCount, .stepIntervalMs, .direction] |
            map(tostring) | join(\",\")" <<<"$options_json"))"
          answer="{\"verdict\":\"ok\",\"detail\":\"started\",\"stepCount\":445}" ;;
        sweep-read) request_words="sweep-read"
          answer="$PERF_POINTER_SWEEP_DONE_ANSWER" ;;
        attach-moment) request_words="attach-moment"
          answer="{\"verdict\":\"ok\",\"detail\":\"counting the moment draws\",\"isShown\":true}" ;;
        read-moment) request_words="read-moment"
          answer="$PERF_POINTER_MOMENT_STILL_ANSWER" ;;
        *) request_words="$request($(jq -r "[.x, .y] | join(\",\")" <<<"$options_json"))"
          answer="{\"verdict\":\"ok\",\"detail\":\"as the stand-in answers\"}" ;;
      esac
      answer="${answer_overrides["$request.${call_counts["$request"]}"]:-${answer_overrides["$request"]:-$answer}}"
      printf "%s " "$request_words" >>"$requests_path"
      CHECK_ANSWER="$answer"
      CHECK_VERDICT="$(jq -r ".verdict // empty" <<<"$answer")"
      CHECK_DETAIL="$(jq -r ".detail // empty" <<<"$answer")"
    }
    trap '"'"'printf "exit=%s requests=[%s] motion=[%s] moment-attached=%s records=%s/%s\n" "$?" \
      "$(<"$requests_path")" "${PERF_POINTER_MOTION_RECORDS[*]}" "$PERF_IS_MOMENT_ATTACHED" \
      "${#PERF_POINTER_COUNT_RECORDS[@]}" "${#PERF_POINTER_COCKPIT_RECORDS[@]}"'"'"' EXIT
    measure_perf_pointer_state /nonexistent-run unix:path=/nonexistent 1 "$state_name"
  ' perf-pointer-measure "$NESTED_SCRIPT" "$PERF_POINTER_MEASURE_REQUESTS" "$@" 2>&1
}
# perf_pointer_measure_summary_of <output> <line>: its exit/requests/motion/moment-attached/records line, and whether it
# printed the pointer's line given.
perf_pointer_measure_summary_of() {
  printf '%s line=%s' "$(grep -o -E '^exit=.*$' <<<"$1")" "$(grep -c -x -F "$2" <<<"$1")"
}
pointer_measure_summary="away: $(perf_pointer_measure_summary_of "$(perf_pointer_measure_of pointer-away)" \
  'pointer-away: pointer at (4, 960), off the cockpit; steps=0 slots-crossed=0')"
pointer_measure_summary+=" parked: $(perf_pointer_measure_summary_of "$(perf_pointer_measure_of pointer-parked)" \
  "pointer-parked: pointer at (1577.517, 440), the centre of slot 75 of the monitor tile's CPU plot, 750x80 at (1200, 400); steps=0 slots-crossed=0 moment-draws=0")"
pointer_measure_summary+=" control: $(perf_pointer_measure_summary_of \
  "$(perf_pointer_measure_of pointer-sweep-control)" \
  "pointer-sweep-control: pointer swept down from (4, 586.678) to (4, 1333.322), off the cockpit, 445 steps of 1.677852349 px one every 100 ms, as pointer-sweep's; steps=445 slots-crossed=0")"
pointer_measure_summary+=" sweep: $(perf_pointer_measure_summary_of "$(perf_pointer_measure_of pointer-sweep \
  "read-moment=$PERF_POINTER_MOMENT_SWEPT_ANSWER")" \
  "pointer-sweep: pointer swept the monitor tile's CPU plot, 750x80 at (1200, 400), left to right from (1201.678, 440) to (1948.322, 440), 445 steps of 1.677852349 px (a third of a slot) one every 100 ms; steps=445 slots-crossed=149 moment-draws=149 cpu-over-control=+0.250")"
expected_pointer_measure_summary="away: exit=0 requests=[scenario-busy move(4,960) at(4,960) part-hover(cpu-plot,false)"
expected_pointer_measure_summary+=" attach-enabled window read read-cockpit at(4,960) part-hover(cpu-plot,false) ]"
expected_pointer_measure_summary+=" motion=[0 0 -] moment-attached=false records=1/1 line=1"
expected_pointer_measure_summary+=" parked: exit=0 requests=[scenario-busy pointer-part(cpu-plot) move(1577.517,440)"
expected_pointer_measure_summary+=" at(1577.517,440) part-hover(cpu-plot,true) attach-moment attach-enabled window read"
expected_pointer_measure_summary+=" read-cockpit read-moment at(1577.517,440) part-hover(cpu-plot,true) ]"
expected_pointer_measure_summary+=" motion=[0 0 0]"
expected_pointer_measure_summary+=" moment-attached=false records=1/1 line=1"
expected_pointer_measure_summary+=" control: exit=0 requests=[scenario-busy pointer-part(cpu-plot) move(4,586.678)"
expected_pointer_measure_summary+=" at(4,586.678) part-hover(cpu-plot,false) attach-enabled"
expected_pointer_measure_summary+=" sweep(4,586.678,1.677852349,445,100,down) window read read-cockpit sweep-read"
expected_pointer_measure_summary+=" at(4,1333.322) part-hover(cpu-plot,false) ] motion=[445 0 -] moment-attached=false"
expected_pointer_measure_summary+=" records=1/1 line=1"
expected_pointer_measure_summary+=" sweep: exit=0 requests=[scenario-busy pointer-part(cpu-plot) move(1201.678,440)"
expected_pointer_measure_summary+=" at(1201.678,440) part-hover(cpu-plot,true) attach-moment attach-enabled"
expected_pointer_measure_summary+=" sweep(1201.678,440,1.677852349,445,100,right) window read read-cockpit read-moment"
expected_pointer_measure_summary+=" sweep-read at(1948.322,440) part-hover(cpu-plot,true) ] motion=[445 149 149]"
expected_pointer_measure_summary+=" moment-attached=false records=1/1 line=1"
check "nested: perf measures each pointer state after its busy scenario with the pointer put and waited for where the state names (the rest point; the centre of the middle slot of the CPU plot pointer-part finds; the top of the control's column; a third of a slot into the plot), the CPU plot's hover read as named, on the plot the moment's draws at the pointer counted from before the probe is attached, the sweep started before the window for the two sweeps alone, then its reads, the moment's count read, the pointer's end and the plot's hover again, and prints where the pointer was, its steps, the slots it crossed, its moment's draws and the sweep's CPU over the control's (needs jq)" \
  "$pointer_measure_summary" "$expected_pointer_measure_summary"

# A pointer state that cannot be set up, or whose pointer did not stay or sweep as named, stops perf with exit 2 and
# keeps nothing under its name: a pointer that never reaches its point (no probe attached), a plot pointer-part cannot
# give or one with no width (the pointer not moved), a sweep the shell refused (no window measured), a sweep that made
# fewer than its 445 steps by the end of the window, a sweep whose last step came more than the window's length after
# it started (so it may have come after the window, where the probe counted no frame of it), and a parked pointer
# found elsewhere after it.
PERF_POINTER_STUCK_ANSWER='{"verdict":"bad","detail":"the pointer is at (0, 0), not (1577.517, 440)"}'
PERF_POINTER_NO_PLOT_ANSWER='{"verdict":"could-not-judge","detail":"the monitor tile has no CPU plot area"}'
PERF_POINTER_FLAT_PLOT_ANSWER='{"verdict":"ok","detail":"the CPU plot","x":1200,"y":440,"isShown":true,'
PERF_POINTER_FLAT_PLOT_ANSWER+='"sessionId":null,"rect":{"x":1200,"y":400,"width":0,"height":80}}'
PERF_POINTER_SWEEP_SHORT_ANSWER='{"verdict":"ok","detail":"made 400","stepsMade":400,"stepCount":445,"isDone":false,'
PERF_POINTER_SWEEP_SHORT_ANSWER+='"lastStepAfterStartMs":40000}'
PERF_POINTER_SWEEP_LATE_ANSWER='{"verdict":"ok","detail":"done","stepsMade":445,"stepCount":445,"isDone":true,'
PERF_POINTER_SWEEP_LATE_ANSWER+='"lastStepAfterStartMs":60001}'
# perf_pointer_failure_of <needle> <state> [<request>[.<call number>]=<answer>...]: exit/needle count/requests/motion/
# records.
perf_pointer_failure_of() {
  local failure_needle="$1" failure_output
  shift
  failure_output="$(perf_pointer_measure_of "$@")"
  printf '%s/%s/[%s]/[%s]/%s' "$(sed -n -E 's/^exit=([0-9]+) .*/\1/p' <<<"$failure_output")" \
    "$(grep -c -F "$failure_needle" <<<"$failure_output")" \
    "$(sed -n -E 's/^exit=[0-9]+ requests=\[(.*) \] motion=.*/\1/p' <<<"$failure_output")" \
    "$(sed -n -E 's/.* motion=\[([^]]*)\] .*/\1/p' <<<"$failure_output")" \
    "$(sed -n -E 's/.* records=([0-9]+\/[0-9]+)$/\1/p' <<<"$failure_output")"
}
PERF_POINTER_SWEEP_START_REQUESTS="scenario-busy pointer-part(cpu-plot) move(1201.678,440) at(1201.678,440)"
PERF_POINTER_SWEEP_START_REQUESTS+=" part-hover(cpu-plot,true) attach-moment attach-enabled"
PERF_POINTER_SWEEP_START_REQUESTS+=" sweep(1201.678,440,1.677852349,445,100,right)"
pointer_failure_summary="never-arrives=$(perf_pointer_failure_of \
  'perf could not put the pointer where pointer-parked names' pointer-parked "at=$PERF_POINTER_STUCK_ANSWER" \
  | sed -E 's/(at\(1577\.517,440\) ?)+/at(1577.517,440)x/')"
pointer_failure_summary+=" no-plot=$(perf_pointer_failure_of 'perf could not find the CPU plot for pointer-sweep' \
  pointer-sweep "pointer-part=$PERF_POINTER_NO_PLOT_ANSWER")"
pointer_failure_summary+=" flat-plot=$(perf_pointer_failure_of 'perf could not find the CPU plot for pointer-sweep' \
  pointer-sweep "pointer-part=$PERF_POINTER_FLAT_PLOT_ANSWER")"
pointer_failure_summary+=" sweep-refused=$(perf_pointer_failure_of 'perf could not start the sweep of pointer-sweep' \
  pointer-sweep 'sweep={"verdict":"could-not-judge","detail":"no virtual pointer"}')"
pointer_failure_summary+=" sweep-short=$(perf_pointer_failure_of \
  'perf: could not measure pointer-sweep: it was not set up as named: its sweep made 400 of its 445 steps by the end of the window' \
  pointer-sweep "sweep-read=$PERF_POINTER_SWEEP_SHORT_ANSWER")"
pointer_failure_summary+=" sweep-late=$(perf_pointer_failure_of \
  "perf: could not measure pointer-sweep: it was not set up as named: its sweep made its last step 60001 ms after it started, more than the window's 60 s, so a step may have come after the window" \
  pointer-sweep "sweep-read=$PERF_POINTER_SWEEP_LATE_ANSWER")"
pointer_failure_summary+=" control-late=$(perf_pointer_failure_of \
  "perf: could not measure pointer-sweep-control: it was not set up as named: its sweep made its last step 60001 ms after it started" \
  pointer-sweep-control "sweep-read=$PERF_POINTER_SWEEP_LATE_ANSWER")"
pointer_failure_summary+=" parked-moved=$(perf_pointer_failure_of \
  'perf: could not measure pointer-parked: it was not set up as named: the pointer is at (0, 0), not (1577.517, 440)' \
  pointer-parked "at.2=$PERF_POINTER_STUCK_ANSWER")"
expected_pointer_failure_summary="never-arrives=2/1/[scenario-busy pointer-part(cpu-plot) move(1577.517,440)"
expected_pointer_failure_summary+=" at(1577.517,440)x]/[]/0/0"
expected_pointer_failure_summary+=" no-plot=2/1/[scenario-busy pointer-part(cpu-plot)]/[]/0/0"
expected_pointer_failure_summary+=" flat-plot=2/1/[scenario-busy pointer-part(cpu-plot)]/[]/0/0"
expected_pointer_failure_summary+=" sweep-refused=2/1/[$PERF_POINTER_SWEEP_START_REQUESTS]/[]/0/0"
expected_pointer_failure_summary+=" sweep-short=2/1/[$PERF_POINTER_SWEEP_START_REQUESTS window read read-cockpit"
expected_pointer_failure_summary+=" read-moment sweep-read]/[]/0/0"
expected_pointer_failure_summary+=" sweep-late=2/1/[$PERF_POINTER_SWEEP_START_REQUESTS window read read-cockpit"
expected_pointer_failure_summary+=" read-moment sweep-read]/[]/0/0"
expected_pointer_failure_summary+=" control-late=2/1/[scenario-busy pointer-part(cpu-plot) move(4,586.678)"
expected_pointer_failure_summary+=" at(4,586.678) part-hover(cpu-plot,false) attach-enabled"
expected_pointer_failure_summary+=" sweep(4,586.678,1.677852349,445,100,down) window read read-cockpit"
expected_pointer_failure_summary+=" sweep-read]/[]/0/0"
expected_pointer_failure_summary+=" parked-moved=2/1/[scenario-busy pointer-part(cpu-plot) move(1577.517,440)"
expected_pointer_failure_summary+=" at(1577.517,440) part-hover(cpu-plot,true) attach-moment attach-enabled window read"
expected_pointer_failure_summary+=" read-cockpit read-moment at(1577.517,440)]/[]/0/0"
check "nested: a pointer state stops perf with exit 2, naming it, when its pointer never arrives, its plot cannot be found or has no width, the shell refuses its sweep, its sweep made fewer than 445 steps by the end of the window or its last step more than the window's length after it started, or its parked pointer was found elsewhere after it, and keeps nothing under its name (needs jq)" \
  "$pointer_failure_summary" "$expected_pointer_failure_summary"

# The CPU plot's hover is read before each pointer state's window and after it, as the state names: hovered with the
# pointer on the plot (pointer-parked, pointer-sweep), not hovered with it off the cockpit (pointer-away, the control).
# A plot not hovered as named, before or after, stops perf with exit 2 naming the state and when, with nothing kept:
# before, no probe attached; after, the window measured but no record kept. A hover that cannot be read (the shell not
# answering, the plot area missing) stops it too, said to be a hover it could not judge, not a state set up otherwise.
PERF_POINTER_NOT_HOVERED_ANSWER="{\"verdict\":\"bad\",\"detail\":\"the monitor tile's CPU plot is not hovered, where"
PERF_POINTER_NOT_HOVERED_ANSWER+=" the pointer is to be on it\"}"
PERF_POINTER_HOVERED_ANSWER="{\"verdict\":\"bad\",\"detail\":\"the monitor tile's CPU plot is hovered, where the"
PERF_POINTER_HOVERED_ANSWER+=" pointer is to be off it\"}"
PERF_POINTER_HOVER_UNJUDGED_ANSWER='{"verdict":"could-not-judge","detail":"the nested shell did not answer part-hover"}'
pointer_hover_summary="parked-before=$(perf_pointer_failure_of \
  "perf: could not measure pointer-parked: it was not set up as named: before its window, the monitor tile's CPU plot is not hovered, where the pointer is to be on it" \
  pointer-parked "part-hover.1=$PERF_POINTER_NOT_HOVERED_ANSWER")"
pointer_hover_summary+=" sweep-after=$(perf_pointer_failure_of \
  "perf: could not measure pointer-sweep: it was not set up as named: after its window, the monitor tile's CPU plot is not hovered, where the pointer is to be on it" \
  pointer-sweep "part-hover.2=$PERF_POINTER_NOT_HOVERED_ANSWER")"
pointer_hover_summary+=" away-before=$(perf_pointer_failure_of \
  "perf: could not measure pointer-away: it was not set up as named: before its window, the monitor tile's CPU plot is hovered, where the pointer is to be off it" \
  pointer-away "part-hover.1=$PERF_POINTER_HOVERED_ANSWER")"
pointer_hover_summary+=" control-after=$(perf_pointer_failure_of \
  "perf: could not measure pointer-sweep-control: it was not set up as named: after its window, the monitor tile's CPU plot is hovered, where the pointer is to be off it" \
  pointer-sweep-control "part-hover.2=$PERF_POINTER_HOVERED_ANSWER")"
pointer_hover_summary+=" parked-unjudged=$(perf_pointer_failure_of \
  "perf: could not measure pointer-parked: could not judge the CPU plot's hover before its window: the nested shell did not answer part-hover" \
  pointer-parked "part-hover.1=$PERF_POINTER_HOVER_UNJUDGED_ANSWER")"
pointer_hover_summary+=" sweep-unjudged-after=$(perf_pointer_failure_of \
  "perf: could not measure pointer-sweep: could not judge the CPU plot's hover after its window: the nested shell did not answer part-hover" \
  pointer-sweep "part-hover.2=$PERF_POINTER_HOVER_UNJUDGED_ANSWER")"
pointer_hover_summary+=" not-set-up-wording=$(perf_pointer_measure_of pointer-parked \
  "part-hover.1=$PERF_POINTER_HOVER_UNJUDGED_ANSWER" | grep -c -F 'it was not set up as named')"
expected_pointer_hover_summary="parked-before=2/1/[scenario-busy pointer-part(cpu-plot) move(1577.517,440)"
expected_pointer_hover_summary+=" at(1577.517,440) part-hover(cpu-plot,true)]/[]/0/0"
expected_pointer_hover_summary+=" sweep-after=2/1/[$PERF_POINTER_SWEEP_START_REQUESTS window read read-cockpit"
expected_pointer_hover_summary+=" read-moment sweep-read at(1948.322,440) part-hover(cpu-plot,true)]/[]/0/0"
expected_pointer_hover_summary+=" away-before=2/1/[scenario-busy move(4,960) at(4,960) part-hover(cpu-plot,false)]/[]/0/0"
expected_pointer_hover_summary+=" control-after=2/1/[scenario-busy pointer-part(cpu-plot) move(4,586.678)"
expected_pointer_hover_summary+=" at(4,586.678) part-hover(cpu-plot,false) attach-enabled"
expected_pointer_hover_summary+=" sweep(4,586.678,1.677852349,445,100,down) window read read-cockpit sweep-read"
expected_pointer_hover_summary+=" at(4,1333.322) part-hover(cpu-plot,false)]/[]/0/0"
expected_pointer_hover_summary+=" parked-unjudged=2/1/[scenario-busy pointer-part(cpu-plot) move(1577.517,440)"
expected_pointer_hover_summary+=" at(1577.517,440) part-hover(cpu-plot,true)]/[]/0/0"
expected_pointer_hover_summary+=" sweep-unjudged-after=2/1/[$PERF_POINTER_SWEEP_START_REQUESTS window read read-cockpit"
expected_pointer_hover_summary+=" read-moment sweep-read at(1948.322,440) part-hover(cpu-plot,true)]/[]/0/0"
expected_pointer_hover_summary+=" not-set-up-wording=0"
check "nested: a pointer state whose CPU plot is not hovered as it names (hovered on the plot, not off the cockpit), before its window or after it, stops perf with exit 2 naming the state and when, and keeps nothing under its name; a hover it cannot read stops it the same way, worded as a hover it could not judge (needs jq)" \
  "$pointer_hover_summary" "$expected_pointer_hover_summary"

# The moment's draws at the pointer are counted on the plot alone, and a count perf cannot take stops it with exit 2
# naming the state, never a pass and never a count of 0: a moment the probe cannot find or that is not shown at the
# attach (the extension's object or tile missing, no pointer over the plot yet, the moment hidden), a moment gone by
# the read (built again during the window), an answer that says the moment is not shown at the attach or at the read
# (a hidden moment draws nothing at the pointer, so its 0 says nothing), a read with no whole count of draws or of
# dismisses, or a read that counted a dismiss during the window (the moment forgot its slot, so the next motion drew it
# again: its draws no longer show one a slot). Nothing is kept under the state's name; until a read answers ok the
# count may be attached, so perf's exit is left to end it (moment-attached=true), and once one has, it is not.
PERF_POINTER_MOMENT_NO_LINE_ANSWER='{"verdict":"could-not-judge","detail":"cannot count the moment draws: no moment"}'
PERF_POINTER_MOMENT_GONE_ANSWER='{"verdict":"could-not-judge","detail":"the moment counted from is gone"}'
PERF_POINTER_MOMENT_NO_COUNT_ANSWER='{"verdict":"ok","detail":"drew","pointerDraws":"many","isShown":true}'
PERF_POINTER_MOMENT_HIDDEN_AT_ATTACH_ANSWER='{"verdict":"ok","detail":"counting","isShown":false}'
PERF_POINTER_MOMENT_HIDDEN_AT_READ_ANSWER='{"verdict":"ok","detail":"drew 0 times","pointerDraws":0,"isShown":false}'
PERF_POINTER_MOMENT_DISMISSED_ANSWER='{"verdict":"ok","detail":"drew 150 times","pointerDraws":150,"dismisses":1,'
PERF_POINTER_MOMENT_DISMISSED_ANSWER+='"isShown":true}'
PERF_POINTER_MOMENT_NO_DISMISSES_ANSWER='{"verdict":"ok","detail":"drew 0 times","pointerDraws":0,"isShown":true}'
# perf_pointer_moment_failure_of <needle> <state> [<request>=<answer>...]: exit/needle count/requests/motion/
# moment-attached/records.
perf_pointer_moment_failure_of() {
  local failure_needle="$1" failure_output
  shift
  failure_output="$(perf_pointer_measure_of "$@")"
  printf '%s/%s/[%s]/[%s]/%s/%s' "$(sed -n -E 's/^exit=([0-9]+) .*/\1/p' <<<"$failure_output")" \
    "$(grep -c -F "$failure_needle" <<<"$failure_output")" \
    "$(sed -n -E 's/^exit=[0-9]+ requests=\[(.*) \] motion=.*/\1/p' <<<"$failure_output")" \
    "$(sed -n -E 's/.* motion=\[([^]]*)\] .*/\1/p' <<<"$failure_output")" \
    "$(sed -n -E 's/.* moment-attached=([a-z]+) .*/\1/p' <<<"$failure_output")" \
    "$(sed -n -E 's/.* records=([0-9]+\/[0-9]+)$/\1/p' <<<"$failure_output")"
}
PERF_POINTER_PARKED_SETTLED_REQUESTS="scenario-busy pointer-part(cpu-plot) move(1577.517,440) at(1577.517,440)"
PERF_POINTER_PARKED_SETTLED_REQUESTS+=" part-hover(cpu-plot,true) attach-moment"
pointer_moment_failure_summary="no-line=$(perf_pointer_moment_failure_of \
  "perf: could not measure pointer-parked: could not count its moment's draws: cannot count the moment draws: no moment" \
  pointer-parked "attach-moment=$PERF_POINTER_MOMENT_NO_LINE_ANSWER")"
pointer_moment_failure_summary+=" line-gone=$(perf_pointer_moment_failure_of \
  "perf: could not measure pointer-sweep: could not count its moment's draws: the moment counted from is gone" \
  pointer-sweep "read-moment=$PERF_POINTER_MOMENT_GONE_ANSWER")"
pointer_moment_failure_summary+=" no-count=$(perf_pointer_moment_failure_of \
  "perf: could not measure pointer-parked: could not count its moment's draws: the count read is not a whole number: 'many'" \
  pointer-parked "read-moment=$PERF_POINTER_MOMENT_NO_COUNT_ANSWER")"
pointer_moment_failure_summary+=" hidden-at-attach=$(perf_pointer_moment_failure_of \
  "perf: could not measure pointer-parked: could not count its moment's draws: the moment is not shown at the attach" \
  pointer-parked "attach-moment=$PERF_POINTER_MOMENT_HIDDEN_AT_ATTACH_ANSWER")"
pointer_moment_failure_summary+=" hidden-at-read=$(perf_pointer_moment_failure_of \
  "perf: could not measure pointer-sweep: could not count its moment's draws: the moment is not shown at the read" \
  pointer-sweep "read-moment=$PERF_POINTER_MOMENT_HIDDEN_AT_READ_ANSWER")"
dismissed_needle="perf: could not measure pointer-sweep: could not count its moment's draws: the moment was dismissed 1"
dismissed_needle+=" times during the window, so its 150 draws may hold a slot drawn again"
pointer_moment_failure_summary+=" dismissed=$(perf_pointer_moment_failure_of "$dismissed_needle" \
  pointer-sweep "read-moment=$PERF_POINTER_MOMENT_DISMISSED_ANSWER")"
pointer_moment_failure_summary+=" no-dismisses=$(perf_pointer_moment_failure_of \
  "perf: could not measure pointer-parked: could not count its moment's draws: the dismisses read are not a whole number: ''" \
  pointer-parked "read-moment=$PERF_POINTER_MOMENT_NO_DISMISSES_ANSWER")"
expected_pointer_moment_failure_summary="no-line=2/1/[$PERF_POINTER_PARKED_SETTLED_REQUESTS]/[]/true/0/0"
expected_pointer_moment_failure_summary+=" line-gone=2/1/[$PERF_POINTER_SWEEP_START_REQUESTS window read read-cockpit"
expected_pointer_moment_failure_summary+=" read-moment]/[]/true/0/0"
expected_pointer_moment_failure_summary+=" no-count=2/1/[$PERF_POINTER_PARKED_SETTLED_REQUESTS attach-enabled window"
expected_pointer_moment_failure_summary+=" read read-cockpit read-moment]/[]/false/0/0"
expected_pointer_moment_failure_summary+=" hidden-at-attach=2/1/[$PERF_POINTER_PARKED_SETTLED_REQUESTS]/[]/true/0/0"
expected_pointer_moment_failure_summary+=" hidden-at-read=2/1/[$PERF_POINTER_SWEEP_START_REQUESTS window read"
expected_pointer_moment_failure_summary+=" read-cockpit read-moment]/[]/false/0/0"
expected_pointer_moment_failure_summary+=" dismissed=2/1/[$PERF_POINTER_SWEEP_START_REQUESTS window read read-cockpit"
expected_pointer_moment_failure_summary+=" read-moment]/[]/false/0/0"
expected_pointer_moment_failure_summary+=" no-dismisses=2/1/[$PERF_POINTER_PARKED_SETTLED_REQUESTS attach-enabled"
expected_pointer_moment_failure_summary+=" window read read-cockpit read-moment]/[]/false/0/0"
check "nested: a moment's count perf cannot take or judge (no moment to count at the attach, the moment gone by the read, the moment not shown at the attach or at the read, a read with no whole count of draws or of dismisses, a dismiss counted during the window) stops perf with exit 2 naming the state, never a pass, keeps nothing under its name, and leaves perf's exit to end the count until a read has answered (needs jq)" \
  "$pointer_moment_failure_summary" "$expected_pointer_moment_failure_summary"

# perf --pointer ends with three verdict lines, the pointer's last, and the worst status: a broken budget (1) before
# one it could not judge (2), either before a pass (0). The pointer verdict takes visible-busy's record from the enabled
# states' as perf kept them. A run without --pointer prints no pointer line.
# perf_pointer_judgement_of <pointer run: true|false> <pointer records...>: judge_perf_run on the edge counts and the
# cockpit records as wanted, and those pointer records, each split into its count record, cockpit record and its
# motion (the steps and slots of its pointer and its moment's draws); prints exit/PASS lines/pointer lines.
perf_pointer_judgement_of() {
  local judgement_output
  # shellcheck disable=SC2016  # Expanded by the child bash.
  judgement_output="$(bash -c 'source "$1" || exit 99; PERF_IS_POINTER_RUN="$2"; count_records="$3"
    cockpit_record="$4"; shift 4
    PERF_DISABLED_MAJOR_COLLECTIONS=4; PERF_DISABLED_FRAMES=2
    mapfile -t PERF_ENABLED_STATE_RECORDS <<<"$count_records"
    PERF_COCKPIT_STATE_RECORDS=("$cockpit_record" "$cockpit_record" "$cockpit_record" "$cockpit_record")
    for pointer_record in "$@"; do
      read -r -a pointer_words <<<"$pointer_record"
      PERF_POINTER_COUNT_RECORDS+=("${pointer_words[*]:0:PERF_ENABLED_RECORD_WORD_COUNT}")
      PERF_POINTER_COCKPIT_RECORDS+=("${pointer_words[*]:PERF_ENABLED_RECORD_WORD_COUNT:PERF_COCKPIT_RECORD_WORD_COUNT}")
      PERF_POINTER_MOTION_RECORDS+=("${pointer_words[*]: -3}")
    done
    judge_perf_run' perf-pointer-judgement "$NESTED_SCRIPT" "$1" "$(printf '%s\n' "${PERF_VERDICT_EDGE_RECORDS[@]}")" \
    "$PERF_POINTER_WANTED_COCKPIT" "${@:2}" 2>&1)"
  printf '%s/%s/%s' "$?" "$(grep -c -E '^perf: (cockpit: |pointer: )?PASS: ' <<<"$judgement_output")" \
    "$(grep -c -E '^perf: pointer: ' <<<"$judgement_output")"
}
# visible-busy's edge record draws 4 frames beyond its 30 Samples, so a pointer-away of 35 is within it plus 1 and
# breaks its own bound alone.
PERF_POINTER_BREACH_RECORDS=("${PERF_POINTER_EDGE_RECORDS[@]}")
PERF_POINTER_BREACH_RECORDS[0]="$(pointer_record_of 35 0 0 -)"
pointer_judgement_summary="all-pass=$(perf_pointer_judgement_of true "${PERF_POINTER_EDGE_RECORDS[@]}")"
pointer_judgement_summary+=" pointer-breach=$(perf_pointer_judgement_of true "${PERF_POINTER_BREACH_RECORDS[@]}")"
pointer_judgement_summary+=" pointer-unjudgeable=$(perf_pointer_judgement_of true "${PERF_POINTER_EDGE_RECORDS[@]:0:3}")"
pointer_judgement_summary+=" without-pointer=$(perf_pointer_judgement_of false)"
check "nested: perf --pointer prints its pointer verdict after the count and cockpit verdicts, on visible-busy's record as kept, and exits with the worst of the three; a run without --pointer prints no pointer line" \
  "$pointer_judgement_summary" "all-pass=0/3/1 pointer-breach=1/2/1 pointer-unjudgeable=2/2/1 without-pointer=0/2/0"

# perf --pointer rests the pointer off the cockpit, at the rest point, before the disabled state, so that every state
# from there is measured with the pointer away, and measures the four pointer states after visible-busy; without
# --pointer, perf asks nothing of the pointer. A pointer that cannot be rested stops perf with exit 2 before any state,
# the rest point already kept for perf's exit to rest it again.
# perf_states_sequence_of <pointer run: true|false> [<the rest's verdict, default ok>]: the steps perf takes, then
# exit=<status> rest-point=[<the point kept for perf's exit>], and whether it said it could not rest the pointer.
perf_states_sequence_of() {
  local sequence_output
  # shellcheck disable=SC2016  # Expanded by the child bash.
  sequence_output="$(bash -c '
    source "$1" || exit 99
    PERF_IS_POINTER_RUN="$2"
    rest_verdict="$3"
    sequence_steps=""
    measure_perf_state() { sequence_steps+="$4 "; }
    measure_perf_pointer_state() { sequence_steps+="$4 "; }
    drive_nested_pointer() {
      sequence_steps+="rest($1,$2) "
      CHECK_VERDICT="$rest_verdict"
      CHECK_DETAIL="the pointer never reached ($1, $2)"
    }
    trap '"'"'printf "%sexit=%s rest-point=[%s]\n" "$sequence_steps" "$?" "$PERF_POINTER_REST_POINT"'"'"' EXIT
    measure_perf_states /nonexistent-run unix:path=/nonexistent 1 "4 960"
  ' perf-states-sequence "$NESTED_SCRIPT" "$1" "${2:-ok}" 2>&1)"
  printf '%s/%s' "$(grep -E 'exit=[0-9]+ rest-point=' <<<"$sequence_output")" \
    "$(grep -c -F 'perf could not rest the pointer off the cockpit, at (4, 960), before the disabled state: the pointer never reached (4, 960)' <<<"$sequence_output")"
}
expected_states_sequence="pointer=[rest(4,960) disabled covered-idle covered-busy topbar-hidden-covered visible-busy"
expected_states_sequence+=" pointer-away pointer-parked pointer-sweep-control pointer-sweep exit=0 rest-point=[4 960]/0]"
expected_states_sequence+=" without-pointer=[disabled covered-idle covered-busy topbar-hidden-covered visible-busy"
expected_states_sequence+=" exit=0 rest-point=[]/0]"
expected_states_sequence+=" rest-fails=[rest(4,960) exit=2 rest-point=[4 960]/1]"
check "nested: perf --pointer rests the pointer off the cockpit before the disabled state and measures the four pointer states after visible-busy; without --pointer it never moves the pointer; a rest that fails stops perf with exit 2 before any state, the rest point kept for its exit" \
  "pointer=[$(perf_states_sequence_of true)] without-pointer=[$(perf_states_sequence_of false)] rest-fails=[$(perf_states_sequence_of true could-not-judge)]" \
  "$expected_states_sequence"

# perf's exit, once it has moved the pointer, rests it off the cockpit again at the rest point it kept (a move, which
# also ends a sweep still running), after enabling the extension and showing the top bar; while a moment count may be
# attached (moment-probe.js), it ends that first, before the extension is enabled again. The busctl stub fails every
# call, and each step still runs. Before perf moves the pointer it asks nothing of the pointer, and with no count
# attached nothing of the moment.
# perf_pointer_put_back_of <rest point, or empty> [<whether a moment count may be attached: true|false>]: busctl
# calls/pointer moves to the rest point/the moment counts ended/end_perf_run's status.
perf_pointer_put_back_of() {
  local put_back_status
  : >"$NESTED_STUB_CALLS"
  # shellcheck disable=SC2016  # Expanded by the child bash, which plays perf.
  env "${LIVE_SETTINGS_BARRIER[@]}" PATH="$NESTED_STUB_BIN:$PATH" NESTED_STUB_CALLS="$NESTED_STUB_CALLS" \
    bash -c 'source "$1" || exit 99; PERF_ADDRESS="$2"; PERF_POINTER_REST_POINT="$3"; PERF_IS_MOMENT_ATTACHED="$4"
      end_perf_run 2>/dev/null' \
    perf-pointer-put-back "$NESTED_SCRIPT" "$PERF_CLEANUP_ADDRESS" "$1" "${2:-false}"
  put_back_status=$?
  printf '%s/%s/%s/%s' "$(grep -c '^busctl ' "$NESTED_STUB_CALLS")" \
    "$(grep -c -F "resourcePulseNestedPointer('move', {\"x\":4,\"y\":960});" "$NESTED_STUB_CALLS")" \
    "$(grep -c -F "resourcePulseMomentProbe('detach-moment', {});" "$NESTED_STUB_CALLS")" "$put_back_status"
}
check "nested: perf's exit rests the pointer at its rest point (one more request, a move, after the extension's two) once perf has moved it, and ends a moment count that may be attached (one more, a detach); it asks nothing of the pointer before, nor of the moment with no count attached" \
  "moved=$(perf_pointer_put_back_of '4 960') not-moved=$(perf_pointer_put_back_of '') counting=$(perf_pointer_put_back_of '4 960' true)" \
  "moved=3/1/0/0 not-moved=2/0/0/0 counting=4/1/1/0"

# This table's own total. The guide states it.
EXPECTED_ROWS=68

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
if (( PASS + FAIL != EXPECTED_ROWS )); then
  printf '\033[1;31m✗\033[0m row total: expected %d, ran %d — a check did not run\n' \
    "$EXPECTED_ROWS" "$((PASS + FAIL))"
  FAIL=$((FAIL + 1))
fi
(( FAIL == 0 ))
