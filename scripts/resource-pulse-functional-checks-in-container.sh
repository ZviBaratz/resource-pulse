#!/usr/bin/env bash
#
# scripts/resource-pulse-functional-checks-in-container.sh
# ========================================================
#
# The part of scripts/resource-pulse-functional-checks.sh that runs inside its container: each check asked for, one
# after the other, in a nested GNOME Shell of its own drawn by the CPU, then one line a check with its verdict.
#
#   cockpit     scripts/resource-pulse-nested.sh check cockpit --no-budgets, in a run started with --gc-log --replay
#               --checks fixture
#   more-menu   scripts/resource-pulse-more-menu-check.sh: the menu of a "+N more" line
#
# A check passes only with exit 0 and a closing line that counts at least one step, none bad and none that could not be
# judged: a check that judged nothing is never a pass.
#
# The records folder gets a folder a check, named after it, with its lines (check.txt), its screenshots and its logs;
# environment.txt, what drew; and nested-runs/, what each nested run kept in its own folder, which dies with the
# container: copied after each check and on a TERM too, so a start that failed can be looked into without another run.
#
# Usage: resource-pulse-functional-checks-in-container.sh <records folder> <check>...
# Exit: 0 every check passed, 1 one found a fault, 2 one could not run or could not judge a step (1 wins)

set -uo pipefail

SCRIPTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly SCRIPTS_DIR
readonly NESTED_SCRIPT_PATH="$SCRIPTS_DIR/resource-pulse-nested.sh"
readonly MORE_MENU_CHECK_PATH="$SCRIPTS_DIR/resource-pulse-more-menu-check.sh"
readonly WAIT_LIB_PATH="$SCRIPTS_DIR/resource-pulse-nested-wait-lib.sh"

readonly EXIT_FAULT_FOUND=1
readonly EXIT_NOT_JUDGED=2
readonly EXIT_TERMINATED=143
# The internal stage that runs one check; not for a caller.
readonly ONE_CHECK_STAGE=__one-check

# One `check cockpit` without its measured step takes about three minutes, and the menu's check about two; a slower
# machine gets four times that. A check past it is ended, and could not judge.
readonly CHECK_TIMEOUT_SECONDS=900
readonly CHECK_KILL_AFTER_SECONDS=30
# Longer than the check it serves, so a run never ends under its check.
readonly COCKPIT_RUN_LIFETIME_SECONDS=1200
# What a nested run keeps in its own folder.
readonly NESTED_RUN_RECORD_FOLDERS=(log state shots)
# The file a nested run writes in its own folder once it has ended.
readonly NESTED_RUN_ENDED_MARKER=state/ended
readonly NESTED_BASE_PATH="${XDG_RUNTIME_DIR:?the container sets it}/rp"

# shellcheck source=SCRIPTDIR/resource-pulse-nested-wait-lib.sh
source "$WAIT_LIB_PATH" || { printf 'cannot source %s\n' "$WAIT_LIB_PATH" >&2; exit "$EXIT_NOT_JUDGED"; }

RECORDS_PATH=""
# The check under way, a child in the background so that a TERM is taken at once.
CHECK_PID=""

#######################################
# Copy what every nested run so far kept into the records. A socket or a pipe among it is left out.
#######################################
keep_nested_run_records() {
    local run_path record_folder kept_path
    for run_path in "$NESTED_BASE_PATH"/rpn.*/; do
        [[ -d "$run_path" ]] || continue
        kept_path="$RECORDS_PATH/nested-runs/$(basename "$run_path")"
        mkdir -p "$kept_path" || return 1
        for record_folder in "${NESTED_RUN_RECORD_FOLDERS[@]}"; do
            [[ -d "$run_path/$record_folder" ]] || continue
            # Files alone: the log and state of a run that is under way change while they are copied.
            (cd "$run_path" && find "$record_folder" -type f -exec cp --parents -t "$kept_path" -- {} + 2>/dev/null)
        done
    done
    return 0
}

#######################################
# Stop every nested run that has not ended: a check its time limit ended has not stopped its own, and the next check is
# not judged beside another's shell.
#######################################
stop_live_nested_runs() {
    local run_path
    for run_path in "$NESTED_BASE_PATH"/rpn.*/; do
        [[ -d "$run_path" && ! -e "$run_path/$NESTED_RUN_ENDED_MARKER" ]] || continue
        RESOURCE_PULSE_NESTED_DIR="${run_path%/}" "$NESTED_SCRIPT_PATH" stop > /dev/null 2>&1
    done
}

