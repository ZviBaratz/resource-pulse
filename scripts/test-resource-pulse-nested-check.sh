#!/usr/bin/env bash
#
# scripts/test-resource-pulse-nested-check.sh
# ===========================================
#
# State table for the Resource Pulse nested-shell harness (scripts/resource-pulse-nested.sh), third of four:
# window, pointer and check cockpit, against stand-ins that answer for the nested shell. Their usage and refusals;
# window's isolation and records, and stop's end of the windows; pointer; and check cockpit: each of its steps,
# its passes in one run and the shell log each one reads, its layer-readd, layer-rebuild and dropdown steps, and
# every case it could not judge.
#
# "Could not run" is exit 2, never a pass: a missing find, timeout, setsid or jq, or a stand-in that could not be
# laid out, is fatal. The table asserts its own row total.
#
# Its shared helpers and constants are scripts/resource-pulse-table-lib.sh's, and the nested harness's fixtures
# (its stubs, its run directories, the sacrificial sessions, the fake gnome-shell)
# scripts/resource-pulse-nested-table-lib.sh's.
# The check's stand-ins (a busctl answering the in-shell requests, a gjs standing in for the probe window, the live
# run they act on) are scripts/resource-pulse-check-table-lib.sh's.
#
# Requires: bash, find, timeout, setsid (util-linux) and jq. No network, no gnome-shell.
#
# Usage: scripts/test-resource-pulse-nested-check.sh
#   RESOURCE_PULSE_EXT_DIR=<dir> points the row that reads lib/constants.js at a copy of the extension (for a
#   mutation trial).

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
CHECK_TABLE_LIB="$HERE/resource-pulse-check-table-lib.sh"
# shellcheck source=SCRIPTDIR/resource-pulse-check-table-lib.sh
source "$CHECK_TABLE_LIB" || fatal "cannot source $CHECK_TABLE_LIB"

[[ -d "$EXT_DIR" ]] || fatal "no extension directory at $EXT_DIR"
require_tools find timeout setsid jq
start_nested_harness
start_check_stand_ins

printf '\nresource-pulse-nested.sh window, pointer and check cockpit (hermetic: stand-ins answer for the nested shell)\n'
check_stub_run "$CHECK_ANSWERS"
usage_summary="window=$(grep -c -x -F '       scripts/resource-pulse-nested.sh window <title>' <<<"$CHECK_STUB_OUTPUT")"
usage_summary+=" pointer=$(grep -c -x -F '       scripts/resource-pulse-nested.sh pointer <x> <y> [click]' <<<"$CHECK_STUB_OUTPUT")"
usage_summary+=" check=$(grep -c -x -F '       scripts/resource-pulse-nested.sh check cockpit [--no-budgets]' <<<"$CHECK_STUB_OUTPUT")"
check "nested: the usage lists window <title>, pointer <x> <y> [click] and check cockpit [--no-budgets]" "$usage_summary" \
  "window=1 pointer=1 check=1"

# What a request hands the nested shell's Eval: its in-shell file's code without the whole-line comments (after the
# shared file's, for check cockpit's), then the call; and code longer than one argument may be, refused before any
# busctl. A busctl of its own records each call.
EVAL_CODE_BIN="$WIRING_TMP/eval-code-bin"
EVAL_CODE_CALLS="$WIRING_TMP/eval-code-calls"
install_stub "$EVAL_CODE_BIN" busctl "#!/bin/bash
printf 'busctl\n' >>'$EVAL_CODE_CALLS'
printf '%s\n' '{\"type\":\"bs\",\"data\":[true,\"answered\"]}'"
EVAL_CODE_SAMPLE="$WIRING_TMP/eval-code-sample.js"
printf '%s\n' '// a line comment' '/**' ' * a doc comment over lines' ' */' 'function sample(request, options) {' \
  '    /* a block comment on one line */' '    /* kept */ return 1; // a comment after code' '}' >"$EVAL_CODE_SAMPLE"
EVAL_CODE_SAMPLE_HEAD="$WIRING_TMP/eval-code-sample-head.js"
printf '%s\n' '// the shared file' 'const sharedByBoth = 1;' >"$EVAL_CODE_SAMPLE_HEAD"
# sent_eval_code <file> [<shared file>]: the code run_nested_request hands Eval for the request probe of the file's
# function sample, the shared file's code first where one is given.
sent_eval_code() {
  # shellcheck disable=SC2016  # Expanded by the child bash.
  bash -c 'source "$1" || exit 99; eval_in_nested_shell() { printf "%s" "$2"; }
    run_nested_request unix:path=/nonexistent "$2" sample probe "{}" "$3"' sent-eval-code "$NESTED_SCRIPT" "$1" "${2:-}"
}
# eval_of_length <bytes>: eval_in_nested_shell given code of that many bytes, as exit/the size line's count/busctl calls.
eval_of_length() {
  local eval_output eval_exit
  : >"$EVAL_CODE_CALLS"
  # shellcheck disable=SC2016  # Expanded by the child bash.
  eval_output="$(PATH="$EVAL_CODE_BIN:$PATH" bash -c 'source "$1" || exit 99; code="$(printf "%*s" "$2" "")"
    eval_in_nested_shell unix:path=/nonexistent "$code"' eval-of-length "$NESTED_SCRIPT" "$1" 2>&1)"
  eval_exit=$?
  printf '%s/%s/%s' "$eval_exit" "$(grep -c -F "the Eval's code is $1 bytes, over the" <<<"$eval_output")" \
    "$(wc -l <"$EVAL_CODE_CALLS")"
}
eval_code_max_bytes="$(nested_constant EVAL_CODE_MAX_BYTES)"
eval_code_summary="sample=[$(sent_eval_code "$EVAL_CODE_SAMPLE" | tr '\n' '|')]"
eval_code_summary+=" with-shared=[$(sent_eval_code "$EVAL_CODE_SAMPLE" "$EVAL_CODE_SAMPLE_HEAD" | tr '\n' '|')]"
check_files_fitting=0
for check_file_constant in COCKPIT_CHECK_PATH COCKPIT_LAYOUT_CHECK_PATH; do
  check_code_bytes="$(sent_eval_code "$(nested_constant_text "$check_file_constant")" \
    "$(nested_constant_text COCKPIT_CHECK_TOOLS_PATH)" | wc -c)"
  (( check_code_bytes > 0 && check_code_bytes <= eval_code_max_bytes )) && (( check_files_fitting += 1 ))
done
eval_code_summary+=" check-files-fit=$check_files_fitting"
eval_code_summary+=" at-the-cap=$(eval_of_length "$eval_code_max_bytes")"
eval_code_summary+=" over-the-cap=$(eval_of_length "$(( eval_code_max_bytes + 1 ))")"
check "nested: a request hands the nested shell's Eval its in-shell file's code without the whole-line comments (a // line, a block comment on one line or over several), keeping a comment beside code, after the shared file's code where it is given one, then its call, so each of check cockpit's two files fits one argument with the shared file; code up to $eval_code_max_bytes bytes is sent, and code over it refused (exit 2) with its size said and no busctl" \
  "$eval_code_summary" \
  "sample=[function sample(request, options) {|    /* kept */ return 1; // a comment after code|}|sample('probe', {});] with-shared=[const sharedByBoth = 1;|function sample(request, options) {|    /* kept */ return 1; // a comment after code|}|sample('probe', {});] check-files-fit=2 at-the-cap=0/0/1 over-the-cap=2/1/0"

# The comment stripper's ground: no file ask_nested hands Eval holds a string over several lines, where a line that
# reads as a comment would be the string's and be stripped from it. The files are found from the script's own calls.
# multi_line_string_lines <file>: how many of its lines leave a template literal open or closed (an odd count of
# backticks: with an even count on every line, none is open at any line's end) or end in a backslash.
multi_line_string_lines() {
  awk '{ backtick_count = gsub(/`/, "`"); if (backtick_count % 2 == 1 || /\\$/) line_count++ }
    END { print line_count + 0 }' "$1"
}
eval_file_summary=""
eval_file_count=0
while read -r eval_file_constant; do
  eval_file_path="$(nested_constant_text "$eval_file_constant")"
  [[ -f "$eval_file_path" ]] || fatal "cannot read $eval_file_constant ($eval_file_path) from $NESTED_SCRIPT"
  eval_file_summary+=" ${eval_file_path##*/}:$(multi_line_string_lines "$eval_file_path")"
  (( eval_file_count += 1 ))
done < <(grep -E '^[[:space:]]*ask_nested "\$' "$NESTED_SCRIPT" | grep -o '"\$[A-Z_]*_PATH"' | grep -o '[A-Z][A-Z_]*' \
  | sort -u)
MULTI_LINE_STRING_SAMPLE="$WIRING_TMP/multi-line-string-sample.js"
# shellcheck disable=SC2016  # The backticks are the planted JavaScript's template literals, the text under test.
printf '%s\n' 'const message = `a first line' '// a line of the string that reads as a comment' 'its last line`;' \
  "const continued = 'a string \\" "continued';" 'const oneLine = `whole on its line`;' >"$MULTI_LINE_STRING_SAMPLE"
check "nested: no file ask_nested hands the nested shell's Eval (found from the script's calls) holds a string over several lines, a template literal or a string continued with a backslash, whose lines the comment stripper could take for comments; a planted file's are found" \
  "files=${eval_file_count}[$eval_file_summary ] planted=$(multi_line_string_lines "$MULTI_LINE_STRING_SAMPLE")" \
  "files=5[ cockpit-check.js:0 cockpit-check-tools.js:0 cockpit-layout-check.js:0 moment-probe.js:0 pointer.js:0 ] planted=3"

# Refusals, each before the stand-in gjs starts or busctl is asked anything it
# acts with. Each prints exit/its own message/busctl calls/windows started.
# check_refusal_verdict <needle> <fixture: yes, no or none (no run)> <args...> [-- run values...]
check_refusal_verdict() {
  local refusal_needle="$1" run_kind="$2"
  shift 2
  local -a script_args=() extra_run_values=()
  while (( $# > 0 )) && [[ "$1" != -- ]]; do script_args+=("$1"); shift; done
  [[ "${1:-}" == -- ]] && shift && extra_run_values=("$@")
  : >"$CHECK_WINDOW_LAUNCHES"
  if [[ "$run_kind" == none ]]; then
    rm -rf "$CHECK_RUN"
    CHECK_STUB_RUN_DIR=""
  else
    make_check_run "$run_kind" "${extra_run_values[@]}"
    CHECK_STUB_RUN_DIR="$CHECK_RUN"
  fi
  check_stub_run "$CHECK_ANSWERS" "${script_args[@]}"
  CHECK_STUB_RUN_DIR=""
  printf '%s/%s/%s/%s' "$CHECK_STUB_EXIT" "$(grep -c -F "$refusal_needle" <<<"$CHECK_STUB_OUTPUT")" \
    "$(check_stub_call_count '^resourcePulse')" "$(wc -l <"$CHECK_WINDOW_LAUNCHES")"
}
window_refusal_summary="bad-title=$(check_refusal_verdict 'a window title is a plain name' none window ../herdr)"
window_refusal_summary+=" two-titles=$(check_refusal_verdict 'window takes one title' none window a b)"
window_refusal_summary+=" no-run=$(check_refusal_verdict 'no live run' none window herdr-probe)"
window_refusal_summary+=" no-fixture=$(check_refusal_verdict 'not started in fixture mode' no window herdr-probe)"
check "nested: window refuses (exit 2) a title that is not a plain name or a second word (before looking for a run), no live run, and a run whose cockpit is not in fixture mode, asking the shell nothing and opening nothing" \
  "$window_refusal_summary" "bad-title=2/1/0/0 two-titles=2/1/0/0 no-run=2/1/0/0 no-fixture=2/1/0/0"

pointer_refusal_summary="no-y=$(check_refusal_verdict 'pointer takes x y' none pointer 10)"
pointer_refusal_summary+=" negative=$(check_refusal_verdict 'a point is two numbers' none pointer -1 5)"
pointer_refusal_summary+=" leading-zero=$(check_refusal_verdict 'a point is two numbers' none pointer 007 5)"
pointer_refusal_summary+=" exponent=$(check_refusal_verdict 'a point is two numbers' none pointer 1e3 5)"
pointer_refusal_summary+=" not-click=$(check_refusal_verdict 'pointer takes click after the point' none pointer 10 10 tap)"
pointer_refusal_summary+=" no-run=$(check_refusal_verdict 'no live run' none pointer 10 10)"
pointer_refusal_summary+=" click-no-fixture=$(check_refusal_verdict 'refusing to click' no pointer 10 10 click)"
check "nested: pointer refuses (exit 2) words that are not a point or click (before looking for a run), no live run, and a click in a run whose cockpit is not in fixture mode, asking the shell nothing" \
  "$pointer_refusal_summary" \
  "no-y=2/1/0/0 negative=2/1/0/0 leading-zero=2/1/0/0 exponent=2/1/0/0 not-click=2/1/0/0 no-run=2/1/0/0 click-no-fixture=2/1/0/0"

check_refusal_summary="alone=$(check_refusal_verdict 'check takes one word: cockpit' none check)"
check_refusal_summary+=" other-word=$(check_refusal_verdict 'check takes one word: cockpit' none check perf)"
check_refusal_summary+=" other-option=$(check_refusal_verdict 'after it only --no-budgets' none check cockpit --no-perf)"
check_refusal_summary+=" option-alone=$(check_refusal_verdict 'check takes one word: cockpit' none check --no-budgets)"
check_refusal_summary+=" no-run=$(check_refusal_verdict 'no live run' none check cockpit)"
check_refusal_summary+=" no-fixture=$(check_refusal_verdict 'not started in fixture mode' no check cockpit)"
check_refusal_summary+=" cockpit-gone=$(check_refusal_verdict "cockpit service is not running" yes check cockpit -- \
  "cockpit=$NEVER_RUNNING_PID")"
check_refusal_summary+=" no-gc-log=$(check_refusal_verdict 'was not started with --gc-log' yes check cockpit -- replay=1)"
check_refusal_summary+=" no-replay=$(check_refusal_verdict 'was not started with --replay' yes check cockpit -- gc-log=1)"
check_refusal_summary+=" no-cockpit=$(check_refusal_verdict 'was started with --no-cockpit; check cockpit judges the cockpit' \
  yes check cockpit -- gc-log=1 replay=1 no-cockpit=1)"
two_windows_answers="$(answers_with two-windows resourcePulseCockpitCheck.window-count \
  '{"verdict":"ok","detail":"2 normal windows","count":2}')"
make_check_run yes gc-log=1 replay=1
CHECK_STUB_RUN_DIR="$CHECK_RUN"
check_stub_run "$two_windows_answers" check cockpit
CHECK_STUB_RUN_DIR=""
check_refusal_summary+=" windows-open=$CHECK_STUB_EXIT/$(grep -c -F 'has 2 window(s) already' <<<"$CHECK_STUB_OUTPUT")"
check_refusal_summary+="/$(check_stub_call_count '^resourcePulseCockpitCheck window-count$')/$(check_stub_call_count '^resourcePulse')"
check "nested: check takes the one word cockpit, and after it only --no-budgets, and refuses (exit 2) no live run, a run whose cockpit is not in fixture mode or not running, a run started without --gc-log or --replay (its perf pass needs both) or with --no-cockpit, and a session with windows already, before it clicks anything" \
  "$check_refusal_summary" \
  "alone=2/1/0/0 other-word=2/1/0/0 other-option=2/1/0/0 option-alone=2/1/0/0 no-run=2/1/0/0 no-fixture=2/1/0/0 cockpit-gone=2/1/0/0 no-gc-log=2/1/0/0 no-replay=2/1/0/0 no-cockpit=2/1/0/0 windows-open=2/1/1/1"

# window on a live fixture run: the stand-in started as probe-window.js with
# the title, with only the run's environment plus its Wayland display, backend
# and private bus; recorded by pid and start time; named as the fixture's one
# candidate; its pid printed. The caller is poisoned (the barrier's session bus,
# a display, a Wayland display, a token): the window must get the run's bus,
# runtime dir and display, the Wayland backend, and none of the caller's. A
# title open already is refused; one that never appears is ended and forgotten.
make_check_run yes
CHECK_STUB_RUN_DIR="$CHECK_RUN"
: >"$CHECK_WINDOW_ENV_VALUES"
CHECK_STUB_CALLER_DECOYS=(DISPLAY=:99 WAYLAND_DISPLAY=wayland-decoy GH_TOKEN=decoy-token-must-not-arrive)
check_stub_run "$CHECK_ANSWERS" window herdr-probe
CHECK_STUB_CALLER_DECOYS=()
window_open_exit=$CHECK_STUB_EXIT
window_pid="$(tail -n 1 <<<"$CHECK_STUB_OUTPUT")"
window_summary="exit=$window_open_exit pid=$([[ "$window_pid" =~ ^[1-9][0-9]*$ ]] && printf printed || printf "'%s'" "$window_pid")"
window_summary+=" recorded=$([[ "$(cat "$CHECK_RUN/state/windows/herdr-probe.pid" 2>/dev/null)" == "$window_pid" ]] \
  && printf pid || printf none)+$([[ "$(cat "$CHECK_RUN/state/windows/herdr-probe.starttime" 2>/dev/null)" == \
  "$(starttime_of "$window_pid")" ]] && printf starttime || printf none)"
window_summary+=" candidates=$([[ "$(jq -c '.focusReply.windowPidCandidates' "$CHECK_RUN_FIXTURE")" == "[$window_pid]" ]] \
  && printf the-pid || printf other)/$(jq -c '.focusReply.focused' "$CHECK_RUN_FIXTURE")"
window_summary+=" launched=[$(sed "s|$NESTED_FILES/||" "$CHECK_WINDOW_LAUNCHES")]"
window_summary+=" asked=$(check_stub_call_count '^resourcePulseCockpitCheck window-shown$')"
window_expected_names="$( { nested_call nested_environment_assignments "$CHECK_RUN" | cut -d= -f1
  printf '%s\n' WAYLAND_DISPLAY GDK_BACKEND DBUS_SESSION_BUS_ADDRESS PWD SHLVL
} | LC_ALL=C sort -u)"
window_summary+=" env-unexpected=[$(LC_ALL=C comm -13 <(printf '%s\n' "$window_expected_names") "$CHECK_WINDOW_ENV_NAMES" \
  | tr '\n' ' ')] env-missing=[$(LC_ALL=C comm -23 <(printf '%s\n' "$window_expected_names") "$CHECK_WINDOW_ENV_NAMES" \
  | tr '\n' ' ')]"
window_summary+=" values=[$(tr '\n' ' ' <"$CHECK_WINDOW_ENV_VALUES")]"
check_stub_run "$CHECK_ANSWERS" window herdr-probe
window_summary+=" again=$CHECK_STUB_EXIT/$(grep -c -F 'is open already' <<<"$CHECK_STUB_OUTPUT")"
nested_call end_recorded_windows "$CHECK_RUN"
for _ in 1 2 3 4 5 6 7 8 9 10; do is_running "$window_pid" || break; sleep 0.1; done
window_summary+=" ended=$(is_running "$window_pid" && printf no || printf yes)/$(find "$CHECK_RUN/state/windows" -type f | wc -l)"
no_window_answers="$(answers_with no-window resourcePulseCockpitCheck.window-shown \
  '{"verdict":"bad","detail":"no window of pid 1 yet"}')"
: >"$CHECK_WINDOW_LAUNCHES"
check_stub_sourced "$no_window_answers" window_subcommand herdr-probe
CHECK_STUB_RUN_DIR=""
window_summary+=" never-shown=$CHECK_STUB_EXIT/$(grep -c -F 'did not appear' <<<"$CHECK_STUB_OUTPUT")"
window_summary+="/$(find "$CHECK_RUN/state/windows" -type f | wc -l)/$(wc -l <"$CHECK_WINDOW_LAUNCHES")"
CHECK_RUN_BUS_LINE="unix:path=$CHECK_RUN/bus/session.sock,guid=0123456789abcdef"
CHECK_WINDOW_WANTED_VALUES="XDG_RUNTIME_DIR=$CHECK_RUN/run DBUS_SESSION_BUS_ADDRESS=$CHECK_RUN_BUS_LINE"
CHECK_WINDOW_WANTED_VALUES+=" WAYLAND_DISPLAY=rp-nested-0 GDK_BACKEND=wayland "
check "nested: window opens probe-window.js with its title as a client of the run alone (its environment plus the nested display, backend and bus: their values the run's, from a caller with a bus, a display and a token of its own), records it by pid and start time, names it the fixture's one candidate and prints its pid; a title open already is refused, and one that never appears is ended and forgotten" \
  "$window_summary" \
  "exit=0 pid=printed recorded=pid+starttime candidates=the-pid/true launched=[-m probe-window.js herdr-probe] asked=1 env-unexpected=[] env-missing=[] values=[$CHECK_WINDOW_WANTED_VALUES] again=2/1 ended=yes/0 never-shown=2/1/0/1"

# stop ends every window the run recorded, only while each is still the
# process recorded (pid and start time): a recorded pid now another process's
# is left alone. On a run whose session is gone, which stop only cleans up.
STOP_WINDOWS_RUN="$NESTED_BASE/rpn.StopWin1"
stop_window_id="$(start_sacrificial_session sleep 60)"
stop_window_starttime="$(starttime_of "$stop_window_id")"
reused_window_id="$(start_sacrificial_session sleep 60)"
reused_window_starttime="$(starttime_of "$reused_window_id")"
make_run_dir "$STOP_WINDOWS_RUN" "launcher=$NEVER_RUNNING_PID" "session=$NEVER_RUNNING_PID"
mkdir -p "$STOP_WINDOWS_RUN/state/windows" || fatal "cannot lay out $STOP_WINDOWS_RUN"
printf '%s\n' "$stop_window_id" >"$STOP_WINDOWS_RUN/state/windows/herdr-probe.pid"
printf '%s\n' "$stop_window_starttime" >"$STOP_WINDOWS_RUN/state/windows/herdr-probe.starttime"
printf '%s\n' "$reused_window_id" >"$STOP_WINDOWS_RUN/state/windows/rp-decoy.pid"
printf '%s\n' "$((reused_window_starttime + 1))" >"$STOP_WINDOWS_RUN/state/windows/rp-decoy.starttime"
NESTED_RUN_DIR="$STOP_WINDOWS_RUN" nested_run stop
for _ in 1 2 3 4 5 6 7 8 9 10; do is_running "$stop_window_id" || break; sleep 0.1; done
stop_windows_summary="exit=$NESTED_EXIT recorded=$(is_running "$stop_window_id" && printf left-running || printf ended)"
stop_windows_summary+=" reused=$(is_running "$reused_window_id" && printf left-running || printf ended)"
stop_windows_summary+=" records=$(find "$STOP_WINDOWS_RUN/state/windows" -type f | wc -l)"
kill_sacrifice "$stop_window_id" sleep "$stop_window_starttime"
kill_sacrifice "$reused_window_id" sleep "$reused_window_starttime"
check "nested: stop ends each window the run recorded while it is still that process, leaves a reused pid alone, and forgets them all" \
  "$stop_windows_summary" "exit=0 recorded=ended reused=left-running records=0"
