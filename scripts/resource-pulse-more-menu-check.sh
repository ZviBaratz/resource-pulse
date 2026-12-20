#!/usr/bin/env bash
#
# scripts/resource-pulse-more-menu-check.sh
# =========================================
#
# Checks the menu of the cockpit's "+N more" lines in a real nested GNOME Shell, with a real pointer and keyboard of
# the nested seat: that a click on the line opens it, listing what the line stands for; that Esc, a click away and a
# press on the line each close it and give the shell's grab back; that a click soon after such a press opens it again;
# that a long list opens on the side with room for it, inside the work area, and scrolls; and where the menu stays when
# its line moves (noted, not judged).
#
# Two nested runs, one after the other, each started here with resource-pulse-nested.sh and stopped here:
#
#   small-monitor     1280x720, where a group of Sessions overflows and Connections is a list
#   default-monitor   the harness's default size, where Connections is one line
#
# Each step prints one line: its verdict, its name and what was read. ok; bad, the extension did something else;
# could-not-judge, what the step needed was not there, or the shell was too late to tell, which is never a pass; noted,
# a reading nobody judges, counted on a line of its own. A menu that opens or closes between two answers with nothing
# sent in between is a bad step of its own. What a step opened, moved or served is put back before the next one. How
# many steps a whole run judges is held here (WHOLE_RUN_STEP_COUNT), so one that silently did not run is not a pass.
#
# After each run its shell's log is read: an error or a warning of the extension, or a reparenting warning of the
# toolkit, is a bad step; a call of the extension that timed out, or a toolkit critical nothing ties to it, is one that
# could not be judged.
#
# The records folder gets a folder a run, with the lines (steps.txt), every answer of the shell (answers.jsonl), the
# screenshots, the shell's log (shell.log) and the extension's errors in it (extension-errors.txt), and what start and
# stop said. A folder that holds an earlier check's records is refused.
#
# It needs no GPU and no logged-in session: every step reads the shell's state, never a frame, and every wait is a
# number of reads.
#
# Usage: resource-pulse-more-menu-check.sh <records folder>
#
# Environment: what resource-pulse-nested.sh start reads: RESOURCE_PULSE_NESTED_BASE, the folder its runs go to, and
# RESOURCE_PULSE_NESTED_LIFETIME_SECONDS, which must outlast a run's steps (about a minute, longer on a slow machine).
# An inherited RESOURCE_PULSE_NESTED_DIR is not used: the check acts only on the runs it starts.
#
# Its last line is "check more-menu: <n> ok, <n> bad, <n> could not judge".
# Exit: 0 every step ran and is ok; 1 a step is bad; 2 a step could not be judged or did not run, or the check could not
# run (1 wins).

set -uo pipefail

SCRIPTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly SCRIPTS_DIR
readonly NESTED_SCRIPT_PATH="$SCRIPTS_DIR/resource-pulse-nested.sh"
readonly NESTED_TESTS_DIR="$SCRIPTS_DIR/../gnome-shell/tests/nested"
# Sent with every request, in this order (resource-pulse-more-menu-ask-lib.sh).
# shellcheck disable=SC2034  # Read by the ask library.
readonly CHECK_TOOLS_JS_PATH="$NESTED_TESTS_DIR/cockpit-check-tools.js"
# shellcheck disable=SC2034  # Read by the ask library.
readonly MENU_CHECK_JS_PATH="$NESTED_TESTS_DIR/more-menu-check.js"

readonly EXIT_BAD=1
readonly EXIT_UNJUDGED=2

readonly SMALL_MONITOR_RUN='small-monitor'
readonly DEFAULT_MONITOR_RUN='default-monitor'
readonly SMALL_MONITOR_SIZE='1280x720'
# The group whose "+N more" the fixture shows on the small monitor: the tile lists fewer rows of the least urgent groups
# first, so the groups below it are bare headings there, and it is the one that lists some of its rows and not all.
readonly SMALL_MONITOR_SESSIONS_GROUP='working'
readonly REQUIRED_TOOLS=(jq setsid awk)

