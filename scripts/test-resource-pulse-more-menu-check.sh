#!/usr/bin/env bash
#
# scripts/test-resource-pulse-more-menu-check.sh
# ==============================================
#
# State table for scripts/resource-pulse-more-menu-check.sh, the check of the "+N more" lines' menu in a real nested
# GNOME Shell: here over a stand-in (gnome-shell/tests/nested/more-menu-stand-in-nested.sh in the nested harness's
# place, and more-menu-stand-in-shell.js for the shell), whose menu can be made to misbehave. It holds that
#   - a menu that does what the extension's does passes every step, in both runs, and the records are kept;
#   - each judgement goes bad on the misbehaviour it is there for;
#   - what could not be read, came too late to tell or silently did not run is never a pass, nor a fault of the menu;
#   - the exit status and the last line are the documented ones, also after a signal, which stops the nested run.
#
# Each round is one run of the check with one fault, in a folder of its own; a few run side by side. The stand-in's
# clock is simulated and the check's sleeps are a stub's, so a busy machine changes no result. A round that needs only
# some of the check's steps sources the check and names them (STEPS below), and how many a whole run judges is then not
# held.
#
# "Could not run" is exit 2, never a pass. The table asserts its own row total.
#
# Requires: bash, gjs, jq, mkfifo, setsid and timeout. No gnome-shell, no display, no bus.
#
# Usage: scripts/test-resource-pulse-more-menu-check.sh

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="$(cd "$HERE/.." && pwd -P)"
TABLE_LIB="$HERE/resource-pulse-table-lib.sh"
# shellcheck source=SCRIPTDIR/resource-pulse-table-lib.sh
source "$TABLE_LIB" || { printf '\033[1;31mFATAL\033[0m: cannot source %s\n' "$TABLE_LIB" >&2; exit 2; }
start_table

require_tools gjs jq mkfifo setsid timeout

NESTED_TESTS_DIR="$REPO_ROOT/gnome-shell/tests/nested"
EXTENSION_ERRORS_LOG="$REPO_ROOT/gnome-shell/tests/fixtures/cockpit/shell-log-with-extension-errors.txt"
NO_EXTENSION_ERRORS_LOG="$REPO_ROOT/gnome-shell/tests/fixtures/cockpit/shell-log-without-extension-errors.txt"
# What EXTENSION_ERRORS_LOG holds of the extension: three stacks and a failed enable that name its folder, two errors
# and two warnings it logged itself; and two reparenting warnings of the toolkit, added by the round.
EXTENSION_ERRORS_LOG_COUNT=8
REPARENTING_WARNINGS=$'(gnome-shell:4242): Clutter-WARNING **: 10:00:15.000: The actor already has a parent\n'
REPARENTING_WARNINGS+=$'(gnome-shell:4242): Clutter-CRITICAL **: 10:00:15.100: the box needs an allocation\n'
REPARENTING_WARNINGS_COUNT=2
# How many steps PLACE_STEPS judges.
PLACE_STEPS_COUNT=13

# How many rounds run side by side, and the longest one may take.
PARALLEL_ROUNDS=4
ROUND_TIMEOUT_SECONDS=100
ROUND_KILL_AFTER_SECONDS=10
# What a request may take of an Eval's code, beside the check's own files: a place and the labels of the long list.
REQUEST_BYTES_ALLOWED=8192

# The checkout the rounds run the check from: the check, its libraries and its JavaScript as they are, and the stand-in
# where the nested harness is.
STAND_IN_CHECKOUT="$WIRING_TMP/checkout"
CHECK_PATH="$STAND_IN_CHECKOUT/scripts/resource-pulse-more-menu-check.sh"
ROUNDS_DIR="$WIRING_TMP/rounds"
STUB_BIN="$WIRING_TMP/more-menu-bin"
mkdir -p "$STAND_IN_CHECKOUT/scripts" "$STAND_IN_CHECKOUT/gnome-shell/tests/nested" "$ROUNDS_DIR" "$STUB_BIN" \
  || fatal 'cannot lay out the stand-in checkout'
cp "$HERE"/resource-pulse-more-menu-*.sh "$HERE/resource-pulse-nested-wait-lib.sh" "$STAND_IN_CHECKOUT/scripts/" \
  || fatal "cannot copy the check's scripts"
cp "$NESTED_TESTS_DIR/more-menu-stand-in-nested.sh" "$STAND_IN_CHECKOUT/scripts/resource-pulse-nested.sh" \
  || fatal 'cannot copy the stand-in'
cp "$NESTED_TESTS_DIR/cockpit-check-tools.js" "$NESTED_TESTS_DIR/more-menu-check.js" \
  "$STAND_IN_CHECKOUT/gnome-shell/tests/nested/" || fatal "cannot copy the check's JavaScript"
install_stub "$STUB_BIN" sleep $'#!/bin/sh\nexit 0\n'