rm -rf "$STOP_WINDOWS_RUN"

# pointer on a live fixture run: a move, or a click, through pointer.js, then
# `at` until the shell moved it; one that never arrives is exit 2, naming the
# headless backend.
make_check_run yes
CHECK_STUB_RUN_DIR="$CHECK_RUN"
check_stub_run "$CHECK_ANSWERS" pointer 10.5 20 click
pointer_summary="click=$CHECK_STUB_EXIT/$(grep -c -x -F 'pointer at (10.5, 20), clicked' <<<"$CHECK_STUB_OUTPUT")"
pointer_summary+="/[$(tr '\n' ' ' <"$CHECK_CALLS")]"
stuck_answers="$(answers_with stuck resourcePulseNestedPointer.at \
  '{"verdict":"bad","detail":"the pointer is at (0, 0), not (10, 20)"}')"
check_stub_sourced "$stuck_answers" pointer_subcommand 10 20
CHECK_STUB_RUN_DIR=""
pointer_summary+=" stuck=$CHECK_STUB_EXIT/$(grep -c -F 'the headless backend may not take a virtual pointer' <<<"$CHECK_STUB_OUTPUT")"
pointer_summary+="/$(check_stub_call_count '^resourcePulseNestedPointer at$')"
check "nested: pointer moves (and clicks) through pointer.js, then waits until the shell moved it; a pointer that never arrives is exit 2, naming the headless backend" \
  "$pointer_summary" \
  "click=0/1/[resourcePulseNestedPointer click resourcePulseNestedPointer at ] stuck=2/1/20"

# check cockpit on a live fixture run, every step answered ok by the stand-in
# (and perf, overridden here, passing; the waits skipped): one ok line per step
# in the order the harness runs them, exit 0, the windows it
# opened ended and the run's fixture put back. Then one bad answer (exit 1,
# naming the step, every other step still run), one that could not be judged
# (exit 2), both (exit 1), and a log without the provoked focus lines.
CHECK_STEP_NAMES="extension early-log layer composition apps-rows composition-kept interactive hover"
CHECK_STEP_NAMES+=" plate-waiting-tooltip plate-caption-tooltip lane-tooltip more-tooltip windows click click-log"
CHECK_STEP_NAMES+=" click-show-desktop"
CHECK_STEP_NAMES+=" click-no-window click-no-window-again click-not-focused click-twice plate-waiting-click"
CHECK_STEP_NAMES+=" heaviest-click cover"
CHECK_STEP_NAMES+=" cover-holds-changes"
CHECK_STEP_NAMES+=" covered-follows reveal visible-change cover-by-two cover-by-two-sliver cover-by-two-closed"
CHECK_STEP_NAMES+=" plate-peeks plate-peeks-one plate-closed plate-return stale"
CHECK_STEP_NAMES+=" stale-recovers layer-readd layer-rebuild dropdown-order dropdown-open dropdown-tooltip"
CHECK_STEP_NAMES+=" dropdown-closed dropdown-header dropdown-short-list dropdown-text-size dropdown-captions"
CHECK_STEP_NAMES+=" dropdown-change dropdown-click dropdown-caption-click waiting-fades-in"
CHECK_STEP_NAMES+=" lock-path screenshot log count-budgets"
# check_steps_seen prints the step names of the output's step lines, in order.
check_steps_seen() {
  sed -n -E 's/^(ok|bad|could not judge) ([a-z-]+): .*/\2/p' <<<"$CHECK_STUB_OUTPUT" | tr '\n' ' '
}
check_cockpit_stubbed "$CHECK_ANSWERS"
healthy_check_summary="exit=$CHECK_STUB_EXIT steps=[$(check_steps_seen)]"
healthy_check_summary+=" ok=$(grep -c '^ok ' <<<"$CHECK_STUB_OUTPUT")"
healthy_check_summary+=" summary=$(grep -c -x -F 'check cockpit: 54 ok, 0 bad, 0 could not judge' <<<"$CHECK_STUB_OUTPUT")"
# Each text-scaling's factor, in order: the step's, then the one the shell said it replaced, put back.
healthy_check_summary+=" text-sizes=[$(sed -n -E 's/^resourcePulseCockpitCheck text-scaling \{"factor":([0-9.]+)\}$/\1/p' \
  "$CHECK_CALL_OPTIONS" | tr '\n' ' ')]"
# The dropdown-captions step's line room and its two judges after Offline lights and goes out, each handed the figures
# the dropdown-tile answer before it gave.
healthy_check_summary+=" captions=[$(grep -E '^resourcePulseCockpitCheck (captions-room|dropdown-tile \{"(lit|unlit)Captions)' \
  "$CHECK_CALL_OPTIONS" | sed 's/^resourcePulseCockpitCheck //' | tr '\n' ' ')]"
# The dropdown-short-list step's judge, on the fixture's short list.
healthy_check_summary+=" short-list=$(grep -c -x -F 'resourcePulseCockpitCheck dropdown-tile {"isListShort": true}' \
  "$CHECK_CALL_OPTIONS")"
healthy_check_summary+=" windows-opened=$(wc -l <"$CHECK_WINDOW_LAUNCHES")"
healthy_check_summary+=" windows-left=$(find "$CHECK_RUN/state/windows" -type f 2>/dev/null | wc -l)"
healthy_check_summary+=" fixture=$(cmp -s "$CHECK_RUN_FIXTURE" "$CHECK_RUN/state/cockpit-fixture.start.json" \
  && printf restored || printf changed)"
healthy_check_summary+=" perf=$(grep -c -x -F 'perf: cockpit: PASS: as the stand-in judges' <<<"$CHECK_STUB_OUTPUT")"
healthy_check_summary+=" lock-path=$(check_stub_call_count '^resourcePulseCockpitCheck lock-path$')"
healthy_check_summary+=" clicks=$(check_stub_call_count '^resourcePulseNestedPointer click$')"
# The pointer steps' requests, in order: each part pointed at, its tooltip judged, and each FocusSession count read
# with the session the stand-in's pointer-part names as the one a waiting click goes to. The probe's pid, which is
# the second window whose focus the windows step waits for (the decoy's first), is named herdr-probe there.
check_probe_pid="$(awk '$2 == "focused-window" && match($0, /"pid":[0-9]+/) {
    pid = substr($0, RSTART + 6, RLENGTH - 6)
    if (!(pid in seen)) { seen[pid] = 1; if (++distinct == 2) { print pid; exit } } }' "$CHECK_CALL_OPTIONS")"
healthy_check_summary+=" pointer=[$(grep -E '^resourcePulseCockpitCheck (pointer-part|part-tooltip|focus-calls-read|app-row-clickable) ' \
  "$CHECK_CALL_OPTIONS" | sed -e 's/^resourcePulseCockpitCheck //' \
  -e "s/\"pid\":${check_probe_pid:-none}}/\"pid\":\"herdr-probe\"}/" | tr '\n' ' ')]"
# The healthy pass's pointer requests, in order (pointer=[...]): the hover's words for the first session row; each
# part's point and tooltip (the agents plate's waiting caption, the machine plate's CPU wait, the CPU lane, the
# "+N more" line); click-twice's count; the plate's waiting click, its count read for the session the stand-in's
# pointer-part names; Heaviest's row of the probe's app, given the probe's pid, pointed at and waited on until it
# takes a click; then the dropdown's waiting caption
# pointed at, its tooltip judged, and clicked.
CHECK_FOCUS_READ_OF_THE_WAIT="focus-calls-read {\"expectedCount\":1,\"expectedSessionId\":\"$CHECK_LONGEST_WAIT_SESSION_ID\"}"
CHECK_POINTER_REQUESTS='part-tooltip {"surface":"layer","part":"session-row"}'
for pointed_part in waiting cpu-wait cpu-lane more; do
  CHECK_POINTER_REQUESTS+=" pointer-part {\"surface\":\"layer\",\"part\":\"$pointed_part\"}"
  CHECK_POINTER_REQUESTS+=" part-tooltip {\"surface\":\"layer\",\"part\":\"$pointed_part\"}"
done
CHECK_POINTER_REQUESTS+=' focus-calls-read {"expectedCount": 1} pointer-part {"surface":"layer","part":"waiting"}'
CHECK_POINTER_REQUESTS+=" $CHECK_FOCUS_READ_OF_THE_WAIT"
CHECK_POINTER_REQUESTS+=' pointer-part {"surface":"layer","part":"app-row","pid":"herdr-probe"}'
CHECK_POINTER_REQUESTS+=' app-row-clickable {"pid":"herdr-probe"}'
CHECK_POINTER_REQUESTS+=' pointer-part {"surface":"dropdown","part":"waiting"} part-tooltip {"surface":"dropdown","part":"waiting"}'
CHECK_POINTER_REQUESTS+=' pointer-part {"surface":"dropdown","part":"waiting"}'
CHECK_POINTER_REQUESTS+=" $CHECK_FOCUS_READ_OF_THE_WAIT"
check "nested: check cockpit, every request answered ok, prints one ok line per step in the notes' order and exits 0, ending its windows, putting the text size back as the shell said it was and the run's fixture back, and handing each of dropdown-captions' judges the figures the tile's answer before it gave" \
  "$healthy_check_summary" \
  "exit=0 steps=[$CHECK_STEP_NAMES ] ok=54 summary=1 text-sizes=[0.9 1.5 1.25 1.5 ] captions=[captions-room {\"isNarrowed\": true} dropdown-tile {\"litCaptions\":[\"Offline\"],\"followsFrom\":{\"captionsRowCount\":$CHECK_CAPTIONS_ROW_COUNT,\"tileHeightPx\":$CHECK_TILE_HEIGHT_PX}} dropdown-tile {\"unlitCaptions\":[\"Offline\"],\"followsFrom\":{\"captionsRowCount\":$CHECK_CAPTIONS_ROW_COUNT,\"tileHeightPx\":$CHECK_TILE_HEIGHT_PX}} captions-room {\"isNarrowed\": false} ] short-list=1 windows-opened=2 windows-left=0 fixture=restored perf=1 lock-path=1 clicks=10 pointer=[$CHECK_POINTER_REQUESTS ]"
# What check cockpit judges the composition by comes from the run's fixture as the services serve it when the check
# starts (read_check_composition_options), among the harness's known cards: a run with no --checks as before; one
# with the checks tile laid out (both copies, as start lays it out) with that tile; the same run with the tile dropped
# from both copies before the check starts, without it; and a served layout that is not the start copy's as it is
# then (which every step puts back) is no options, so the check refuses it before it asks anything. This row runs the
# real jq.
CHECK_LIST_RUN="$WIRING_TMP/check-list-run"
if ! mkdir -p "$CHECK_LIST_RUN/state" || ! : >"$CHECK_LIST_RUN/state/run.values" ||
  ! nested_call write_run_cockpit_fixture "$CHECK_LIST_RUN" 3600 1800000000000000; then
  fatal "cannot lay out $CHECK_LIST_RUN"
fi
# check_list_cards prints the cards the check expects drawn, or how reading them failed.
check_list_cards() {
  # shellcheck disable=SC2016  # Expanded by the child bash.
  bash -c 'source "$1" || exit 99
    CHECK_RUN_DIR="$2"
    read_check_composition_options || { printf refused; exit 0; }
    composition_options_of_run | jq -r ".expectedCardIds | join(\",\")"' check-list "$NESTED_SCRIPT" "$CHECK_LIST_RUN"
}
# drop_checks_card <fixture path> takes the checks tile out of a fixture's layout, in place.
drop_checks_card() {
  if ! jq '(.state.layout.groups[] | select(.id == "agents") | .cards) -= ["checks"]' "$1" >"$1.dropped" ||
    ! mv "$1.dropped" "$1"; then
    fatal "cannot drop the checks tile from $1"
  fi
}
check_list_summary="no-checks=$(check_list_cards)"
nested_call add_checks_card_to_run_cockpit_fixture "$CHECK_LIST_RUN" || fatal "cannot lay the checks tile out in $CHECK_LIST_RUN"
check_list_summary+=" checks=$(check_list_cards)"
drop_checks_card "$CHECK_LIST_RUN/state/cockpit-fixture.json"
check_list_summary+=" served-not-start=$(check_list_cards)"
drop_checks_card "$CHECK_LIST_RUN/state/cockpit-fixture.start.json"
check_list_summary+=" dropped=$(check_list_cards)"
jq '.state.layout = null' "$CHECK_LIST_RUN/state/cockpit-fixture.start.json" >"$CHECK_LIST_RUN/state/cockpit-fixture.json" \
  || fatal "cannot write a fixture with no layout in $CHECK_LIST_RUN"
check_list_summary+=" no-layout=$(check_list_cards)"
# The check reads them once, after its other refusals and before its first request (read from its definition).
check_definition="$(nested_call declare -f check_cockpit_subcommand)"
check_read_line="$(grep -n -F 'read_check_composition_options || die' <<<"$check_definition" | cut -d: -f1)"
check_first_ask_line="$(grep -n -F 'ask_check window-count' <<<"$check_definition" | head -1 | cut -d: -f1)"
check_list_summary+=" read-before-asking=$([[ -n "$check_read_line" && -n "$check_first_ask_line" ]] &&
  (( check_read_line < check_first_ask_line )) && printf yes || printf no)"
rm -rf "$CHECK_LIST_RUN"
check "nested: check cockpit takes the cards it judges the composition by from the run's fixture as the check starts: without the checks tile as before, with it once start lays it out, without it once it is dropped from both copies; a served layout other than start's, or none, is refused before the first request (needs jq)" \
  "$check_list_summary" \
  "no-checks=apps,connections,sessions,system checks=apps,checks,connections,sessions,system served-not-start=refused dropped=apps,connections,sessions,system no-layout=refused read-before-asking=yes"

# check cockpit --no-budgets, through the script's own arguments: every step but the last judged as before, perf never
# started, the step left out named and in no count, exit 0.
CHECK_STUB_OVERRIDES='run_perf_for_check_cockpit() { printf "perf: started\n"; }
  main check cockpit --no-budgets; exit $?'
check_cockpit_stubbed "$CHECK_ANSWERS"
CHECK_STUB_OVERRIDES=""
no_budgets_summary="exit=$CHECK_STUB_EXIT steps=[$(check_steps_seen)]"
no_budgets_summary+=" left-out=$(grep -c -x -F 'left out count-budgets: asked with --no-budgets' <<<"$CHECK_STUB_OUTPUT")"
no_budgets_summary+=" perf=$(grep -c '^perf: ' <<<"$CHECK_STUB_OUTPUT")"
no_budgets_summary+=" summary=$(grep -c -x -F 'check cockpit: 53 ok, 0 bad, 0 could not judge' <<<"$CHECK_STUB_OUTPUT")"
no_budgets_summary+=" fixture=$(cmp -s "$CHECK_RUN_FIXTURE" "$CHECK_RUN/state/cockpit-fixture.start.json" \
  && printf restored || printf changed)"
check "nested: check cockpit --no-budgets judges every step but count-budgets, starts no perf, names the step it left out and counts it nowhere, and exits 0 with the run's fixture put back" \
  "$no_budgets_summary" \
  "exit=0 steps=[${CHECK_STEP_NAMES% count-budgets} ] left-out=1 perf=0 summary=1 fixture=restored"

# The room one Eval keeps: every request of check cockpit sends the shared file and the file that holds it
# (cockpit-check.js or cockpit-layout-check.js) whole, then its call, in one argument of at most EVAL_CODE_MAX_BYTES.
# Each pair's code and the longest call of that healthy pass to that file (its options are the checkout's fixture's
# own) leave at least EVAL_ROOM_FLOOR_BYTES of it, so a step added to either file later still fits; under the floor
# a file is to be split again by step, never stripped further. A call is "<function>('<request>', <options>);": the
# stand-in's record of it, "<function> <request> <options>", and CALL_PUNCTUATION_BYTES more.
EVAL_ROOM_FLOOR_BYTES=16384
CALL_PUNCTUATION_BYTES=5
layout_check_requests="$(nested_constant_text COCKPIT_LAYOUT_CHECK_REQUESTS)"
shared_code_bytes="$(awk "$(nested_constant_text WHOLE_LINE_COMMENTS_STRIPPER_AWK)" \
  "$(nested_constant_text COCKPIT_CHECK_TOOLS_PATH)" | wc -c)"
eval_room_summary=""
# The newlines after the shared file's code and after the file's code are the two bytes more.
for check_file_constant in COCKPIT_CHECK_PATH COCKPIT_LAYOUT_CHECK_PATH; do
  check_file_path="$(nested_constant_text "$check_file_constant")"
  check_file_code_bytes="$(awk "$(nested_constant_text WHOLE_LINE_COMMENTS_STRIPPER_AWK)" "$check_file_path" | wc -c)"
  is_layout_file=$([[ "$check_file_constant" == COCKPIT_LAYOUT_CHECK_PATH ]] && printf 1 || printf 0)
  longest_call_bytes="$(LC_ALL=C awk -v punctuation_bytes="$CALL_PUNCTUATION_BYTES" \
    -v layout_requests="$layout_check_requests" -v is_layout_file="$is_layout_file" '
    BEGIN {
      request_count = split(layout_requests, request_names, " ")
      for (i = 1; i <= request_count; i++) is_layout[request_names[i]] = 1
    }
    $1 == "resourcePulseCockpitCheck" && ($2 in is_layout) == is_layout_file \
      && length($0) + punctuation_bytes > longest { longest = length($0) + punctuation_bytes }
    END { print longest + 0 }' "$CHECK_CALL_OPTIONS")"
  eval_room_bytes=$(( eval_code_max_bytes - shared_code_bytes - 1 - check_file_code_bytes - 1 - longest_call_bytes ))
  eval_room_summary+=" ${check_file_path##*/}:code-read=$(( check_file_code_bytes > 0 && shared_code_bytes > 0 ))"
  eval_room_summary+="/call-read=$(( longest_call_bytes > CALL_PUNCTUATION_BYTES ))"
  eval_room_summary+="/room-kept=$(( eval_room_bytes >= EVAL_ROOM_FLOOR_BYTES ))"
  eval_room_figures+="${eval_room_figures:+,} ${check_file_path##*/} leaves $eval_room_bytes"
done
check "nested: each of check cockpit's two files, with the shared file and the longest call of a healthy pass to it, leaves at least $EVAL_ROOM_FLOOR_BYTES bytes of the $eval_code_max_bytes one Eval carries (the shared file's $shared_code_bytes bytes of code;$eval_room_figures)" \
  "${eval_room_summary# }" \
  "cockpit-check.js:code-read=1/call-read=1/room-kept=1 cockpit-layout-check.js:code-read=1/call-read=1/room-kept=1"

# Each request of check cockpit goes to the one file that holds it: the layout file's handler table holds exactly the
# requests the script routes to it (COCKPIT_LAYOUT_CHECK_REQUESTS), cockpit-check.js holds none of those, the shared
# file holds no handler, and in that healthy pass every request was sent with the file whose table holds it.
# handled_requests <file>: the requests its HANDLERS_BY_REQUEST table holds, sorted, one per line.
handled_requests() {
  awk '/const HANDLERS_BY_REQUEST = \{/ { is_in_table = 1; next }
    is_in_table && /^    \};/ { is_in_table = 0 }
    is_in_table && match($0, /^        '"'"'[a-z-]+'"'"':/) { print substr($0, 10, RLENGTH - 11) }' "$1" | sort
}
routed_layout_requests="$(tr ' ' '\n' <<<"$layout_check_requests" | grep -v '^$' | sort)"
layout_file_requests="$(handled_requests "$(nested_constant_text COCKPIT_LAYOUT_CHECK_PATH)")"
cover_file_requests="$(handled_requests "$(nested_constant_text COCKPIT_CHECK_PATH)")"
is_layout_table_routed=0
[[ -n "$routed_layout_requests" && "$layout_file_requests" == "$routed_layout_requests" ]] && is_layout_table_routed=1
request_routing_summary="layout-table-is-routed=$is_layout_table_routed"
requests_in_both="$(comm -12 <(printf '%s\n' "$layout_file_requests") <(printf '%s\n' "$cover_file_requests"))"
request_routing_summary+=" in-both=$(grep -c . <<<"$requests_in_both")"
request_routing_summary+=" check-file-requests=$(grep -c . <<<"$cover_file_requests")"
shared_file_path="$(nested_constant_text COCKPIT_CHECK_TOOLS_PATH)"
request_routing_summary+=" shared-handlers=$(grep -c 'HANDLERS_BY_REQUEST = {' "$shared_file_path" 2>/dev/null)"
request_routing_summary+=" sent-without-their-file=[$(sort -u "$CHECK_UNHANDLED_CALLS" | tr '\n' ' ')]"
check "nested: each request of check cockpit goes to the one file that holds it: the layout file's handler table holds exactly the requests the script routes to it, cockpit-check.js none of those, the shared file no handler table, and in a healthy pass every request is sent with the file that holds it" \
  "$request_routing_summary" \
  "layout-table-is-routed=1 in-both=0 check-file-requests=37 shared-handlers=0 sent-without-their-file=[]"