# How many steps the two runs judge when each does what it should, so every one ok; a noted one is not among them.
readonly WHOLE_RUN_STEP_COUNT=59
# In place of a number: a caller that sources the check and replaces its lists of steps says so with it.
readonly ANY_STEP_COUNT='any'
EXPECTED_STEP_COUNT="$WHOLE_RUN_STEP_COUNT"

# What `start` says of its run, in start.log, and the mark of a run that `stop` stopped, in its directory.
readonly START_RUN_DIRECTORY_SED='s/^.*; run directory: //p'
readonly NESTED_STOPPED_MARKER='state/stopped'
readonly NESTED_RUN_VALUES='state/run.values'
readonly SHELL_LOG_RELATIVE_PATH='log/shell.log'
readonly RENDERER_LINE_PATTERN='Created [A-Za-z]+ renderer.*'

# The extension's own warnings in the shell's log, beside the errors resource-pulse-nested.sh shell_log_faults finds:
# each says that something of the extension's failed. A nested session has no systemd, so its calls of StartUnit fail in
# every run, and are no fault. A call that timed out says as much of a slow machine as of the extension.
readonly EXTENSION_WARNING_PATTERN='-WARNING \*\*: ([0-9:.]+: )?resource-pulse:'
readonly EXPECTED_WARNING_PATTERN='StartUnit [^ ]+ failed: GDBus\.Error:org\.freedesktop\.DBus\.Error\.NameHasNoOwner'
readonly TIMED_OUT_CALL_PATTERN='Timeout was reached'
# What leads a line of extension-errors.txt that could not be judged: shell_log_faults' own kind for a toolkit critical
# no stack ties to the extension, and the check's for a call that timed out. Every other line is a fault.
readonly UNATTRIBUTED_LINE_LEAD='unattributed: '
readonly TIMED_OUT_LINE_LEAD='timed-out: '
readonly SHOWN_LOG_FAULTS_LIMIT=20

# shellcheck source=SCRIPTDIR/resource-pulse-nested-wait-lib.sh
source "$SCRIPTS_DIR/resource-pulse-nested-wait-lib.sh" || exit "$EXIT_UNJUDGED"
# shellcheck source=SCRIPTDIR/resource-pulse-more-menu-ask-lib.sh
source "$SCRIPTS_DIR/resource-pulse-more-menu-ask-lib.sh" || exit "$EXIT_UNJUDGED"
# shellcheck source=SCRIPTDIR/resource-pulse-more-menu-press-lib.sh
source "$SCRIPTS_DIR/resource-pulse-more-menu-press-lib.sh" || exit "$EXIT_UNJUDGED"
# shellcheck source=SCRIPTDIR/resource-pulse-more-menu-fixture-lib.sh
source "$SCRIPTS_DIR/resource-pulse-more-menu-fixture-lib.sh" || exit "$EXIT_UNJUDGED"
# shellcheck source=SCRIPTDIR/resource-pulse-more-menu-place-steps-lib.sh
source "$SCRIPTS_DIR/resource-pulse-more-menu-place-steps-lib.sh" || exit "$EXIT_UNJUDGED"
# shellcheck source=SCRIPTDIR/resource-pulse-more-menu-change-steps-lib.sh
source "$SCRIPTS_DIR/resource-pulse-more-menu-change-steps-lib.sh" || exit "$EXIT_UNJUDGED"

RECORDS_PATH=''
# The run under way: its name, its folder in the records, and whether a start was launched and not yet stopped.
RUN_NAME=''
RUN_RECORDS_PATH=''
IS_RUN_STARTED=false
IS_SHELL_LOG_JUDGED=false
# A nested run that did not stop: no other is started beside it.
IS_RUN_LEFT_RUNNING=false
# The "+N more" lines on screen when a run's steps begin, as a JSON array, and the form Connections shows then.
SHOWN_PLACES='[]'
CONNECTIONS_FORM=''

#######################################
# Print the directory of the nested run `start` names in its log; nothing when it names none.
#######################################
started_run_directory() {
    sed -n "$START_RUN_DIRECTORY_SED" "$RUN_RECORDS_PATH/start.log" 2>/dev/null | head -1
}