# The steps of a round that needs only some: they replace the check's two lists. Each is read by the round's own bash,
# once it has sourced the check.
# shellcheck disable=SC2016
PLACE_STEPS='
small_monitor_steps() { read_places "$CONNECTIONS_LIST_FORM"; place_steps "$(sessions_place working)" sessions; }
default_monitor_steps() { :; }'
# The same, then a last look for a menu left open.
# shellcheck disable=SC2016
PLACE_THEN_HOVER='
small_monitor_steps() {
    read_places "$CONNECTIONS_LIST_FORM"
    place_steps "$(sessions_place working)" sessions
    hover_step
}
default_monitor_steps() { :; }'
LONG_LIST_STEPS='
small_monitor_steps() { long_sessions_steps working; long_connections_steps list; }
default_monitor_steps() { long_connections_steps line; }'
MOVING_LINE_STEPS='
small_monitor_steps() { moving_sessions_steps working; moving_connections_steps list; }
default_monitor_steps() { moving_connections_steps line; }'
# The long list and the moving line of one group, whose order the check keeps.
# shellcheck disable=SC2016
SESSIONS_CHANGE_STEPS='
small_monitor_steps() { long_sessions_steps working; moving_sessions_steps working; }
default_monitor_steps() { :; }'
MOVING_LINE_THEN_HOVER='
small_monitor_steps() { moving_sessions_steps working; hover_step; }
default_monitor_steps() { :; }'
# An open and its close before them.
# shellcheck disable=SC2016
OPEN_TWICE='
small_monitor_steps() {
    open_by_click "$LINE_NOT_READ_YET" "$(sessions_place working)" "an earlier open"
    close_by_escape "its close"
    open_by_click "$LINE_READ_BEFORE" "$(sessions_place working)" "the first open"
    open_by_click "$LINE_READ_BEFORE" "$(sessions_place working)" "the second open"
    close_by_escape "the close"
}
default_monitor_steps() { :; }'
# The check's own steps but Connections' long lists, with the count of a whole run held as in a run of its own.
# shellcheck disable=SC2016
LONG_LIST_LEFT_OUT='
long_connections_steps() { :; }
EXPECTED_STEP_COUNT="$WHOLE_RUN_STEP_COUNT"'
HOVER_STEP='
small_monitor_steps() { hover_step; }
default_monitor_steps() { hover_step; }'
# The check's own two lists, with each place's steps replaced by a line that says they ran.
# shellcheck disable=SC2016
NAMED_PLACES_ONLY='
place_steps() { printf "steps of %s\n" "$1"; }
long_sessions_steps() { :; }; long_connections_steps() { :; }
moving_sessions_steps() { :; }; moving_connections_steps() { :; }'
# With the menu open: a press on it, then a press on its line (which a fault leaves open) released on the menu.
# shellcheck disable=SC2016
ACTS_OVER_THE_MENU='
small_monitor_steps() {
    local place over_menu
    place="$(sessions_place working)"
    open_by_click "$LINE_NOT_READ_YET" "$place" "the menu opened"
    over_menu="$(jq -c "{x: (.menuRect.x + .menuRect.width / 2), y: (.menuRect.y + .menuRect.height / 2)}" \
        <<< "$ANSWER")"
    run_sequence "$(jq -c "[{atMs: 0, act: \"move\", x, y}, {atMs: 100, act: \"press\"}]" <<< "$over_menu")"
    judge "a press over the menu"
    line_point "$place" "$LINE_READ_BEFORE"
    run_sequence "$(jq -c --argjson lineX "$LINE_X" --argjson lineY "$LINE_Y" "[
        {atMs: 0, act: \"move\", x: \$lineX, y: \$lineY}, {atMs: 100, act: \"press\"},
        {atMs: 200, act: \"move\", x, y}, {atMs: 300, act: \"release\"}]" <<< "$over_menu")"
    judge "a release over the menu"
    press_escape
    expect_closed "the menu after both"
}
default_monitor_steps() { :; }'

# Each round's name, in order, for end_rounds.
ROUND_NAMES=()

# run_round <round> <steps> runs the check in the round's folder: as it is with no steps named, else sourced with them
# in place of its own, and then with any count of steps. Its output goes to out.txt and its status to status. It has a
# process group of its own (timeout's), which the stand-in sends a TERM where a fault asks for one: the bash around the
# check outlives it, to write the check's own status. The run directory it inherits is one the check must not use.
run_round() {
  local round_dir="$ROUNDS_DIR/$1" steps="$2"
  printf 'none\n' >"$round_dir/status"
  # shellcheck disable=SC2016  # The round's own shell reads it.
  env "${LIVE_SETTINGS_BARRIER[@]}" PATH="$STUB_BIN:$PATH" MORE_MENU_STAND_IN_CHECKOUT="$REPO_ROOT" \
    MORE_MENU_STAND_IN_FAULTS="$(< "$round_dir/faults.json")" RESOURCE_PULSE_NESTED_BASE="$round_dir/base" \
    RESOURCE_PULSE_NESTED_DIR=/dev/null/not-a-run \
    timeout --kill-after="$ROUND_KILL_AFTER_SECONDS" "$ROUND_TIMEOUT_SECONDS" bash -c '
      export MORE_MENU_STAND_IN_CHECK_GROUP="$PPID"
      trap : TERM
      if [[ -z "$2" ]]; then "$1" "$3"; else
        (source "$1" && EXPECTED_STEP_COUNT="$ANY_STEP_COUNT" && eval "$2" && main "$3")
      fi
      printf "%s\n" "$?" >"$4"' more-menu-check "$CHECK_PATH" "$steps" "$round_dir/records" "$round_dir/status" \
    >"$round_dir/out.txt" 2>&1
}

# start_round <round> <faults as JSON> <steps> starts a round, once fewer than PARALLEL_ROUNDS are running.
start_round() {
  local round_dir="$ROUNDS_DIR/$1"
  mkdir -p "$round_dir/base" || fatal "cannot lay out round $1"
  printf '%s\n' "$2" >"$round_dir/faults.json"
  while (( $(jobs -rp | wc -l) >= PARALLEL_ROUNDS )); do wait -n; done
  run_round "$1" "$3" &
  ROUND_NAMES+=("$1")
}

# expect_round <round> <row's name> <exit status> <pattern>... records what the round must give: its status, and for
# each pattern (grep -E) a line of its output; a pattern led by "!" is one no line may match.
expect_round() {
  local round_dir="$ROUNDS_DIR/$1"
  printf '%s\n' "$2" >"$round_dir/row-name"
  printf '%s\n' "$3" >"$round_dir/expected-status"
  printf '%s\n' "${@:4}" >"$round_dir/patterns"
}

# end_rounds waits for every round, ends a stand-in shell a round left running, and checks each round, in order: its
# status, its patterns, and the check's last line, which a round always prints.
end_rounds() {
  local round_name round_dir run_dir pattern faults found_last_line
  wait
  for round_name in "${ROUND_NAMES[@]}"; do
    round_dir="$ROUNDS_DIR/$round_name"
    for run_dir in "$round_dir"/base/*/; do
      [[ ! -p "$run_dir/requests" || -e "$run_dir/state/stopped" ]] || printf 'quit\n' 1<>"$run_dir/requests"
    done
    faults=''
    while IFS= read -r pattern; do
      if [[ "$pattern" == '!'* ]]; then
        ! grep -qE -- "${pattern#!}" "$round_dir/out.txt" || faults+=" unexpected /${pattern#!}/"
      else
        grep -qE -- "$pattern" "$round_dir/out.txt" || faults+=" no line /$pattern/"
      fi
    done <"$round_dir/patterns"
    found_last_line=no
    tail -1 "$round_dir/out.txt" | grep -qE '^check more-menu: [0-9]+ ok, [0-9]+ bad, [0-9]+ could not judge$' \
      && found_last_line=yes
    check "more-menu: $(<"$round_dir/row-name")" \
      "exit=$(<"$round_dir/status") last-line=$found_last_line$faults" \
      "exit=$(<"$round_dir/expected-status") last-line=yes"
  done
}

# runs_of <round> <run's folder, relative> prints how many of a round's nested runs have it.
runs_of() {
  find "$ROUNDS_DIR/$1/base" -mindepth 2 -path "*/$2" | wc -l
}

# The line of a change of the menu that no input of the check's explains, up to the request whose answer showed it.
OPENED_ITSELF='^bad +the menu changed by itself: read closed, then open'
CLOSED_ITSELF='^bad +the menu changed by itself: read open, then closed'

printf '\nresource-pulse-more-menu-check.sh: the "+N more" menu, over a stand-in shell (hermetic)\n'

# ---------------------------------------------------------------------------
# A menu that does what the extension's does
# ---------------------------------------------------------------------------
start_round clean "$(jq -cn --arg log "$NO_EXTENSION_ERRORS_LOG" \
  '{startsInOverview: true, mountsLateEvals: 8, changesLateEvals: 4, layoutLateEvals: 6, fadesInForEvals: 8,
    shellLogSample: $log}')" ''
expect_round clean \
  "the extension's menu passes every step in both runs, also where mounts, opens, closes and layouts come late" 0 \
  '^check more-menu: 59 ok, 0 bad, 0 could not judge$' '^noted, judged by nothing: 3$' \
  '^ok +Sessions working: a click opens it, listing the hidden ones, on screen: open with 5 rows' \
  '^ok +Sessions working: a press on the line closes it, and its release does not reopen it: .*each press on the line' \
  '^ok +Connections: a click 0.6 s after a closing press released off the line opens it' \
  '^ok +Sessions working: the long list opens on the side of its line with room for it .*: above its line' \
  '^ok +Connections list: the long list opens on the side of its line with room for it .*: above its line' \
  '^ok +Connections line: the long list scrolls under five wheel steps: it scrolls' \
  '^noted +Sessions working: where the menu is after its line moved: before' \
  '^noted +Connections list: where the menu is after its line moved: before' \
  '^noted +Connections line: where the menu is after its line moved: before' \
  "^small-monitor: the extension's errors in the shell's log: 0 " \
  "^default-monitor: the extension's errors in the shell's log: 0 " '^renderer: Created surfaceless renderer' \
  '!^(bad|could-not-judge)' '!a menu left open'
start_round one-late-step '{"lateTimer": {"number": 4, "lagMs": 150}}' "$PLACE_STEPS"
expect_round one-late-step 'a step of a sequence that runs late spoils no expected reading' 0 \
  "^check more-menu: $PLACE_STEPS_COUNT ok, 0 bad, 0 could not judge\$" '!^(bad|could-not-judge)'

# ---------------------------------------------------------------------------
# A menu that misbehaves: each judgement goes bad
# ---------------------------------------------------------------------------
start_round never-opens '{"neverOpens": true}' "$PLACE_STEPS"
expect_round never-opens 'a click that opens nothing is bad' 1 \
  '^bad +Sessions working: a click opens it, .*: still so after 20 reads: no menu is open'
start_round no-grab '{"opensWithNoGrab": true}' "$PLACE_STEPS"
expect_round no-grab 'a menu open with no grab is bad' 1 \
  '^bad +Sessions working: a click opens it, .*the shell is not modal \(0\).*the stage has no grab'
start_round lists-too-few '{"listsTooFew": true}' "$PLACE_STEPS"
expect_round lists-too-few 'a menu that leaves out one its line stands for is bad' 1 \
  '^bad +Sessions working: a click opens it, .*it lists 4 for "\+5 more"'
start_round lists-wrong-names '{"listsWrongNames": true}' "$PLACE_STEPS"
expect_round lists-wrong-names 'a menu that lists others than its line stands for, as many of them, is bad' 1 \
  '^bad +Sessions working: a click opens it, .*it lists \["not [^]]*\], not the hidden \["' '!it lists [0-9]'
start_round another-lines-menu '{"opensAnotherLinesMenu": true}' "$PLACE_STEPS"
expect_round another-lines-menu "a click that opens another line's menu is bad" 1 \
  "^bad +Sessions working: a click opens it, .*: the menu open is not this line's"
start_round taller-than-work-area '{"menuTallerThanWorkArea": true}' "$PLACE_STEPS"
expect_round taller-than-work-area 'a menu taller than the work area, on the monitor, is bad' 1 \
  '^bad +Sessions working: a click opens it, .*it is taller than the work area: 704 > 688' '!stands out of'
start_round menu-unmapped '{"menuShownAs": {"mapped": false}}' "$PLACE_STEPS"
expect_round menu-unmapped 'an open menu that is never mapped is bad' 1 \
  '^bad +Sessions working: a click opens it, .*still so after 20 reads: the menu is open and not shown: mapped false'
start_round menu-transparent '{"menuShownAs": {"opacity": 0}}' "$PLACE_STEPS"
expect_round menu-transparent 'an open menu that stays wholly transparent is bad' 1 \
  '^bad +Sessions working: a click opens it, .*still so after 20 reads: the menu is open and not shown: .*opacity 0,'
start_round menu-of-no-height '{"menuShownAs": {"height": 0}}' "$PLACE_STEPS"
expect_round menu-of-no-height 'an open menu of no height is bad' 1 \
  '^bad +Sessions working: a click opens it, .*still so after 20 reads: the menu is open and not shown: .*at 300x0'
start_round esc-ignored '{"escIgnored": true}' "$PLACE_STEPS"
expect_round esc-ignored 'a menu Esc leaves open is bad, and no more clicks are made on its line' 1 \
  '^bad +Sessions working: Esc closes it' \
  '^could-not-judge +Sessions working: a menu left open: still so after 20 reads: a menu is still open' \
  '!a click after Esc opens it'
start_round keeps-grab '{"keepsGrab": true}' "$PLACE_STEPS"
expect_round keeps-grab 'a close that keeps the grab is bad' 1 \
  '^bad +Sessions working: Esc closes it and gives the grab back: the shell is still modal \(1\)'
start_round keeps-stage-grab '{"keepsStageGrab": true}' "$PLACE_STEPS"
expect_round keeps-stage-grab 'a close that keeps the stage grabbed is bad, the shell not modal' 1 \
  '^bad +Sessions working: Esc closes it and gives the grab back: the stage is still grabbed by a grab$'
start_round keeps-action-mode '{"keepsActionMode": true}' "$PLACE_STEPS"
expect_round keeps-action-mode "a close that keeps a menu's action mode is bad, nothing grabbed" 1 \
  '^bad +Sessions working: Esc closes it and gives the grab back: the action mode is popup, not normal$'
start_round leaks-grab '{"leaksGrabAtQuickReopen": true}' "$PLACE_STEPS"
expect_round leaks-grab 'a grab a click soon after a closing press leaks is bad at the last close' 1 \
  '^ok +Sessions working: a click 0.6 s after a closing press released off the line opens it' \
  '^bad +Sessions working: the last Esc closes it .*: the shell is still modal \(2\)'
start_round close-hides-line '{"closeHidesLine": true}' "$PLACE_STEPS"
expect_round close-hides-line 'a line gone after its menu closed is bad' 1 \
  '^bad +Sessions working: a click after Esc opens it .*is not on screen'
start_round close-disarms-line '{"closeDisarmsLine": true}' "$PLACE_STEPS"
expect_round close-disarms-line 'a line that takes no click after its menu closed is bad' 1 \
  '^bad +Sessions working: a click after Esc opens it .*takes no click'
start_round release-reopens '{"releaseReopens": true}' "$PLACE_STEPS"
expect_round release-reopens 'a closing press whose release opens the menu again is bad' 1 \
  '^bad +Sessions working: a press on the line closes it, .*: read open closed open, not open closed closed' \
  '^bad +Sessions working: a click 0.6 s after a closing press released on the line opens it: read open closed open '
start_round press-does-not-close '{"pressDoesNotClose": true}' "$PLACE_STEPS"
expect_round press-does-not-close 'a press on the line that leaves the menu open is bad' 1 \
  '^bad +Sessions working: a press on the line closes it, .*: read open open open, not open closed closed' \
  '^bad +Sessions working: a click 0.6 s after a closing press released on the line opens it: read open open '
start_round swallows-click '{"swallowsClickAfterClosingPress": true}' "$PLACE_STEPS"
expect_round swallows-click 'a click soon after a closing press that opens nothing is bad, wherever it was released' 1 \
  '^ok +Sessions working: a press on the line closes it' \
  '^bad +Sessions working: a click 0.6 s after a closing press released on .*: read open closed closed closed' \
  '^bad +Sessions working: a click 0.6 s after a closing press released off .*: read open closed closed closed' \
  '^ok +Sessions working: the last Esc closes it'
# A menu that opens or closes with nothing sent: each round has another answer of the check be the one that sees it.
start_round reopens-itself '{"menuReopensItself": {"close": 1, "afterEvals": 3}}' "$PLACE_STEPS"
expect_round reopens-itself 'a menu that opens by itself after a close read closed is bad, and no click is made' 1 \
  '^check more-menu: 2 ok, 1 bad, 1 could not judge$' "$OPENED_ITSELF at menu-reading" \
  '^could-not-judge +Sessions working: a click after Esc opens it .*: a menu is open already' \
  '^noted +Sessions working: a menu left open'
# The sixth is that of the place's last Esc.
start_round reopens-after-last-esc '{"menuReopensItself": {"close": 6, "afterEvals": 3}}' "$PLACE_STEPS"
expect_round reopens-after-last-esc "a menu that opens by itself after a place's last Esc is bad, every step ok" 1 \
  '^ok +Sessions working: the last Esc closes it' "$OPENED_ITSELF at menu-closed" \
  "^check more-menu: $PLACE_STEPS_COUNT ok, 1 bad, 0 could not judge\$"
# The third is the closing press's: the reads of its sequence end closed, and the next answer finds the menu open.
start_round reopens-after-timed-reads \
  '{"menuReopensItself": {"close": 3, "afterEvals": 2, "closesAgainAfterEvals": 1}}' "$PLACE_STEPS"
expect_round reopens-after-timed-reads 'a menu that opens by itself after the closing press, then closes, is bad' 1 \
  '^ok +Sessions working: a press on the line closes it' "$OPENED_ITSELF at menu-closed" \
  '^ok +Sessions working: the grab given back after the closing press'
start_round reopens-after-long-list '{"menuReopensItself": {"close": 1, "afterEvals": 3}}' "$LONG_LIST_STEPS"
expect_round reopens-after-long-list 'a long menu that opens by itself after its Esc is bad' 1 \
  '^ok +Sessions working: the long list: Esc closes it' '!^could-not-judge' "$OPENED_ITSELF at menu-closed"
start_round reopens-after-move '{"menuReopensItself": {"close": 1, "afterEvals": 3}}' "$MOVING_LINE_STEPS"
expect_round reopens-after-move 'a menu that opens by itself after the Esc that followed the move is bad' 1 \
  '^ok +Sessions working: Esc after the move closes it' '!^could-not-judge' "$OPENED_ITSELF at menu-closed"
start_round reopens-closed-by-move '{"movedLineHides": true, "menuReopensItself": {"close": 1, "afterEvals": 3}}' \
  "$MOVING_LINE_STEPS"
expect_round reopens-closed-by-move 'a menu the move closed that opens again by itself is bad' 1 \
  '^ok +Sessions working: closed after the move' "$OPENED_ITSELF at menu-closed" "!$CLOSED_ITSELF"
start_round reopens-before-hover '{"menuReopensItself": {"close": 1, "afterEvals": 4}}' "$MOVING_LINE_THEN_HOVER"
expect_round reopens-before-hover "a menu that opens by itself after a run's last close was looked at is bad" 1 \
  '^ok +Sessions working: Esc after the move closes it' '!Sessions working: a menu left open' \
  "$OPENED_ITSELF at line-rect" '^noted +after the last close: a menu left open'
start_round opens-during-hover '{"menuReopensItself": {"close": 1, "afterEvals": 8}}' "$MOVING_LINE_THEN_HOVER"
expect_round opens-during-hover 'a menu that opens by itself during the last step is bad' 1 \
  '^bad +the menu changed by itself: read closed, then open at hover-at'
start_round closes-while-moving '{"menuClosesItselfAfterEvals": 4}' "$MOVING_LINE_THEN_HOVER"
expect_round closes-while-moving 'a menu that closes by itself while its line moves, and is still shown, is bad' 1 \
  '^noted +Sessions working: where the menu is after its line moved' "$CLOSED_ITSELF at menu-reading" \
  '^check more-menu: 3 ok, 1 bad, 0 could not judge$'
# Read closed, then open, then closed, at the two readings of the moved line and the answer after them; then one later.
start_round flickers-while-moving '{"menuClosesItselfAfterEvals": 4,
  "menuReopensItself": {"close": 1, "afterEvals": 1, "closesAgainAfterEvals": 1}}' "$MOVING_LINE_THEN_HOVER"
expect_round flickers-while-moving 'a menu that closes, opens and closes by itself while its line moves is bad' 1 \
  "$CLOSED_ITSELF at menu-reading" "$OPENED_ITSELF at menu-reading" "$CLOSED_ITSELF at menu-closed"
start_round flickers-after-move '{"menuClosesItselfAfterEvals": 5,
  "menuReopensItself": {"close": 1, "afterEvals": 1, "closesAgainAfterEvals": 1}}' "$MOVING_LINE_THEN_HOVER"
