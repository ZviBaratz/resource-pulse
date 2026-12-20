#!/usr/bin/env bash
# shellcheck shell=bash
# shellcheck disable=SC2034  # Its names are read by the check and its other libraries, never only here.
#
# scripts/resource-pulse-more-menu-ask-lib.sh
# ===========================================
#
# How scripts/resource-pulse-more-menu-check.sh asks the nested shell and keeps what it answers: one request of
# gnome-shell/tests/nested/more-menu-check.js (ask), which also holds that the menu changes by nothing but the check's
# own input (judge_menu_change); the same again until it is settled (poll), a timed sequence of pointer and key steps
# (run_sequence), a step's line and its count (judge), a screenshot (shot).
#
# Sourced, never run: sourcing it only defines names. Before that the check sets NESTED_SCRIPT_PATH, CHECK_TOOLS_JS_PATH
# and MENU_CHECK_JS_PATH; before the first request, RUN_RECORDS_PATH (the folder of the run under way) and
# RESOURCE_PULSE_NESTED_DIR, which it exports.

readonly MENU_CHECK_FUNCTION_NAME='resourcePulseMoreMenuCheck'

# The verdicts of an answer and of a step's line. A line that only records (noted) judges nothing, and is counted apart.
readonly OK_VERDICT='ok'
readonly BAD_VERDICT='bad'
readonly UNJUDGED_VERDICT='could-not-judge'
readonly PENDING_VERDICT='pending'
readonly NOTED_VERDICT='noted'

# A wait is a number of reads, not a time: a slow machine, whose reads take longer, waits longer.
readonly POLL_INTERVAL_SECONDS=0.5
readonly SHORT_ATTEMPTS=20      # 10 s at least: a menu opened or closed, a sequence run, a hover
readonly FIXTURE_ATTEMPTS=60    # 30 s at least: the cockpit service reads its fixture and the cockpit draws it
# The pause after something settles in the shell with nothing to wait for: the overview left, a line moved.
readonly SETTLE_SECONDS=1
# How much of a failed request's error a step's line carries, from its start: the message, before any stack.
readonly SHOWN_ERROR_BYTES=300

ANSWER=''
VERDICT=''
DETAIL=''
OK_COUNT=0
BAD_COUNT=0
UNJUDGED_COUNT=0
NOTED_COUNT=0

# The menu as the last answer had it, and how many changes of it are still to be expected: none, until the first input,
# and again once the change of an input was read; one after an input; any number after one whose result was lost, was
# bad or could not be judged, or that was sent with the change of another still to come, since the shell may still have
# presses to handle. A shell that just started has no menu open.
readonly MENU_OPEN='open'
readonly MENU_CLOSED='closed'
readonly NO_MENU_CHANGE='none'
readonly ONE_MENU_CHANGE='one'
readonly ANY_MENU_CHANGE='any'
MENU_STATE="$MENU_CLOSED"
EXPECTED_MENU_CHANGES="$NO_MENU_CHANGE"

#######################################
# Print a line of the check, and keep it in the records of the run under way.
# Arguments:
#   $* - the line
#######################################
record_line() {
    printf '%s\n' "$*"
    [[ -z "${RUN_RECORDS_PATH:-}" ]] || printf '%s\n' "$*" >> "$RUN_RECORDS_PATH/steps.txt"
}

#######################################
# Ask the nested shell one request and keep its answer: ANSWER, VERDICT and DETAIL, and a line of answers.jsonl. A shell
# that does not answer is could-not-judge. Every answer that says whether a menu is open is also held against the one
# before it (judge_menu_change), so no request is ever asked in a subshell, which would lose what was judged.
# Arguments:
#   $1 - request
#   $2 - its options, as one JSON object (default {})
#######################################
ask() {
    local request="$1" options_json="${2:-}" request_call error_path="$RUN_RECORDS_PATH/last-eval-error.txt"
    [[ -n "$options_json" ]] || options_json='{}'
    request_call="$MENU_CHECK_FUNCTION_NAME('$request', $options_json);"
    ANSWER="$(cat "$CHECK_TOOLS_JS_PATH" "$MENU_CHECK_JS_PATH" - <<< "$request_call" \
        | "$NESTED_SCRIPT_PATH" eval - 2> "$error_path")"
    VERDICT="$(answer_field verdict)"
    DETAIL="$(answer_field detail)"
    if [[ -z "$VERDICT" ]]; then
        VERDICT="$UNJUDGED_VERDICT"
        DETAIL="no answer to $request: $(head -c "$SHOWN_ERROR_BYTES" "$error_path" | tr '\n' ' ')"
    fi
    jq -cn --arg time "$EPOCHREALTIME" --arg request "$request" --arg options "$options_json" --arg answer "$ANSWER" \
        --rawfile error "$error_path" '{time: $time, request: $request, options: $options, answer: $answer}
            + if $error == "" then {} else {error: $error} end' >> "$RUN_RECORDS_PATH/answers.jsonl"
    judge_menu_change "$request"
}

