#!/usr/bin/env bash
# shellcheck shell=bash
# shellcheck disable=SC2034  # Its places and forms are read by the check and by the change-steps library too.
#
# scripts/resource-pulse-more-menu-place-steps-lib.sh
# ===================================================
#
# The steps of scripts/resource-pulse-more-menu-check.sh that leave the fixture as it is, each on one "+N more" line (a
# place, more-menu-check.js): its menu opened by a click and closed each way (place_steps), and after a run's last close
# the pointer back on the layer (hover_step). The opens and closes here are also those of the steps that change it
# (scripts/resource-pulse-more-menu-change-steps-lib.sh).
#
# A step that waits for the shell to do something and waits in vain is bad: the shell had the time. A wait for the
# check's own setup that is in vain could not be judged.
#
# Sourced after the check's ask, press and fixture libraries, never run: sourcing it only defines names.

readonly CONNECTIONS_PLACE='{"kind":"connections"}'
readonly CONNECTIONS_LIST_FORM='list'
readonly CONNECTIONS_LINE_FORM='line'

# Whether a step has read a line since the check last changed what is drawn (the run's start, a fixture served or put
# back). A line not read since then that is not there says that the change did not come about: could not be judged. One
# read since then that is gone, stands for nothing or takes no click is what the menu's open or close did: bad.
readonly LINE_NOT_READ_YET='line-not-read-yet'
readonly LINE_READ_BEFORE='line-read-before'

# The pause before a click that must not be one soon after the press before it.
readonly LATER_CLICK_PAUSE_SECONDS=1.5
# The point of a line the next press goes to (line_point).
LINE_X=''
LINE_Y=''
# Whether open_by_click's last call made its click: one that finds a menu open, or cannot tell, makes none.
IS_OPEN_CLICK_MADE=false

#######################################
# Print the place of a Sessions group's line, as JSON.
# Arguments:
#   $1 - the group
#######################################
sessions_place() {
    jq -cn --arg group "$1" '{kind: "sessions", group: $group}'
}

#######################################
# Find the point of a place's line the next press goes to: its middle, or with a menu open a point the menu does not
# cover. Sets LINE_X and LINE_Y.
# Arguments:
#   $1 - the place, as JSON
#   $2 - LINE_NOT_READ_YET or LINE_READ_BEFORE
# Returns:
#   0 with the point; 1 with the step's verdict and detail, when the line is not there
#######################################
line_point() {
    local line_reading="$2" point_options
    point_options="$(place_options "$1" | jq -c '. + {avoidsMenu: true}')"
    ask line-point "$point_options"
    if [[ "$VERDICT" != "$OK_VERDICT" ]]; then
        if [[ "$line_reading" == "$LINE_NOT_READ_YET" ]]; then
            VERDICT="$UNJUDGED_VERDICT"
            DETAIL="not there to act on, before the step acted: $DETAIL"
        fi
        return 1
    fi
    LINE_X="$(answer_field x)"
    LINE_Y="$(answer_field y)"
}

#######################################
# Succeed when the last answer, to menu-reading, has the menu of its place's own line open.
#######################################
is_menu_of_line_open() {
    [[ "$VERDICT" == "$OK_VERDICT" && "$(answer_field isOpen)" == true && "$(answer_field isMenuOfLine)" == true ]]
}

#######################################
# Keep that the last answer, to menu-reading, has no menu open, where it says so.
#######################################
keep_menu_read_closed() {
    [[ "$(answer_field isOpen)" != false ]] || IS_MENU_READ_CLOSED=true
}

#######################################
# The step that finds a menu open which was read closed, with nothing pressed since: bad. The next one to find it open
# takes it for one left open, so it is one bad step.
# Arguments:
#   $1 - the step
#######################################
judge_opened_by_itself() {
    IS_MENU_READ_CLOSED=false
    VERDICT="$BAD_VERDICT"
    DETAIL='a menu opened by itself: the last close was read closed, and nothing was pressed since'
    judge "$1"
}