#######################################
# Start the run's nested shell, and wait until its extension is active and nothing is open or grabbed.
# Arguments:
#   $@ - options of resource-pulse-nested.sh start, beside --replay
# Returns:
#   0 when the steps can begin; 1 with a step not judged
#######################################
start_run() {
    local run_directory extension_state renderer_line start_step="$RUN_NAME: the start"
    record_line "$RUN_NAME: start $(date '+%F %T') with: --replay${*:+ $*}"
    IS_RUN_STARTED=true
    # In a session of its own, so a signal to the check's process group never ends a start before it named its run.
    setsid --wait "$NESTED_SCRIPT_PATH" start --replay "$@" > "$RUN_RECORDS_PATH/start.log" 2>&1
    run_directory="$(started_run_directory)"
    if [[ ! -d "$run_directory" ]]; then
        could_not_judge "$start_step" "start failed: $(tail -3 "$RUN_RECORDS_PATH/start.log" | tr '\n' ' ')"
        return 1
    fi
    export RESOURCE_PULSE_NESTED_DIR="$run_directory"
    renderer_line="$(grep -m1 -oE "$RENDERER_LINE_PATTERN" "$run_directory/$SHELL_LOG_RELATIVE_PATH" 2>/dev/null)"
    record_line "renderer: ${renderer_line:-the log of the shell names none}"
    if ! grep -q '^cockpit-fixture=' "$run_directory/$NESTED_RUN_VALUES" 2>/dev/null; then
        could_not_judge "$start_step" 'the cockpit does not serve the fixture, so no click is sent'
        return 1
    fi
    if ! extension_state="$(wait_for_active_extension "$NESTED_SCRIPT_PATH")"; then
        could_not_judge "$start_step" "the extension did not become active: its state is $extension_state"
        return 1
    fi
    reach_start_state "$start_step"
}

#######################################
# Wait for the state the steps start from: a cockpit drawn, no window, no overview, no menu and nothing grabbed. The
# overview is left.
# Arguments:
#   $1 - the step, for the line of a state not reached
# Returns:
#   0 when it is reached; 1 with a step not judged
#######################################
reach_start_state() {
    local attempt
    for (( attempt = 0; attempt < FIXTURE_ATTEMPTS; attempt++ )); do
        ask start-state
        if jq -e '.verdict == "ok" and .windowCount == 0 and (.isOverviewVisible or .isOpen | not)
                and .grabFaults == []' <<< "$ANSWER" > /dev/null 2>&1; then
            record_line "start state: $ANSWER"
            sleep "$SETTLE_SECONDS"
            return 0
        fi
        [[ "$(answer_field isOverviewVisible)" != true ]] || ask leave-overview
        sleep "$POLL_INTERVAL_SECONDS"
    done
    ask start-state
    could_not_judge "$1" "not the state the steps start from: ${ANSWER:-$DETAIL}"
    return 1
}

#######################################
# Stop the nested run the check started, if any, and keep its shell's log. A start that named no directory stopped its
# own run.
# Returns:
#   0 when none is left running; 1 with a step not judged
#######################################
stop_run() {
    local run_directory stop_status=0 stop_log_path="$RUN_RECORDS_PATH/stop.log"
    [[ "$IS_RUN_STARTED" == true ]] || return 0
    unset RESOURCE_PULSE_NESTED_DIR
    run_directory="$(started_run_directory)"
    if [[ -d "$run_directory" && ! -e "$run_directory/$NESTED_STOPPED_MARKER" ]]; then
        RESOURCE_PULSE_NESTED_DIR="$run_directory" setsid --wait "$NESTED_SCRIPT_PATH" stop > "$stop_log_path" 2>&1
        stop_status=$?
    fi
    # Not before the stop took: a signal that cut this short finds the run still to stop.
    IS_RUN_STARTED=false
    [[ -d "$run_directory" ]] || return 0
    # After the stop, so it holds the shell's last lines.
    cp "$run_directory/$SHELL_LOG_RELATIVE_PATH" "$RUN_RECORDS_PATH/shell.log" 2>> "$stop_log_path"
    [[ ! -e "$run_directory/$NESTED_STOPPED_MARKER" ]] || return 0
    IS_RUN_LEFT_RUNNING=true
    could_not_judge "$RUN_NAME: the stop" \
        "the nested run did not stop (status $stop_status): $(tail -2 "$stop_log_path" | tr '\n' ' ')"
    return 1
}