# In that same pass, where the check asks of the composition past its own step (the row is at the table's end, with
# its faulted passes): the kept composition's watch armed and read, for KEPT_WATCH_SAMPLES Samples and one event of
# the cockpit client, right after apps-rows; composition-geometry right after each text-scaling that is followed by
# one: plate-return's put-back, not allowing a cockpit held back (its size set under cover is followed by reads-read),
# then dropdown-text-size's two, the first allowing a cockpit held back at the new size, the second, at the size put
# back, not; and after lock-path, layer-placement and
# composition-geometry before the second enable's mark is judged and the new dropdown opens.
KEPT_WATCH_SAMPLES="$(nested_constant KEPT_WATCH_SAMPLES)" || exit 2
KEPT_WATCH_ATTEMPTS="$(nested_constant KEPT_WATCH_ATTEMPTS)" || exit 2
composition_asks_summary="after-apps-rows=[$(grep -A 2 -x -F 'resourcePulseCockpitCheck apps-rows' "$CHECK_CALLS" |
  tail -n 2 | awk '{ printf "%s ", $2 }')]"
composition_asks_summary+=" samples=$(grep -c -x -F \
  "resourcePulseCockpitCheck composition-kept-read {\"samples\": $KEPT_WATCH_SAMPLES, \"events\": 1}" \
  "$CHECK_CALL_OPTIONS")"
composition_asks_summary+=" after-each-text-size=[$(grep -A 1 '^resourcePulseCockpitCheck text-scaling ' \
  "$CHECK_CALL_OPTIONS" | grep ' composition-geometry ' |
  sed -E 's/.*"mayBeHeldBack":true.*/held-back-allowed/; s/^resourcePulseCockpitCheck composition-geometry .*/drawn/' |
  tr '\n' ' ')]"
composition_asks_summary+=" after-lock-path=[$(grep -A 3 -x -F 'resourcePulseCockpitCheck lock-path' "$CHECK_CALLS" |
  tail -n 3 | awk '{ printf "%s ", $2 }')]"

# Before its screenshot the check moves the pointer off the cockpit, to its rest point (4 px in from the stage's left
# edge at half its height: inside the margin the composition keeps at any size), and waits for it there, so that no
# hover or tooltip an earlier step left is in the picture: the two requests right before the Screenshot call are that
# move and its arrival. The run records no size, so its monitor is the default, 3072x1920. The same row reads the rest
# point of scratch runs that record a size, and of one whose recorded size is not one.
screenshot_pointer_summary="before-screenshot=[$(grep -B 2 -x -F 'Screenshot cockpit-1.png' "$CHECK_CALLS" | head -n 2 \
  | tr '\n' ' ')]"
screenshot_pointer_summary+=" last-move=$(grep -F 'resourcePulseNestedPointer move ' "$CHECK_CALL_OPTIONS" | tail -n 1)"
REST_POINT_RUN="$WIRING_TMP/rest-point-run"
# rest_point_of [run.values lines...]: pointer_rest_point of a scratch run recording those lines, or exit-<status>.
rest_point_of() {
  rm -rf "$REST_POINT_RUN"
  mkdir -p "$REST_POINT_RUN/state" || fatal "cannot create $REST_POINT_RUN"
  printf '%s\n' "$@" >"$REST_POINT_RUN/state/run.values" || fatal "cannot write $REST_POINT_RUN's run values"
  nested_call pointer_rest_point "$REST_POINT_RUN" || printf 'exit-%s' "$?"
}
screenshot_pointer_summary+=" default=[$(rest_point_of)] laptop=[$(rest_point_of monitor-size=1536x960)]"
screenshot_pointer_summary+=" least=[$(rest_point_of monitor-size=640x480)] not-a-size=[$(rest_point_of 'monitor-size=1536x960;id')]"
screenshot_pointer_summary+=" scale-2=[$(rest_point_of monitor-size=3840x2160 monitor-scale=2)]"
screenshot_pointer_summary+=" scale-1.5=[$(rest_point_of monitor-scale=1.5)] not-a-scale=[$(rest_point_of 'monitor-scale=2;id')]"
check "nested: check cockpit moves the pointer off the cockpit, to its rest point on the run's stage (its monitor size over its scale), and waits for it there before its screenshot, so that no hover an earlier step left is in the picture" \
  "$screenshot_pointer_summary" \
  'before-screenshot=[resourcePulseNestedPointer move resourcePulseNestedPointer at ] last-move=resourcePulseNestedPointer move {"x":4,"y":960,"clickCount":0} default=[4 960] laptop=[4 480] least=[4 240] not-a-size=[exit-1] scale-2=[4 540] scale-1.5=[4 640] not-a-scale=[exit-1]'
# A new window takes the focus as Mutter maps it, and window-shown sees a window before that map: in a nested
# run the probe's late map took the focus back from a decoy activated a second after the probe opened. So
# the check waits until each window it opens has the focus before it activates the decoy. Read from the requests the
# stand-in recorded, from the first window's placement to the decoy's activation, each named with whose window it
# asks about (the first placed is the decoy, the second the probe). Only the rule is read: for each window, where its
# first focused-window falls against its own window-clear and the decoy's activation (between, when it waits as it
# should); no other request of the setup counts.
window_setup_calls="$(awk '$2 == "place-window-clear" { is_window_setup = 1 }
  is_window_setup { print }
  $2 == "activate-window" { exit }' "$CHECK_CALL_OPTIONS")"
window_setup_decoy_pid="$(awk '$2 == "place-window-clear"' <<<"$window_setup_calls" | sed -n -E '1s/.*"pid":([0-9]+).*/\1/p')"
window_setup_probe_pid="$(awk '$2 == "place-window-clear"' <<<"$window_setup_calls" | sed -n -E '2s/.*"pid":([0-9]+).*/\1/p')"
window_setup_sequence=""
while read -r _ window_setup_request window_setup_options; do
  window_setup_pid="$(sed -n -E 's/.*"pid":([0-9]+).*/\1/p' <<<"$window_setup_options")"
  window_setup_role=other
  [[ -n "$window_setup_pid" && "$window_setup_pid" == "$window_setup_decoy_pid" ]] && window_setup_role=decoy
  [[ -n "$window_setup_pid" && "$window_setup_pid" == "$window_setup_probe_pid" ]] && window_setup_role=probe
  window_setup_sequence+="$window_setup_request:$window_setup_role"$'\n'
done <<<"$window_setup_calls"
# window_focus_wait_place <role> prints where that window's first focused-window falls in the setup's requests:
# between (after its own last window-clear before it, and before the decoy's activation), before-clear, after-activate,
# or none (never asked).
window_focus_wait_place() {
  awk -v role="$1" '
    $0 == "window-clear:" role { clear_index = NR }
    $0 == "focused-window:" role && focus_index == 0 { focus_index = NR; clear_index_at_focus = clear_index }
    $0 == "activate-window:decoy" && activate_index == 0 { activate_index = NR }
    END {
      if (focus_index == 0) print "none"
      else if (clear_index_at_focus == 0) print "before-clear"
      else if (activate_index == 0 || focus_index > activate_index) print "after-activate"
      else print "between"
    }' <<<"$window_setup_sequence"
}
window_wait_summary="distinct=$([[ -n "$window_setup_decoy_pid" && "$window_setup_decoy_pid" != "$window_setup_probe_pid" ]] \
  && printf yes || printf no)"
window_wait_summary+=" decoy=$(window_focus_wait_place decoy) probe=$(window_focus_wait_place probe)"
check "nested: check cockpit waits until each window it opens has the focus (Mutter's map of it is over) before it activates the decoy, so a late map of the probe cannot take the focus back from the decoy: each window's focused-window comes after its own window-clear and before the decoy's activation" \
  "$window_wait_summary" "distinct=yes decoy=between probe=between"

# apps-rows reads what the replay sent from the replay itself, right after the composition step: GetState of the sampler's
# name on the run's bus, by the name, object path and interface lib/protocol.js gives the service (read from it here),
# and gives the names of the snapshot's two rankings to apps-rows; never through the extension, whose reading of them
# the step judges.
PROTOCOL_MODULE="$REPO_ROOT/gnome-shell/extensions/resource-pulse@zvibaratz.github.io/lib/protocol.js"
protocol_bus_name="$(sed -n -E "s/^export const RESOURCE_PULSE_BUS_NAME = '([^']+)';$/\1/p" "$PROTOCOL_MODULE")"
protocol_object_path="$(sed -n -E "s/^export const RESOURCE_PULSE_OBJECT_PATH = '([^']+)';$/\1/p" "$PROTOCOL_MODULE")"
protocol_interface_line_count="$(grep -c -x -F 'export const RESOURCE_PULSE_INTERFACE_NAME = RESOURCE_PULSE_BUS_NAME;' \
  "$PROTOCOL_MODULE")"
apps_rows_summary="protocol-read=$([[ -n "$protocol_bus_name" && -n "$protocol_object_path" ]] && printf yes \
  || printf no)/$protocol_interface_line_count"
apps_rows_summary+=" after-composition=[$(grep -A 2 -x -F 'resourcePulseCockpitCheck composition-geometry' "$CHECK_CALLS" | head -n 3 \
  | tr '\n' ' ')]"
apps_rows_summary+=" options=$(grep -F 'resourcePulseCockpitCheck apps-rows ' "$CHECK_CALL_OPTIONS" | head -n 1 \
  | cut -d ' ' -f 3-)"
check "nested: check cockpit's apps-rows reads the replay's snapshot from GetState of the sampler's name, path and interface (lib/protocol.js's) right after the composition step, and gives apps-rows the names of its two rankings" \
  "$apps_rows_summary" \
  "protocol-read=yes/1 after-composition=[resourcePulseCockpitCheck composition-geometry GetState $protocol_bus_name $protocol_object_path $protocol_bus_name resourcePulseCockpitCheck apps-rows ] options=$CHECK_REPLAY_APPS_OPTIONS"

# layer-readd, in the same pass: between the stale steps' last request and the dropdown's first, it asks layer-removed;
# puts the fixture back; and, with no dropdown opened, finds the layer at the first layer-placement (the stand-in's
# model of the subscription: held whatever is seen, so the layout given back is heard at the next request), then asks
# composition-geometry. The fixture layer-removed saw served no layout and the configError of a cockpit.json the service
# cannot read (its sources as start wrote them), and the one the second half saw was start's again; the step's ok line
# says no dropdown opened; and the dropdown's steps begin with the layer drawn and the dropdown closed. Its requests
# end where layer-rebuild's begin, at layer-note.
LAYER_READD_OK_LINE="ok layer-readd: taken away: no layer, the v2 card top right, the dropdown's sessions item shown"
LAYER_READD_OK_LINE+="; given back with nothing of the cockpit seen (no dropdown opened): one layer,"
LAYER_READD_OK_LINE+=" the v2 card drawn nowhere, every tile and plate at its rectangle of the kept composition"
layer_readd_requests="$(awk '$2 == "stale-card" { is_after_stale = 1; requests = ""; next }
  is_after_stale && ($2 == "layer-note" || $2 == "dropdown-order") { print requests; exit }
  is_after_stale { requests = requests $2 " " }' "$CHECK_CALLS")"
layer_readd_summary="requests=[$layer_readd_requests]"
layer_readd_summary+=" taken-away=$(jq -c '[.state.layout, .state.configError]' "$CHECK_CALLS.fixture.layer-removed" 2>&1)"
layer_readd_summary+=" sources=$(cmp -s <(jq -S '.state.sources' "$CHECK_CALLS.fixture.layer-removed" 2>&1) \
  <(jq -S '.state.sources' "$CHECK_RUN/state/cockpit-fixture.start.json" 2>&1) && printf as-start || printf changed)"
# The pass's second layer-placement is layer-readd's: the first is the layer step's, and the lock path asks a third.
LAYER_READD_PLACEMENT_CALL_NUMBER=2
layer_readd_summary+=" given-back=$(cmp -s "$CHECK_CALLS.fixture.layer-placement.$LAYER_READD_PLACEMENT_CALL_NUMBER" \
  "$CHECK_RUN/state/cockpit-fixture.start.json" && printf start || printf other)"
layer_readd_summary+=" ok-line=$(grep -c -x -F "$LAYER_READD_OK_LINE" <<<"$CHECK_STUB_OUTPUT")"
layer_readd_summary+=" at-dropdown-steps=[$(grep -m 1 '^dropdown-order ' "$CHECK_CALLS.extension-log" | cut -d ' ' -f 2-)]"
check "nested: check cockpit's layer-readd serves the run's fixture with no layout and the configError of a cockpit.json the service cannot read, asks layer-removed, puts the fixture back as start wrote it, then, with nothing of the cockpit seen and no dropdown opened, finds the layer and asks composition-geometry, leaving the layer drawn and the dropdown closed" \
  "$layer_readd_summary" \
  'requests=[layer-removed layer-placement composition-geometry ] taken-away=[null,"missing"] sources=as-start given-back=start ok-line=1 at-dropdown-steps=[layer=shown dropdown=closed]'

# composition-kept, in the same pass: between apps-rows and the hover steps' first request it arms its watch, renames
# the fixture's first session by urgency (the cockpit service tells that as a Changed of the sessions, an event of the
# extension's cockpit client that changes no input of a placement), reads the watch for its Samples and one such
# event, puts the fixture back and asks the layer's first row for its own name again. The arm saw the fixture as start
# wrote it; the read saw that session renamed and nothing else changed; the row-name saw the fixture put back.
FIXTURE_FIRST_SESSION_BY_URGENCY_NAME='consolidate-logging-config'
# first_session_name_seen <fixture copy> prints the first session by urgency of a fixture a request saw.
first_session_name_seen() {
  jq -r "$(nested_constant_text FIRST_SESSION_NAME_JQ)" "$1" 2>&1
}
kept_step_summary="requests=[$(awk '$2 == "apps-rows" { is_after_apps_rows = 1; next }
  is_after_apps_rows && $2 == "layer-interactive" { print requests; exit }
  is_after_apps_rows { requests = requests $2 " " }' "$CHECK_CALLS")]"
kept_step_summary+=" at-arm=$(cmp -s "$CHECK_CALLS.fixture.composition-kept-arm.1" \
  "$CHECK_RUN/state/cockpit-fixture.start.json" && printf start || printf other)"
kept_step_summary+=" at-read=$(first_session_name_seen "$CHECK_CALLS.fixture.composition-kept-read.1")"
kept_step_summary+="/$(cmp -s <(jq -S 'del(.state.sources.sessions.rows[].name)' \
  "$CHECK_CALLS.fixture.composition-kept-read.1" 2>&1) <(jq -S 'del(.state.sources.sessions.rows[].name)' \
  "$CHECK_RUN/state/cockpit-fixture.start.json" 2>&1) && printf only-a-name || printf more)"
kept_step_summary+=" read-options=$(grep -m 1 '^resourcePulseCockpitCheck composition-kept-read ' \
  "$CHECK_CALL_OPTIONS" | cut -d ' ' -f 3- | jq -c '.' 2>&1)"
kept_step_summary+=" at-row-name=$(cmp -s "$CHECK_CALLS.fixture.row-name.1" \
  "$CHECK_RUN/state/cockpit-fixture.start.json" && printf start || printf other)"
kept_step_summary+="/$(grep -m 1 '^resourcePulseCockpitCheck row-name ' "$CHECK_CALL_OPTIONS" | cut -d ' ' -f 3- |
  jq -c '.' 2>&1)"
kept_step_summary+=" at-hover=$(cmp -s "$CHECK_CALLS.fixture.layer-interactive" \
  "$CHECK_RUN/state/cockpit-fixture.start.json" && printf start || printf other)"
kept_step_summary+=" ok-line=$(grep -c '^ok composition-kept: ' <<<"$CHECK_STUB_OUTPUT")"
check "nested: check cockpit's composition-kept arms its watch on the fixture as start wrote it, renames the fixture's first session by urgency so that the cockpit service tells a Changed, reads the watch for its Samples and one event of the cockpit client with that session renamed and nothing else changed, puts the fixture back and asks the layer's first row for its own name again before the hover steps" \
  "$kept_step_summary" \
  "requests=[composition-kept-arm composition-kept-read row-name ] at-arm=start at-read=$FIXTURE_FIRST_SESSION_BY_URGENCY_NAME-kept/only-a-name read-options={\"samples\":$KEPT_WATCH_SAMPLES,\"events\":1} at-row-name=start/{\"surface\":\"layer\",\"name\":\"$FIXTURE_FIRST_SESSION_BY_URGENCY_NAME\"} at-hover=start ok-line=1"

# layer-rebuild, in the same pass: between layer-readd's last request and the dropdown's first it notes the layer;
# serves the run's fixture with its layout edited, the first group's caption a letter shorter and nothing else
# changed; asks composition-geometry for that layout's captions on the layer it noted; puts the fixture back; and asks
# composition-geometry again for start's captions on that same layer. The fifth and sixth composition-geometry calls
# of the pass are its two: the composition step's, plate-return's two and layer-readd's come before them, and
# layer-readd's asks of no noted layer.
LAYER_REBUILD_EDITED_CALL_NUMBER=5
LAYER_REBUILD_PUT_BACK_CALL_NUMBER=6
# geometry_call_asks <call number> prints what that composition-geometry call of the pass asked of the layer noted
# and of the captions: [isLayerNoted, expectedCaptions].
geometry_call_asks() {
  grep '^resourcePulseCockpitCheck composition-geometry ' "$CHECK_CALL_OPTIONS" | sed -n "${1}p" | cut -d ' ' -f 3- |
    jq -c '[.isLayerNoted, .expectedCaptions]' 2>&1
}
START_CAPTIONS_JSON="$(jq -c '[.state.layout.groups[].caption]' "$CHECK_RUN/state/cockpit-fixture.start.json")"
EDITED_CAPTIONS_JSON="$(jq -c '[.state.layout.groups[].caption] | .[0] |= .[:-1]' \
  "$CHECK_RUN/state/cockpit-fixture.start.json")"
layer_rebuild_summary="captions=$START_CAPTIONS_JSON/$EDITED_CAPTIONS_JSON"
layer_rebuild_summary+=" requests=[$(awk '$2 == "layer-note" { is_rebuilding = 1 }
  is_rebuilding && $2 == "dropdown-order" { print requests; exit }
  is_rebuilding { requests = requests $2 " " }' "$CHECK_CALLS")]"
layer_rebuild_summary+=" edited=$(jq -c '[.state.layout.groups[].caption]' \
  "$CHECK_CALLS.fixture.composition-geometry.$LAYER_REBUILD_EDITED_CALL_NUMBER" 2>&1)"
layer_rebuild_summary+="/$(cmp -s <(jq -S 'del(.state.layout.groups[0].caption)' \
  "$CHECK_CALLS.fixture.composition-geometry.$LAYER_REBUILD_EDITED_CALL_NUMBER" 2>&1) \
  <(jq -S 'del(.state.layout.groups[0].caption)' "$CHECK_RUN/state/cockpit-fixture.start.json" 2>&1) &&
  printf only-a-caption || printf more)"
layer_rebuild_summary+=" asks=$(geometry_call_asks "$((LAYER_REBUILD_EDITED_CALL_NUMBER - 1))")"
layer_rebuild_summary+="/$(geometry_call_asks "$LAYER_REBUILD_EDITED_CALL_NUMBER")"
layer_rebuild_summary+="/$(geometry_call_asks "$LAYER_REBUILD_PUT_BACK_CALL_NUMBER")"
layer_rebuild_summary+=" put-back=$(cmp -s \
  "$CHECK_CALLS.fixture.composition-geometry.$LAYER_REBUILD_PUT_BACK_CALL_NUMBER" \
  "$CHECK_RUN/state/cockpit-fixture.start.json" && printf start || printf other)"
LAYER_REBUILD_OK_LINE_START='ok layer-rebuild: a layout edited (its first caption a letter shorter) and put back'
LAYER_REBUILD_OK_LINE_START+=' rebuilt the layer it found, both times: the same layer,'
layer_rebuild_summary+=" ok-line=$(grep -c -F "$LAYER_REBUILD_OK_LINE_START" <<<"$CHECK_STUB_OUTPUT")"
check "nested: check cockpit's layer-rebuild notes the layer, serves the run's fixture with its first group's caption a letter shorter and nothing else changed, asks composition-geometry for the edited captions on the layer it noted, puts the fixture back as start wrote it and asks again for start's captions on that layer, where layer-readd's ask names no noted layer" \
  "$layer_rebuild_summary" \
  "captions=[\"MACHINE\",\"AGENTS\"]/[\"MACHIN\",\"AGENTS\"] requests=[layer-note composition-geometry composition-geometry ] edited=[\"MACHIN\",\"AGENTS\"]/only-a-caption asks=[null,[\"MACHINE\",\"AGENTS\"]]/[true,[\"MACHIN\",\"AGENTS\"]]/[true,[\"MACHINE\",\"AGENTS\"]] put-back=start ok-line=1"

# covered-follows, in the same pass: after the cover's cover-state and cover-holds-changes' row-name, and before the
# reveal's minimize-window, it asks top-bar-mark for one more than the fixture's count of sessions waiting (the
# stand-in answers ok at once), then cover-state covered. The fixture its top-bar-mark saw (the pass's first; the lock
# path asks its own later) holds one session more blocked, counted, as a row and in the waiting count, its card's
# first row by urgency still the one cover-holds-changes renamed; the reveal's row-name sees the fixture
# put back as the step found it (the rename kept, the block gone), and the step's kept copy is gone. Then a disc that
# follows on the third ask is ok, asked three times, and one that never follows is bad, asked until the waits run
# out.
# covered_follows_mark_asks: the pass's top-bar-mark asks before its lock path, which asks top-bar-mark of its own.
covered_follows_mark_asks() {
  awk '$1 == "resourcePulseCockpitCheck" && $2 == "lock-path" { exit }
    $1 == "resourcePulseCockpitCheck" && $2 == "top-bar-mark" { asks++ }
    END { print asks + 0 }' "$CHECK_CALLS"
}
COVERED_FOLLOWS_OK_LINE="ok covered-follows: covered, one session more blocked in the fixture lit the disc's count"
COVERED_FOLLOWS_OK_LINE+=" and led the dropdown's line, every tile and plate still frozen and no watch held"
covered_follows_requests="$(awk '$2 == "cover-state" && !is_covered { is_covered = 1; next }
  is_covered && $2 == "minimize-window" { print requests; exit }
  is_covered { requests = requests $2 " " }' "$CHECK_CALLS")"