#######################################
# The step of a click that opens a place's menu: once the click ran, a menu that does not open, does not list what its
# line stands for, is not on screen or holds no grab is bad. With a menu open already, this line's or another's, or with
# no word on it, no click is made, since it could be a closing press: the step could not be judged, or is bad where the
# last close was read closed and the menu opened by itself. A screenshot that fails is a step of its own, and leaves
# this one's status as it is.
# Arguments:
#   $1 - LINE_NOT_READ_YET or LINE_READ_BEFORE
#   $2 - the place, as JSON
#   $3 - the step
#   $4 - a name for a screenshot of the open menu (default none)
# Returns:
#   0 when the menu is open and as it should be
#######################################
open_by_click() {
    local line_reading="$1" place="$2" step="$3" shot_name="${4:-}" menu_box
    IS_OPEN_CLICK_MADE=false
    ask menu-reading "$(place_options "$place")"
    if [[ "$VERDICT" == "$UNJUDGED_VERDICT" ]]; then
        judge "$step"
        return 1
    fi
    if [[ "$(answer_field isOpen)" == true ]]; then
        if [[ "$IS_MENU_READ_CLOSED" == true ]]; then
            judge_opened_by_itself "$step"
        else
            could_not_judge "$step" 'a menu is still open from an earlier step, so no click is made'
        fi
        return 1
    fi
    if ! line_point "$place" "$line_reading" || ! click_at "$LINE_X" "$LINE_Y"; then
        judge "$step"
        return 1
    fi
    IS_OPEN_CLICK_MADE=true
    poll "$SHORT_ATTEMPTS" "$BAD_VERDICT" menu-open "$(place_options "$place")"
    menu_box="$(answer_field box)"
    judge "$step" || return 1
    [[ -z "$shot_name" ]] || shot "$shot_name" "$menu_box"
    return 0
}

#######################################
# The step of a close: no menu open, nothing grabbed, not modal.
# Arguments:
#   $1 - the step
#######################################
expect_closed() {
    poll "$SHORT_ATTEMPTS" "$BAD_VERDICT" menu-closed && IS_MENU_READ_CLOSED=true
    judge "$1"
}

#######################################
# The step of a close by Esc (expect_closed); with no word that Esc was sent, it could not be judged.
# Arguments:
#   $1 - the step
#######################################
close_by_escape() {
    press_escape || { judge "$1"; return 1; }
    expect_closed "$1"
}

#######################################
# Close with Esc a menu still open after a step, before the next step; a noted line says so, after a bad one where the
# menu opened by itself. With no word on whether one is open, before that Esc or after it, that is a step not judged.
# Arguments:
#   $1 - the place, in words
# Returns:
#   1, with a step not judged, when it stays open: no more clicks are then made on its place
#######################################
close_left_menu() {
    ask menu-closed
    [[ "$VERDICT" != "$UNJUDGED_VERDICT" ]] || judge "$1: whether a menu was left open"
    [[ "$VERDICT" == "$PENDING_VERDICT" ]] || return 0
    [[ "$IS_MENU_READ_CLOSED" == false ]] || judge_opened_by_itself "$1: a menu left open"
    press_escape && poll "$SHORT_ATTEMPTS" "$BAD_VERDICT" menu-closed
    # Asked again: a close that kept the grab is bad too, and judged by the step that closes.
    ask menu-closed
    if [[ "$VERDICT" == "$PENDING_VERDICT" ]]; then
        could_not_judge "$1: a menu left open" 'it stayed open after Esc, so no more clicks are made on this place'
        return 1
    fi
    if [[ "$VERDICT" != "$UNJUDGED_VERDICT" ]]; then
        VERDICT="$NOTED_VERDICT"
        DETAIL='a menu was open after a step; Esc closed it before the next one'
    fi
    judge "$1: a menu left open"
    return 0
}

