#!/usr/bin/env bash
#
# gnome-shell/tests/nested/more-menu-stand-in-nested.sh
# =====================================================
#
# Test tooling for scripts/test-resource-pulse-more-menu-check.sh: it takes the place of
# scripts/resource-pulse-nested.sh beside the copy of scripts/resource-pulse-more-menu-check.sh the table runs, with
# the subcommands that check uses (start, eval, screenshot, stop) over one more-menu-stand-in-shell.js a run. No
# GNOME Shell, no bus and no display. Sourced, it is the real script, whose reader of a shell's log the check uses.
#
# Environment, from the table:
#   MORE_MENU_STAND_IN_CHECKOUT      the checkout whose modules and fixture the stand-in shell lays the cockpit out with
#   MORE_MENU_STAND_IN_FAULTS        the faults, one JSON object: more-menu-stand-in-shell.js's, and these of its own:
#     startFails                     start says why and names no run
#     servesNoFixture                start records no fixture among the run's values
#     fixtureProgram: <jq program>   changes the fixture the run starts with
#     terminatesDuringStart          the check's process group gets a TERM before start has named its run
#     shellLogSample: <path>         lines added to the shell's log
#     losesShellLog                  the shell's log is gone once the run is stopped
#     stopFails                      stop says why and leaves the run
#     screenshotsFail                screenshot says why and takes none
#   MORE_MENU_STAND_IN_CHECK_GROUP   the check's process group, for the faults that send it a TERM
#   RESOURCE_PULSE_NESTED_BASE, RESOURCE_PULSE_NESTED_DIR   as the real script reads them

readonly STAND_IN_CHECKOUT="${MORE_MENU_STAND_IN_CHECKOUT:?}"
readonly STAND_IN_FAULTS="${MORE_MENU_STAND_IN_FAULTS:?}"

if [[ "${BASH_SOURCE[0]}" != "$0" ]]; then
    # Not followed: that script is checked as a file of its own, and following it here takes over 1 GB.
    # shellcheck source=/dev/null
    source "$STAND_IN_CHECKOUT/scripts/resource-pulse-nested.sh"
    return
fi

set -uo pipefail

# Longer than any round; a stand-in shell a stopped table leaves behind ends by it.
readonly STAND_IN_LIFETIME_SECONDS=120
readonly REPLY_TIMEOUT_SECONDS=20

#######################################
# Print one fault's value; nothing when it is not set.
# Arguments:
#   $1 - the fault
#######################################
fault() {
    jq -r --arg name "$1" '.[$name] // empty' <<< "$STAND_IN_FAULTS"
}

#######################################
# Print why a subcommand failed, as the real script does, and end.
# Arguments:
#   $* - the reason
#######################################
fail() {
    printf 'resource-pulse-nested: %s\n' "$*" >&2
    exit 1
}

#######################################
# Wait for the stand-in shell's next line on the run's replies, and print it.
# Arguments:
#   $1 - the run directory
#######################################
read_reply() {
    local reply_line
    read -r -t "$REPLY_TIMEOUT_SECONDS" reply_line <> "$1/replies" || return 1
    printf '%s' "$reply_line"
}