covered_first_name="$(jq -r "$(nested_constant_text FIRST_SESSION_NAME_JQ)" \
  "$CHECK_RUN/state/cockpit-fixture.start.json")$(nested_constant_text COVERED_NAME_SUFFIX)"
covered_follows_summary="requests=[$covered_follows_requests]"
covered_follows_summary+=" asked=$(grep -c -x -F 'resourcePulseCockpitCheck top-bar-mark {"countText":"6"}' \
  "$CHECK_CALL_OPTIONS")"
covered_follows_summary+=" seen=$(jq -r '.state.sources.sessions | "waiting=\(.waitingCount)/blocked=\(.counts.blocked)/\(
    [.rows[] | select(.state == "blocked")] | length)/idle=\(.counts.idle)"' \
  "$CHECK_CALLS.fixture.top-bar-mark.1" 2>&1)"
covered_follows_summary+=" first=$(jq -r "$(nested_constant_text FIRST_SESSION_NAME_JQ)" \
  "$CHECK_CALLS.fixture.top-bar-mark.1" 2>&1 | sed "s/^$covered_first_name\$/renamed/")"
covered_follows_summary+=" ok-line=$(grep -c -x -F "$COVERED_FOLLOWS_OK_LINE" <<<"$CHECK_STUB_OUTPUT")"
covered_follows_summary+=" at-reveal=$(jq -r '.state.sources.sessions.waitingCount' "$CHECK_CALLS.fixture.row-name" \
  2>&1)/$(jq -r "$(nested_constant_text FIRST_SESSION_NAME_JQ)" "$CHECK_CALLS.fixture.row-name" 2>&1 |
  sed "s/^$covered_first_name\$/renamed/")"
covered_follows_summary+=" kept-left=$(find "$CHECK_RUN/state" -name 'cockpit-fixture.covered-follows.json*' | wc -l)"
COVERED_MARK_BAD_ANSWER='{"verdict":"bad","detail":"the disc shows 5, not 6"}'
late_mark_answers="$(answers_with late-mark resourcePulseCockpitCheck.top-bar-mark.1 "$COVERED_MARK_BAD_ANSWER" \
  resourcePulseCockpitCheck.top-bar-mark.2 "$COVERED_MARK_BAD_ANSWER")"
check_cockpit_stubbed "$late_mark_answers"
covered_follows_summary+=" late=$CHECK_STUB_EXIT/$(check_step_verdicts covered-follows)"
covered_follows_summary+="/$(covered_follows_mark_asks)"
never_mark_answers="$(answers_with never-mark resourcePulseCockpitCheck.top-bar-mark "$COVERED_MARK_BAD_ANSWER")"
check_cockpit_stubbed "$never_mark_answers"
covered_follows_summary+=" never=$CHECK_STUB_EXIT/$(check_step_verdicts covered-follows)"
covered_follows_summary+="/$(covered_follows_mark_asks)"
covered_follows_summary+="/$(grep -c -x -F 'bad covered-follows: the disc shows 5, not 6' <<<"$CHECK_STUB_OUTPUT")"
check "nested: check cockpit's covered-follows, with the cards covered, blocks one session more in the run's fixture (its first idle row not waiting, sorted last of the waiting) and asks top-bar-mark for one more than the fixture's count until it is ok, then cover-state covered; a disc that never follows is bad" \
  "$covered_follows_summary" \
  "requests=[row-name top-bar-mark cover-state ] asked=1 seen=waiting=6/blocked=5/5/idle=15 first=renamed ok-line=1 at-reveal=5/renamed kept-left=0 late=0/covered-follows:ok/3 never=1/covered-follows:bad/$(nested_constant STATE_SETTLE_ATTEMPTS)/1"

# covered-follows could not judge, every other answer ok: a run whose start fixture holds no count of sessions
# waiting (neither a waiting count nor a blocked count); one whose fixture holds no idle session to block (each idle row made working, in the start copy and the
# served fixture alike); one whose block cannot be written (a stand-in jq refuses that program alone, so the probe
# window and the steps before still run); and one whose fixture cannot be kept. Each asks top-bar-mark nothing, names
# why, and leaves no kept copy.
NO_WAITING_COUNT_JQ='del(.state.sources.sessions.counts.blocked, .state.sources.sessions.waitingCount)'
NO_IDLE_SESSION_JQ='(.state.sources.sessions.rows |= map(if .state == "idle" then .state = "working" else . end))
  | .state.sources.sessions.counts.working += .state.sources.sessions.counts.idle
  | .state.sources.sessions.counts.idle = 0'
# covered_follows_unjudged_case <jq program or ''> prints covered-follows' verdict, top-bar-mark's asks, its line's
# reason and the kept copies left, for a run whose start copy and served fixture the program edited first (none for
# ''), with CHECK_STUB_OVERRIDES as the caller set it.
covered_follows_unjudged_case() {
  local fixture_path
  make_check_run yes gc-log=1 replay=1
  if [[ -n "$1" ]]; then
    for fixture_path in "$CHECK_RUN/state/cockpit-fixture.start.json" "$CHECK_RUN_FIXTURE"; do
      if ! jq "$1" "$fixture_path" >"$fixture_path.edited" || ! mv -f -- "$fixture_path.edited" "$fixture_path"; then
        fatal "cannot edit $fixture_path"
      fi
    done
  fi
  check_cockpit_stubbed "$CHECK_ANSWERS" again
  printf '%s/%s/%s/%s' "$(check_step_verdicts covered-follows)" \
    "$(covered_follows_mark_asks)" \
    "$(grep '^could not judge covered-follows: ' <<<"$CHECK_STUB_OUTPUT" | sed 's/^could not judge covered-follows: //')" \
    "$(find "$CHECK_RUN/state" -name 'cockpit-fixture.covered-follows.json*' | wc -l)"
}
covered_follows_unjudged_summary="no-count=$(covered_follows_unjudged_case "$NO_WAITING_COUNT_JQ")"
covered_follows_unjudged_summary+=" no-idle=$(covered_follows_unjudged_case "$NO_IDLE_SESSION_JQ")"
# shellcheck disable=SC2016  # Expanded by the child bash.
BLOCK_FAILS_OVERRIDE='jq() { [[ "$*" == *".idleSeconds = 0"* ]] && return 1; command jq "$@"; }'
covered_follows_unjudged_summary+=" rewrite-fails=$(CHECK_STUB_OVERRIDES="$BLOCK_FAILS_OVERRIDE" \
  covered_follows_unjudged_case '')"
# shellcheck disable=SC2016  # Expanded by the child bash.
KEEP_FAILS_OVERRIDE='cp() { [[ "${*: -1}" == */cockpit-fixture.covered-follows.json ]] && return 1; command cp "$@"; }'
covered_follows_unjudged_summary+=" keep-fails=$(CHECK_STUB_OVERRIDES="$KEEP_FAILS_OVERRIDE" \
  covered_follows_unjudged_case '')"
check "nested: check cockpit's covered-follows could not judge a fixture with no count of sessions waiting, one with no idle session to block, one it cannot rewrite or one it cannot keep, asking top-bar-mark nothing and naming why" \
  "$covered_follows_unjudged_summary" \
  "no-count=covered-follows:unjudged/0/the run's fixture holds no count of sessions waiting/0 no-idle=covered-follows:unjudged/0/the run's fixture holds no idle session to block/0 rewrite-fails=covered-follows:unjudged/0/could not rewrite the run's fixture/0 keep-fails=covered-follows:unjudged/0/could not keep the run's fixture as the step found it/0"

# The lock path, once its lock-path answer is ok and the layer and the composition are judged again, asks
# top-bar-mark for the run's start fixture's count of sessions
# waiting lit at once, as the mark is first drawn after an enable, again while bad, then waiting-lights at-once, the
# same way, before the dropdown opens. A disc that is never lit at once (each of the lock path's asks bad) is bad, and
# so is a "Waiting on you" never lit at once; a start fixture with no count of sessions waiting asks neither and leaves
# the step not judged, naming why.
# lock_path_mark_requests: the pass's requests between its lock-path and its dropdown-open, in order.
lock_path_mark_requests() {
  awk '$1 == "resourcePulseCockpitCheck" && $2 == "lock-path" { is_after = 1; next }
    is_after && $2 == "dropdown-open" { exit }
    is_after { requests = requests $2 " " }
    END { print requests }' "$CHECK_CALLS"
}
LOCK_PATH_MARK_OPTIONS='resourcePulseCockpitCheck top-bar-mark {"countText":"5","isLitAtOnce":true}'
LOCK_PATH_FADED_DETAIL='the disc was faded in, not lit at once, as the mark was first drawn after an enable'
LOCK_PATH_AT_ONCE_OPTIONS='resourcePulseCockpitCheck waiting-lights {"expect": "at-once"}'
LOCK_PATH_WAITING_FADED_DETAIL="the wait edge of alpha-sync's row was faded in, not lit at once, as it was first drawn\
 after an enable"
check_cockpit_stubbed "$CHECK_ANSWERS"
lock_path_mark_summary="requests=[$(lock_path_mark_requests)]"
lock_path_mark_summary+=" asked=$(grep -c -x -F "$LOCK_PATH_MARK_OPTIONS" "$CHECK_CALL_OPTIONS")"
lock_path_mark_summary+="/$(grep -c -x -F "$LOCK_PATH_AT_ONCE_OPTIONS" "$CHECK_CALL_OPTIONS")"
lock_path_mark_summary+=" healthy=$(check_step_verdicts lock-path)"
faded_mark_answers="$(answers_with faded-mark resourcePulseCockpitCheck.top-bar-mark.1 "$CHECK_OK_ANSWER" \
  resourcePulseCockpitCheck.top-bar-mark "{\"verdict\":\"bad\",\"detail\":\"$LOCK_PATH_FADED_DETAIL\"}")"
check_cockpit_stubbed "$faded_mark_answers"
lock_path_mark_summary+=" faded=$CHECK_STUB_EXIT/$(check_step_verdicts covered-follows lock-path)"
lock_path_mark_summary+="/$(( $(check_stub_call_count '^resourcePulseCockpitCheck top-bar-mark$') - 1 ))"
lock_path_mark_summary+="/$(grep -c -F "bad lock-path: $LOCK_PATH_FADED_DETAIL" <<<"$CHECK_STUB_OUTPUT")"
# Every waiting-lights ask bad: waiting-fades-in's first too, so that step is not judged and asks faded nothing.
waiting_faded_answers="$(answers_with waiting-faded resourcePulseCockpitCheck.waiting-lights \
  "{\"verdict\":\"bad\",\"detail\":\"$LOCK_PATH_WAITING_FADED_DETAIL\"}")"
check_cockpit_stubbed "$waiting_faded_answers"
lock_path_mark_summary+=" waiting-faded=$CHECK_STUB_EXIT/$(check_step_verdicts lock-path)"
lock_path_mark_summary+="/$(grep -c -x -F "$LOCK_PATH_AT_ONCE_OPTIONS" "$CHECK_CALL_OPTIONS")"
lock_path_mark_summary+="/$(grep -c -F "bad lock-path: $LOCK_PATH_WAITING_FADED_DETAIL" <<<"$CHECK_STUB_OUTPUT")"
make_check_run yes gc-log=1 replay=1
for lock_path_fixture in "$CHECK_RUN/state/cockpit-fixture.start.json" "$CHECK_RUN_FIXTURE"; do
  if ! jq "$NO_WAITING_COUNT_JQ" "$lock_path_fixture" >"$lock_path_fixture.edited" ||
    ! mv -f -- "$lock_path_fixture.edited" "$lock_path_fixture"; then
    fatal "cannot edit $lock_path_fixture"
  fi
done
check_cockpit_stubbed "$CHECK_ANSWERS" again
lock_path_mark_summary+=" no-count=$(check_step_verdicts lock-path)/[$(lock_path_mark_requests)]"
lock_path_mark_summary+="/$(grep -c -F "$(nested_constant_text CHECK_NO_WAITING_COUNT_FOR_THE_MARK_NOTE)" \
  <<<"$CHECK_STUB_OUTPUT")"
check "nested: check cockpit's lock path asks top-bar-mark, after its lock-path answer and the layer and the composition judged again, for the run's fixture's count lit at once (as the mark is first drawn after an enable), again while bad, then waiting-lights at-once the same way; a disc or a \"Waiting on you\" never lit at once is bad, and a fixture with no count of sessions waiting leaves the step not judged, asking neither" \
  "$lock_path_mark_summary" \
  "requests=[layer-placement composition-geometry top-bar-mark waiting-lights ] asked=1/1 healthy=lock-path:ok faded=1/covered-follows:ok lock-path:bad/$(nested_constant STATE_SETTLE_ATTEMPTS)/1 waiting-faded=1/lock-path:bad/$(nested_constant STATE_SETTLE_ATTEMPTS)/1 no-count=lock-path:unjudged/[layer-placement composition-geometry ]/1"

# waiting-fades-in, after the dropdown's steps and before the lock path, minimizes the check's windows and asks
# cover-state visible; then rewrites the run's fixture with no session waiting and asks waiting-lights dark, puts the
# fixture back and asks waiting-lights faded, each again while not ok. A faded answer never ok is bad, naming it; a
# dark answer never ok, a fixture it cannot rewrite, or a cockpit not seen leave the step not judged, asking faded
# nothing; the fixture is back as start wrote it on every path.
WAITING_FADES_DARK_OPTIONS='resourcePulseCockpitCheck waiting-lights {"expect": "dark"}'
WAITING_FADES_FADED_OPTIONS='resourcePulseCockpitCheck waiting-lights {"expect": "faded"}'
WAITING_FADES_BAD_DETAIL="the mark's disc was lit at once, not faded in, as it started needing you with the cockpit seen"
WAITING_FADES_PENDING_ANSWER='{"verdict":"pending","detail":"still 1 plate cells filled and 5 waiting rows shown"}'
# shellcheck disable=SC2016  # Expanded by the child bash.
WAITING_FADES_REWRITE_FAILS_OVERRIDE='jq() { [[ "$*" == *"then .state = \"idle\""* ]] && return 1; command jq "$@"; }'
# waiting_fades_requests: the pass's requests from its last minimize-all before its lock-path, in order.
waiting_fades_requests() {
  awk '$1 == "resourcePulseCockpitCheck" && $2 == "lock-path" { print requests; exit }
    $1 == "resourcePulseCockpitCheck" && $2 == "minimize-all" { requests = "" }
    $1 == "resourcePulseCockpitCheck" { requests = requests $2 " " }' "$CHECK_CALLS"
}
# waiting_fades_verdict prints the last pass's waiting-fades-in verdict, its dark and faded asks, and whether the run's
# fixture is back as start wrote it.
waiting_fades_verdict() {
  printf '%s/%s/%s/%s' "$(check_step_verdicts waiting-fades-in)" \
    "$(grep -c -x -F "$WAITING_FADES_DARK_OPTIONS" "$CHECK_CALL_OPTIONS")" \
    "$(grep -c -x -F "$WAITING_FADES_FADED_OPTIONS" "$CHECK_CALL_OPTIONS")" \
    "$(cmp -s "$CHECK_RUN/state/cockpit-fixture.json" "$CHECK_RUN/state/cockpit-fixture.start.json" && printf 1 || printf 0)"
}
check_cockpit_stubbed "$CHECK_ANSWERS"
waiting_fades_summary="requests=[$(waiting_fades_requests)]"
waiting_fades_summary+=" expects=[$(sed -n 's/^resourcePulseCockpitCheck waiting-lights {"expect": "\([a-z-]*\)"}$/\1/p' \
  "$CHECK_CALL_OPTIONS" | tr '\n' ' ')]"
# Each waiting-lights ask's fixture: its count of sessions waiting, and its rows waiting.
waiting_fades_summary+=" waiting-seen=$(for call_number in 1 2 3; do
  jq -r '"\(.state.sources.sessions.waitingCount),\([.state.sources.sessions.rows[] | select(.isWaitingOnYou)]
    | length)"' "$CHECK_CALLS.fixture.waiting-lights.$call_number" 2>&1
done | paste -s -d /)"
waiting_fades_summary+=" healthy=$(waiting_fades_verdict)"
# The step's cover-state is the first after the pass's last minimize-all before its lock-path.
waiting_fades_cover_call_number="$(awk '$2 == "cover-state" { count++ } $2 == "minimize-all" { at_minimize = count }
  $2 == "lock-path" { print at_minimize + 1; exit }' "$CHECK_CALLS")"
faded_bad_answers="$(answers_with waiting-fades-bad resourcePulseCockpitCheck.waiting-lights.1 "$CHECK_OK_ANSWER" \
  resourcePulseCockpitCheck.waiting-lights "{\"verdict\":\"bad\",\"detail\":\"$WAITING_FADES_BAD_DETAIL\"}")"
check_cockpit_stubbed "$faded_bad_answers"
waiting_fades_summary+=" faded-bad=$(waiting_fades_verdict)"
waiting_fades_summary+="/$(grep -c -F "bad waiting-fades-in: $WAITING_FADES_BAD_DETAIL" <<<"$CHECK_STUB_OUTPUT")"
dark_never_answers="$(answers_with waiting-fades-dark-never resourcePulseCockpitCheck.waiting-lights \
  "$WAITING_FADES_PENDING_ANSWER")"
check_cockpit_stubbed "$dark_never_answers"
waiting_fades_summary+=" dark-never=$(waiting_fades_verdict)"
CHECK_STUB_OVERRIDES="$WAITING_FADES_REWRITE_FAILS_OVERRIDE" check_cockpit_stubbed "$CHECK_ANSWERS"
waiting_fades_summary+=" rewrite-fails=$(waiting_fades_verdict)/[$(waiting_fades_requests)]"
waiting_fades_summary+="/$(grep -c -F "could not judge waiting-fades-in: could not rewrite the run's fixture" \
  <<<"$CHECK_STUB_OUTPUT")"
not_seen_answer_arguments=()
for (( attempt = 0; attempt < $(nested_constant STATE_SETTLE_ATTEMPTS); attempt++ )); do
  not_seen_answer_arguments+=("resourcePulseCockpitCheck.cover-state.$(( waiting_fades_cover_call_number + attempt ))"
    "$WAITING_FADES_PENDING_ANSWER")
done
check_cockpit_stubbed "$(answers_with waiting-fades-not-seen "${not_seen_answer_arguments[@]}")"
waiting_fades_summary+=" not-seen=$(waiting_fades_verdict)"
check "nested: check cockpit's waiting-fades-in, before the lock path, minimizes the check's windows and asks cover-state visible, then with no session waiting in the run's fixture asks waiting-lights dark, and with the fixture put back faded, each again while not ok; a faded never ok is bad, naming it; a dark never ok, a fixture it cannot rewrite or a cockpit not seen leave it not judged, asking faded nothing, the fixture back on every path" \
  "$waiting_fades_summary" \
  "requests=[minimize-all cover-state waiting-lights waiting-lights ] expects=[dark faded at-once ] waiting-seen=0,0/5,5/5,5 healthy=waiting-fades-in:ok/1/1/1 faded-bad=waiting-fades-in:bad/1/$(nested_constant STATE_SETTLE_ATTEMPTS)/1/1 dark-never=waiting-fades-in:unjudged/$(nested_constant STATE_SETTLE_ATTEMPTS)/0/1 rewrite-fails=waiting-fades-in:unjudged/0/0/1/[minimize-all cover-state ]/1 not-seen=waiting-fades-in:unjudged/0/0/1"

# covered-follows whose put-back fails (a stand-in jq refuses the put-back's program alone, after the block and the
# step's asks): the step says so in its own words, could not judge, and its kept copy stays in the run; the reveal,
# told it runs on a fixture with a session more blocked, could not judge either, and its row-name saw that fixture.
# shellcheck disable=SC2016  # Expanded by the child bash.
PUT_BACK_FAILS_OVERRIDE='jq() { [[ "$*" == *"--slurpfile kept"* ]] && return 1; command jq "$@"; }'
# covered_follows_put_back_fails_case prints covered-follows' verdict, top-bar-mark's asks, its line's reason and the
# kept copies left; then the reveal's verdict and reason, and the waiting count the reveal's row-name saw.
covered_follows_put_back_fails_case() {
  make_check_run yes gc-log=1 replay=1
  CHECK_STUB_OVERRIDES="$PUT_BACK_FAILS_OVERRIDE" check_cockpit_stubbed "$CHECK_ANSWERS" again
  printf 'covered-follows=%s/%s/%s/%s' "$(check_step_verdicts covered-follows)" \
    "$(covered_follows_mark_asks)" \
    "$(grep '^could not judge covered-follows: ' <<<"$CHECK_STUB_OUTPUT" | sed 's/^could not judge covered-follows: //')" \
    "$(find "$CHECK_RUN/state" -name 'cockpit-fixture.covered-follows.json*' | wc -l)"
  printf ' reveal=%s/%s' "$(check_step_verdicts reveal)" \
    "$(grep '^could not judge reveal: ' <<<"$CHECK_STUB_OUTPUT" | sed 's/^could not judge reveal: //')"
  printf ' at-reveal=%s' "$(jq -r '.state.sources.sessions.waitingCount' "$CHECK_CALLS.fixture.row-name" 2>&1)"
}
check "nested: check cockpit's covered-follows that cannot put the run's fixture back says so in its own words, could not judge, and leaves its kept copy in the run; the reveal, told it runs on a fixture with a session more blocked, could not judge either" \
  "$(covered_follows_put_back_fails_case)" \
  "covered-follows=covered-follows:unjudged/1/could not put the run's fixture back as the step found it, so the copy it kept stays in the run (state/cockpit-fixture.covered-follows.json)/1 reveal=reveal:unjudged/covered-follows could not put the run's fixture back as it found it, so this step ran on one with a session more blocked at-reveal=6"