#######################################
# The one place that holds the menu to the check's own input. Where the last answer says whether a menu is open
# (isOpen), that is kept, and another state than the one before it, with nothing that explains it, is a bad step of its
# own. An input explains one change, whenever the shell comes to it. The menu's own line gone explains a close, since
# the shell closes a menu as its line unmaps. VERDICT and DETAIL stay the answer's.
# Arguments:
#   $1 - the request answered
#######################################
judge_menu_change() {
    local state_before="$MENU_STATE" expected_changes="$EXPECTED_MENU_CHANGES" VERDICT="$BAD_VERDICT" DETAIL
    case "$(answer_field isOpen)" in
        true) MENU_STATE="$MENU_OPEN" ;;
        false) MENU_STATE="$MENU_CLOSED" ;;
        *) return ;;
    esac
    [[ "$expected_changes" != "$ANY_MENU_CHANGE" && "$MENU_STATE" != "$state_before" ]] || return
    EXPECTED_MENU_CHANGES="$NO_MENU_CHANGE"
    [[ "$expected_changes" == "$NO_MENU_CHANGE" && "$(answer_field isItsLineGone)" != true ]] || return
    DETAIL="read $state_before, then $MENU_STATE at $1, with nothing sent in between that does that"
    judge 'the menu changed by itself'
}

#######################################
# Print one field of the last answer: a string as it is, anything else as one line of JSON, nothing for one that is not
# there or is null.
# Arguments:
#   $1 - the field
#######################################
answer_field() {
    jq -r --arg name "$1" 'if type == "object" and .[$name] != null
        then (.[$name] | if type == "string" then . else tojson end) else empty end' <<< "$ANSWER" 2>/dev/null
}

#######################################
# Ask a request again, every POLL_INTERVAL_SECONDS, until its answer is no longer pending, a number of times at most.
# Arguments:
#   $1 - how many times at most
#   $2 - the verdict of one still pending then: BAD_VERDICT where the shell had the time to do it and did not,
#        UNJUDGED_VERDICT where the check's own setup did not come about
#   $3 - request
#   $4 - its options (default {})
# Returns:
#   0 when the last answer is ok
#######################################
poll() {
    local attempt_limit="$1" timeout_verdict="$2" attempt
    shift 2
    for (( attempt = 1; attempt <= attempt_limit; attempt++ )); do
        ask "$@"
        [[ "$VERDICT" == "$PENDING_VERDICT" ]] || break
        (( attempt == attempt_limit )) || sleep "$POLL_INTERVAL_SECONDS"
    done
    if [[ "$VERDICT" == "$PENDING_VERDICT" ]]; then
        VERDICT="$timeout_verdict"
        DETAIL="still so after $attempt_limit reads: $DETAIL"
    fi
    [[ "$VERDICT" == "$OK_VERDICT" ]]
}

#######################################
# Print VERDICT and DETAIL as a step's line and count it. A verdict it does not know is could-not-judge.
# Arguments:
#   $1 - the step
# Returns:
#   0 when the step is ok
#######################################
judge() {
    case "$VERDICT" in
        "$OK_VERDICT") OK_COUNT=$(( OK_COUNT + 1 )) ;;
        "$BAD_VERDICT") BAD_COUNT=$(( BAD_COUNT + 1 )) ;;
        "$NOTED_VERDICT") NOTED_COUNT=$(( NOTED_COUNT + 1 )) ;;
        *)
            VERDICT="$UNJUDGED_VERDICT"
            UNJUDGED_COUNT=$(( UNJUDGED_COUNT + 1 )) ;;
    esac
    record_line "$(printf '%-16s %s: %s' "$VERDICT" "$1" "$DETAIL")"
    [[ "$VERDICT" == "$OK_VERDICT" ]]
}