#######################################
# End on a TERM: the check under way with it, and its records kept.
#######################################
# shellcheck disable=SC2317,SC2329  # Called by the trap.
end_on_signal() {
    trap '' TERM INT
    [[ -n "$CHECK_PID" ]] && kill -TERM "$CHECK_PID" 2>/dev/null
    keep_nested_run_records
    exit "$EXIT_TERMINATED"
}

#######################################
# What draws here, for the records: a difference between two runs starts with a difference between these lines.
#######################################
write_environment() {
    {
        gnome-shell --version
        printf 'libmutter %s\n' "$(dpkg-query -W -f '${Version}' 'libmutter-*-0' 2>/dev/null)"
        printf 'Mesa %s\n' "$(dpkg-query -W -f '${Version}' libgl1-mesa-dri)"
        printf 'renderer: %s\n' "$(eglinfo -B -p surfaceless 2>/dev/null | sed -n 's/^OpenGL core profile renderer: //p')"
        printf 'CPUs: %s\n' "$(nproc)"
        printf 'cgroup CPU limit: %s\n' "$(cat /sys/fs/cgroup/cpu.max 2>/dev/null || echo unread)"
        printf 'cgroup memory limit: %s\n' "$(cat /sys/fs/cgroup/memory.max 2>/dev/null || echo unread)"
    } > "$RECORDS_PATH/environment.txt" 2>&1
}

#######################################
# The cockpit's check, from its run's start to its stop. Its own exit status, or EXIT_NOT_JUDGED when the run does not
# start or its extension never becomes active.
# Arguments:
#   $1 - the check's records folder
#######################################
run_cockpit_check() {
    local check_records_path="$1" run_path extension_state check_status
    RESOURCE_PULSE_NESTED_LIFETIME_SECONDS="$COCKPIT_RUN_LIFETIME_SECONDS" \
        "$NESTED_SCRIPT_PATH" start --gc-log --replay --checks fixture > "$check_records_path/start.txt" 2>&1
    run_path="$(sed -n 's/^.*; run directory: //p' "$check_records_path/start.txt" | head -1)"
    if [[ ! -d "$run_path" ]]; then
        printf 'the nested shell did not start:\n'
        tail -5 "$check_records_path/start.txt"
        return "$EXIT_NOT_JUDGED"
    fi
    export RESOURCE_PULSE_NESTED_DIR="$run_path"
    if extension_state="$(wait_for_active_extension "$NESTED_SCRIPT_PATH")"; then
        "$NESTED_SCRIPT_PATH" check cockpit --no-budgets
        check_status=$?
    else
        printf "the extension did not become active: its state is %s\n" "$extension_state"
        check_status="$EXIT_NOT_JUDGED"
    fi
    find "$run_path/shots" -name '*.png' -exec cp -t "$check_records_path" -- {} +
    "$NESTED_SCRIPT_PATH" stop > "$check_records_path/stop.txt" 2>&1
    unset RESOURCE_PULSE_NESTED_DIR
    return "$check_status"
}

#######################################
# One check's verdict, from its status and its closing line.
# Arguments:
#   $1 - the check's exit status
#   $2 - the file with its lines
# Outputs:
#   "passed", "found a fault" or "could not judge", then the closing line or that there was none
# Returns:
#   0, EXIT_FAULT_FOUND or EXIT_NOT_JUDGED
#######################################
judge_check() {
    local check_status="$1" closing_line ok_count bad_count unjudged_count
    closing_line="$(grep -E '^check [a-z-]+: [0-9]+ ok, [0-9]+ bad, [0-9]+ could not judge$' "$2" | tail -1)"
    if [[ -z "$closing_line" ]]; then
        printf 'could not judge (status %s, no closing line)' "$check_status"
        return "$EXIT_NOT_JUDGED"
    fi
    read -r ok_count bad_count unjudged_count \
        <<< "$(sed -E 's/^check [a-z-]+: ([0-9]+) ok, ([0-9]+) bad, ([0-9]+) .*/\1 \2 \3/' <<< "$closing_line")"
    if (( check_status == EXIT_FAULT_FOUND || bad_count > 0 )); then
        printf 'found a fault (%s)' "$closing_line"
        return "$EXIT_FAULT_FOUND"
    fi
    if (( check_status != 0 || ok_count == 0 || unjudged_count > 0 )); then
        printf 'could not judge (status %s, %s)' "$check_status" "$closing_line"
        return "$EXIT_NOT_JUDGED"
    fi
    printf 'passed (%s)' "$closing_line"
}