BAD_COMPOSITION_DETAIL='the apps tile is at 984x328+485+995, not at 984x328+480+995'
UNJUDGED_STALE_DETAIL="cannot read the tile's no-data line (_noDataLabel)"
# The first pass asks composition-geometry again while it is bad, so one bad in that pass is bad at every one of its
# asks.
CHECK_STATE_SETTLE_ATTEMPTS="$(nested_constant STATE_SETTLE_ATTEMPTS)" || exit 2
first_pass_bad_composition_pairs=()
for (( attempt = 1; attempt <= CHECK_STATE_SETTLE_ATTEMPTS; attempt++ )); do
  first_pass_bad_composition_pairs+=("resourcePulseCockpitCheck.composition-geometry.$attempt"
    "{\"verdict\":\"bad\",\"detail\":\"$BAD_COMPOSITION_DETAIL\"}")
done
bad_composition_answers="$(answers_with bad-composition "${first_pass_bad_composition_pairs[@]}")"
unjudged_stale_answers="$(answers_with unjudged-stale resourcePulseCockpitCheck.stale-card \
  "{\"verdict\":\"could-not-judge\",\"detail\":\"$UNJUDGED_STALE_DETAIL\"}")"
both_answers="$(answers_with both "${first_pass_bad_composition_pairs[@]}" resourcePulseCockpitCheck.stale-card \
  "{\"verdict\":\"could-not-judge\",\"detail\":\"$UNJUDGED_STALE_DETAIL\"}")"
check_cockpit_stubbed "$bad_composition_answers"
faulted_check_summary="bad-composition=$CHECK_STUB_EXIT/$(grep -c -x -F "bad composition: $BAD_COMPOSITION_DETAIL" <<<"$CHECK_STUB_OUTPUT")"
faulted_check_summary+="/$(grep -c -x -F 'check cockpit: 53 ok, 1 bad, 0 could not judge' <<<"$CHECK_STUB_OUTPUT")"
check_cockpit_stubbed "$unjudged_stale_answers"
faulted_check_summary+=" unjudged-stale=$CHECK_STUB_EXIT/$(grep -c -x -F "could not judge stale: $UNJUDGED_STALE_DETAIL" \
  <<<"$CHECK_STUB_OUTPUT")/$(grep -c -x -F 'check cockpit: 52 ok, 0 bad, 2 could not judge' <<<"$CHECK_STUB_OUTPUT")"
check_cockpit_stubbed "$both_answers"
faulted_check_summary+=" both=$CHECK_STUB_EXIT/$(grep -c -x -F 'check cockpit: 51 ok, 1 bad, 2 could not judge' \
  <<<"$CHECK_STUB_OUTPUT")"
silent_log_answers="$(answers_with silent-log)"
rm -f "$silent_log_answers"/click-*.log
check_cockpit_stubbed "$silent_log_answers"
faulted_check_summary+=" silent-log=$CHECK_STUB_EXIT/$(grep -c -E '^bad click-(no-window|not-focused): ' <<<"$CHECK_STUB_OUTPUT")"
faulted_check_summary+="/$(grep -c '^could not judge log: ' <<<"$CHECK_STUB_OUTPUT")"
# One step with a bad part and a part that could not be judged (the count armed unjudged, read bad): the step is bad.
mixed_step_answers="$(answers_with mixed-step resourcePulseCockpitCheck.focus-calls-arm \
  '{"verdict":"could-not-judge","detail":"the cockpit client has no focusSession"}' \
  resourcePulseCockpitCheck.focus-calls-read '{"verdict":"bad","detail":"2 FocusSession calls, not 1"}')"
check_cockpit_stubbed "$mixed_step_answers"
faulted_check_summary+=" mixed-step=$CHECK_STUB_EXIT/$(grep -c -x -F 'bad click-twice: 2 FocusSession calls, not 1' \
  <<<"$CHECK_STUB_OUTPUT")"
mutter_log_answers="$(answers_with mutter-log click-1.log \
  'Window manager warning: Buggy client sent a _NET_ACTIVE_WINDOW message with a timestamp of 0 for 0x1')"
check_cockpit_stubbed "$mutter_log_answers"
faulted_check_summary+=" mutter-warning=$CHECK_STUB_EXIT/$(grep -c -E '^bad (click-log|log): ' <<<"$CHECK_STUB_OUTPUT")"
# perf's lines cannot be written (a directory stands where they go): its step could not be judged, never a breach.
make_check_run yes gc-log=1 replay=1
mkdir -p "$CHECK_RUN/log/check-cockpit-perf.log" || fatal "cannot lay out $CHECK_RUN's perf log"
check_cockpit_stubbed "$CHECK_ANSWERS" again
faulted_check_summary+=" perf-unwritable=$CHECK_STUB_EXIT/$(check_step_verdicts count-budgets)"
check "nested: check cockpit runs every step whatever one answers: a bad step is exit 1 naming it, one that could not be judged exit 2, both exit 1, a step with a bad part bad whatever else in it could not be judged; a log without the provoked focus lines fails the clicks and cannot judge the log, a Mutter warning after a click is bad, and perf's lines that cannot be written are no breach" \
  "$faulted_check_summary" \
  "bad-composition=1/1/1 unjudged-stale=2/1/1 both=1/1 silent-log=1/2/1 mixed-step=1/1 mutter-warning=1/2 perf-unwritable=2/count-budgets:unjudged"
# check cockpit opens the dropdown asking for the fixture's sessions as the
# dropdown's Sessions tile groups them: each group in lib/sessionOrder.js's
# order with its names by urgency (five waiting on you, the longest wait first;
# eleven working, the most memory first; five done, fifteen idle and six of no
# known state), so that the request that opens the menu judges the tile's
# headings, rows and "+N more" lines at once (only its size, which needs an
# allocation, is polled after it); and it arms the dropdown's draw watch only
# once that open is ok: a closed menu's tile draws nothing, which would read as
# the pacing's fault. The cover steps ask the card's first row by urgency for
# its name, and rename that session. Each request's options are read from what
# the stand-in recorded. Every dropdown-open of a pass is the dropdown's steps'
# own.
FIXTURE_GROUPS_SUMMARY='blocked:5:consolidate-logging-config,api-v2 working:11:fix-flaky-tests,'
FIXTURE_GROUPS_SUMMARY+='write-integration-tests-for-api done:5:delta-ui,benchmark-cold-start-latency '
FIXTURE_GROUPS_SUMMARY+='idle:15:triage-nightly-ci-failures,beta-docs '
FIXTURE_GROUPS_SUMMARY+='unknown:6:investigate-memory-leak-sampler,update-dependency-lockfiles-q4'
# Each recorded open that carries groups, as each group's state, its count of names and its first two names; two
# such opens would be joined by " / ".
GROUPS_SUMMARY_JQ='map(select(has("groups")) | .groups
  | map("\(.state):\(.names | length):\(.names[0:2] | join(","))") | join(" ")) | join(" / ")'
