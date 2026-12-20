#!/usr/bin/env bash
# shellcheck shell=bash
# shellcheck disable=SC2034  # Its programs are read by the check and its other libraries, never only here.
#
# scripts/resource-pulse-more-menu-fixture-lib.sh
# ===============================================
#
# What scripts/resource-pulse-more-menu-check.sh changes in the cockpit fixture its nested run serves, for a long list
# and for a line that moves, and how it is put back as the run started with it.
#
# Sourced after scripts/resource-pulse-more-menu-ask-lib.sh, never run: sourcing it only defines names.

# The served fixture, and the copy of it as the run started, in the run directory.
readonly SERVED_FIXTURE_RELATIVE_PATH='state/cockpit-fixture.json'
readonly START_FIXTURE_RELATIVE_PATH='state/cockpit-fixture.start.json'

# The count of hidden items a place's line said when last read (read_hidden_count).
HIDDEN_COUNT=0

# Takes every session of the groups $leaving that waits on nobody off the desk, and adds $extra sessions of the group
# $group: copies of its first one that waits on nobody, each with an id, a name and a pane of its own. The counts by
# state are made again from the rows.
# shellcheck disable=SC2016  # A jq program: jq binds the $ names.
readonly CHANGED_SESSIONS_JQ_PROGRAM='
    (.state.sources.sessions.rows | map(select(.state == $group and (.isWaitingOnYou | not)))[0]) as $model
    | .state.sources.sessions.rows |= (map(select(.isWaitingOnYou or (.state | IN($leaving[]) | not)))
        + [range($extra) as $i | $model
            | .id = "extra:\($i)" | .name = "extra-\($group)-\($i)" | .paneId = "extra\($i)"])
    | .state.sources.sessions.counts = (.state.sources.sessions as $sessions
        | reduce $sessions.rows[] as $row ($sessions.counts | map_values(0); .[$row.state] += 1))'
# Adds $extra mounts: copies of the first local one, each with a label and a mount point of its own.
# shellcheck disable=SC2016  # A jq program: jq binds the $ names.
readonly EXTRA_MOUNTS_JQ_PROGRAM='
    (.state.sources.mounts.rows | map(select(.kind == "local"))[0]) as $local
    | .state.sources.mounts.rows += [range($extra) as $i | $local
        | .mountPoint = "/mnt/extra-\($i)" | .label = "extra-mount-\($i)"]'
# Changes places between the card $card and the one before it in its group (after it, for the group's first).
# shellcheck disable=SC2016  # A jq program: jq binds the $ names.
readonly MOVED_CARD_JQ_PROGRAM='(.state.layout.groups[] | select(.cards | index($card) != null) | .cards) |= (
    index($card) as $at | (if $at > 0 then $at - 1 else $at + 1 end) as $other
    | .[$at] as $moved | .[$at] = .[$other] | .[$other] = $moved)'
# Gives the mount labelled $label a longer label.
# shellcheck disable=SC2016  # A jq program: jq binds the $ names.
readonly RENAMED_MOUNT_JQ_PROGRAM='(.state.sources.mounts.rows[] | select(.label == $label) | .label) += $suffix'

#######################################
# Serve another fixture: the one the run started with, through a jq program, put in place in one rename. The cockpit
# service reads it again on its change.
# Arguments:
#   $@ - jq's options and its program; `.` puts the first fixture back
#######################################
serve_changed_fixture() {
    local fixture_path="$RESOURCE_PULSE_NESTED_DIR/$SERVED_FIXTURE_RELATIVE_PATH" staging_path
    staging_path="$(mktemp "$fixture_path.XXXXXX")" || return 1
    if ! jq "$@" "$RESOURCE_PULSE_NESTED_DIR/$START_FIXTURE_RELATIVE_PATH" > "$staging_path" \
        || ! mv -f -- "$staging_path" "$fixture_path"; then
        rm -f -- "$staging_path"
        return 1
    fi
}

#######################################
# Print a request's options for a place: the place, and the labels of the mounts served now.
# Arguments:
#   $1 - the place, as JSON
#######################################
place_options() {
    jq -c --argjson place "$1" '{place: $place, mountLabels: [.state.sources.mounts.rows[].label]}' \
        "$RESOURCE_PULSE_NESTED_DIR/$SERVED_FIXTURE_RELATIVE_PATH" 2>/dev/null \
        || jq -cn --argjson place "$1" '{place: $place}'
}

#######################################
# Read the count a place's line says now into HIDDEN_COUNT; 0 for a line that says none.
# Arguments:
#   $1 - the place, as JSON
#######################################
read_hidden_count() {
    ask line-rect "$(place_options "$1")"
    HIDDEN_COUNT="$(answer_field hiddenCount)"
    HIDDEN_COUNT="${HIDDEN_COUNT:-0}"
}

#######################################
# Wait until a place's line stands for at least a number of items, as the fixture just served gives it. The last count
# read is in HIDDEN_COUNT.
# Arguments:
#   $1 - the place, as JSON
#   $2 - the number
# Returns:
#   0 once it does, 1 when it does not in FIXTURE_ATTEMPTS reads
#######################################
wait_for_hidden_count() {
    local place="$1" least_count="$2" attempt
    for (( attempt = 0; attempt < FIXTURE_ATTEMPTS; attempt++ )); do
        read_hidden_count "$place"
        (( HIDDEN_COUNT >= least_count )) && return 0
        sleep "$POLL_INTERVAL_SECONDS"
    done
    return 1
}

#######################################
# Put the run's first fixture back, and wait until a place's line is as it was before the change, so that the next step
# finds it so: its count, shown where that is any, and its rectangle where one is given. A step not judged when it does
# not come back.
# Arguments:
#   $1 - the place, as JSON
#   $2 - the step's name, for the line of a put-back that failed
#   $3 - the line's count before
#   $4 - its rectangle before, as one line of JSON (default: not looked at)
#######################################
put_fixture_back() {
    local place="$1" step="$2" count_before="$3" rect_before="${4:-}" attempt line_now
    local count_now='' rect_now='' is_mapped_now=''
    serve_changed_fixture . || { could_not_judge "$step" 'it was not rewritten'; return; }
    for (( attempt = 0; attempt < FIXTURE_ATTEMPTS; attempt++ )); do
        ask line-rect "$(place_options "$place")"
        count_now="$(answer_field hiddenCount)"
        rect_now="$(answer_field rect)"
        is_mapped_now="$(answer_field isMapped)"
        if [[ "${count_now:-0}" == "$count_before" && ( -z "$rect_before" || "$rect_now" == "$rect_before" ) ]]; then
            # A line that stands for none is not shown.
            [[ "$count_before" == 0 || "$is_mapped_now" == true ]] && return 0
        fi
        sleep "$POLL_INTERVAL_SECONDS"
    done
    line_now="the line stands for ${count_now:-0} at $rect_now, mapped ${is_mapped_now:-unknown}"
    could_not_judge "$step" "$line_now, not for $count_before${rect_before:+ at $rect_before} and shown as before"
}