#######################################
# Run one check by its name and print its verdict line.
# Arguments:
#   $1 - cockpit or more-menu
# Returns:
#   judge_check's status
#######################################
run_check() {
    local check_name="$1" check_records_path="$RECORDS_PATH/$1" check_lines_path check_status verdict verdict_status
    local started_at_seconds=$SECONDS lines_shower_pid
    mkdir -p "$check_records_path" || return "$EXIT_NOT_JUDGED"
    check_lines_path="$check_records_path/check.txt"
    printf '\n%s: starts\n' "$check_name"
    # The check in a shell of its own under timeout. Its lines go to the file that is judged, and are shown from it as
    # they come: the verdict is never read from what shows them.
    timeout --kill-after="$CHECK_KILL_AFTER_SECONDS" "$CHECK_TIMEOUT_SECONDS" \
        "${BASH_SOURCE[0]}" "$ONE_CHECK_STAGE" "$check_name" "$check_records_path" > "$check_lines_path" 2>&1 &
    CHECK_PID=$!
    tail --lines=+1 --follow --pid="$CHECK_PID" "$check_lines_path" &
    lines_shower_pid=$!
    wait "$CHECK_PID"
    check_status=$?
    CHECK_PID=""
    wait "$lines_shower_pid"
    stop_live_nested_runs
    keep_nested_run_records
    verdict="$(judge_check "$check_status" "$check_lines_path")"
    verdict_status=$?
    printf '%s: %s, %d s\n' "$check_name" "$verdict" "$(( SECONDS - started_at_seconds ))" \
        | tee -a "$RECORDS_PATH/verdicts.txt"
    return "$verdict_status"
}

#######################################
# The internal stage run_check starts under its timeout: one check, its lines on stdout.
# Arguments:
#   $1 - cockpit or more-menu
#   $2 - the check's records folder
#######################################
run_one_check() {
    case "$1" in
        cockpit) run_cockpit_check "$2" ;;
        more-menu) "$MORE_MENU_CHECK_PATH" "$2" ;;
        *) printf 'no such check: %s\n' "$1"; return "$EXIT_NOT_JUDGED" ;;
    esac
}

main() {
    local check_name check_status overall_status=0
    if (( $# < 2 )); then
        printf 'usage: %s <records folder> <check>...\n' "$(basename "$0")" >&2
        return "$EXIT_NOT_JUDGED"
    fi
    RECORDS_PATH="$1"
    shift
    [[ -d "$RECORDS_PATH" && -w "$RECORDS_PATH" ]] \
        || { printf 'cannot write the records folder %s\n' "$RECORDS_PATH" >&2; return "$EXIT_NOT_JUDGED"; }
    mkdir -p "$NESTED_BASE_PATH" && chmod 700 "$NESTED_BASE_PATH" || return "$EXIT_NOT_JUDGED"
    export RESOURCE_PULSE_NESTED_BASE="$NESTED_BASE_PATH"
    trap end_on_signal TERM INT
    write_environment
    cat "$RECORDS_PATH/environment.txt"
    for check_name in "$@"; do
        run_check "$check_name"
        check_status=$?
        # A fault found wins over a step that could not be judged.
        (( check_status == EXIT_FAULT_FOUND )) && overall_status="$EXIT_FAULT_FOUND"
        (( check_status != 0 && overall_status == 0 )) && overall_status="$EXIT_NOT_JUDGED"
    done
    printf '\n'
    cat "$RECORDS_PATH/verdicts.txt"
    return "$overall_status"
}

if [[ "${1:-}" == "$ONE_CHECK_STAGE" ]]; then
    run_one_check "$2" "$3"
else
    main "$@"
fi
exit "$?"