#######################################
# The step of a timed sequence of presses on a place's line, its menu open.
# Arguments:
#   $1 - the place, as JSON
#   $2 - the step, in short: for the line of one that could not run
#   $3 - the step
#   $4 - the expected states at its reads (read_open_states)
#   $5 - what an ok line says
#   $6 - the labels of its presses, space-separated
#   $7... - the function that prints its steps, given the line's point and then any more arguments
# Returns:
#   0 when the step is ok; 1 when it is not; 2 when it could not run, and its place has nothing more to try
#######################################
timed_press_step() {
    local place="$1" short_step="$2" step="$3" expected_states="$4" ok_words="$5" steps_function="$7"
    local -a press_labels
    read -r -a press_labels <<< "$6"
    shift 7
    line_point "$place" "$LINE_READ_BEFORE" || { judge "$short_step"; return 2; }
    run_sequence "$("$steps_function" "$LINE_X" "$LINE_Y" "$@")" "$place" || { judge "$short_step"; return 2; }
    judge_timed_reads "$step" "$expected_states" "$ok_words" "${press_labels[@]}"
}

#######################################
# After a click soon after a closing press: the menu it opened is whole; after one that was bad or could not be judged,
# the menu closed and opened again by a click of its own, since the next step needs it open.
# Arguments:
#   $1 - 0 when that click's step was ok
#   $2 - the place, as JSON
#   $3 - the place, in words
#   $4 - what an ok click's menu is called, in the step that judges it
#   $5 - what the click of its own is for, in its step
# Returns:
#   0 when the menu is open
#######################################
open_for_next_step() {
    local click_status="$1" place="$2" words="$3" open_again_words="$4" next_step_words="$5"
    if (( click_status == 0 )); then
        poll "$SHORT_ATTEMPTS" "$BAD_VERDICT" menu-open "$(place_options "$place")"
        judge "$words: open again after $open_again_words"
        return
    fi
    close_left_menu "$words" || return 1
    sleep "$LATER_CLICK_PAUSE_SECONDS"
    open_by_click "$LINE_READ_BEFORE" "$place" "$words: a click opens it for $next_step_words"
}

#######################################
# Every way a place's menu opens and closes, in an order each step needs, and the menu a step left open closed. Each
# open after a close is a click that has to reach the layer, so it also shows that the close gave the grab back.
# Arguments:
#   $1 - the place, as JSON
#   $2 - what its screenshots' names start with
#######################################
place_steps() {
    local place="$1" words
    words="$(jq -r 'if .kind == "sessions" then "Sessions \(.group)" else "Connections" end' <<< "$place")"
    if open_and_close_steps "$place" "$2" "$words"; then
        closing_press_step "$place" "$words" && click_after_closing_press_step "$place" "$words" \
            && click_after_release_off_line_step "$place" "$words" && last_escape_step "$words"
    fi
    close_left_menu "$words"
}

#######################################
# A place's menu opened by a click, closed by Esc, opened, closed by a click away, and opened.
# Arguments:
#   $1 - the place, as JSON
#   $2 - what its screenshots' names start with
#   $3 - the place, in words
# Returns:
#   0 with the menu open; 1 at the first step whose failure leaves the rest with nothing to stand on
#######################################
open_and_close_steps() {
    local place="$1" shot_prefix="$2" words="$3"
    open_by_click "$LINE_NOT_READ_YET" "$place" "$words: a click opens it, listing the hidden ones, on screen" \
        "$shot_prefix-open" || return 1
    close_by_escape "$words: Esc closes it and gives the grab back" || return 1
    sleep "$SETTLE_SECONDS"
    open_by_click "$LINE_READ_BEFORE" "$place" "$words: a click after Esc opens it (the click reached the layer)" \
        || return 1
    ask away-point
    [[ "$VERDICT" == "$OK_VERDICT" ]] || { judge "$words: a point away"; return 1; }
    click_at "$(answer_field x)" "$(answer_field y)" || { judge "$words: a click away"; return 1; }
    expect_closed "$words: a click away closes it and gives the grab back" || return 1
    sleep "$SETTLE_SECONDS"
    open_by_click "$LINE_READ_BEFORE" "$place" \
        "$words: a click after the click away opens it (the click reached the layer)"
}