#######################################
# Print what is wrong in a shell's log, each line led by its kind: the extension's errors and the toolkit's reparenting
# warnings, as resource-pulse-nested.sh shell_log_faults prints them for check cockpit's log step, then the extension's
# own warnings but the expected ones.
# Arguments:
#   $1 - the log
# Returns:
#   non-zero when the log could not be read
#######################################
shell_log_errors_in() {
    # shellcheck disable=SC2016  # The other shell's own names.
    bash -c 'source "$1" && shell_log_faults "$2" 0 "$EXTENSION_LOG_FAULT_KIND,$CLUTTER_LOG_FAULT_KIND"' bash \
        "$NESTED_SCRIPT_PATH" "$1" || return 1
    grep -E -- "$EXTENSION_WARNING_PATTERN" "$1" | grep -vE -- "$EXPECTED_WARNING_PATTERN" \
        | sed -e "/$TIMED_OUT_CALL_PATTERN/s/^/$TIMED_OUT_LINE_LEAD/" -e "/$TIMED_OUT_CALL_PATTERN/!s/^/extension: /"
    return 0
}

#######################################
# The lines of a run's extension-errors.txt with one lead, as a step not judged; nothing with none.
# Arguments:
#   $1 - the step
#   $2 - the lead
#   $3 - what such a line is, after how many there are
#######################################
could_not_judge_log_lines() {
    local line_count
    line_count="$(grep -c "^$2" "$RUN_RECORDS_PATH/extension-errors.txt")"
    (( line_count == 0 )) || could_not_judge "$1" \
        "$line_count $3: $(grep -m1 "^$2" "$RUN_RECORDS_PATH/extension-errors.txt")"
}

#######################################
# Judge the log of the run just stopped, and keep what is wrong in it in extension-errors.txt (shell_log_errors_in). A
# fault makes a bad step; with none, a line that is no step says so. A log that is missing, empty or unreadable could
# not be judged, and nor could a toolkit critical no stack ties to the extension, or a call of it that timed out.
#######################################
judge_shell_log() {
    local log_path="$RUN_RECORDS_PATH/shell.log" errors_path="$RUN_RECORDS_PATH/extension-errors.txt"
    local log_step="$RUN_NAME: the shell's log" fault_lines
    IS_SHELL_LOG_JUDGED=true
    if [[ ! -s "$log_path" ]] \
        || ! shell_log_errors_in "$log_path" > "$errors_path" 2>> "$RUN_RECORDS_PATH/stop.log"; then
        could_not_judge "$log_step" "it could not be read, so the extension's errors are not counted"
        return
    fi
    fault_lines="$(grep -vE "^($UNATTRIBUTED_LINE_LEAD|$TIMED_OUT_LINE_LEAD)" "$errors_path")"
    if [[ -z "$fault_lines" ]]; then
        record_line "$RUN_NAME: the extension's errors in the shell's log: 0 (in extension-errors.txt)"
    else
        VERDICT="$BAD_VERDICT"
        DETAIL="$(wc -l <<< "$fault_lines") error(s) of the extension, reparenting warnings included"
        DETAIL+=' (in extension-errors.txt)'
        judge "$log_step"
        record_line "$(head -n "$SHOWN_LOG_FAULTS_LIMIT" <<< "$fault_lines")"
    fi
    could_not_judge_log_lines "$log_step" "$UNATTRIBUTED_LINE_LEAD" \
        'toolkit critical(s) that no stack ties to the extension'
    could_not_judge_log_lines "$log_step" "$TIMED_OUT_LINE_LEAD" 'call(s) of the extension that timed out'
}

