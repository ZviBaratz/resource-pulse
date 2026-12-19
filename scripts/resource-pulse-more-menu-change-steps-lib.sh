#!/usr/bin/env bash
# shellcheck shell=bash
#
# scripts/resource-pulse-more-menu-change-steps-lib.sh
# ====================================================
#
# The steps of scripts/resource-pulse-more-menu-check.sh that serve another fixture and put the first one back: a long
# list behind a "+N more" line (long_list_steps), and a line that moves while its menu is open (moving_line_steps), each
# for a group of Sessions and for Connections.
#
# Sourced after the check's ask, press, fixture and place-steps libraries, never run: sourcing it only defines names.

# The wheel steps that must move a long list, and the least its line stands for while it is judged.
readonly WHEEL_STEPS='[{"atMs": 200, "act": "scroll-down"}, {"atMs": 300, "act": "scroll-down"},
    {"atMs": 400, "act": "scroll-down"}, {"atMs": 500, "act": "scroll-down"}, {"atMs": 600, "act": "scroll-down"}]'
readonly LONG_LIST_LEAST_HIDDEN=40
# The scroll a reading of the menu gives, when each of its numbers was read; nothing otherwise.
readonly READ_SCROLL_JQ_PROGRAM='.scroll | select([.value, .upper, .pageSize] | all(type == "number"))'
# Extra sessions, and extra mounts by the form that stands for them: the line form is drawn on the taller monitor, where
# twice as many are needed for the menu to outgrow the room.
readonly EXTRA_SESSION_COUNT=40
readonly EXTRA_MOUNT_COUNT_LIST_FORM=40
readonly EXTRA_MOUNT_COUNT_LINE_FORM=80
# A group's line moves down, and still ends in "+N more", once the groups below it leave the desk (their headings go,
# so it lists more) and this many more sessions of its own come.
readonly GROUPS_LEAVING_THE_DESK='["done","idle","unknown"]'
readonly EXTRA_SESSION_COUNT_WHILE_MOVING=10
readonly LONGER_MOUNT_LABEL_SUFFIX='-renamed-to-a-much-longer-mount-name'

#######################################
# A long list behind a place's line: the fixture adds to it until its menu is taller than the room beside its line. The
# menu stays inside the work area, opens on the side of its line with room for it, and a wheel over it scrolls it. The
# side, the scroll and the close are judged whenever the click opened the line's menu, even where the open step found a
# fault; after an open step that was ok, a menu that is not read open any more is a step not judged. The fixture is then
# put back.
# Arguments:
#   $1 - the place, as JSON
#   $2 - what its screenshots' names start with
#   $3 - the place, in words
#   $4... - jq's options and the program that adds to the list
#######################################
long_list_steps() {
    local place="$1" shot_prefix="$2" words="$3" count_before hidden_count open_status
    shift 3
    count_before="$(hidden_count_of "$place")"
    if ! serve_changed_fixture "$@"; then
        could_not_judge "$words: the long list" 'the fixture was not rewritten'
        return
    fi
    if hidden_count="$(wait_for_hidden_count "$place" "$LONG_LIST_LEAST_HIDDEN")"; then
        open_by_click "$LINE_NOT_READ_YET" "$place" \
            "$words: the long list: a click opens it, on screen, no taller than the work area" \
            "$shot_prefix-long-list-open"
        open_status=$?
        ask menu-reading "$(place_options "$place")"
        if [[ "$IS_OPEN_CLICK_MADE" == true ]] && is_menu_of_line_open; then
            long_list_side_and_scroll_steps "$place" "$shot_prefix" "$words"
            close_by_escape "$words: the long list: Esc closes it and gives the grab back"
        elif (( open_status == 0 )); then
            could_not_judge "$words: the long list's side, scroll and close" "$(not_read_open_words)"
        fi
        close_left_menu "$words: the long list"
    else
        could_not_judge "$words: the long list" \
            "the line stands for $hidden_count, not $LONG_LIST_LEAST_HIDDEN or more"
    fi
    put_fixture_back "$place" "$words: the fixture put back" "$count_before"
}

#######################################
# Print that the last answer, to menu-reading, does not have the menu an open step just found open, and what it says.
#######################################
not_read_open_words() {
    printf 'its menu, open a moment before, was not read open: %s' "$DETAIL"
}