#######################################
# A press on the line of the open menu closes it, and its release, half a second later, does not open it again; a later
# click does.
# Arguments:
#   $1 - the place, as JSON
#   $2 - the place, in words
# Returns:
#   0 with the menu open; 1 when the rest has nothing to stand on
#######################################
closing_press_step() {
    local place="$1" words="$2" step_status
    timed_press_step "$place" "$words: the closing press" \
        "$words: a press on the line closes it, and its release does not reopen it" 'open closed closed' \
        'open before the press, the press closed it, the release left it closed' press closing_press_steps
    step_status=$?
    (( step_status != 2 )) || return 1
    if (( step_status != 0 )) || ! expect_closed "$words: the grab given back after the closing press"; then
        close_left_menu "$words" || return 1
    fi
    sleep "$LATER_CLICK_PAUSE_SECONDS"
    open_by_click "$LINE_READ_BEFORE" "$place" "$words: a click more than 1 s after that opens it again"
}

#######################################
# A click soon after a closing press released on the line opens the menu again. The reads show it open, closed by the
# press and still closed after its release, so a press that closes nothing cannot pass.
# Arguments:
#   $1 - the place, as JSON
#   $2 - the place, in words
# Returns:
#   0 with the menu open; 1 when the rest has nothing to stand on
#######################################
click_after_closing_press_step() {
    local place="$1" words="$2" step_status
    timed_press_step "$place" "$words: a click inside the second" \
        "$words: a click 0.6 s after a closing press released on the line opens it" 'open closed closed open' \
        'open, closed by the press, still closed after its release, opened by the click' 'first-press second-press' \
        click_after_closing_press_steps
    step_status=$?
    (( step_status != 2 )) || return 1
    open_for_next_step "$step_status" "$place" "$words" 'the click inside the second' 'the press released off the line'
}

#######################################
# A click soon after a closing press released away from the line opens the menu again: the press and its release go to
# the menu, wherever the release lands.
# Arguments:
#   $1 - the place, as JSON
#   $2 - the place, in words
# Returns:
#   0 with the menu open; 1 when the rest has nothing to stand on
#######################################
click_after_release_off_line_step() {
    local place="$1" words="$2" step_status
    ask away-point
    [[ "$VERDICT" == "$OK_VERDICT" ]] || { judge "$words: a point away for the release"; return 1; }
    timed_press_step "$place" "$words: the press released off the line" \
        "$words: a click 0.6 s after a closing press released off the line opens it" 'open closed closed open' \
        'open, closed by the press, still closed after its release off the line, opened by the click' \
        'first-press second-press' click_after_release_off_line_steps "$(answer_field x)" "$(answer_field y)"
    step_status=$?
    (( step_status != 2 )) || return 1
    open_for_next_step "$step_status" "$place" "$words" 'the click after a release off the line' 'the last Esc'
}

#######################################
# Esc closes the menu a click soon after a closing press opened.
# Arguments:
#   $1 - the place, in words
#######################################
last_escape_step() {
    close_by_escape "$1: the last Esc closes it and gives the grab back"
}

#######################################
# After a run's last close no menu is open, and the pointer still reaches the layer: a session row shows the hover.
#######################################
hover_step() {
    local step='after the last close, the pointer reaches the layer (a session row shows the hover)' row_point
    close_left_menu 'after the last close'
    ask session-row-point
    [[ "$VERDICT" == "$OK_VERDICT" ]] || { judge "$step"; return; }
    row_point="$(jq -c '{x, y}' <<< "$ANSWER")"
    run_sequence "$(jq -c '[{atMs: 0, act: "move", x, y}]' <<< "$row_point")" || { judge "$step"; return; }
    poll "$SHORT_ATTEMPTS" "$UNJUDGED_VERDICT" hover-at "$row_point"
    judge "$step"
}