expect_round flickers-after-move 'a menu that closes, opens and closes by itself once its line has moved is bad' 1 \
  "$CLOSED_ITSELF at menu-reading" "$OPENED_ITSELF at menu-closed"
start_round flickers-before-laid-out \
  '{"layoutLateEvals": 4, "menuClosesItselfAfterEvals": 3, "menuReopensItself": {"close": 1, "afterEvals": 1}}' \
  "$MOVING_LINE_THEN_HOVER"
expect_round flickers-before-laid-out 'a menu that closes and opens again by itself before it is laid out is bad' 1 \
  "$CLOSED_ITSELF at menu-open" "$OPENED_ITSELF at menu-open" \
  '^ok +Sessions working: the menu open before the line moves'
start_round grab-returns '{"grabReturnsItself": {"close": 6, "afterEvals": 3}}' "$PLACE_STEPS"
expect_round grab-returns 'a grab back by itself after a close that was read ok is bad' 1 \
  '^ok +Sessions working: the last Esc closes it' \
  '^bad +Sessions working: no menu left open, nothing grabbed: the shell is still modal \(1\)'
start_round left-menu-keeps-grab '{"keepsGrab": true, "losesRequests": {"menu-open": 1}}' "$MOVING_LINE_STEPS"
expect_round left-menu-keeps-grab 'a menu left open whose close keeps the grab is bad' 1 \
  '^could-not-judge +Sessions working: the menu open before the line moves' \
  '^bad +Sessions working: a menu left open: the shell is still modal \(1\)'