DROPDOWN_OPEN_CALL_PREFIX='resourcePulseCockpitCheck dropdown-open '
check_cockpit_stubbed "$CHECK_ANSWERS"
# Every recorded open's options.
dropdown_open_groups_summary="$(grep -F "$DROPDOWN_OPEN_CALL_PREFIX{" "$CHECK_CALL_OPTIONS" \
  | cut -c "$(( ${#DROPDOWN_OPEN_CALL_PREFIX} + 1 ))-" | jq -s -r "$GROUPS_SUMMARY_JQ")"
dropdown_sequencing_summary="groups=[$dropdown_open_groups_summary]"
dropdown_sequencing_summary+=" first-row-asked=$(grep -c -x -F \
  "resourcePulseCockpitCheck row-name {\"surface\":\"layer\",\"name\":\"$FIXTURE_FIRST_SESSION_BY_URGENCY_NAME\"}" \
  "$CHECK_CALL_OPTIONS")"
CLOSED_DROPDOWN_DETAIL='the dropdown did not open'
closed_dropdown_answers="$(answers_with closed-dropdown resourcePulseCockpitCheck.dropdown-open \
  "{\"verdict\":\"could-not-judge\",\"detail\":\"$CLOSED_DROPDOWN_DETAIL\"}")"
check_cockpit_stubbed "$closed_dropdown_answers"
dropdown_sequencing_summary+=" closed-arms=$(check_stub_call_count '^resourcePulseCockpitCheck draw-watch-arm$')"
dropdown_sequencing_summary+=" closed-change=$(grep -c -x -F "could not judge dropdown-change: $CLOSED_DROPDOWN_DETAIL" \
  <<<"$CHECK_STUB_OUTPUT")"
check "nested: check cockpit opens the dropdown with the fixture's sessions as the Sessions tile groups them (each group in lib/sessionOrder.js's order, its count and its names by urgency; of the recorded opens exactly one carries them), so the open itself judges the tile's headings, rows and \"+N more\" lines at once, asks the card's first row by urgency in the cover steps and once before them, as composition-kept waits for the name it changed to be back, and arms the dropdown's draw watch only once the open is ok (the visible step's watch is the one other arm)" \
  "$dropdown_sequencing_summary" \
  "groups=[$FIXTURE_GROUPS_SUMMARY] first-row-asked=2 closed-arms=1 closed-change=1"

# The harness's jq twin of lib/sessionOrder.js: its group list is the module's
# SESSION_GROUP_ORDER, its waiting group's key read from WAITING_GROUP_KEY, and
# over the synthetic rows the gjs table holds the module to (every group, 0,
# values not known, ties of value and of name, a state no group lists) it gives
# the module's ids.
LIB_WAITING_GROUP_KEY="$(sed -n -E "s/^export const WAITING_GROUP_KEY = '([a-z]+)';$/\1/p" \
  "$EXT_DIR/lib/sessionOrder.js")"
[[ -n "$LIB_WAITING_GROUP_KEY" ]] || fatal "cannot read WAITING_GROUP_KEY from lib/sessionOrder.js"
LIB_SESSION_GROUP_ORDER_JSON="$(sed -n -E "s/^export const SESSION_GROUP_ORDER = Object.freeze\((\[.*\])\);$/\1/p" \
  "$EXT_DIR/lib/sessionOrder.js" | sed "s/\bWAITING_GROUP_KEY\b/'$LIB_WAITING_GROUP_KEY'/" | tr "'" '"' | jq -c '.')"
[[ -n "$LIB_SESSION_GROUP_ORDER_JSON" ]] || fatal "cannot read SESSION_GROUP_ORDER from lib/sessionOrder.js"
check "nested: the harness's group order for the sessions by urgency is lib/sessionOrder.js SESSION_GROUP_ORDER" \
  "$(jq -c '.' <<<"$(nested_constant_text SESSION_GROUP_ORDER_JSON)")" "$LIB_SESSION_GROUP_ORDER_JSON"
SESSION_ORDER_FIXTURE="$REPO_ROOT/gnome-shell/tests/fixtures/cockpit/sessions-by-urgency.json"
[[ -r "$SESSION_ORDER_FIXTURE" ]] || fatal "no shared session order fixture at $SESSION_ORDER_FIXTURE"
SESSIONS_BY_URGENCY_JQ_DEFS="$(nested_constant_text SESSIONS_BY_URGENCY_JQ_DEFS)"
jq_twin_ids="$(jq -c "{state: {sources: {sessions: {rows: .rows}}}} | $SESSIONS_BY_URGENCY_JQ_DEFS
  [sessions_by_urgency[].id]" "$SESSION_ORDER_FIXTURE" 2>&1)"
check "nested: the harness's jq order gives the shared synthetic rows the ids lib/sessionOrder.js gives them (the gjs table's row)" \
  "$jq_twin_ids" "$(jq -c '.idsByUrgency' "$SESSION_ORDER_FIXTURE")"

# The rename step renames exactly one row, the card's first by urgency, found
# by its place in the list: so a session with no id, or many, cannot spread the
# new name; and a fixture with no sessions is written back as it was, never
# empty.
SESSION_RENAME_JQ="$(nested_constant_text SESSION_RENAME_JQ)"
# rename_changes <fixture JSON>: the ids (or places, for a row with no id) of the rows the rename changed, and their
# new names; for no sessions, whether the fixture came back unchanged.
rename_changes() {
  local fixture_json="$1" renamed_json
  renamed_json="$(jq -c --arg name RENAMED "$SESSION_RENAME_JQ" <<<"$fixture_json" 2>&1)"
  jq -c -n --argjson before "$fixture_json" --argjson after "${renamed_json:-null}" '
    if ($before.state.sources.sessions.rows | length) == 0 then {unchanged: ($before == $after)}
    else [$before.state.sources.sessions.rows, $after.state.sources.sessions.rows] | transpose | to_entries
      | map(select(.value[0] != .value[1]) | "\(.value[0].id // .key)=\(.value[1].name)") end'
}
committed_fixture_json="$(jq -c '.' "$COCKPIT_NESTED_FIXTURE")"
rename_summary="committed=$(rename_changes "$committed_fixture_json")"
fixture_without_ids_json="$(jq -c 'del(.state.sources.sessions.rows[].id)' <<<"$committed_fixture_json")"
fixture_without_sessions_json="$(jq -c '.state.sources.sessions.rows = []' <<<"$committed_fixture_json")"
rename_summary+=" no-ids=$(rename_changes "$fixture_without_ids_json")"
rename_summary+=" no-sessions=$(rename_changes "$fixture_without_sessions_json")"
first_by_urgency_place="$(jq "$SESSIONS_BY_URGENCY_JQ_DEFS first(session_entries_by_urgency[]).key" \
  "$COCKPIT_NESTED_FIXTURE")"
check "nested: check cockpit's rename changes exactly one session row, the card's first by urgency, with or without ids, and leaves a fixture with no sessions as it was" \
  "$rename_summary" \
  "committed=[\"w5:p5=RENAMED\"] no-ids=[\"$first_by_urgency_place=RENAMED\"] no-sessions={\"unchanged\":true}"
# minimize-all is the harness's own setup at every place check cockpit asks
# it (before click-show-desktop, click-no-window, click-twice,
# plate-waiting-click and heaviest-click, the cover, the dropdown's two clicks,
# waiting-fades-in): a window that did not minimize makes that step could not
# judge, never ok. The stand-in answers the sixth call (the cover step's) so; every call goes
# through the same function, minimize_check_windows.
UNMINIMIZED_DETAIL='1 windows did not minimize'
unminimized_answers="$(answers_with unminimized resourcePulseCockpitCheck.minimize-all.6 \
  "{\"verdict\":\"could-not-judge\",\"detail\":\"$UNMINIMIZED_DETAIL\"}")"
check_cockpit_stubbed "$unminimized_answers"
unminimized_summary="exit=$CHECK_STUB_EXIT $(check_step_verdicts cover)"
unminimized_summary+=" named=$(grep -c -x -F "could not judge cover: $UNMINIMIZED_DETAIL" <<<"$CHECK_STUB_OUTPUT")"
unminimized_summary+=" summary=$(grep -c -x -F 'check cockpit: 53 ok, 0 bad, 1 could not judge' <<<"$CHECK_STUB_OUTPUT")"
unminimized_summary+=" asked=$(check_stub_call_count '^resourcePulseCockpitCheck minimize-all$')"
check "nested: check cockpit takes a minimize-all that could not be judged (a window that did not minimize) for its step's own setup: that step could not be judged, never ok" \
  "$unminimized_summary" "exit=2 cover:unjudged named=1 summary=1 asked=9"
# check cockpit run again in the same run (the one run may need a second pass
# after a fix to the harness's own files): each pass is numbered, judges the
# shell log only from where it began (the run's first pass from the run's
# start), keeps its own screenshot, and cannot judge the two clicks whose one
# line the extension's log limiter still holds from an earlier pass of the run,
# by the nested shell's clock, naming how long is left. Three passes on one
# run: the first with an extension error already in the log; the second at
# once (the stand-in's clock never moves); the third once the limiter's
# interval has passed (the earlier passes' times written back older), with a
# Mutter warning of its own after its first click. Three rows read them.
CHECK_EXTENSION_ERROR_LINE='(gnome-shell:7): Gjs-CRITICAL **: 09:59:00.000: resource-pulse: could not draw the cockpit layer'
CHECK_LIMITER_INTERVAL_USEC="$(nested_constant EXTENSION_LOG_REPEAT_INTERVAL_USEC)" || exit 2
CHECK_NO_ACTIVATION_WAIT_SECONDS="$(nested_constant NO_ACTIVATION_WAIT_SECONDS)" || exit 2
# A pass records, before its click, the end of the step's wait: with the stand-in's clock still, the interval and
# that wait are left.
CHECK_LIMITER_WAIT_NEEDLE="an earlier pass of this run had it logged: it can be judged again in"
CHECK_LIMITER_WAIT_NEEDLE+=" $((CHECK_LIMITER_INTERVAL_USEC / 1000000 + CHECK_NO_ACTIVATION_WAIT_SECONDS)) s"
CHECK_LIMITED_STEP_NAMES=(click-no-window click-not-focused)
own_fault_answers="$(answers_with own-fault click-1.log \
  'Window manager warning: Buggy client sent a _NET_ACTIVE_WINDOW message with a timestamp of 0 for 0x1')"
make_check_run yes gc-log=1 replay=1
printf '%s\n' "$CHECK_EXTENSION_ERROR_LINE" >>"$CHECK_RUN/log/shell.log"
check_cockpit_stubbed "$CHECK_ANSWERS" again
pass_log_summary="first=[$(check_step_verdicts early-log log)]"
pass_limiter_summary="first=[$(check_step_verdicts "${CHECK_LIMITED_STEP_NAMES[@]}")]"
# The time is read before the click it is for (C a click, T the clock), and recorded as the end of the step's wait.
pass_limiter_summary+=" order=$(awk '$2 == "click" { printf "C" } $2 == "monotonic-time" { printf "T" }' "$CHECK_CALLS")"
pass_limiter_summary+=" logged-by=$(( $(nested_call recorded_run_value "$CHECK_RUN" check-no-window-logged-usec) \
  - CHECK_CLOCK_USEC ))"
pass_screenshot_summary="first=[$(sed -n 's/^Screenshot //p' "$CHECK_CALLS")]"
check_cockpit_stubbed "$CHECK_ANSWERS" again
pass_log_summary+=" second=[$(check_step_verdicts early-log log)]"
pass_limiter_summary+=" second=[$(check_step_verdicts "${CHECK_LIMITED_STEP_NAMES[@]}")]"
pass_limiter_summary+=" waits=$(grep -c -F "$CHECK_LIMITER_WAIT_NEEDLE" <<<"$CHECK_STUB_OUTPUT")"
pass_screenshot_summary+=" second=[$(sed -n 's/^Screenshot //p' "$CHECK_CALLS")]"
# The limiter's interval has passed since both lines were logged: the times are written back that much older.
check_old_logged_usec=$((CHECK_CLOCK_USEC - CHECK_LIMITER_INTERVAL_USEC))
printf '%s\n' "check-no-window-logged-usec=$check_old_logged_usec" \
  "check-not-focused-logged-usec=$check_old_logged_usec" >>"$CHECK_RUN/state/run.values"
check_cockpit_stubbed "$own_fault_answers" again
pass_log_summary+=" third=[$(check_step_verdicts early-log click-log log)]"
pass_limiter_summary+=" third=[$(check_step_verdicts "${CHECK_LIMITED_STEP_NAMES[@]}")]"
pass_screenshot_summary+=" third=[$(sed -n 's/^Screenshot //p' "$CHECK_CALLS")]"
pass_screenshot_summary+=" ok-line=$(grep -c -x -F "ok screenshot: $CHECK_RUN/shots/cockpit-3.png" <<<"$CHECK_STUB_OUTPUT")"
pass_screenshot_summary+=" passes=$(nested_call recorded_run_value "$CHECK_RUN" check-cockpit-pass)"
lib_limiter_interval_usec="$(sed -n -E 's/^export const ERROR_LOG_REPEAT_INTERVAL_USEC = ([0-9_]+);$/\1/p' \
  "$EXT_DIR/lib/constants.js" | tr -d '_')"
pass_limiter_summary+=" interval=$([[ "$lib_limiter_interval_usec" == "$CHECK_LIMITER_INTERVAL_USEC" ]] && printf \
  the-extensions || printf "'%s' not '%s'" "$CHECK_LIMITER_INTERVAL_USEC" "$lib_limiter_interval_usec")"
check "nested: a second pass of check cockpit in the same run judges the shell log only from where it began, so a fault the first pass found is not found again and one of its own is (the first pass reads the log from the run's start)" \
  "$pass_log_summary" \
  "first=[early-log:bad log:bad] second=[early-log:ok log:ok] third=[early-log:ok click-log:bad log:bad]"
check "nested: a pass of check cockpit cannot judge click-no-window and click-not-focused while the extension's log limiter (its own interval, by the nested shell's clock) still holds the line an earlier pass of the run had logged, naming how long is left; once it has passed they are judged again; the time is recorded before the click, as the end of the step's wait" \
  "$pass_limiter_summary" \
  "first=[click-no-window:ok click-not-focused:ok] order=CCTCCTCCCCCC logged-by=$((CHECK_NO_ACTIVATION_WAIT_SECONDS * 1000000)) second=[click-no-window:unjudged click-not-focused:unjudged] waits=2 third=[click-no-window:ok click-not-focused:ok] interval=the-extensions"
check "nested: each pass of check cockpit in a run is numbered in state/run.values and keeps its own screenshot, shots/cockpit-<pass>.png" \
  "$pass_screenshot_summary" \
  "first=[cockpit-1.png] second=[cockpit-2.png] third=[cockpit-3.png] ok-line=1 passes=3"
# A pass's log steps start where the last pass's log step read to (the run's
# state records it), so that what is logged after that step is judged by the
# next pass: the last pass's own perf run (five disable and enable cycles), a
# perf run alone, the time between passes. Four passes on one run: the first
# with a perf run that logs an extension error (after its log step); the
# second at once; then an error logged between passes; the third; the fourth.
# Each pass's two log steps, and how many lines name each error.
CHECK_PERF_FAULT_LINE='(gnome-shell:7): Gjs-CRITICAL **: 10:05:00.000: resource-pulse: the cockpit failed as perf enabled it'
CHECK_BETWEEN_PASSES_FAULT_LINE='(gnome-shell:7): Gjs-CRITICAL **: 10:15:00.000: resource-pulse: the cockpit failed between passes'
# The perf pass, as check_cockpit_stubbed's, logging the error first; the check's bash evaluates it.
CHECK_PERF_LOGS_FAULT_OVERRIDES="run_perf_for_check_cockpit() {
  printf '%s\n' $(printf '%q' "$CHECK_PERF_FAULT_LINE") >>\"\$CHECK_STUB_SHELL_LOG\"
  printf 'perf: PASS: every count within its budget\nperf: cockpit: PASS: as the stand-in judges\n'
}"
# later_log_verdicts prints the last pass's two log steps and how many lines name each error.
later_log_verdicts() {
  printf '[%s perf-error=%s between-error=%s]' "$(check_step_verdicts early-log log)" \
    "$(grep -c -F "$CHECK_PERF_FAULT_LINE" <<<"$CHECK_STUB_OUTPUT")" \
    "$(grep -c -F "$CHECK_BETWEEN_PASSES_FAULT_LINE" <<<"$CHECK_STUB_OUTPUT")"
}
CHECK_STUB_OVERRIDES="$CHECK_PERF_LOGS_FAULT_OVERRIDES" check_cockpit_stubbed "$CHECK_ANSWERS"
later_log_summary="first=$(later_log_verdicts)"
check_cockpit_stubbed "$CHECK_ANSWERS" again
later_log_summary+=" second=$(later_log_verdicts)"
printf '%s\n' "$CHECK_BETWEEN_PASSES_FAULT_LINE" >>"$CHECK_RUN/log/shell.log"
check_cockpit_stubbed "$CHECK_ANSWERS" again
later_log_summary+=" third=$(later_log_verdicts)"
check_cockpit_stubbed "$CHECK_ANSWERS" again
later_log_summary+=" fourth=$(later_log_verdicts)"
check "nested: a pass of check cockpit judges the shell log from where the last pass's log step read it to, so a fault logged after that step (in that pass's own perf run, or between passes) is the next pass's bad, and only that pass's" \
  "$later_log_summary" \
  "first=[early-log:ok log:ok perf-error=0 between-error=0] second=[early-log:bad log:bad perf-error=2 between-error=0] third=[early-log:bad log:bad perf-error=0 between-error=2] fourth=[early-log:ok log:ok perf-error=0 between-error=0]"

# check cockpit never takes a run's state it cannot read for one where nothing
# was recorded (the run's first pass: its log judged from the start, its
# screenshot named as an earlier pass's, the limiter taken for open). Every
# read of the state fails here (read_recorded_run_value, replaced): the steps
# that need it could not be judged, saying so, and the pass takes no
# screenshot and records no pass or log offset (the limiter's two times it
# records still, as before every such click). The reader itself fails on a
# run.values it cannot read (a directory in its place) or that is not there,
# and reads the last value of a name otherwise.
# shellcheck disable=SC2016  # Evaluated by the check's bash.
CHECK_STUB_OVERRIDES='read_recorded_run_value() { return 1; }' check_cockpit_stubbed "$CHECK_ANSWERS"
unreadable_state_summary="exit=$CHECK_STUB_EXIT [$(check_step_verdicts early-log click-no-window click-not-focused \
  screenshot log)] screenshots=$(check_stub_call_count '^Screenshot ')"
unreadable_state_summary+=" passes=$(grep -c '^check-cockpit-pass=' "$CHECK_RUN/state/run.values")"
unreadable_state_summary+=" log-offsets=$(grep -c '^check-log-read-offset=' "$CHECK_RUN/state/run.values")"
# Recorded before each limited click even when it cannot be judged: a later pass then waits for that click's line too.
unreadable_state_summary+=" limiter-times=$(grep -c -E '^check-(no-window|not-focused)-logged-usec=' \
  "$CHECK_RUN/state/run.values")"
unreadable_state_summary+=" named=$(grep -c -F "cannot read the run's state ($CHECK_RUN/state/run.values)" \
  <<<"$CHECK_STUB_OUTPUT")/$(grep -c -F "the run's state ($CHECK_RUN/state/run.values) cannot be read" \
  <<<"$CHECK_STUB_OUTPUT")"
unreadable_state_summary+=" summary=$(grep -c -x -F 'check cockpit: 49 ok, 0 bad, 5 could not judge' <<<"$CHECK_STUB_OUTPUT")"
STATE_READER_RUN="$WIRING_TMP/state-reader-run"
mkdir -p "$STATE_READER_RUN/state/run.values" || fatal "cannot lay out $STATE_READER_RUN"
# state_reader_case prints read_recorded_run_value's status and what it printed, for the check's pass number.
state_reader_case() {
  local reader_output reader_status
  reader_output="$(nested_call read_recorded_run_value "$STATE_READER_RUN" check-cockpit-pass 2>/dev/null)"
  reader_status=$?
  printf '%s:%s' "$reader_status" "$reader_output"
}
unreadable_state_summary+=" reader: unreadable=$(state_reader_case)"
unreadable_state_summary+=" unwritable=$(nested_call record_run_value "$STATE_READER_RUN" check-cockpit-pass 1 \
  >/dev/null 2>&1; printf '%s' "$?")"
rmdir "$STATE_READER_RUN/state/run.values" || fatal "cannot lay out $STATE_READER_RUN"
unreadable_state_summary+=" missing=$(state_reader_case)"
printf '%s\n' check-cockpit-pass=1 gc-log=1 check-cockpit-pass=2 >"$STATE_READER_RUN/state/run.values"
unreadable_state_summary+=" readable=$(state_reader_case)"
# A recorded pass number that is not a whole number (a torn write, a hand edit) tells no pass either.
make_check_run yes gc-log=1 replay=1
printf '%s\n' check-cockpit-pass=x >>"$CHECK_RUN/state/run.values"
check_cockpit_stubbed "$CHECK_ANSWERS" again
unreadable_state_summary+=" not-a-number=[$(check_step_verdicts early-log screenshot log)]"
unreadable_state_summary+=" screenshots=$(check_stub_call_count '^Screenshot ')"
unreadable_state_summary+=" named=$(grep -c -F "the run's state holds 'x' as the last pass's number" <<<"$CHECK_STUB_OUTPUT")"
check "nested: check cockpit takes a run's state it cannot read, or a pass number recorded there that is not one, for unknown, never for its first pass: the log steps, the limiter's two steps and the screenshot could not be judged, saying so, with no screenshot taken and no pass recorded; the reader fails on a run.values it cannot read or that is not there, and the writer on one it cannot write" \
  "$unreadable_state_summary" \
  "exit=2 [early-log:unjudged click-no-window:unjudged click-not-focused:unjudged screenshot:unjudged log:unjudged] screenshots=0 passes=0 log-offsets=0 limiter-times=2 named=3/2 summary=1 reader: unreadable=1: unwritable=1 missing=1: readable=0:2 not-a-number=[early-log:unjudged screenshot:unjudged log:unjudged] screenshots=0 named=3"

# check cockpit says so when it cannot record a value of the run's state a
# later pass needs, and does nothing that would mislead that pass: a pass
# number it cannot record takes no screenshot (a later pass would take the same
# name); a limiter time it cannot record makes no click (its line would hold
# the extension's limiter unrecorded), nor the click that counts on that one; a
# log offset it cannot record leaves its log step could not judge (the next
# pass judges that part again). Each case fails one name's writes
# (record_run_value, wrapped) on a fresh run, and prints the exit, the steps
# that could not be judged, the clicks and the screenshots.
# unrecordable_value_case <run value name> [answers dir] runs that case.
unrecordable_value_case() {
  # shellcheck disable=SC2016  # Evaluated by the check's bash.
  CHECK_STUB_OVERRIDES="$(printf '%s\n' 'eval "script_$(declare -f record_run_value)"' \
    "record_run_value() { [[ \"\$2\" == $1 ]] && return 1; script_record_run_value \"\$@\"; }")" \
    check_cockpit_stubbed "${2:-$CHECK_ANSWERS}"
  printf '%s/[%s]/%s/%s' "$CHECK_STUB_EXIT" \
    "$(sed -n -E 's/^could not judge ([a-z-]+): .*/\1/p' <<<"$CHECK_STUB_OUTPUT" | tr '\n' ' ')" \
    "$(check_stub_call_count '^resourcePulseNestedPointer click$')" "$(check_stub_call_count '^Screenshot ')"
}
unrecordable_value_summary="pass=$(unrecordable_value_case check-cockpit-pass)"
# With click-no-window's two clicks not made, click-not-focused's is the third: it logs its line there.
unclicked_no_window_answers="$(answers_with unclicked-no-window click-3.log \
  '(gnome-shell:7): Gjs-Console-WARNING **: 10:00:03.000: resource-pulse: cockpit: focus: herdr-unreachable')"
rm -f "$unclicked_no_window_answers/click-5.log"
unrecordable_value_summary+=" no-window=$(unrecordable_value_case check-no-window-logged-usec \
  "$unclicked_no_window_answers")"
unrecordable_value_summary+=" not-focused=$(unrecordable_value_case check-not-focused-logged-usec)"
unrecordable_value_summary+=" log-offset=$(unrecordable_value_case check-log-read-offset)"
check "nested: check cockpit, unable to record a value of the run's state a later pass needs, says so in the step that needed it and does nothing that would mislead that pass: no screenshot under an unrecorded pass number, no click with an unrecorded limiter time (nor the click counting on it), a log step whose read-to point is unrecorded could not be judged" \
  "$unrecordable_value_summary" \
  "pass=2/[screenshot ]/10/0 no-window=2/[click-no-window click-no-window-again ]/8/1 not-focused=2/[click-not-focused ]/9/1 log-offset=2/[log ]/10/1"

# A shell log that cannot be read past its offset (a directory stands where it
# should be: it passes the readable test, and tail fails on it) is could not
# judge for a log step, never "no faults".
UNREADABLE_LOG_RUN="$WIRING_TMP/unreadable-log-run"
mkdir -p "$UNREADABLE_LOG_RUN/log/shell.log" || fatal "cannot lay out $UNREADABLE_LOG_RUN"
# shellcheck disable=SC2016  # Expanded by the child bash.
unreadable_log_line="$(bash -c '
  source "$1" || exit 99
  CHECK_RUN_DIR="$2"
  begin_check_step
  note_shell_log_faults 0 extension,clutter
  end_check_step early-log "no fault found"
' unreadable-log "$NESTED_SCRIPT" "$UNREADABLE_LOG_RUN" 2>/dev/null)"
check "nested: check cockpit's log steps take a shell log they could not read past their offset for could not judge, never for no faults" \
  "$unreadable_log_line" "could not judge early-log: cannot read $UNREADABLE_LOG_RUN/log/shell.log past byte 0"

# cover-by-two, in the same pass: after visible-change, the decoy and the probe tiled at the seam card three times
# (closed, a pixel open, closed), each tiling waited for by windows-placed with tile-at-card's placements, and the
# cover asked after each: covered with both windows followed, then the cards tile-at-card says the open column crosses
# visible (the stand-in names the system card and the two stacked below it), then covered; then both minimized
# and every card visible again. A sliver whose card stays frozen is bad on that step alone; a tiling that names no card
# the open column crosses could not judge the sliver alone; a layer with no tile to tile across could not judge all
# three, asking no cover-state between them.
check_cockpit_stubbed "$CHECK_ANSWERS"
cover_by_two_calls="$(awk '$2 == "tile-at-card" { is_tiling = 1 } is_tiling && count < 12 { print; count++ }' \
  "$CHECK_CALL_OPTIONS")"
# The windows are ended by now and their records gone: their pids are read from the first tiling's options.
cover_by_two_decoy_pid="$(sed -n -E '1s/.*"leftPid":([0-9]+).*/\1/p' <<<"$cover_by_two_calls")"
cover_by_two_probe_pid="$(sed -n -E '1s/.*"rightPid":([0-9]+).*/\1/p' <<<"$cover_by_two_calls")"
cover_by_two_summary="requests=[$(awk '{ printf "%s ", $2 }' <<<"$cover_by_two_calls")]"
cover_by_two_summary+=" slivers=$(sed -n -E 's/.* tile-at-card .*"sliverPx":([0-9]+).*/\1/p' <<<"$cover_by_two_calls" |
  tr '\n' ' ')"
cover_by_two_summary+=" tiled=$(grep -c -F "{\"leftPid\":$cover_by_two_decoy_pid,\"rightPid\":$cover_by_two_probe_pid," \
  <<<"$cover_by_two_calls")"
cover_by_two_summary+=" placed=$(grep -c -F 'windows-placed {"placements":[{"pid":1,' <<<"$cover_by_two_calls")"
cover_by_two_summary+=" covers=[$(sed -n -E 's/^[^ ]+ cover-state (.*)$/\1/p' <<<"$cover_by_two_calls" |
  sed "s/$cover_by_two_decoy_pid/decoy/; s/$cover_by_two_probe_pid/probe/" | tr '\n' ' ')]"
cover_by_two_summary+=" verdicts=$(check_step_verdicts cover-by-two cover-by-two-sliver cover-by-two-closed |
  tr ' ' ',')"
cover_states_before_tiling="$(awk '$2 == "tile-at-card" { exit } $2 == "cover-state" { count++ } END { print count + 0 }' \
  "$CHECK_CALLS")"
# The sliver's cover is the second asked in the step; bad on every ask of its wait, so the card stays frozen.
sliver_frozen_answer_args=()
for (( sliver_ask = 0; sliver_ask < $(nested_constant STATE_SETTLE_ATTEMPTS); sliver_ask++ )); do
  sliver_frozen_answer_args+=("resourcePulseCockpitCheck.cover-state.$((cover_states_before_tiling + 2 + sliver_ask))"
    '{"verdict":"bad","detail":"system still frozen"}')
done
sliver_frozen_answers="$(answers_with sliver-frozen "${sliver_frozen_answer_args[@]}")"
check_cockpit_stubbed "$sliver_frozen_answers"
cover_by_two_summary+=" sliver-frozen=$CHECK_STUB_EXIT/$(check_step_verdicts cover-by-two cover-by-two-sliver \
  cover-by-two-closed | tr ' ' ',')"
no_seam_card_answers="$(answers_with no-seam-card resourcePulseCockpitCheck.tile-at-card \
  '{"verdict":"could-not-judge","detail":"the layer draws no card to tile the windows across"}')"
check_cockpit_stubbed "$no_seam_card_answers"
cover_by_two_summary+=" no-card=$CHECK_STUB_EXIT/$(check_step_verdicts cover-by-two cover-by-two-sliver \
  cover-by-two-closed | tr ' ' ',')/$(grep -c -x -F \
  'could not judge cover-by-two: the layer draws no card to tile the windows across' <<<"$CHECK_STUB_OUTPUT")"
cover_by_two_summary+="/$(awk '$2 == "tile-at-card" { is_tiling = 1 } is_tiling && $2 == "minimize-window" { exit }
  is_tiling && $2 == "cover-state" { count++ } END { print count + 0 }' "$CHECK_CALLS")"
no_open_card_answers="$(answers_with no-open-card resourcePulseCockpitCheck.tile-at-card \
  "$(jq -c 'del(.openCardIds)' "$CHECK_ANSWERS/resourcePulseCockpitCheck.tile-at-card")")"
check_cockpit_stubbed "$no_open_card_answers"
cover_by_two_summary+=" no-open=$CHECK_STUB_EXIT/$(check_step_verdicts cover-by-two cover-by-two-sliver \
  cover-by-two-closed | tr ' ' ',')"
check "nested: check cockpit's cover-by-two tiles the decoy and the probe at the seam card closed, a pixel open and closed, waits for each placement, and asks the cover after each (covered with both followed, the cards and the caption plates the open column crosses visible, covered), then minimizes both and sees every card again; a sliver whose card stays frozen is bad on its step alone, a tiling that names no card the open column crosses could not judge the sliver alone, and a layer with no tile to tile across could not judge all three" \
  "$cover_by_two_summary" \
  'requests=[tile-at-card windows-placed cover-state tile-at-card windows-placed cover-state tile-at-card windows-placed cover-state minimize-window minimize-window cover-state ] slivers=0 1 0  tiled=3 placed=3 covers=[{"expect":"covered","followedPids":[decoy,probe]} {"expect":"cards","visible":["system","apps","connections"],"visiblePlates":["plate:0"]} {"expect": "covered"} {"expect": "visible"} ] verdicts=cover-by-two:ok,cover-by-two-sliver:ok,cover-by-two-closed:ok sliver-frozen=1/cover-by-two:ok,cover-by-two-sliver:bad,cover-by-two-closed:ok no-card=2/cover-by-two:unjudged,cover-by-two-sliver:unjudged,cover-by-two-closed:unjudged/1/0 no-open=2/cover-by-two:ok,cover-by-two-sliver:unjudged,cover-by-two-closed:ok'

# The plate steps, in the same pass: after cover-by-two-closed, the decoy and the probe placed by plates-peek four
# times (both over the tiles alone; the left over its plate too; both over their plates; the right alone over its
# plate), each placement waited for by windows-placed with plates-peek's placements and the cover asked after it: the
# plates it says are open visible with both windows followed, twice, then covered with both followed, then the open
# plates visible. reads-arm comes before the third placement; theme-changed's burst and reads-read (nothing read, the
# layer no reader, the read stale, a plate's freeze stamped) after its cover; then text-scaling at the smaller size
# and reads-read (nothing read, the layer no reader, the read stale, the count decided once as laid out: the smaller
# top bar moved the work area under cover) before the fourth placement; after its cover, composition-geometry asked
# once and reads-read (one read, the layer reading, the count decided twice in all, the last as laid out anew at the
# return); then reads-disarm, text-scaling back to the size it replaced and composition-geometry again, both windows
# minimized and every card visible again. A plates-peek that could not be judged leaves all four could not judge,
# asking no cover-state before the last; a bad first reads-read makes plate-closed bad alone.
check_cockpit_stubbed "$CHECK_ANSWERS"
plate_calls="$(awk '$2 == "plates-peek" { is_peeking = 1 } is_peeking && count < 24 { print; count++ }' \
  "$CHECK_CALL_OPTIONS")"
plate_decoy_pid="$(sed -n -E '1s/.*"leftPid":([0-9]+).*/\1/p' <<<"$plate_calls")"
plate_probe_pid="$(sed -n -E '1s/.*"rightPid":([0-9]+).*/\1/p' <<<"$plate_calls")"
plate_summary="requests=[$(awk '{ printf "%s ", $2 }' <<<"$plate_calls")]"
plate_peek_sides_sed='s/.* plates-peek .*"isLeftPlateCovered":([a-z]+),"isRightPlateCovered":([a-z]+).*/\1,\2/p'
plate_summary+=" peeks=[$(sed -n -E "$plate_peek_sides_sed" <<<"$plate_calls" | tr '\n' ' ')]"
plate_summary+=" placed=$(grep -c -F 'windows-placed {"placements":[{"pid":1,' <<<"$plate_calls")"
plate_summary+=" covers=[$(sed -n -E 's/^[^ ]+ cover-state (.*)$/\1/p' <<<"$plate_calls" |
  sed "s/$plate_decoy_pid/decoy/; s/$plate_probe_pid/probe/" | tr '\n' ' ')]"
plate_summary+=" theme=[$(sed -n -E 's/^[^ ]+ theme-changed (.*)$/\1/p' <<<"$plate_calls")]"
plate_summary+=" scaling=[$(sed -n -E 's/^[^ ]+ text-scaling (.*)$/\1/p' <<<"$plate_calls" | tr '\n' ' ')]"
plate_summary+=" reads=[$(sed -n -E 's/^[^ ]+ reads-read (.*)$/\1/p' <<<"$plate_calls" | tr '\n' ' ')]"
plate_summary+=" verdicts=$(check_step_verdicts plate-peeks plate-peeks-one plate-closed plate-return | tr ' ' ',')"
unjudged_peek_answers="$(answers_with unjudged-peek resourcePulseCockpitCheck.plates-peek \
  '{"verdict":"could-not-judge","detail":"no gap between two groups of the layer that no tile or plate spans"}')"
check_cockpit_stubbed "$unjudged_peek_answers"
plate_summary+=" unjudged-peek=$CHECK_STUB_EXIT/$(check_step_verdicts plate-peeks plate-peeks-one plate-closed \
  plate-return | tr ' ' ',')/$(awk '$2 == "plates-peek" { is_peeking = 1 }
  is_peeking && $2 == "minimize-window" { exit } is_peeking && $2 == "cover-state" { count++ }
  END { print count + 0 }' "$CHECK_CALLS")"
bad_reads_answers="$(answers_with bad-reads resourcePulseCockpitCheck.reads-read.1 \
  '{"verdict":"bad","detail":"the text measurer'"'"'s reads: 5, not 0"}')"
check_cockpit_stubbed "$bad_reads_answers"
plate_summary+=" bad-reads=$CHECK_STUB_EXIT/$(check_step_verdicts plate-peeks plate-peeks-one plate-closed \
  plate-return | tr ' ' ',')"