#######################################
# The side a long menu stands on, then five wheel steps over its middle, which must scroll it: not judged with no scroll
# read before them. The menu's answer, to menu-reading, was just asked.
# Arguments:
#   $1 - the place, as JSON
#   $2 - what its screenshots' names start with
#   $3 - the place, in words
#######################################
long_list_side_and_scroll_steps() {
    local place="$1" shot_prefix="$2" words="$3" side_step scroll_step scroll_before wheel_sequence
    side_step="$words: the long list opens on the side of its line with room for it (above where the room below is"
    side_step+=" short), inside the work area"
    scroll_step="$words: the long list scrolls under five wheel steps"
    scroll_before="$(jq -c "$READ_SCROLL_JQ_PROGRAM" <<< "$ANSWER" 2>/dev/null)"
    wheel_sequence="$(jq -c --argjson wheelSteps "$WHEEL_STEPS" '.menuRect
        | [{atMs: 0, act: "move", x: (.x + .width / 2 | floor), y: (.y + .height / 2 | floor)}] + $wheelSteps' \
        <<< "$ANSWER")"
    ask menu-side "$(place_options "$place")"
    judge "$side_step"
    if [[ -z "$scroll_before" ]]; then
        could_not_judge "$scroll_step" 'the scroll of its view could not be read before the wheel steps'
        return
    fi
    if ! run_sequence "$wheel_sequence"; then
        judge "$scroll_step"
        return
    fi
    sleep "$SETTLE_SECONDS"
    judge_scrolled "$place" "$scroll_step" "$scroll_before"
    shot "$shot_prefix-long-list-scrolled" "$(answer_field box)"
}

#######################################
# The step of a menu that scrolled: its rows are longer than its view, and the view has moved down since a reading.
# Arguments:
#   $1 - the place, as JSON
#   $2 - the step
#   $3 - the scroll before the wheel steps, as JSON
#######################################
judge_scrolled() {
    local place="$1" step="$2" scroll_before="$3" attempt
    for (( attempt = 0; attempt < SHORT_ATTEMPTS; attempt++ )); do
        ask menu-reading "$(place_options "$place")"
        if jq -e --argjson before "$scroll_before" '.scroll != null and .isOpen
                and .scroll.upper > .scroll.pageSize + 1 and .scroll.value > $before.value' <<< "$ANSWER" \
                > /dev/null 2>&1; then
            DETAIL="it scrolls: before $scroll_before, after five wheel steps $(answer_field scroll)"
            judge "$step"
            return
        fi
        [[ "$VERDICT" == "$OK_VERDICT" ]] || break
        sleep "$POLL_INTERVAL_SECONDS"
    done
    if [[ "$VERDICT" == "$OK_VERDICT" ]]; then
        VERDICT="$BAD_VERDICT"
        DETAIL="before $scroll_before, after five wheel steps $(answer_field scroll)"
    fi
    judge "$step"
}

#######################################
# Where the menu stays when its line moves: with it open, the fixture changes so that the line moves. Where the line and
# the menu then are is noted, not judged: the menu is a picture of the moment it opened. A line that is not shown after
# the change, that is another form's or that did not move is a step not judged, and so is a menu not read open before
# the change, which is then not made. The fixture is then put back.
# Arguments:
#   $1 - the place, as JSON
#   $2 - what its screenshots' names start with
#   $3 - the place, in words
#   $4... - jq's options and the program that moves the line
#######################################
moving_line_steps() {
    local place="$1" shot_prefix="$2" words="$3" step before rect_before count_before attempt
    shift 3
    step="$words: where the menu is after its line moved"
    open_by_click "$LINE_NOT_READ_YET" "$place" "$words: the menu open before the line moves" "$shot_prefix-before" \
        || { close_left_menu "$words"; return; }
    ask menu-reading "$(place_options "$place")"
    if ! is_menu_of_line_open; then
        could_not_judge "$step" "$(not_read_open_words)"
        close_left_menu "$words"
        return
    fi
    before="$(jq -c '{menuRect, lineRect, hiddenCount, lineForm}' <<< "$ANSWER")"
    rect_before="$(answer_field lineRect)"
    count_before="$(answer_field hiddenCount)"
    if ! serve_changed_fixture "$@"; then
        could_not_judge "$step" 'the fixture was not rewritten'
        close_left_menu "$words"
        return
    fi
    # Until the line moves, or is no longer shown: either ends the wait.
    for (( attempt = 0; attempt < FIXTURE_ATTEMPTS; attempt++ )); do
        ask menu-reading "$(place_options "$place")"
        keep_menu_read_closed
        jq -e --argjson before "${before:-null}" '.verdict == "ok" and .isLineShown and .hiddenCount > 0
            and .lineRect == $before.lineRect' <<< "$ANSWER" > /dev/null 2>&1 || break
        sleep "$POLL_INTERVAL_SECONDS"
    done
    sleep "$SETTLE_SECONDS"
    ask menu-reading "$(place_options "$place")"
    keep_menu_read_closed
    note_moved_line "$step" "$before" "$shot_prefix-after"
    close_after_move_step "$words"
    put_fixture_back "$place" "$words: the fixture put back after the move" "${count_before:-0}" "$rect_before"
}