start_round long-menu-below '{"longMenuBelow": true}' "$LONG_LIST_STEPS"
expect_round long-menu-below 'a long menu that runs off the monitor below its line is bad, on every line' 1 \
  '^bad +Sessions working: the long list: a click opens it.*stands out of the monitor' \
  '^bad +Sessions working: the long list opens on the side .*it stands below its line, not above' \
  '^bad +Connections list: the long list opens on the side .*it stands below its line, not above' \
  '^bad +Connections line: the long list opens on the side .*it stands below its line, not above'
start_round menu-over-top-bar '{"menuOverTopBar": true}' "$LONG_LIST_STEPS"
expect_round menu-over-top-bar 'a long menu over the top bar, on the monitor and out of the work area, is bad' 1 \
  '^bad +Sessions working: the long list opens on the side .*it stands out of the work area' \
  '^bad +Connections line: the long list opens on the side .*it stands out of the work area'
start_round long-menu-does-not-scroll '{"longMenuDoesNotScroll": true}' "$LONG_LIST_STEPS"
expect_round long-menu-does-not-scroll 'a long menu a wheel does not scroll is bad' 1 \
  '^bad +Sessions working: the long list scrolls under five wheel steps' \
  '^bad +Connections list: the long list scrolls under five wheel steps' \
  '^bad +Connections line: the long list scrolls under five wheel steps'