check "nested: check cockpit's plate steps place the decoy and the probe over every tile four times (the band of plates open, the left plate covered, both covered, the right alone covered), wait for each placement and ask the cover after each (the plates plates-peek leaves open visible with both followed, covered, the open plates visible); around the closed one they count the text measurer's reads, emit a burst of the theme's changed and judge that nothing was read, change the text size under cover and judge that nothing was read again and the count decided once as laid out, and at the return judge the composition once and that one read was made and the count decided once more as laid out anew; then stop counting, put the text size back and judge the composition again, and minimize both windows; a placement that could not be judged leaves the four steps could not judge, and a bad read makes plate-closed bad alone" \
  "$plate_summary" \
  "requests=[plates-peek windows-placed cover-state plates-peek windows-placed cover-state reads-arm plates-peek windows-placed cover-state theme-changed reads-read text-scaling reads-read plates-peek windows-placed cover-state composition-geometry reads-read reads-disarm text-scaling composition-geometry minimize-window minimize-window ] peeks=[false,false true,false true,true false,true ] placed=4 covers=[{\"expect\":\"cards\",\"visible\":[],\"visiblePlates\":[\"plate:0\",\"plate:1\"],\"followedPids\":[decoy,probe]} {\"expect\":\"cards\",\"visible\":[],\"visiblePlates\":[\"plate:0\",\"plate:1\"],\"followedPids\":[decoy,probe]} {\"expect\":\"covered\",\"followedPids\":[decoy,probe]} {\"expect\":\"cards\",\"visible\":[],\"visiblePlates\":[\"plate:0\",\"plate:1\"]} ] theme=[{\"count\":5}] scaling=[{\"factor\":0.9} {\"factor\":1.5} ] reads=[{\"readCount\": 0, \"isLayerReading\": false, \"isStale\": true, \"isPlateStamped\": true} {\"readCount\":0,\"isLayerReading\":false,\"isStale\":true,\"decisionCount\":1,\"lastMomentName\":\"laid-out\"} {\"readCount\":1,\"isLayerReading\":true,\"isStale\":false,\"decisionCount\":2,\"lastMomentName\":\"laid-out\"} ] verdicts=plate-peeks:ok,plate-peeks-one:ok,plate-closed:ok,plate-return:ok unjudged-peek=2/plate-peeks:unjudged,plate-peeks-one:unjudged,plate-closed:unjudged,plate-return:unjudged/0 bad-reads=1/plate-peeks:ok,plate-peeks-one:ok,plate-closed:bad,plate-return:ok"

# A step whose precondition is missing prints its own could-not-judge line, so
# the summary counts every step: with the check's windows never shown, the
# nine click steps (plate-waiting-click and heaviest-click among them), the four cover steps,
# the dropdown's two clicks, and the log (no click provoked its focus lines);
# the four tooltip steps need no window. A part of the windows step that fails
# (the decoy not focused here) is the harness's own setup: could not judge,
# never bad.
never_shown_answers="$(answers_with never-shown resourcePulseCockpitCheck.window-shown \
  '{"verdict":"bad","detail":"no window of pid 1 yet"}')"
check_cockpit_stubbed "$never_shown_answers"
skipped_steps_summary="exit=$CHECK_STUB_EXIT steps=[$(check_steps_seen)]"
skipped_steps_summary+=" summary=$(grep -c -x -F 'check cockpit: 29 ok, 0 bad, 25 could not judge' <<<"$CHECK_STUB_OUTPUT")"
skipped_steps_summary+=" click-lines=$(grep -c -E \
  "^could not judge (click[a-z-]*|plate-waiting-click|heaviest-click): the check's windows could not be set up \\(see the windows step\\)$" \
  <<<"$CHECK_STUB_OUTPUT")"
skipped_steps_summary+=" cover-lines=$(grep -c -E \
  '^could not judge (cover|cover-holds-changes|covered-follows|reveal|visible-change): no probe window to cover the cockpit with$' \
  <<<"$CHECK_STUB_OUTPUT")"
skipped_steps_summary+=" cover-by-two-lines=$(grep -c -E \
  '^could not judge cover-by-two(-sliver|-closed)?: no two windows to tile over the cockpit$' <<<"$CHECK_STUB_OUTPUT")"
skipped_steps_summary+=" plate-lines=$(grep -c -E \
  '^could not judge plate-(peeks|peeks-one|closed|return): no two windows to tile over the cockpit$' \
  <<<"$CHECK_STUB_OUTPUT")"
unfocused_decoy_answers="$(answers_with unfocused-decoy resourcePulseCockpitCheck.focused-window \
  '{"verdict":"bad","detail":"the focus is on pid 7'"'"'s window, not 8'"'"'s"}')"
check_cockpit_stubbed "$unfocused_decoy_answers"
# The stand-in answers every focused-window alike, so the dropdown's click is bad here too: only these two are read.
skipped_steps_summary+=" setup-fault=$(check_step_verdicts windows click)"
check "nested: check cockpit prints a could-not-judge line for every step whose precondition is missing (the click steps without its windows, the cover steps without its probe, the cover-by-two and the plate steps without its two windows), so the summary counts all of them; its windows' own setup failing could not be judged, never bad" \
  "$skipped_steps_summary" \
  "exit=2 steps=[$CHECK_STEP_NAMES ] summary=1 click-lines=9 cover-lines=5 cover-by-two-lines=3 plate-lines=4 setup-fault=windows:unjudged click:unjudged"

# A window that never takes the focus as it maps makes the windows step could not judge, by the wait for its focus
# alone: here the stand-in answers focused-window by the window asked about, the probe never focused and the decoy
# focused (as it is once activated), so the decoy's activation after the waits succeeds, and only the probe's wait can
# stop the clicks.
unfocused_probe_answers="$(answers_with unfocused-probe resourcePulseCockpitCheck.focused-window.herdr-probe \
  '{"verdict":"bad","detail":"the focus is on the decoy'"'"'s window, not the probe'"'"'s"}')"
check_cockpit_stubbed "$unfocused_probe_answers"
probe_focus_summary="$(check_step_verdicts windows click)"
probe_focus_summary+=" decoy-activated=$(check_stub_call_count '^resourcePulseCockpitCheck activate-window$')"
check "nested: check cockpit's windows step could not be judged, and its clicks are not run, when a window it opened never takes the focus as it maps, even though the decoy's activation would succeed" \
  "$probe_focus_summary" "windows:unjudged click:unjudged decoy-activated=1"

# heaviest-click is bad, and clicks nothing, when Heaviest shows no row of the probe window's app (a replay that ranks
# no such app, or a shell that did not take the window as that app's): the stand-in answers the one pointer-part that
# names a window, the probe, so; every other step is ok.
NO_APP_ROW_DETAIL='Heaviest shows no row of app:org.example.Unranked, the app of pid 8'"'"'s window'
no_app_row_answers="$(answers_with no-app-row resourcePulseCockpitCheck.pointer-part.herdr-probe \
  "{\"verdict\":\"bad\",\"detail\":\"$NO_APP_ROW_DETAIL\"}")"
check_cockpit_stubbed "$no_app_row_answers"
no_app_row_summary="exit=$CHECK_STUB_EXIT $(check_step_verdicts plate-waiting-click heaviest-click cover)"
no_app_row_summary+=" named=$(grep -c -x -F "bad heaviest-click: $NO_APP_ROW_DETAIL" <<<"$CHECK_STUB_OUTPUT")"
no_app_row_summary+=" summary=$(grep -c -x -F 'check cockpit: 53 ok, 1 bad, 0 could not judge' <<<"$CHECK_STUB_OUTPUT")"
no_app_row_summary+=" clicks=$(check_stub_call_count '^resourcePulseNestedPointer click$')"
check "nested: check cockpit's heaviest-click is bad, and clicks nothing, when Heaviest shows no row of the probe window's app; the other steps still run" \
  "$no_app_row_summary" \
  "exit=1 plate-waiting-click:ok heaviest-click:bad cover:ok named=1 summary=1 clicks=9"

# heaviest-click is bad, and clicks nothing, when Heaviest's row of the probe window's app never takes a click (the
# look for the app's window that the hover starts never finds one, and no system monitor is installed): the pointer
# rests on the row, and the stand-in answers app-row-clickable so every time; every other step is ok.
NEVER_CLICKABLE_DETAIL="Heaviest's row of Probe takes no click yet"
never_clickable_answers="$(answers_with never-clickable resourcePulseCockpitCheck.app-row-clickable \
  "{\"verdict\":\"bad\",\"detail\":\"$NEVER_CLICKABLE_DETAIL\"}")"
check_cockpit_stubbed "$never_clickable_answers"
never_clickable_summary="exit=$CHECK_STUB_EXIT $(check_step_verdicts plate-waiting-click heaviest-click cover)"
never_clickable_summary+=" named=$(grep -c -x -F "bad heaviest-click: $NEVER_CLICKABLE_DETAIL" <<<"$CHECK_STUB_OUTPUT")"
never_clickable_summary+=" summary=$(grep -c -x -F 'check cockpit: 53 ok, 1 bad, 0 could not judge' <<<"$CHECK_STUB_OUTPUT")"
never_clickable_summary+=" clicks=$(check_stub_call_count '^resourcePulseNestedPointer click$')"
never_clickable_summary+=" waits=$(check_stub_call_count '^resourcePulseCockpitCheck app-row-clickable$')"
check "nested: check cockpit's heaviest-click is bad, and clicks nothing, when Heaviest's row of the probe window's app never takes a click while the pointer rests on it" \
  "$never_clickable_summary" \
  "exit=1 plate-waiting-click:ok heaviest-click:bad cover:ok named=1 summary=1 clicks=9 waits=$CHECK_STATE_SETTLE_ATTEMPTS"

# apps-rows could not be judged when the replay's snapshot cannot be read (its GetState fails) or holds no ranking (a
# replay from before the rankings): apps-rows is then never asked. layer-readd is bad for either half the extension
# fails (no layer-removed, or no layer back once the waits ran out: the stand-in's extension never draws the layer
# again), its fixture put back as start wrote it all the same, and no dropdown opened. One pass gives the first of each
# pair, a second the other.
LAYER_REMOVED_BAD_DETAIL='the extension still holds a cockpit layer'
NO_COCKPIT_LAYER_DETAIL='no cockpit layer: the cockpit is not drawn (look for "could not draw the cockpit layer")'
APPS_ROWS_UNREADABLE_DETAIL="cannot read the two rankings of the replay's snapshot (GetState of $protocol_bus_name)"
# layer_readd_requests_seen prints the in-shell requests layer-readd asked in the last pass, from CHECK_CALLS: those
# after the stale steps' last request, up to the first that is none of its own; one asked again at once is written once
# with its count (layer-placement*2).
layer_readd_requests_seen() {
  awk 'function write_run() { if (run_request != "") requests = requests run_request (run_count > 1 ? "*" run_count : "") " " }
    $2 == "stale-card" { is_after_stale = 1; requests = ""; run_request = ""; run_count = 0; next }
    is_after_stale && $2 !~ /^(layer-removed|layer-placement|composition-geometry)$/ {
      write_run(); print requests; is_printed = 1; exit
    }
    is_after_stale { if ($2 == run_request) run_count++; else { write_run(); run_request = $2; run_count = 1 } }
    END { if (is_after_stale && !is_printed) { write_run(); print requests } }' "$CHECK_CALLS"
}
readd_removed_bad_answers="$(answers_with readd-removed-bad resourcePulseCockpitCheck.layer-removed \
  "{\"verdict\":\"bad\",\"detail\":\"$LAYER_REMOVED_BAD_DETAIL\"}" GetState.fails '')"
check_cockpit_stubbed "$readd_removed_bad_answers"
apps_rows_unjudged_summary="replay-unreadable=$(check_step_verdicts apps-rows)"
apps_rows_unjudged_summary+="/$(grep -c -x -F "could not judge apps-rows: $APPS_ROWS_UNREADABLE_DETAIL" <<<"$CHECK_STUB_OUTPUT")"
apps_rows_unjudged_summary+="/asked=$(check_stub_call_count '^resourcePulseCockpitCheck apps-rows$')"
layer_readd_bad_summary="removed-bad=$(check_step_verdicts layer-readd)"
layer_readd_bad_summary+="/$(grep -c -x -F "bad layer-readd: $LAYER_REMOVED_BAD_DETAIL" <<<"$CHECK_STUB_OUTPUT")"
layer_readd_bad_summary+="/placement-asked=$(check_stub_call_count '^resourcePulseCockpitCheck layer-placement$')"
layer_readd_bad_summary+="/fixture=$(cmp -s "$CHECK_RUN_FIXTURE" "$CHECK_RUN/state/cockpit-fixture.start.json" \
  && printf restored || printf changed)"
readd_back_bad_answers="$(answers_with readd-back-bad GetState "$CHECK_REPLAY_STATE_WITHOUT_RANKINGS" \
  layer-not-redrawn '')"
check_cockpit_stubbed "$readd_back_bad_answers"
apps_rows_unjudged_summary+=" no-ranking=$(check_step_verdicts apps-rows)"
apps_rows_unjudged_summary+="/$(grep -c -x -F "could not judge apps-rows: $APPS_ROWS_UNREADABLE_DETAIL" <<<"$CHECK_STUB_OUTPUT")"
apps_rows_unjudged_summary+="/asked=$(check_stub_call_count '^resourcePulseCockpitCheck apps-rows$')"
layer_readd_bad_summary+=" back-bad=$(check_step_verdicts layer-readd)"
layer_readd_bad_summary+="/$(grep -c -x -F "bad layer-readd: $NO_COCKPIT_LAYER_DETAIL; $NO_COCKPIT_LAYER_DETAIL" \
  <<<"$CHECK_STUB_OUTPUT")"
layer_readd_bad_summary+="/requests=[$(layer_readd_requests_seen)]"
layer_readd_bad_summary+="/fixture=$(cmp -s "$CHECK_RUN_FIXTURE" "$CHECK_RUN/state/cockpit-fixture.start.json" \
  && printf restored || printf changed)"
layer_readd_bad_summary+="/at-dropdown-steps=[$(grep -m 1 '^dropdown-order ' "$CHECK_CALLS.extension-log" | cut -d ' ' -f 2-)]"
check "nested: check cockpit's apps-rows could not be judged, and is not asked, when the replay's snapshot cannot be read or holds no ranking" \
  "$apps_rows_unjudged_summary" \
  "replay-unreadable=apps-rows:unjudged/1/asked=0 no-ranking=apps-rows:unjudged/1/asked=0"
check "nested: check cockpit's layer-readd is bad when the layout taken away leaves the layer, and when the layout given back brings none once the waits ran out; the fixture is put back as start wrote it either way, and no dropdown is opened" \
  "$layer_readd_bad_summary" \
  "removed-bad=layer-readd:bad/1/placement-asked=3/fixture=restored back-bad=layer-readd:bad/1/requests=[layer-removed layer-placement*20 composition-geometry*20 ]/fixture=restored/at-dropdown-steps=[layer=gone dropdown=closed]"

# layer-readd needs no dropdown: with every dropdown-open and dropdown-close answered bad, it is judged ok all the
# same, asks neither, puts the fixture back as start wrote it, and the steps that need the layer are judged; the
# dropdown's own steps are judged on their own answers, none as could not be judged for layer-readd's sake. lock-path
# is bad here on its own answer: after the enable it opens the new dropdown, answered bad like every open.
DROPDOWN_NOT_OPEN_DETAIL='the dropdown is not open'
DROPDOWN_NOT_CLOSED_DETAIL='the dropdown is not closed'
dropdown_unusable_answers="$(answers_with dropdown-unusable \
  resourcePulseCockpitCheck.dropdown-open "{\"verdict\":\"bad\",\"detail\":\"$DROPDOWN_NOT_OPEN_DETAIL\"}" \
  resourcePulseCockpitCheck.dropdown-close "{\"verdict\":\"bad\",\"detail\":\"$DROPDOWN_NOT_CLOSED_DETAIL\"}")"
check_cockpit_stubbed "$dropdown_unusable_answers"
dropdown_unusable_summary="$(check_step_verdicts layer-readd lock-path count-budgets)"
dropdown_unusable_summary+=" requests=[$(layer_readd_requests_seen)]"
dropdown_unusable_summary+=" fixture=$(cmp -s "$CHECK_RUN_FIXTURE" "$CHECK_RUN/state/cockpit-fixture.start.json" \
  && printf restored || printf changed)"
dropdown_unusable_summary+=" unjudged-for-layer-readd=$(grep -c -E '^could not judge dropdown-[a-z]+: .*layer-readd' \
  <<<"$CHECK_STUB_OUTPUT")"
check "nested: check cockpit's layer-readd needs no dropdown: with the dropdown unable to open or close, it is ok, asks neither, puts the fixture back, the steps that need the layer are judged, and no dropdown step is left unjudged for its sake; lock-path is bad for its own dropdown's open" \
  "$dropdown_unusable_summary" \
  "layer-readd:ok lock-path:bad count-budgets:ok requests=[layer-removed layer-placement composition-geometry ] fixture=restored unjudged-for-layer-readd=0"

# A fixture layer-readd could not rewrite: the step could not be judged, asks neither half, and leaves the fixture as
# start wrote it; the later steps that need the layer are judged as ever (the layout never went).
# shellcheck disable=SC2016  # Evaluated by the check's own bash.
CHECK_STUB_OVERRIDES='eval "original_$(declare -f replace_run_cockpit_fixture)"
replace_run_cockpit_fixture() {
  [[ "$2" == "$UNREADABLE_LAYOUT_JQ" ]] && return 1
  original_replace_run_cockpit_fixture "$@"
}'
check_cockpit_stubbed "$CHECK_ANSWERS"
CHECK_STUB_OVERRIDES=""
layout_not_rewritten_summary="$(check_step_verdicts layer-readd)"
layout_not_rewritten_summary+="/$(grep -c -x -F "could not judge layer-readd: could not rewrite the run's fixture" \
  <<<"$CHECK_STUB_OUTPUT")"
layout_not_rewritten_summary+=" removed-asked=$(check_stub_call_count '^resourcePulseCockpitCheck layer-removed$')"
layout_not_rewritten_summary+=" placement-asked=$(check_stub_call_count '^resourcePulseCockpitCheck layer-placement$')"
layout_not_rewritten_summary+=" fixture=$(cmp -s "$CHECK_RUN_FIXTURE" "$CHECK_RUN/state/cockpit-fixture.start.json" \
  && printf restored || printf changed) $(check_step_verdicts lock-path count-budgets)"
check "nested: check cockpit's layer-readd could not be judged when it could not rewrite the run's fixture, asks neither half, leaves the fixture as start wrote it, and the steps that need the layer are still judged" \
  "$layout_not_rewritten_summary" \
  "layer-readd:unjudged/1 removed-asked=0 placement-asked=2 fixture=restored lock-path:ok count-budgets:ok"

# The line the extension writes for an unreadable layout (its client log's console.warn: GNOME Shell's WARNING mark,
# as in a nested run's log) is provoked by layer-readd, and the log steps never read it as a fault of the
# extension; a critical between the two halves still reads as it does anywhere (one of St naming the extension's widget
# by its GType name, which no stack ties to the extension: could not be judged). In the first of these passes the
# check's waits are recorded too: right before its screenshot the check waits SCREENSHOT_WINDOW_EFFECT_WAIT_SECONDS (2)
# after the pointer's rest, so that no closing window's effect is in the picture.
LAYOUT_UNREADABLE_LOG_LINE='(gnome-shell:7): GNOME Shell-WARNING **: 10:00:04.000: resource-pulse: could not read the'
LAYOUT_UNREADABLE_LOG_LINE+=' cockpit layout (missing), so the card is drawn top right'
LAYER_READD_ST_CRITICAL_LINE='(gnome-shell:7): St-CRITICAL **: 10:00:04.100: st_widget_get_theme_node called on the'
LAYER_READD_ST_CRITICAL_LINE+=' widget [0x5600 Gjs_resource-pulse_zvibaratz_github_io_cockpitLayer_CockpitLayer.rp-cockpit-layer'
LAYER_READD_ST_CRITICAL_LINE+=':insensitive ("MACHINE")] which is not in the stage.'
layout_line_answers="$(answers_with layout-line resourcePulseCockpitCheck.layer-removed.log \
  "$LAYOUT_UNREADABLE_LOG_LINE")"
# shellcheck disable=SC2016  # Evaluated by the check's own bash.
CHECK_STUB_OVERRIDES='sleep() { printf "sleep %s\n" "$1" >>"$CHECK_STUB_CALLS"; }'
check_cockpit_stubbed "$layout_line_answers"
CHECK_STUB_OVERRIDES=""
provoked_layout_line_summary="provoked=$(grep -c -x -F "$LAYOUT_UNREADABLE_LOG_LINE" "$CHECK_RUN/log/shell.log")"
provoked_layout_line_summary+=" $(check_step_verdicts layer-readd log)"
screenshot_wait_summary="before-screenshot=[$(grep -B 3 -x -F 'Screenshot cockpit-1.png' "$CHECK_CALLS" | head -n 3 \
  | tr '\n' ' ')]"
layout_critical_answers="$(answers_with layout-critical resourcePulseCockpitCheck.layer-removed.log \
  "$LAYOUT_UNREADABLE_LOG_LINE"$'\n'"$LAYER_READD_ST_CRITICAL_LINE")"
check_cockpit_stubbed "$layout_critical_answers"
provoked_layout_line_summary+=" with-critical=$(check_step_verdicts log)"
provoked_layout_line_summary+="/$(grep -c -F 'could not judge log: 1 critical line(s) of the toolkit' <<<"$CHECK_STUB_OUTPUT")"
check "nested: check cockpit's log steps do not read layer-readd's own provoked line (a warning) as a fault of the extension, and still read a critical between its halves as they would anywhere" \
  "$provoked_layout_line_summary" "provoked=1 layer-readd:ok log:ok with-critical=log:unjudged/1"
check "nested: check cockpit waits after the pointer's rest before its screenshot, so that no closing window's effect is in the picture" \
  "$screenshot_wait_summary" \
  'before-screenshot=[resourcePulseNestedPointer move resourcePulseNestedPointer at sleep 2 ]'

# A window whose pid record cannot be written (a directory stands where the
# record goes) is ended at once: no stop and no exit could find it by its
# record.
make_check_run yes
mkdir -p "$CHECK_RUN/state/windows/herdr-probe.pid" || fatal "cannot lay out $CHECK_RUN's windows"
# shellcheck disable=SC2016  # Expanded by the child bash.
unrecorded_window_output="$(env "${LIVE_SETTINGS_BARRIER[@]}" bash -c '
  source "$1" || exit 99
  shift
  start_probe_window "$@"
  printf "status=%s pid=%s\n" "$?" "$OPENED_WINDOW_PID"
' unrecorded-window "$NESTED_SCRIPT" "$CHECK_RUN" "unix:path=$CHECK_RUN/bus/session.sock" herdr-probe \
  "$CHECK_STUB_BIN/gjs" 2>&1)"