#######################################
# Begin a run's records: every line from here on is kept in its steps.txt.
# Arguments:
#   $1 - the run's name
#######################################
begin_run_records() {
    RUN_NAME="$1"
    RUN_RECORDS_PATH="$RECORDS_PATH/$1"
    IS_SHELL_LOG_JUDGED=false
    # Another shell, which starts with no menu open: what the last one's menu was says nothing of it.
    MENU_STATE="$MENU_CLOSED"
    EXPECTED_MENU_CHANGES="$NO_MENU_CHANGE"
    mkdir "$RUN_RECORDS_PATH" && return 0
    RUN_RECORDS_PATH=''
    could_not_judge "$RUN_NAME" "its records folder could not be made in $RECORDS_PATH"
    return 1
}

#######################################
# One run, from its start to its stop and the reading of its log.
# Arguments:
#   $1 - its name
#   $2 - the function that does its steps
#   $3... - options of resource-pulse-nested.sh start, beside --replay
#######################################
check_on_monitor() {
    local steps_function="$2"
    begin_run_records "$1" || return
    shift 2
    if start_run "$@"; then
        "$steps_function"
    fi
    end_run
}

#######################################
# Stop the run under way and judge its log, once. A run whose start named no directory has none.
#######################################
end_run() {
    stop_run
    [[ -n "$(started_run_directory)" && "$IS_SHELL_LOG_JUDGED" == false ]] && judge_shell_log
}

#######################################
# Wait for the "+N more" lines of a run, Connections' among them, whose mounts can come after the sessions: sets
# SHOWN_PLACES and CONNECTIONS_FORM. A line still missing is the steps' to say.
# Arguments:
#   $1 - the form Connections is meant to show on this monitor
#######################################
read_places() {
    local expected_form="$1" attempt
    for (( attempt = 0; attempt < FIXTURE_ATTEMPTS; attempt++ )); do
        ask places
        ! shows_connections_line || break
        sleep "$POLL_INTERVAL_SECONDS"
    done
    SHOWN_PLACES="$(answer_field places)"
    CONNECTIONS_FORM="$(answer_field connectionsForm)"
    record_line "places: ${DETAIL:-none}; Connections is a ${CONNECTIONS_FORM:-form not read}"
    [[ "$CONNECTIONS_FORM" == "$expected_form" ]] || could_not_judge "Connections $expected_form" \
        "Connections is a ${CONNECTIONS_FORM:-form not read} on $RUN_NAME, not a $expected_form"
}

#######################################
# Succeed when the last answer, to places, has Connections' line.
#######################################
shows_connections_line() {
    jq -e 'any(.places[]; .place.kind == "connections")' <<< "$ANSWER" > /dev/null 2>&1
}

#######################################
# Succeed when a place's line was on screen as the steps began (read_places); else a step not judged says it was not,
# and its steps are left out.
# Arguments:
#   $1 - the place, as JSON
#   $2 - the place, in words
#######################################
require_place() {
    jq -e --argjson place "$1" 'any(.[]; .place == $place)' <<< "${SHOWN_PLACES:-[]}" > /dev/null 2>&1 && return 0
    could_not_judge "$2" "no \"+N more\" of it is on screen on $RUN_NAME, so none of its steps ran"
    return 1
}

#######################################
# The steps on the small monitor: Sessions' line and Connections' list.
#######################################
small_monitor_steps() {
    local group="$SMALL_MONITOR_SESSIONS_GROUP" has_sessions_line=false has_connections_line=false
    read_places "$CONNECTIONS_LIST_FORM"
    require_place "$(sessions_place "$group")" "Sessions $group" && has_sessions_line=true
    require_place "$CONNECTIONS_PLACE" "Connections $CONNECTIONS_FORM" && has_connections_line=true
    [[ "$has_sessions_line" == false ]] || place_steps "$(sessions_place "$group")" sessions
    [[ "$has_connections_line" == false ]] || place_steps "$CONNECTIONS_PLACE" "connections-$CONNECTIONS_FORM"
    [[ "$has_sessions_line" == false ]] || long_sessions_steps "$group"
    [[ "$has_connections_line" == false ]] || long_connections_steps "$CONNECTIONS_FORM"
    [[ "$has_sessions_line" == false ]] || moving_sessions_steps "$group"
    [[ "$has_connections_line" == false ]] || moving_connections_steps "$CONNECTIONS_FORM"
    hover_step
}

