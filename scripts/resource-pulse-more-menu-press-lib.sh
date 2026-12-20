#!/usr/bin/env bash
# shellcheck shell=bash
# shellcheck disable=SC2034  # What it sets is read by the ask library.
#
# scripts/resource-pulse-more-menu-press-lib.sh
# =============================================
#
# The timed presses of scripts/resource-pulse-more-menu-check.sh: a press on a "+N more" line whose menu is open, its
# release, and a click soon after, with reads of the menu between them; and the judgement of those reads, which tells a
# menu that misbehaves from a shell that ran the steps too late to say.
#
# Sourced after scripts/resource-pulse-more-menu-ask-lib.sh, never run: sourcing it only defines names.

# "Soon after" a closing press: its click is over within this long of it. A main loop that runs the steps late makes the
# click a later one, which says nothing of a click soon after.
readonly SOON_AFTER_PRESS_MOST_MS=950
# A step that ran this late or later says that the shell was busy with something else, so a press may not have been
# handled by the read after it: reads that are not the expected ones are then no fault of the menu.
readonly STEP_LATE_MOST_MS=100

#######################################
# Print the steps of a closing press, released on its line half a second later: open before the press, closed after it,
# closed after its release.
# Arguments:
#   $1, $2 - a point of the line the open menu does not cover
#######################################
closing_press_steps() {
    jq -cn --argjson x "$1" --argjson y "$2" '[{atMs: 0, act: "move", x: $x, y: $y}, {atMs: 100, act: "read"},
        {atMs: 150, act: "press", label: "press"}, {atMs: 400, act: "read"},
        {atMs: 650, act: "release", label: "release"}, {atMs: 1000, act: "read"}]'
}

#######################################
# Print the steps of a closing press released on its line, then a click 0.6 s after the press: open, closed, still
# closed after the release, open again.
# Arguments:
#   $1, $2 - a point of the line the open menu does not cover
#######################################
click_after_closing_press_steps() {
    jq -cn --argjson x "$1" --argjson y "$2" '[{atMs: 0, act: "move", x: $x, y: $y}, {atMs: 100, act: "read"},
        {atMs: 130, act: "press", label: "first-press"}, {atMs: 250, act: "read"},
        {atMs: 300, act: "release", label: "first-release"}, {atMs: 600, act: "read"},
        {atMs: 750, act: "press", label: "second-press"}, {atMs: 800, act: "release", label: "second-release"},
        {atMs: 1100, act: "read"}]'
}

#######################################
# Print the steps of a closing press released away from its line, then a click on the line 0.6 s after the press.
# Arguments:
#   $1, $2 - a point of the line the open menu does not cover
#   $3, $4 - the point of the release
#######################################
click_after_release_off_line_steps() {
    jq -cn --argjson x "$1" --argjson y "$2" --argjson awayX "$3" --argjson awayY "$4" '[
        {atMs: 0, act: "move", x: $x, y: $y}, {atMs: 100, act: "read"},
        {atMs: 130, act: "press", label: "first-press"}, {atMs: 250, act: "read"},
        {atMs: 300, act: "move", x: $awayX, y: $awayY}, {atMs: 450, act: "release", label: "first-release"},
        {atMs: 560, act: "read"}, {atMs: 600, act: "move", x: $x, y: $y},
        {atMs: 750, act: "press", label: "second-press"}, {atMs: 800, act: "release", label: "second-release"},
        {atMs: 1100, act: "read"}]'
}

#######################################
# Print the last sequence's reads, as "after <ms> ms: <open or closed>, modal <count>" each.
#######################################
sequence_reads() {
    answer_field steps | jq -r '[.[] | select(.act == "read")
        | (if .isOpen then "open" else "closed" end) as $openState
        | "after \(.ranAfterMs) ms: \($openState), modal \(.grab.modalCount)"] | join("; ")'
}

#######################################
# Print the menu's states at the last sequence's reads, in order, as "open closed ...".
#######################################
read_open_states() {
    answer_field steps | jq -r '[.[] | select(.act == "read") | if .isOpen then "open" else "closed" end] | join(" ")'
}