FAULTY_SHELL_LOG="$WIRING_TMP/shell-log-with-faults.txt"
{ cat "$EXTENSION_ERRORS_LOG" && printf '%s' "$REPARENTING_WARNINGS"; } >"$FAULTY_SHELL_LOG" \
  || fatal 'cannot write the log with faults'
LOG_FAULTS_COUNT=$(( EXTENSION_ERRORS_LOG_COUNT + REPARENTING_WARNINGS_COUNT ))
start_round extension-errors "$(jq -cn --arg log "$FAULTY_SHELL_LOG" '{shellLogSample: $log}')" "$HOVER_STEP"
expect_round extension-errors 'an error the extension logged, or a reparenting warning, is bad, with every step ok' 1 \
  "^bad +small-monitor: the shell's log: $LOG_FAULTS_COUNT error\(s\) of the extension" \
  "^bad +default-monitor: the shell's log: $LOG_FAULTS_COUNT error\(s\) of the extension" \
  '^extension: .*could not read the cockpit layout' '^clutter: .*already has a parent' '^clutter: .*needs an alloc' \
  '^check more-menu: 2 ok, 2 bad, 0 could not judge$' '!errors in the shell'

# ---------------------------------------------------------------------------
# What could not be read, or came too late: never a pass, never a fault of the menu
# ---------------------------------------------------------------------------
start_round slow-main-loop '{"timerLagMs": 120}' "$PLACE_STEPS"
expect_round slow-main-loop 'a click that came too late to be one soon after the closing press could not be judged' 2 \
  '^ok +Sessions working: a press on the line closes it' '!^bad' \
  '^could-not-judge +Sessions working: a click 0.6 s after a closing press released on .*the timing did not hold' \
  '^could-not-judge +Sessions working: a click 0.6 s after a closing press released off .*the timing did not hold'
start_round wrong-reads-late '{"pressDoesNotClose": true, "lateTimer": {"number": 3, "lagMs": 150}}' "$PLACE_STEPS"
expect_round wrong-reads-late 'wrong readings of a sequence with a late step could not be judged' 2 '!^bad' \
  '^could-not-judge +Sessions working: a press on the line closes it.*but the press planned at 150 ms ran 150 ms late'
start_round closing-press-misses '{"closingPressMissesLine": true}' "$PLACE_STEPS"
expect_round closing-press-misses 'a closing press beside the line, which reads like one on it, could not be judged' 2 \
  '^could-not-judge +Sessions working: a press on the line closes it.*the press did not land on the line' '!^bad' \
  '^could-not-judge +Sessions working: a click 0.6 s after a closing press released on .*the first-press did not land'
start_round second-press-misses '{"secondPressMissesLine": true}' "$PLACE_STEPS"
expect_round second-press-misses 'a click beside the line, which reads like one that opens nothing, is not judged' 2 \
  '^ok +Sessions working: a press on the line closes it' '!^bad' \
  '^could-not-judge +Sessions working: a click 0.6 s after .* released on .*the second-press did not land' \
  '^could-not-judge +Sessions working: a click 0.6 s after a closing press released off .*the second-press did not land'
start_round acts-over-the-menu '{"pressDoesNotClose": true}' "$ACTS_OVER_THE_MENU"
expect_round acts-over-the-menu 'a press or a release over the open menu is never sent, so no row is activated' 2 \
  '^could-not-judge +a press over the menu: press at 100 ms: refused a press at .* could activate a row' \
  '^could-not-judge +a release over the menu: release at 300 ms: refused a release .*; released at .* instead'
start_round opens-twice '{}' "$OPEN_TWICE"
expect_round opens-twice 'a line whose menu is open already is sent no click, and its open is not judged' 2 \
  '^ok +its close' '^ok +the first open' '^could-not-judge +the second open: a menu is open already' '^ok +the close' \
  '!^bad'
start_round lost-reading-before-click '{"losesRequests": {"menu-reading": 3}}' "$OPEN_TWICE"
expect_round lost-reading-before-click 'a line with no word on whether its menu is open is sent no click either' 2 \
  '^ok +the first open' '^could-not-judge +the second open: no answer to menu-reading' '^ok +the close' '!^bad'
start_round no-hover '{"hoverNeverShows": true}' "$HOVER_STEP"
expect_round no-hover 'a pointer whose hover never shows could not be judged' 2 '!^(ok|bad)' \
  '^could-not-judge +after the last close, the pointer reaches the layer .*does not show the hover'
start_round screenshots-fail '{"screenshotsFail": true}' ''
expect_round screenshots-fail 'a screenshot that fails could not be judged, and no step is left out or bad for it' 2 \
  '^could-not-judge +shot sessions-open: not taken: .*the Screenshot call failed' \
  '^could-not-judge +shot sessions-moving-before: not taken' '^check more-menu: 59 ok, 0 bad, 15 could not judge$' \
  '!a menu left open'
start_round lost-reading '{"losesRequests": {"menu-reading": 2}}' "$LONG_LIST_STEPS"
expect_round lost-reading 'a long list whose menu was not read again once open could not be judged' 2 '!^bad' \
  "^could-not-judge +Sessions working: the long list's side, scroll and close: .*no answer to menu-reading" \
  '^ok +Connections list: the long list: Esc closes it'
start_round closes-itself '{"menuClosesItselfAfterEvals": 3}' "$SESSIONS_CHANGE_STEPS"
expect_round closes-itself 'a menu that closed by itself is bad, and nothing is said of the rest of its steps' 1 \
  "^could-not-judge +Sessions working: the long list's side, scroll and close: .*not read open: no menu open" \
  '^could-not-judge +Sessions working: where the menu is after its line moved: .*not read open: no menu open' \
  '!closed after the move' "$CLOSED_ITSELF at menu-reading"
# The long list of either group closes by itself after its screenshot, and the Esc after that does nothing.
start_round closes-before-escape '{"menuClosesItselfAfterEvals": 8, "escIgnored": true}' "$LONG_LIST_STEPS"
expect_round closes-before-escape 'a menu that closes by itself just before its Esc is bad' 1 \
  '^bad +the menu changed by itself: read open, then closed at '
start_round closes-before-press '{"menuClosesAsPointerMoves": true}' "$PLACE_STEPS"
expect_round closes-before-press 'a menu that closes by itself within the click away, before its press, is bad' 1 \
  '^bad +the menu changed by itself: read open, then closed at sequence-read'
# The first Eval is the wait for the extension; the second is the first look at the start state.
start_round opens-before-steps '{"menuOpensItself": {"atEval": 2, "closesAgainAfterEvals": 1}}' "$HOVER_STEP"
expect_round opens-before-steps 'a menu open before anything was sent is bad, and so is its close' 1 \
  '^bad +the menu changed by itself: read closed, then open at start-state' \
  '^bad +the menu changed by itself: read open, then closed at start-state'
start_round opens-before-long-list '{"menuOpensItself": {"atEval": 4, "closesAgainAfterEvals": 1}}' "$LONG_LIST_STEPS"
expect_round opens-before-long-list "a menu that opens by itself while a line's count is read is bad" 1 \
  '^bad +the menu changed by itself: read closed, then open at line-rect' \
  '^bad +the menu changed by itself: read open, then closed at menu-reading'