#######################################
# Lay out a run directory and start its stand-in shell; the run is named on stderr, as the real script names it.
# Arguments:
#   $@ - start's options, kept in start-options.txt; --monitor-size is the stand-in shell's
#######################################
start() {
    local run_dir monitor_size=default log_sample_path fixture_program start_options="$*"
    [[ -z "$(fault startFails)" ]] || fail 'the nested shell did not answer'
    run_dir="$(mktemp -d "$RESOURCE_PULSE_NESTED_BASE/rpn.XXXXXXXX")" || fail 'no run directory'
    while (( $# > 0 )); do
        [[ "$1" != --monitor-size ]] || monitor_size="$2"
        shift
    done
    mkdir "$run_dir/state" "$run_dir/log" "$run_dir/shots" || fail "cannot lay out $run_dir"
    mkfifo "$run_dir/requests" "$run_dir/replies" || fail "cannot lay out $run_dir"
    printf '%s\n' "$start_options" > "$run_dir/start-options.txt"
    fixture_program="$(fault fixtureProgram)"
    jq "${fixture_program:-.}" "$STAND_IN_CHECKOUT/gnome-shell/tests/fixtures/cockpit/nested-state.json" \
        > "$run_dir/state/cockpit-fixture.start.json" || fail 'no fixture'
    cp "$run_dir/state/cockpit-fixture.start.json" "$run_dir/state/cockpit-fixture.json" || fail 'no fixture'
    [[ -n "$(fault servesNoFixture)" ]] || printf 'cockpit-fixture=served\n' > "$run_dir/state/run.values"
    printf 'libmutter-Message: 10:00:00.000: Created surfaceless renderer without GPU\n' > "$run_dir/log/shell.log"
    log_sample_path="$(fault shellLogSample)"
    [[ -z "$log_sample_path" ]] || cat "$log_sample_path" >> "$run_dir/log/shell.log"
    [[ -z "$(fault terminatesDuringStart)" ]] || kill -TERM -- "-$MORE_MENU_STAND_IN_CHECK_GROUP"
    setsid timeout "$STAND_IN_LIFETIME_SECONDS" gjs -m \
        "$STAND_IN_CHECKOUT/gnome-shell/tests/nested/more-menu-stand-in-shell.js" "$run_dir" "$STAND_IN_CHECKOUT" \
        "$monitor_size" "$STAND_IN_FAULTS" > "$run_dir/log/stand-in.log" 2>&1 < /dev/null &
    [[ "$(read_reply "$run_dir")" == ready ]] \
        || fail "the stand-in shell did not start: $(< "$run_dir/log/stand-in.log")"
    printf 'resource-pulse-nested: running for at most %s s; run directory: %s\n' "$STAND_IN_LIFETIME_SECONDS" \
        "$run_dir" >&2
}

#######################################
# Ask the run's stand-in shell one Eval.
# Arguments:
#   $1 - the run directory
#   $2 - the code, or - for stdin
#######################################
evaluate() {
    local run_dir="$1" reply_status
    if [[ "$2" == - ]]; then
        cat > "$run_dir/request.js"
    else
        printf '%s' "$2" > "$run_dir/request.js"
    fi
    printf 'eval\n' 1<> "$run_dir/requests"
    reply_status="$(read_reply "$run_dir")" || fail 'the stand-in shell did not answer'
    if [[ -e "$run_dir/state/terminate-the-check" ]]; then
        rm "$run_dir/state/terminate-the-check"
        kill -TERM -- "-$MORE_MENU_STAND_IN_CHECK_GROUP"
    fi
    (( reply_status == 0 )) || fail "$(< "$run_dir/reply.txt")"
    printf '%s\n' "$(< "$run_dir/reply.txt")"
}

#######################################
# Take a screenshot: the area asked for, under its name.
# Arguments:
#   $1 - the run directory
#   $2 - its name
#   $3... - the area
#######################################
screenshot() {
    [[ -z "$(fault screenshotsFail)" ]] || fail 'the Screenshot call failed'
    printf '%s\n' "${*:3}" > "$1/shots/$2"
}

#######################################
# Stop a run: its stand-in shell ends, and the run is marked as stopped.
# Arguments:
#   $1 - the run directory
#######################################
stop() {
    [[ -z "$(fault stopFails)" ]] || fail 'processes are still running; the run directory is kept'
    printf 'quit\n' 1<> "$1/requests"
    printf 'the shell stopped\n' >> "$1/log/shell.log"
    [[ -z "$(fault losesShellLog)" ]] || rm "$1/log/shell.log"
    : > "$1/state/stopped"
}

readonly SUBCOMMAND="${1:-}"
shift
case "$SUBCOMMAND" in
    start) start "$@" ;;
    eval) evaluate "${RESOURCE_PULSE_NESTED_DIR:?}" "$1" ;;
    screenshot) screenshot "${RESOURCE_PULSE_NESTED_DIR:?}" "$@" ;;
    stop) stop "${RESOURCE_PULSE_NESTED_DIR:?}" ;;
    *) fail "no such subcommand in the stand-in: $SUBCOMMAND" ;;
esac