#######################################
# The steps on the default monitor: Connections' line.
#######################################
default_monitor_steps() {
    read_places "$CONNECTIONS_LINE_FORM"
    if require_place "$CONNECTIONS_PLACE" "Connections $CONNECTIONS_FORM"; then
        place_steps "$CONNECTIONS_PLACE" "connections-$CONNECTIONS_FORM"
        long_connections_steps "$CONNECTIONS_FORM"
        moving_connections_steps "$CONNECTIONS_FORM"
    fi
    hover_step
}

#######################################
# With every step that ran ok, hold how many ran: another number than EXPECTED_STEP_COUNT is a step not judged. After a
# step that was bad or could not be judged, that step says why others did not run.
#######################################
judge_step_count() {
    (( BAD_COUNT == 0 && UNJUDGED_COUNT == 0 )) || return 0
    [[ "$EXPECTED_STEP_COUNT" == "$ANY_STEP_COUNT" || "$OK_COUNT" == "$EXPECTED_STEP_COUNT" ]] \
        || could_not_judge 'the whole check' \
        "it judged $OK_COUNT steps, not $EXPECTED_STEP_COUNT, with nothing to say why"
}

#######################################
# Print how many steps were only noted, then the check's last line.
# Returns:
#   the check's exit status: 0, EXIT_BAD or EXIT_UNJUDGED
#######################################
conclude() {
    judge_step_count
    printf 'noted, judged by nothing: %d\n' "$NOTED_COUNT"
    printf 'check more-menu: %d ok, %d bad, %d could not judge\n' "$OK_COUNT" "$BAD_COUNT" "$UNJUDGED_COUNT"
    (( BAD_COUNT == 0 )) || return "$EXIT_BAD"
    (( UNJUDGED_COUNT == 0 && OK_COUNT > 0 )) || return "$EXIT_UNJUDGED"
}

#######################################
# The trap of a signal that ends the check: the run under way is stopped, its log kept, and the check concluded as far
# as it came, with one step not judged. It never starts another run.
# Arguments:
#   $1 - the signal's name
#######################################
# shellcheck disable=SC2317,SC2329  # Called by the traps main sets.
end_on_signal() {
    trap '' TERM INT HUP
    could_not_judge "${RUN_NAME:-the check}: the run" "stopped by $1 while it ran"
    end_run
    conclude
    exit "$?"
}

#######################################
# Refuse to run: the reason on stderr.
# Arguments:
#   $* - the reason
#######################################
refuse() {
    printf '%s: %s\n' "$(basename "$0")" "$*" >&2
    exit "$EXIT_UNJUDGED"
}

main() {
    local tool run_name
    [[ $# -eq 1 && "$1" != -* && -n "$1" ]] || refuse "usage: $(basename "$0") <records folder>"
    for tool in "${REQUIRED_TOOLS[@]}"; do
        command -v "$tool" > /dev/null || refuse "$tool is not on PATH"
    done
    if ! mkdir -p -- "$1" || ! RECORDS_PATH="$(cd -- "$1" && pwd -P)" || [[ ! -w "$RECORDS_PATH" ]]; then
        refuse "cannot write the records folder $1"
    fi
    for run_name in "$SMALL_MONITOR_RUN" "$DEFAULT_MONITOR_RUN"; do
        [[ ! -e "$RECORDS_PATH/$run_name" ]] || refuse "$RECORDS_PATH holds an earlier check's records: $run_name"
    done
    unset RESOURCE_PULSE_NESTED_DIR
    trap 'end_on_signal TERM' TERM
    trap 'end_on_signal INT' INT
    trap 'end_on_signal HUP' HUP
    trap stop_run EXIT
    check_on_monitor "$SMALL_MONITOR_RUN" small_monitor_steps --monitor-size "$SMALL_MONITOR_SIZE"
    if [[ "$IS_RUN_LEFT_RUNNING" == true ]]; then
        begin_run_records "$DEFAULT_MONITOR_RUN" \
            && could_not_judge "$DEFAULT_MONITOR_RUN" "not started: $SMALL_MONITOR_RUN's nested run did not stop"
    else
        check_on_monitor "$DEFAULT_MONITOR_RUN" default_monitor_steps
    fi
    conclude
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
    main "$@"
    exit "$?"
fi