#######################################
# Print how the click of the last sequence came too late to be one soon after the closing press; nothing when it did
# not, or when the sequence has no such click.
#######################################
late_click_fault() {
    answer_field steps | jq -r --argjson mostMs "$SOON_AFTER_PRESS_MOST_MS" '
        (map(select(.label != null) | {key: .label, value: .ranAfterMs}) | from_entries) as $ranAtMs
        | if $ranAtMs["second-release"] == null then empty
          else ($ranAtMs["second-release"] - $ranAtMs["first-press"])
            | select(. > $mostMs) | "the click ended \(.) ms after the closing press, not within \($mostMs) ms" end'
}

#######################################
# Print which step of the last sequence ran the latest, when that is STEP_LATE_MOST_MS or more; else nothing.
#######################################
late_step_fault() {
    answer_field steps | jq -r --argjson mostMs "$STEP_LATE_MOST_MS" '
        max_by(.lateByMs) | select(.lateByMs >= $mostMs)
            | "the \(.act) planned at \(.atMs) ms ran \(.lateByMs) ms late"'
}

#######################################
# Print which of the last sequence's labelled presses did not land on the line, as the shell picked it just before each;
# nothing when all did. A press beside the line is a click elsewhere: it closes an open menu just as one on the line
# does, and leaves a closed one closed, so the step did not test the line.
# Arguments:
#   $@ - the presses' labels
#######################################
press_landing_fault() {
    local press_label landing faults=''
    for press_label in "$@"; do
        landing="$(answer_field steps | jq -c --arg label "$press_label" '[.[] | select(.label == $label)][0].landing')"
        [[ "$(jq -r '.isOnLine' <<< "$landing" 2>/dev/null)" == true ]] && continue
        faults+="${faults:+; }the $press_label did not land on the line ($landing)"
    done
    [[ -z "$faults" ]] || printf '%s: a click elsewhere, which does not test the line' "$faults"
}

#######################################
# Judge the last sequence by the menu's states at its reads. It could not be judged, whatever it read, when its click
# came too late or one of its presses did not land on the line: each reads like a fault, or like none. With other states
# than the expected ones it is bad, unless a step ran so late that the shell may not have handled a press by its read.
# The last read of an ok sequence is the menu's state from there on; after any other, nothing says what it still does.
# Arguments:
#   $1 - the step
#   $2 - the expected states, as read_open_states prints them
#   $3 - what an ok line says
#   $4... - the labels of its presses
# Returns:
#   0 when the step is ok
#######################################
judge_timed_reads() {
    local step="$1" expected_states="$2" ok_words="$3" reads states late_click late_step landing_fault
    shift 3
    reads="$(sequence_reads)"
    states="$(read_open_states)"
    late_click="$(late_click_fault)"
    late_step="$(late_step_fault)"
    landing_fault="$(press_landing_fault "$@")"
    VERDICT="$UNJUDGED_VERDICT"
    EXPECTED_MENU_CHANGES="$ANY_MENU_CHANGE"
    if [[ -n "$late_click" ]]; then
        DETAIL="the timing did not hold: $late_click; read $states: $reads"
    elif [[ -n "$landing_fault" ]]; then
        DETAIL="$landing_fault; read $states: $reads"
    elif [[ "$states" == "$expected_states" ]]; then
        VERDICT="$OK_VERDICT"
        DETAIL="$ok_words, each press on the line: $reads"
        MENU_STATE="${states##* }"
        EXPECTED_MENU_CHANGES="$NO_MENU_CHANGE"
    elif [[ -n "$late_step" ]]; then
        DETAIL="read $states, not $expected_states, but $late_step, so a read may have come before the shell"
        DETAIL+=" handled the press before it: $reads"
    else
        VERDICT="$BAD_VERDICT"
        DETAIL="read $states, not $expected_states: $reads"
    fi
    judge "$step"
}