#######################################
# Print the line of a moved line's step, from the last answer, to menu-reading: noted, or not judged.
# Arguments:
#   $1 - the step
#   $2 - where the menu and the line were before, as JSON
#   $3 - a name for a screenshot of a menu still open
#######################################
note_moved_line() {
    local step="$1" before="$2" shot_name="$3" after both
    if [[ "$VERDICT" != "$OK_VERDICT" ]]; then
        could_not_judge "$step" "the line could not be read after the change ($DETAIL): before $before"
        return
    fi
    after="$(jq -c '{isOpen, isLineMapped, isLineShown, hiddenCount, lineForm, menuRect, lineRect}' <<< "$ANSWER")"
    both="before $before; after $after"
    [[ "$(answer_field isOpen)" != true ]] || shot "$shot_name" "$(answer_field box)"
    if ! jq -e '.isLineShown and .hiddenCount > 0' <<< "$after" > /dev/null; then
        could_not_judge "$step" \
            "the line is not shown after the change (hidden, unmapped or standing for nothing): $both"
    elif ! jq -e --argjson before "$before" '.lineForm == $before.lineForm' <<< "$after" > /dev/null; then
        could_not_judge "$step" "the line is another form's after the change: $both"
    elif ! jq -e --argjson before "$before" '.lineRect != $before.lineRect' <<< "$after" > /dev/null; then
        could_not_judge "$step" "the line did not move in $FIXTURE_ATTEMPTS reads: $both"
    else
        VERDICT="$NOTED_VERDICT"
        DETAIL="$both"
        judge "$step"
    fi
}

#######################################
# The close after a line moved, the menu read open before: by Esc, or by the move itself, which hid the line. Not judged
# where nothing says whether the menu is still open. A menu open now that was read closed since the move opened by
# itself: it is sent no Esc of a step's own, and close_left_menu calls it bad.
# Arguments:
#   $1 - the place, in words
#######################################
close_after_move_step() {
    ask menu-closed
    # shellcheck disable=SC2034  # Read by the place-steps library.
    case "$VERDICT" in
        "$PENDING_VERDICT")
            [[ "$IS_MENU_READ_CLOSED" == true ]] \
                || close_by_escape "$1: Esc after the move closes it and gives the grab back" ;;
        "$OK_VERDICT" | "$BAD_VERDICT")
            judge "$1: closed by the move, the grab given back" && IS_MENU_READ_CLOSED=true ;;
        *) judge "$1: the close after the move" ;;
    esac
    close_left_menu "$1"
}

#######################################
# A long list on a Sessions group's line.
# Arguments:
#   $1 - the group
#######################################
long_sessions_steps() {
    long_list_steps "$(sessions_place "$1")" "sessions-$1" "Sessions $1" --arg group "$1" \
        --argjson extra "$EXTRA_SESSION_COUNT" --argjson leaving '[]' "$CHANGED_SESSIONS_JQ_PROGRAM"
}

#######################################
# A long list on Connections' line.
# Arguments:
#   $1 - the form the tile shows
#######################################
long_connections_steps() {
    local form="$1" extra_mount_count="$EXTRA_MOUNT_COUNT_LINE_FORM"
    [[ "$form" != "$CONNECTIONS_LIST_FORM" ]] || extra_mount_count="$EXTRA_MOUNT_COUNT_LIST_FORM"
    long_list_steps "$CONNECTIONS_PLACE" "connections-$form" "Connections $form" \
        --argjson extra "$extra_mount_count" "$EXTRA_MOUNTS_JQ_PROGRAM"
}

#######################################
# A Sessions group's line moved down (GROUPS_LEAVING_THE_DESK).
# Arguments:
#   $1 - the group
#######################################
moving_sessions_steps() {
    moving_line_steps "$(sessions_place "$1")" sessions-moving "Sessions $1" --arg group "$1" \
        --argjson extra "$EXTRA_SESSION_COUNT_WHILE_MOVING" --argjson leaving "$GROUPS_LEAVING_THE_DESK" \
        "$CHANGED_SESSIONS_JQ_PROGRAM"
}

#######################################
# Connections' line moved, in the form it shows. A list holds its "+N more" under as many mounts as its height takes,
# whatever their names, so there the tile itself moves: its card changes places with the one before it. One line holds
# as many as fit its width, so there the first mount it names takes a longer name.
# Arguments:
#   $1 - the form the tile shows
#######################################
moving_connections_steps() {
    local form="$1" first_shown_mount
    if [[ "$form" == "$CONNECTIONS_LIST_FORM" ]]; then
        moving_line_steps "$CONNECTIONS_PLACE" "connections-$form-moving" "Connections $form" \
            --arg card connections "$MOVED_CARD_JQ_PROGRAM"
        return
    fi
    ask shown-mounts "$(place_options "$CONNECTIONS_PLACE")"
    first_shown_mount="$(jq -r '.names[0] // empty' <<< "$ANSWER")"
    if [[ -z "$first_shown_mount" ]]; then
        could_not_judge "Connections $form: where the menu is after its line moved" 'the form names no mount to rename'
        return
    fi
    moving_line_steps "$CONNECTIONS_PLACE" "connections-$form-moving" "Connections $form" \
        --arg label "$first_shown_mount" --arg suffix "$LONGER_MOUNT_LABEL_SUFFIX" "$RENAMED_MOUNT_JQ_PROGRAM"
}