#######################################
# Print the line of a step that could not be judged, and count it.
# Arguments:
#   $1 - the step
#   $2 - why
#######################################
could_not_judge() {
    VERDICT="$UNJUDGED_VERDICT"
    DETAIL="$2"
    judge "$1"
}

#######################################
# Take a screenshot into the records of the run under way; one that could not be taken is a step not judged.
# Arguments:
#   $1 - its name, without a suffix
#   $2 - the area, as "x y width height"
#######################################
shot() {
    local error_path="$RUN_RECORDS_PATH/last-shot-error.txt"
    local -a area
    read -r -a area <<< "$2"
    if "$NESTED_SCRIPT_PATH" screenshot "$1.png" "${area[@]}" > /dev/null 2> "$error_path" \
        && cp "$RESOURCE_PULSE_NESTED_DIR/shots/$1.png" "$RUN_RECORDS_PATH/" 2>> "$error_path"; then
        record_line "shot: $RUN_RECORDS_PATH/$1.png ($2)"
    else
        could_not_judge "shot $1" "not taken: $(tail -1 "$error_path")"
    fi
}

#######################################
# Wait for a sequence of which an answer was lost to end, so no press of it comes after a later input. Its answer may be
# an earlier sequence's, so nothing is judged by it.
#######################################
wait_out_lost_sequence() {
    local attempt
    EXPECTED_MENU_CHANGES="$ANY_MENU_CHANGE"
    for (( attempt = 1; attempt <= SHORT_ATTEMPTS; attempt++ )); do
        case "$(answer_field verdict)" in
            '' | "$PENDING_VERDICT") ;;
            *) return ;;
        esac
        sleep "$POLL_INTERVAL_SECONDS"
        ask sequence-read
    done
}

#######################################
# Run a timed sequence in the nested shell and wait for its last step; its steps are then in the answer. The answer also
# has the menu as it was before the first press or Esc, held against the answer before it (ask); the sequence then
# explains one change more, or none where it has neither. One whose last step nothing says ran explains any.
# Arguments:
#   $1 - the steps, as a JSON array (more-menu-check.js startSequence)
#   $2 - the place its presses are meant for, each of which then records where it landed (default none)
# Returns:
#   0 when every step ran
#######################################
run_sequence() {
    local failed_verdict failed_detail
    ask sequence "$(jq -cn --argjson steps "$1" --argjson place "${2:-null}" '{steps: $steps, place: $place}')"
    if [[ "$VERDICT" != "$OK_VERDICT" ]] || ! poll "$SHORT_ATTEMPTS" "$UNJUDGED_VERDICT" sequence-read; then
        failed_verdict="$VERDICT"
        failed_detail="$DETAIL"
        wait_out_lost_sequence
        VERDICT="$failed_verdict"
        DETAIL="$failed_detail"
        return 1
    fi
    [[ -n "$(answer_field isOpen)" ]] || return 0
    if [[ "$EXPECTED_MENU_CHANGES" == "$NO_MENU_CHANGE" ]]; then
        EXPECTED_MENU_CHANGES="$ONE_MENU_CHANGE"
    else
        # A change of the input before is still to come too.
        EXPECTED_MENU_CHANGES="$ANY_MENU_CHANGE"
    fi
}

#######################################
# Click a point: the pointer moves there, then a press and a release.
# Arguments:
#   $1, $2 - the point, in stage pixels
#######################################
click_at() {
    run_sequence "$(jq -cn --argjson x "$1" --argjson y "$2" \
        '[{atMs: 0, act: "move", x: $x, y: $y}, {atMs: 150, act: "press"}, {atMs: 200, act: "release"}]')"
}

#######################################
# Press Esc.
# Returns:
#   0 once it was sent; else 1, with VERDICT and DETAIL of a step not judged
#######################################
press_escape() {
    run_sequence '[{"atMs": 0, "act": "escape"}]' && return 0
    DETAIL="nothing says that Esc was sent: $DETAIL"
    return 1
}