unrecorded_window_pid="$(sed -n -E 's/^status=[0-9]+ pid=([0-9]+)$/\1/p' <<<"$unrecorded_window_output")"
for _ in 1 2 3 4 5 6 7 8 9 10; do is_running "$unrecorded_window_pid" || break; sleep 0.1; done
unrecorded_window_summary="$(grep -o -E '^status=[0-9]+' <<<"$unrecorded_window_output")"
# Its launch line is no proof here: it may be ended before it writes one. The pid start_probe_window kept is.
unrecorded_window_summary+=" started=$([[ "$unrecorded_window_pid" =~ ^[1-9][0-9]*$ ]] && printf pid || printf none)"
unrecorded_window_summary+=" ended=$(is_running "$unrecorded_window_pid" && printf no || printf yes)"
unrecorded_window_summary+=" noted=$(grep -c -F "could not record the window of pid $unrecorded_window_pid, so it was ended" \
  <<<"$unrecorded_window_output")"
is_running "$unrecorded_window_pid" && kill "$unrecorded_window_pid" 2>/dev/null
check "nested: a window whose pid record cannot be written is ended at once, since no stop or exit could find it" \
  "$unrecorded_window_summary" "status=1 started=pid ended=yes noted=1"

# A fixture that could not be put back makes the step that ran on it could not
# judge: the step after the cover's put-back (cover-by-two), the step whose own
# put-back failed (composition-kept, stale-recovers, layer-readd, dropdown-header, dropdown-short-list,
# dropdown-captions), and the step
# after the dropdown's (dropdown-click); layer-readd then judges no second half, and the later steps
# that need the layer (layer-rebuild, which then edits nothing, dropdown-text-size, for the composition it asks at
# each text size, waiting-fades-in, lock-path, count-budgets)
# could not be judged either, since the layout may not be back. Every put-back fails here.
CHECK_FIXTURE_NOT_RESTORED_DETAIL="the run's fixture could not be put back as start wrote it, so this step ran on a"
CHECK_FIXTURE_NOT_RESTORED_DETAIL+=" rewritten one"
CHECK_LAYER_NOT_BACK_DETAIL='layer-readd could not put the layout back, so the layer this step needs may not be drawn'
CHECK_STUB_RESTORE_FAILS=1 check_cockpit_stubbed "$CHECK_ANSWERS"
restore_failed_summary="exit=$CHECK_STUB_EXIT $(check_step_verdicts composition-kept cover-by-two stale stale-recovers \
  layer-readd layer-rebuild dropdown-header dropdown-short-list dropdown-text-size dropdown-captions dropdown-click \
  waiting-fades-in lock-path count-budgets)"
restore_failed_summary+=" named=$(grep -c -E \
  "^could not judge (composition-kept|cover-by-two|stale-recovers|layer-readd|dropdown-header|dropdown-short-list|dropdown-captions|dropdown-click): $CHECK_FIXTURE_NOT_RESTORED_DETAIL$" \
  <<<"$CHECK_STUB_OUTPUT")"
restore_failed_summary+=" layer-named=$(grep -c -E \
  "^could not judge (layer-rebuild|dropdown-text-size|waiting-fades-in|lock-path|count-budgets): $CHECK_LAYER_NOT_BACK_DETAIL(; $CHECK_LAYER_NOT_BACK_DETAIL)?$" \
  <<<"$CHECK_STUB_OUTPUT")"
restore_failed_summary+=" placement-asked=$(check_stub_call_count '^resourcePulseCockpitCheck layer-placement$')"
restore_failed_summary+=" lock-path-asked=$(check_stub_call_count '^resourcePulseCockpitCheck lock-path$')"
restore_failed_summary+=" edits-asked=$(check_stub_call_count '^resourcePulseCockpitCheck layer-note$')"
restore_failed_summary+=" summary=$(grep -c -x -F 'check cockpit: 41 ok, 0 bad, 13 could not judge' <<<"$CHECK_STUB_OUTPUT")"
check "nested: check cockpit makes the step that ran on a fixture it could not put back could not judge (the next step, or the one whose own put-back failed); with the layout not put back, layer-readd judges nothing back and the steps that need the layer (layer-rebuild, which edits nothing, dropdown-text-size, waiting-fades-in, lock-path, count-budgets) could not be judged" \
  "$restore_failed_summary" \
  "exit=2 composition-kept:unjudged cover-by-two:unjudged stale:ok stale-recovers:unjudged layer-readd:unjudged layer-rebuild:unjudged dropdown-header:unjudged dropdown-short-list:unjudged dropdown-text-size:unjudged dropdown-captions:unjudged dropdown-click:unjudged waiting-fades-in:unjudged lock-path:unjudged count-budgets:unjudged named=8 layer-named=5 placement-asked=1 lock-path-asked=0 edits-asked=0 summary=1"

# The first pass's layer and composition steps ask again while the answer is bad, as layer-readd's do: a shell just
# started may not have placed its layer for good (DisplayConfig's answer places it again). A first answer that is bad and a
# second that is ok pass both steps; a layer-placement bad every time is still bad once the waits run out, and asked
# STATE_SETTLE_ATTEMPTS times in that pass (layer-readd asks it once more, and the lock path once more, as in a healthy
# run).
FIRST_PASS_NOT_PLACED_DETAIL='DisplayConfig has not answered, or its read failed'
FIRST_PASS_NOT_PLACED_ANSWER="{\"verdict\":\"bad\",\"detail\":\"$FIRST_PASS_NOT_PLACED_DETAIL\"}"
LAYER_READD_PLACEMENT_ASKS=1
LOCK_PATH_PLACEMENT_ASKS=1
# The first pass's layer step asks twice: the bad answer, then the ok one.
FIRST_PASS_SETTLE_PLACEMENT_ASKS=2
# composition-geometry in such a pass: the composition step's two (bad, then ok), plate-return's two (at the size set
# under cover, and at the size put back), layer-readd's, layer-rebuild's two (the layout edited, and put back), the
# text size's two (at the size set, and at the size put back) and the lock path's.
FIRST_PASS_SETTLE_GEOMETRY_ASKS=10
first_pass_settles_answers="$(answers_with first-pass-settles \
  resourcePulseCockpitCheck.layer-placement.1 "$FIRST_PASS_NOT_PLACED_ANSWER" \
  resourcePulseCockpitCheck.composition-geometry.1 '{"verdict":"bad","detail":"the system tile is not on screen"}')"
check_cockpit_stubbed "$first_pass_settles_answers"
first_pass_summary="settles=$(check_step_verdicts layer composition)"
first_pass_summary+="/placement-asked=$(check_stub_call_count '^resourcePulseCockpitCheck layer-placement$')"
first_pass_summary+="/geometry-asked=$(check_stub_call_count '^resourcePulseCockpitCheck composition-geometry$')"
never_placed_pairs=()
for (( attempt = 1; attempt <= CHECK_STATE_SETTLE_ATTEMPTS; attempt++ )); do
  never_placed_pairs+=("resourcePulseCockpitCheck.layer-placement.$attempt" "$FIRST_PASS_NOT_PLACED_ANSWER")
done
first_pass_never_answers="$(answers_with first-pass-never "${never_placed_pairs[@]}")"
check_cockpit_stubbed "$first_pass_never_answers"
first_pass_summary+=" never=$(check_step_verdicts layer)"
first_pass_summary+="/$(grep -c -x -F "bad layer: $FIRST_PASS_NOT_PLACED_DETAIL" <<<"$CHECK_STUB_OUTPUT")"
first_pass_placement_asks="$(check_stub_call_count '^resourcePulseCockpitCheck layer-placement$')"
first_pass_summary+="/first-pass-placement-asked=$((first_pass_placement_asks - LAYER_READD_PLACEMENT_ASKS \
  - LOCK_PATH_PLACEMENT_ASKS))"
check "nested: check cockpit's first layer and composition steps ask again while their answer is bad, so a layer placed again just after start passes, and one never placed is bad once the waits run out" \
  "$first_pass_summary" \
  "settles=layer:ok composition:ok/placement-asked=$((FIRST_PASS_SETTLE_PLACEMENT_ASKS + LAYER_READD_PLACEMENT_ASKS + LOCK_PATH_PLACEMENT_ASKS))/geometry-asked=$FIRST_PASS_SETTLE_GEOMETRY_ASKS never=layer:bad/1/first-pass-placement-asked=$CHECK_STATE_SETTLE_ATTEMPTS"

# The composition's asks past its own step, whose places in a healthy pass were read above. A watch that cannot be
# armed is the step's answer, and nothing is read; the composition bad at the new text size at every ask is
# dropdown-text-size's fault, and a layer not placed after the lock path's enable is lock-path's: three bad steps in
# one pass, every other step ok. A watch whose Samples never come is asked KEPT_WATCH_ATTEMPTS times and could not be
# judged.
COMPOSITION_BAD_DETAIL='the kept composition is for other sizes than the measured ones'
KEPT_NONE_DETAIL='the extension keeps no composition'
KEPT_PENDING_DETAIL="0 of $KEPT_WATCH_SAMPLES Samples since the composition was noted"
# In a pass with these answers: the composition step's ask, plate-return's two, layer-readd's and layer-rebuild's two
# are the first six composition-geometry calls, so the text size's first ask is the seventh; the layer step's and layer-readd's are the
# first two layer-placement calls, so the lock path's is the third. Each is bad at every one of its asks.
TEXT_SIZE_FIRST_GEOMETRY_CALL_NUMBER=7
LOCK_PATH_PLACEMENT_CALL_NUMBER=3
composition_fault_pairs=(resourcePulseCockpitCheck.composition-kept-arm
  "{\"verdict\":\"bad\",\"detail\":\"$KEPT_NONE_DETAIL\"}")
for (( attempt = 0; attempt < CHECK_STATE_SETTLE_ATTEMPTS; attempt++ )); do
  composition_fault_pairs+=(
    "resourcePulseCockpitCheck.composition-geometry.$((TEXT_SIZE_FIRST_GEOMETRY_CALL_NUMBER + attempt))"
    "{\"verdict\":\"bad\",\"detail\":\"$COMPOSITION_BAD_DETAIL\"}"
    "resourcePulseCockpitCheck.layer-placement.$((LOCK_PATH_PLACEMENT_CALL_NUMBER + attempt))"
    "$FIRST_PASS_NOT_PLACED_ANSWER")
done
check_cockpit_stubbed "$(answers_with composition-faults "${composition_fault_pairs[@]}")"
composition_asks_summary+=" faults=$CHECK_STUB_EXIT/$(check_step_verdicts composition-kept dropdown-text-size lock-path |
  tr ' ' ',')"
composition_asks_summary+="/$(grep -c -x -F "bad composition-kept: $KEPT_NONE_DETAIL" <<<"$CHECK_STUB_OUTPUT")"
composition_asks_summary+="/$(grep -c -E "^bad dropdown-text-size: $COMPOSITION_BAD_DETAIL$" <<<"$CHECK_STUB_OUTPUT")"
composition_asks_summary+="/$(grep -c -E "^bad lock-path: $FIRST_PASS_NOT_PLACED_DETAIL$" <<<"$CHECK_STUB_OUTPUT")"
composition_asks_summary+="/reads=$(check_stub_call_count '^resourcePulseCockpitCheck composition-kept-read$')"
composition_asks_summary+="/$(grep -c -x -F 'check cockpit: 51 ok, 3 bad, 0 could not judge' <<<"$CHECK_STUB_OUTPUT")"
check_cockpit_stubbed "$(answers_with kept-watch-pending resourcePulseCockpitCheck.composition-kept-read \
  "{\"verdict\":\"pending\",\"detail\":\"$KEPT_PENDING_DETAIL\"}")"
composition_asks_summary+=" never-sampled=$CHECK_STUB_EXIT/$(check_step_verdicts composition-kept)"
composition_asks_summary+="/$(grep -c -x -F \
  "could not judge composition-kept: still waiting after $KEPT_WATCH_ATTEMPTS tries: $KEPT_PENDING_DETAIL" \
  <<<"$CHECK_STUB_OUTPUT")"
composition_asks_summary+="/reads=$(check_stub_call_count '^resourcePulseCockpitCheck composition-kept-read$')"
check "nested: check cockpit asks of the composition past its own step: the kept composition's watch armed and read for its Samples right after apps-rows, composition-geometry right after each text-scaling that is followed by one (plate-return's put-back, drawn; dropdown-text-size's, a cockpit held back allowed at the size set, not at the size put back), and layer-placement and composition-geometry after lock-path; a watch that cannot be armed reads nothing and is its step's fault, the composition bad at the new text size dropdown-text-size's, a layer not placed after the enable lock-path's, and a watch whose Samples never come could not be judged" \
  "$composition_asks_summary" \
  "after-apps-rows=[composition-kept-arm composition-kept-read ] samples=1 after-each-text-size=[drawn held-back-allowed drawn ] after-lock-path=[layer-placement composition-geometry top-bar-mark ] faults=1/composition-kept:bad,dropdown-text-size:bad,lock-path:bad/1/1/1/reads=0/1 never-sampled=2/composition-kept:unjudged/1/reads=$KEPT_WATCH_ATTEMPTS"

# The two steps' faults, each in a pass of its own.
# - layer-rebuild, the edited layout's ask bad at every one of its asks (the layer left with its old layout): the step
#   is bad, the ask was made STATE_SETTLE_ATTEMPTS times, the fixture is put back, the put-back's ask is made and the
#   later steps are judged. With these answers the pass asks composition-geometry that many times and eight more
#   (the composition step's, plate-return's two, layer-readd's, the put-back's, the text size's two and the lock
#   path's).
# - layer-note bad (no layer to note): the step is bad and edits nothing, so no request saw an edited layout.
# - A fixture the edit could not rewrite: could not be judged, the put-back's ask not made, the later steps judged.
# - A fixture with no caption to shorten (one letter): could not be judged, and nothing noted or edited.
# - composition-kept's rename that could not be written: could not be judged, the watch armed and never read, the
#   first row still waited for.
LAYER_NOT_REBUILT_DETAIL="the layer's layout is not the one the cockpit client holds"
layer_not_rebuilt_pairs=()
for (( attempt = 0; attempt < CHECK_STATE_SETTLE_ATTEMPTS; attempt++ )); do
  layer_not_rebuilt_pairs+=(
    "resourcePulseCockpitCheck.composition-geometry.$((LAYER_REBUILD_EDITED_CALL_NUMBER + attempt))"
    "{\"verdict\":\"bad\",\"detail\":\"$LAYER_NOT_REBUILT_DETAIL\"}")
done
# The other composition-geometry asks of a pass: the composition step's, plate-return's two, layer-readd's,
# layer-rebuild's put-back, the text size's two and the lock path's.
OTHER_GEOMETRY_ASKS_IN_A_PASS=8
# edited_layouts_seen prints how many composition-geometry calls of the last pass saw a fixture whose first caption
# is not start's: the copies an earlier pass left under a higher call number are not this pass's.
edited_layouts_seen() {
  local call_number call_count start_caption edited_count=0
  call_count="$(check_stub_call_count '^resourcePulseCockpitCheck composition-geometry$')"
  start_caption="$(jq -r '.state.layout.groups[0].caption' "$CHECK_RUN/state/cockpit-fixture.start.json")"
  for (( call_number = 1; call_number <= call_count; call_number++ )); do
    [[ "$(jq -r '.state.layout.groups[0].caption' "$CHECK_CALLS.fixture.composition-geometry.$call_number" 2>&1)" \
      == "$start_caption" ]] || edited_count=$((edited_count + 1))
  done
  printf '%s' "$edited_count"
}
# fixture_as_start prints whether the run's fixture is as start wrote it.
fixture_as_start() {
  cmp -s "$CHECK_RUN_FIXTURE" "$CHECK_RUN/state/cockpit-fixture.start.json" && printf restored || printf changed
}
check_cockpit_stubbed "$(answers_with layer-not-rebuilt "${layer_not_rebuilt_pairs[@]}")"
step_faults_summary="not-rebuilt=$CHECK_STUB_EXIT/$(check_step_verdicts layer-rebuild dropdown-text-size lock-path |
  tr ' ' ',')"
step_faults_summary+="/$(grep -c -x -F "bad layer-rebuild: $LAYER_NOT_REBUILT_DETAIL" <<<"$CHECK_STUB_OUTPUT")"
step_faults_summary+="/geometry-asked=$(( $(check_stub_call_count '^resourcePulseCockpitCheck composition-geometry$') \
  - OTHER_GEOMETRY_ASKS_IN_A_PASS ))/fixture=$(fixture_as_start)"
NO_LAYER_TO_NOTE_DETAIL='no cockpit layer: the cockpit is not drawn'
check_cockpit_stubbed "$(answers_with no-layer-to-note resourcePulseCockpitCheck.layer-note \
  "{\"verdict\":\"bad\",\"detail\":\"$NO_LAYER_TO_NOTE_DETAIL\"}")"
step_faults_summary+=" not-noted=$CHECK_STUB_EXIT/$(check_step_verdicts layer-rebuild)"
step_faults_summary+="/$(grep -c -x -F "bad layer-rebuild: $NO_LAYER_TO_NOTE_DETAIL" <<<"$CHECK_STUB_OUTPUT")"
step_faults_summary+="/edited-seen=$(edited_layouts_seen)/fixture=$(fixture_as_start)"
# shellcheck disable=SC2016  # Evaluated by the check's own bash.
CHECK_STUB_OVERRIDES='eval "original_$(declare -f replace_run_cockpit_fixture)"
replace_run_cockpit_fixture() {
  [[ "$2" == *"groups[0].caption |="* ]] && return 1
  original_replace_run_cockpit_fixture "$@"
}'
check_cockpit_stubbed "$CHECK_ANSWERS"
CHECK_STUB_OVERRIDES=""
step_faults_summary+=" edit-not-written=$CHECK_STUB_EXIT/$(check_step_verdicts layer-rebuild lock-path count-budgets |
  tr ' ' ',')"
step_faults_summary+="/$(grep -c -x -F "could not judge layer-rebuild: could not rewrite the run's fixture" \
  <<<"$CHECK_STUB_OUTPUT")"
step_faults_summary+="/noted=$(check_stub_call_count '^resourcePulseCockpitCheck layer-note$')"
step_faults_summary+="/edited-seen=$(edited_layouts_seen)/fixture=$(fixture_as_start)"
make_check_run yes gc-log=1 replay=1
for fixture_path in "$CHECK_RUN_FIXTURE" "$CHECK_RUN/state/cockpit-fixture.start.json"; do
  if ! jq '.state.layout.groups[0].caption = "M"' "$fixture_path" >"$fixture_path.one-letter" ||
    ! mv "$fixture_path.one-letter" "$fixture_path"; then
    fatal "cannot shorten the caption in $fixture_path"
  fi
done
check_cockpit_stubbed "$CHECK_ANSWERS" again
step_faults_summary+=" one-letter-caption=$CHECK_STUB_EXIT/$(check_step_verdicts layer-rebuild)"
step_faults_summary+="/$(grep -c -F \
  "could not judge layer-rebuild: cannot read from the run's fixture a layout to edit: " <<<"$CHECK_STUB_OUTPUT")"
step_faults_summary+="/noted=$(check_stub_call_count '^resourcePulseCockpitCheck layer-note$')"
# shellcheck disable=SC2016  # Evaluated by the check's own bash.
CHECK_STUB_OVERRIDES='eval "original_$(declare -f replace_run_cockpit_fixture)"
replace_run_cockpit_fixture() {
  [[ "$*" == *-kept ]] && return 1
  original_replace_run_cockpit_fixture "$@"
}'
check_cockpit_stubbed "$CHECK_ANSWERS"
CHECK_STUB_OVERRIDES=""
step_faults_summary+=" rename-not-written=$CHECK_STUB_EXIT/$(check_step_verdicts composition-kept hover | tr ' ' ',')"
step_faults_summary+="/$(grep -c -x -F "could not judge composition-kept: could not rewrite the run's fixture" \
  <<<"$CHECK_STUB_OUTPUT")"
step_faults_summary+="/armed=$(check_stub_call_count '^resourcePulseCockpitCheck composition-kept-arm$')"
step_faults_summary+="/reads=$(check_stub_call_count '^resourcePulseCockpitCheck composition-kept-read$')"
step_faults_summary+="/first-row-asked=$(grep -c -x -F \
  "resourcePulseCockpitCheck row-name {\"surface\":\"layer\",\"name\":\"$FIXTURE_FIRST_SESSION_BY_URGENCY_NAME\"}" \
  "$CHECK_CALL_OPTIONS")/fixture=$(fixture_as_start)"
check "nested: check cockpit's layer-rebuild is bad for a layer left with its old layout at every ask of the edited one (asked while bad, the fixture put back, its put-back asked and the later steps judged) and for no layer to note (nothing edited); could not be judged for an edit it could not write or a first caption too short to shorten (nothing noted); and composition-kept could not be judged for a rename it could not write, its watch armed and never read, the first row still waited for" \
  "$step_faults_summary" \
  "not-rebuilt=1/layer-rebuild:bad,dropdown-text-size:ok,lock-path:ok/1/geometry-asked=$CHECK_STATE_SETTLE_ATTEMPTS/fixture=restored not-noted=1/layer-rebuild:bad/1/edited-seen=0/fixture=restored edit-not-written=2/layer-rebuild:unjudged,lock-path:ok,count-budgets:ok/1/noted=1/edited-seen=0/fixture=restored one-letter-caption=2/layer-rebuild:unjudged/1/noted=0 rename-not-written=2/composition-kept:unjudged,hover:ok/1/armed=1/reads=0/first-row-asked=2/fixture=restored"

# This table's own total. The guide states it.
EXPECTED_ROWS=55

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
if (( PASS + FAIL != EXPECTED_ROWS )); then
  printf '\033[1;31m✗\033[0m row total: expected %d, ran %d — a check did not run\n' \
    "$EXPECTED_ROWS" "$((PASS + FAIL))"
  FAIL=$((FAIL + 1))
fi
(( FAIL == 0 ))