start_round lost-escape '{"losesRequests": {"sequence": 3}}' "$SESSIONS_CHANGE_STEPS"
expect_round lost-escape 'an Esc that was not sent could not be judged' 2 '!^bad' \
  '^could-not-judge +Sessions working: the long list: Esc closes it .*: nothing says that Esc was sent: no answer' \
  '^ok +Sessions working: Esc after the move closes it'
start_round lost-close-reading '{"losesRequests": {"menu-closed": 1}}' "$MOVING_LINE_STEPS"
expect_round lost-close-reading 'a menu nothing says the move closed, or left open, could not be judged' 2 '!^bad' \
  '^could-not-judge +Sessions working: the close after the move: no answer to menu-closed' '!closed after the move' \
  '^ok +Connections list: Esc after the move closes it'
start_round lost-open-reading '{"losesRequests": {"menu-open": 1}}' "$MOVING_LINE_STEPS"
expect_round lost-open-reading "a menu left open by a step not judged is closed before the next line's" 2 '!^bad' \
  '^could-not-judge +Sessions working: the menu open before the line moves' \
  '^noted +Sessions working: a menu left open' '^ok +Connections list: the menu open before the line moves'
start_round lost-twice-in-a-row '{"losesRequests": {"menu-open": 1, "menu-closed": 1}}' "$MOVING_LINE_STEPS"
expect_round lost-twice-in-a-row "another line's menu, left open with no word on it, is no fault of the next line" 2 \
  '^could-not-judge +Sessions working: the menu open before the line moves: no answer to menu-open' '!^bad' \
  '^could-not-judge +Connections list: the menu open before the line moves: a menu is open already' \
  '^noted +Connections list: a menu left open'
start_round lost-last-look '{"losesRequests": {"menu-closed": 4}}' "$MOVING_LINE_THEN_HOVER"
expect_round lost-last-look 'a run whose last look for a menu left open was lost is no pass' 2 '!^bad' \
  '^could-not-judge +after the last close: no menu left open, nothing grabbed: no answer to menu-closed' \
  '^ok +after the last close, the pointer reaches the layer'
start_round lost-after-escape '{"losesRequests": {"menu-open": 1, "menu-closed": 2}}' "$MOVING_LINE_STEPS"
expect_round lost-after-escape 'a menu left open is not said to be closed by Esc where nothing says so' 2 '!^bad' \
  '^could-not-judge +Sessions working: a menu left open: no answer to menu-closed' \
  '!^noted +Sessions working: a menu left open'
start_round lost-end-of-click '{"losesRequests": {"sequence-read": 1}, "changesLateEvals": 3}' "$MOVING_LINE_STEPS"
expect_round lost-end-of-click 'what a click does after its sequence was lost sight of is no fault of the menu' 2 \
  '^could-not-judge +Sessions working: the menu open before the line moves: no answer to sequence-read' '!^bad' \
  '^noted +Sessions working: a menu left open: a menu was open after a step; Esc closed it' \
  '^ok +Connections list: the menu open before the line moves'
start_round later-than-lost-click '{"losesRequests": {"sequence-read": 1}, "changesLateEvals": 6}' "$MOVING_LINE_STEPS"
expect_round later-than-lost-click "a click lost sight of, whose menu opens late, is no fault of the next line" 2 \
  '!^bad' '^noted +Sessions working: a menu left open: a menu was open after a step; Esc closed it'
start_round later-than-lost-open '{"losesRequests": {"menu-open": 1}, "changesLateEvals": 5}' "$MOVING_LINE_STEPS"
expect_round later-than-lost-open "a menu whose open was not read, and comes late, is no fault of the next line" 2 \
  '!^bad' '^noted +Sessions working: a menu left open: a menu was open after a step; Esc closed it'
start_round later-than-lost-look '{"losesRequests": {"menu-open": 1, "menu-closed": 1}, "changesLateEvals": 5}' \
  "$MOVING_LINE_STEPS"
expect_round later-than-lost-look 'a click whose press met the late menu of another is not judged' 2 '!^bad' \
  '^could-not-judge +Connections list: the menu open before the line moves: a menu was open right before the press'
start_round lost-open-before-layout '{"losesRequests": {"menu-open": 1}, "layoutLateEvals": 3}' "$LONG_LIST_STEPS"
expect_round lost-open-before-layout 'a long menu whose open was not read is not judged before its layout' 2 '!^bad' \
  '^could-not-judge +Sessions working: the long list: a click opens it, .*: no answer to menu-open'
# The second click of the eighth sequence opens nothing in it, and opens the menu late, once a look has read it closed.
start_round lost-end-of-presses '{"losesRequests": {"sequence-read": 8}, "swallowsClickAfterClosingPress": true,
  "menuReopensItself": {"close": 4, "afterEvals": 4}}' "$PLACE_THEN_HOVER"
expect_round lost-end-of-presses 'a late second click of presses lost sight of is no fault of the menu' 2 \
  '^could-not-judge +Sessions working: a click inside the second: no answer to sequence-read' '!^bad' \
  '^noted +.*: a menu left open: a menu was open after a step; Esc closed it'
# The fourth close is the closing press's of the click inside the second, whose own press misses its line here.
start_round opens-after-lost-presses \
  '{"secondPressMissesLine": true, "menuReopensItself": {"close": 4, "afterEvals": 3}}' "$PLACE_STEPS"
expect_round opens-after-lost-presses 'what a menu does after timed presses that could not be judged is no fault' 2 \
  '^could-not-judge +Sessions working: a click 0.6 s after .* released on .*the second-press did not land' \
  '^noted +Sessions working: a menu left open: a menu was open after a step; Esc closed it' '!^bad' \
  '^ok +Sessions working: a click opens it for the press released off the line'
start_round no-scrolled-view '{"menuHasNoScrolledView": true}' "$LONG_LIST_STEPS"
expect_round no-scrolled-view 'a scroll that could not be read before the wheel steps could not be judged' 2 '!^bad' \
  '^could-not-judge +Sessions working: the long list scrolls under five wheel steps: the scroll .* could not be read'
start_round steps-left-out '{}' "$LONG_LIST_LEFT_OUT"
expect_round steps-left-out 'steps that silently did not run are no pass' 2 '!^bad' \
  '^could-not-judge +the whole check: it judged 51 steps, not 59' '^check more-menu: 51 ok, 0 bad, 1 could not judge$'
start_round moved-line-hides '{"movedLineHides": true}' "$MOVING_LINE_STEPS"
expect_round moved-line-hides 'a line gone after the move could not be judged, and the close it made is' 2 '!^bad' \
  '^could-not-judge +Sessions working: where the menu is after its line moved: the line is not shown' \
  '^could-not-judge +Connections list: where the menu is after its line moved: the line is not shown' \
  '^could-not-judge +Connections line: where the menu is after its line moved: the line is not shown' \
  '^ok +Sessions working: closed after the move, the grab given back'
start_round moved-line-stays '{"movedLineStays": true}' "$MOVING_LINE_STEPS"
expect_round moved-line-stays 'a line that did not move could not be judged' 2 '!^bad' \
  '^could-not-judge +Sessions working: where the menu is after its line moved: the line did not move' \
  '^could-not-judge +Connections line: where the menu is after its line moved: the line did not move'
start_round form-changes '{"formChangesOnMove": true}' "$MOVING_LINE_STEPS"
expect_round form-changes 'another form'\''s line after the move could not be judged' 2 '!^bad' \
  '^noted +Sessions working: where the menu is after its line moved' \
  '^could-not-judge +Connections list: where the menu is after its line moved: the line is another form.s' \
  '^could-not-judge +Connections line: where the menu is after its line moved: the line is another form.s'
start_round fixture-ignored '{"ignoresServedFixture": true}' "$LONG_LIST_STEPS"
expect_round fixture-ignored 'a long list the cockpit never drew could not be judged' 2 '!^(ok|bad)' \
  '^could-not-judge +Sessions working: the long list: the line stands for 5, not 40 or more' \
  '^could-not-judge +Connections line: the long list: the line stands for 4, not 40 or more'
start_round fixture-not-back '{"ignoresFixturePutBack": true}' "$LONG_LIST_STEPS"
expect_round fixture-not-back 'a fixture whose put-back the cockpit never drew could not be judged' 2 '!^bad' \
  '^could-not-judge +Sessions working: the fixture put back: the line stands for 45 .*, not for 5 and shown as before' \
  '^could-not-judge +Connections line: the fixture put back: the line stands for '
# One working session leaves that group no "+N more", and no mount ever comes.
# shellcheck disable=SC2016  # A jq program.
start_round lines-missing "$(jq -cn --arg program '.state.sources.sessions.rows |= (map(select(.state != "working"))
  + (map(select(.state == "working")) | .[:1]))' '{fixtureProgram: $program, mountsLateEvals: 10000}')" \
  "$NAMED_PLACES_ONLY"
expect_round lines-missing 'a line not on screen at the start could not be judged, and none of its steps runs' 2 \
  '^could-not-judge +Sessions working: no "\+N more" of it is on screen on small-monitor' '!^(steps of|bad)' \
  '^could-not-judge +Connections list: no "\+N more" of it is on screen on small-monitor' \
  '^could-not-judge +Connections line: no "\+N more" of it is on screen on default-monitor'
start_round no-answers '{"evalsFailAfter": 30}' "$PLACE_STEPS"
expect_round no-answers 'a shell that stops answering could not be judged' 2 '!^bad' \
  '^could-not-judge +Sessions working: .*: no answer to .*no longer answers'
start_round start-state-unread '{"evalsFailAfter": 1}' "$HOVER_STEP"
expect_round start-state-unread 'a start state that could not be read ends the run before its steps' 2 \
  '!pointer reaches' \
  '^could-not-judge +small-monitor: the start: not the state the steps start from: no answer to start-state'
start_round starts-with-window '{"startsWithWindow": true}' "$HOVER_STEP"
expect_round starts-with-window 'a window open at the start ends the run before its steps' 2 '!pointer reaches' \
  '^could-not-judge +small-monitor: the start: not the state the steps start from: .*"windowCount":1'
start_round starts-grabbed '{"startsGrabbed": true}' "$HOVER_STEP"
expect_round starts-grabbed 'a shell grabbed at the start ends the run before its steps' 2 '!pointer reaches' \
  '^could-not-judge +small-monitor: the start: not the state the steps start from: .*the shell is still modal'
start_round never-active '{"extensionState": 3}' "$HOVER_STEP"
expect_round never-active 'an extension that never becomes active ends the run before its steps' 2 '!pointer reaches' \
  '^could-not-judge +small-monitor: the start: the extension did not become active: its state is 3'
start_round no-fixture '{"servesNoFixture": true}' "$HOVER_STEP"
expect_round no-fixture 'a cockpit that serves no fixture is sent no click' 2 '!pointer reaches' \
  '^could-not-judge +small-monitor: the start: the cockpit does not serve the fixture'
start_round start-fails '{"startFails": true}' "$HOVER_STEP"
expect_round start-fails 'a start that fails could not be judged, in either run' 2 \
  '^could-not-judge +small-monitor: the start: start failed: .*did not answer' \
  '^could-not-judge +default-monitor: the start: start failed' '^check more-menu: 0 ok, 0 bad, 2 could not judge$'
start_round no-shell-log '{"losesShellLog": true}' "$HOVER_STEP"
expect_round no-shell-log 'a shell log that could not be read is not one without errors' 2 \
  "^could-not-judge +small-monitor: the shell's log: it could not be read" '!errors in the shell'
UNATTRIBUTED_CRITICAL_LOG="$WIRING_TMP/shell-log-with-a-toolkit-critical.txt"
printf "(gnome-shell:4242): St-CRITICAL **: 10:00:00.000: st_widget_get_theme_node: assertion failed\n" \
  >"$UNATTRIBUTED_CRITICAL_LOG"
start_round unattributed-critical "$(jq -cn --arg log "$UNATTRIBUTED_CRITICAL_LOG" '{shellLogSample: $log}')" \
  "$HOVER_STEP"
expect_round unattributed-critical 'a toolkit critical nothing ties to the extension could not be judged' 2 \
  "^could-not-judge +small-monitor: the shell's log: 1 toolkit critical" \
  "^small-monitor: the extension's errors in the shell's log: 0 "
TIMED_OUT_CALLS_LOG="$WIRING_TMP/shell-log-with-calls-that-timed-out.txt"
for call in 'cockpit GetState' 'StartUnit resource-pulse.service'; do
  printf '(gnome-shell:4242): GNOME Shell-WARNING **: 10:00:00.000: resource-pulse: %s failed: %s\n' "$call" \
    'Gio.IOErrorEnum: Timeout was reached'
done >"$TIMED_OUT_CALLS_LOG"
start_round calls-timed-out "$(jq -cn --arg log "$TIMED_OUT_CALLS_LOG" '{shellLogSample: $log}')" "$HOVER_STEP"
expect_round calls-timed-out 'a call of the extension that timed out could not be judged' 2 '!^bad' \
  "^could-not-judge +small-monitor: the shell's log: 2 call\(s\) of the extension that timed out: .*GetState failed" \
  "^small-monitor: the extension's errors in the shell's log: 0 "

# ---------------------------------------------------------------------------
# Stopping
# ---------------------------------------------------------------------------
start_round stop-fails '{"stopFails": true}' "$HOVER_STEP"
expect_round stop-fails 'a nested run that does not stop could not be judged, and no other is started beside it' 2 \
  '^could-not-judge +small-monitor: the stop: the nested run did not stop \(status 1\): .*still running' \
  "^could-not-judge +default-monitor: not started: small-monitor's nested run did not stop" '!^default-monitor: start'
start_round term-mid-run '{"terminatesAtEval": 40}' ''
expect_round term-mid-run 'a TERM during the steps could not be judged, and starts no second run' 2 \
  '^ok +Sessions working: a click opens it' '!^default-monitor: start' \
  '^could-not-judge +small-monitor: the run: stopped by TERM while it ran' \
  "^small-monitor: the extension's errors in the shell's log: 0 "
start_round term-after-bad '{"escIgnored": true, "terminatesAtEval": 45}' ''
expect_round term-after-bad 'a TERM after a bad step keeps exit 1' 1 '^bad +Sessions working: Esc closes it' \
  '^could-not-judge +small-monitor: the run: stopped by TERM while it ran'
start_round term-during-start '{"terminatesDuringStart": true}' ''
expect_round term-during-start 'a TERM while the nested shell starts lets it name its run, which is then stopped' 2 \
  '^could-not-judge +small-monitor: the run: stopped by TERM while it ran' '!^default-monitor: start' '!^start state'

end_rounds

# ---------------------------------------------------------------------------
# What the rounds left
# ---------------------------------------------------------------------------
STOPPED_RUNS=''
for round_name in clean term-mid-run term-during-start; do
  STOPPED_RUNS+="$round_name=$(runs_of "$round_name" state/stopped)/$(runs_of "$round_name" state) "
done
check 'more-menu: every nested run the check started is stopped, also one a TERM met in its steps or in its start' \
  "$STOPPED_RUNS" 'clean=2/2 term-mid-run=1/1 term-during-start=1/1 '
check 'more-menu: the two runs start with the replayed sampler, one on the small monitor and one on the default one' \
  "$(sort "$ROUNDS_DIR"/clean/base/*/start-options.txt | tr '\n' ',')" '--replay,--replay --monitor-size 1280x720,'
CLEAN_RECORDS="$ROUNDS_DIR/clean/records"
CLEAN_SCREENSHOTS="$(find "$CLEAN_RECORDS/default-monitor" -name '*.png' -printf '%f\n' | sort | tr '\n' ' ')"
CLEAN_OK_LINES="$(cat "$CLEAN_RECORDS"/*/steps.txt | grep -c '^ok ')"
ARE_ANSWERS_KEPT="$(jq -s 'length > 0 and all(.request != null and .answer != null)' "$CLEAN_RECORDS"/*/answers.jsonl)"
LAST_LOG_LINES="$(tail -qn1 "$CLEAN_RECORDS"/*/shell.log | sort -u)"
EXPECTED_SCREENSHOTS='connections-line-long-list-open.png connections-line-long-list-scrolled.png '
EXPECTED_SCREENSHOTS+='connections-line-moving-after.png connections-line-moving-before.png connections-line-open.png '
check "more-menu: a run's records are its lines, its answers, its screenshots, and the shell's log to its last line" \
  "${CLEAN_SCREENSHOTS}ok=$CLEAN_OK_LINES answers=$ARE_ANSWERS_KEPT log=$LAST_LOG_LINES" \
  "${EXPECTED_SCREENSHOTS}ok=59 answers=true log=the shell stopped"
# What an ok step read, as the shell's answer or the judgement of its reads puts it: a step that says ok and gives none
# of it has not read what it claims.
OK_READING_PATTERN='open with [0-9]+ rows|closed; nothing grabbed, not modal, normal mode'
OK_READING_PATTERN+='|.*, each press on the line: after [0-9]+ ms|(above|below) its line \(rows [0-9]+ px'
OK_READING_PATTERN+='|it scrolls: before|the layer.s .* shows the hover'
check 'more-menu: each ok step of the clean run says what it read' \
  "$(cat "$CLEAN_RECORDS"/*/steps.txt | grep '^ok ' | grep -vE ": ($OK_READING_PATTERN)")" ''
# The planned gaps are those between the steps' planned times; the slow loop runs each step 120 ms late.
check 'more-menu: a main loop that runs late never brings two steps of a sequence closer together than planned' \
  "$(jq -s '[.[] | select(.request == "sequence-read") | .answer | fromjson | .steps
    | range(1; length) as $index | (.[$index].ranAfterMs - .[$index - 1].ranAfterMs)
      - (.[$index].atMs - .[$index - 1].atMs)] | {sequences: (length > 0), isAnyCloser: any(. < 0)}' -c \
    "$ROUNDS_DIR/slow-main-loop/records/small-monitor/answers.jsonl")" '{"sequences":true,"isAnyCloser":false}'

# ---------------------------------------------------------------------------
# What the check refuses, and what one Eval takes
# ---------------------------------------------------------------------------
# refusal_of <argument>... prints the status and the reason of a call that must start nothing, made with REFUSAL_PATH.
refusal_of() {
  local refusal_output refusal_status refusal_reason
  refusal_output="$(env "${LIVE_SETTINGS_BARRIER[@]}" PATH="$REFUSAL_PATH" MORE_MENU_STAND_IN_CHECKOUT="$REPO_ROOT" \
    MORE_MENU_STAND_IN_FAULTS='{}' RESOURCE_PULSE_NESTED_BASE="$REFUSALS_DIR/base" "$CHECK_PATH" "$@" 2>&1)"
  refusal_status=$?
  refusal_reason="$(grep -oE 'usage|cannot write|earlier check|jq is not on PATH' <<<"$refusal_output")"
  printf '%s:%s;' "$refusal_status" "$refusal_reason"
}
REFUSALS_DIR="$WIRING_TMP/refusals"
mkdir -p "$REFUSALS_DIR/base" "$REFUSALS_DIR/earlier/default-monitor" "$REFUSALS_DIR/bin" \
  || fatal 'cannot lay out the refusals'
: >"$REFUSALS_DIR/a-file"
for tool in bash env dirname basename mkdir; do
  ln -s "$(command -v "$tool")" "$REFUSALS_DIR/bin/$tool" || fatal "cannot link $tool"
done
REFUSAL_PATH="$PATH"
REFUSALS="$(refusal_of)$(refusal_of one two)$(refusal_of --help)$(refusal_of "$REFUSALS_DIR/a-file/records")"
REFUSALS+="$(refusal_of "$REFUSALS_DIR/earlier")"
REFUSAL_PATH="$REFUSALS_DIR/bin"
REFUSALS+="$(refusal_of "$REFUSALS_DIR/new")"
check 'more-menu: no folder, two, an option, one it cannot make, one with earlier records and a missing jq are exit 2' \
  "$REFUSALS started=$(find "$REFUSALS_DIR/base" -mindepth 1 | wc -l)" \
  '2:usage;2:usage;2:usage;2:cannot write;2:earlier check;2:jq is not on PATH; started=0'
EVAL_CODE_MAX_BYTES="$(sed -n 's/^readonly EVAL_CODE_MAX_BYTES=\([0-9]*\).*/\1/p' "$HERE/resource-pulse-nested.sh")"
REQUEST_CODE_BYTES="$(cat "$NESTED_TESTS_DIR/cockpit-check-tools.js" "$NESTED_TESTS_DIR/more-menu-check.js" | wc -c)"
[[ -n "$EVAL_CODE_MAX_BYTES" ]] || fatal "scripts/resource-pulse-nested.sh no longer states EVAL_CODE_MAX_BYTES"
check 'more-menu: the check'\''s JavaScript and a request fit in one Eval' \
  "$(( REQUEST_CODE_BYTES + REQUEST_BYTES_ALLOWED <= EVAL_CODE_MAX_BYTES ))" 1

# This table's own total. The guide states it.
EXPECTED_ROWS=96

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
if (( PASS + FAIL != EXPECTED_ROWS )); then
  printf '\033[1;31m✗\033[0m row total: expected %d, ran %d: a check did not run\n' \
    "$EXPECTED_ROWS" "$((PASS + FAIL))"
  FAIL=$((FAIL + 1))
fi
(( FAIL == 0 ))
