#!/usr/bin/env bash
#
# scripts/test-resource-pulse-functional-checks.sh
# ================================================
#
# State table for what runs the cockpit's functional checks in a container: the runner
# (scripts/resource-pulse-functional-checks.sh), against a stand-in docker that records each call, and the part of it
# that runs inside the container (scripts/resource-pulse-functional-checks-in-container.sh, with
# scripts/resource-pulse-nested-wait-lib.sh), against a stand-in nested harness beside it.
# Each row runs copies of the three scripts, in a checkout of its own that holds nothing else of this one. No row
# builds an image, starts a container or starts a gnome-shell.
#
# What it cannot show: that the image builds, that docker takes the options it is given, what the checks find in a real
# GNOME Shell (a run of the runner itself shows those), and that the runner refuses root, since it is never run as root.
#
# "Could not run" is exit 2, never a pass: a missing tool, a run as root (which the runner refuses), or a stand-in that
# could not be laid out, is fatal. The table asserts its own row total. Its shared helpers and constants are
# scripts/resource-pulse-table-lib.sh's.
#
# Requires: bash, find, mkfifo, setsid, sha256sum, timeout and gjs (it makes the one socket a row needs). No network, no
# docker, no gnome-shell, no root.
#
# Usage: scripts/test-resource-pulse-functional-checks.sh

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="$(cd "$HERE/.." && pwd -P)"
TABLE_LIB="$HERE/resource-pulse-table-lib.sh"
# shellcheck source=SCRIPTDIR/resource-pulse-table-lib.sh
source "$TABLE_LIB" || { printf '\033[1;31mFATAL\033[0m: cannot source %s\n' "$TABLE_LIB" >&2; exit 2; }
start_table

require_tools find mkfifo setsid sha256sum timeout gjs
(( UID != 0 )) || fatal "run it as a plain user: the runner refuses root, so no row of its would run"

RUNNER_NAME='resource-pulse-functional-checks.sh'
IN_CONTAINER_NAME='resource-pulse-functional-checks-in-container.sh'
WAIT_LIB_NAME='resource-pulse-nested-wait-lib.sh'
NESTED_HARNESS_NAME='resource-pulse-nested.sh'
RECIPE_RELATIVE_PATH='gnome-shell/tests/nested-container/Dockerfile'
# A file the container reads of the checkout, and one it has no use for.
EXAMPLE_RELATIVE_PATH='examples/example.txt'
BUILD_OUTPUT_RELATIVE_PATH='target/build-output'
RUNNER_CACHE_FOLDER='resource-pulse-functional-checks'

# A run that takes longer hangs: it is ended, with a KILL when a TERM is not enough, and its status is timeout's.
RUN_BOUND_SECONDS=60
RUN_KILL_AFTER_SECONDS=5
# A row that sends a signal holds the stand-in under way this long, unless something ends it; a script that takes the
# signal only once the stand-in has ended is then far past the prompt end.
HELD_STAND_IN_SECONDS=20
PROMPT_END_SECONDS=10
HELD_WAIT_TENTHS=100
STAND_IN_END_WAIT_TENTHS=20

# ---------------------------------------------------------------------------
# The stand-ins. Each reads what to answer from its environment, and records
# what it was asked in the row's case folder, STAND_IN_CASE_DIR.
# ---------------------------------------------------------------------------
RUNNER_BIN="$WIRING_TMP/runner-bin"
# docker: `info`, `image inspect` (the images built so far in the case), `build`, `run`, `container inspect`, `stop` and
# `rm`. `build` and `run` edit the checkout, as someone at work in it would; `run` then lists the copy of it that it is
# given, and writes the verdict the script in the container would, for its status or as it is told. `stop` can
# send signals to the runner that called it, in the middle of the clean-up; it and the `rm` after it then end with their
# work not done where they share the runner's process group: a Ctrl-C reaches the whole group, and docker's own client
# takes an INT or a TERM it was started with ignored.
install_stub "$RUNNER_BIN" docker "$(cat <<'DOCKER_STAND_IN'
#!/usr/bin/env bash
set -uo pipefail
printf '%s\n' "$*" >>"$STAND_IN_CASE_DIR/docker-calls"
held_fifo="$STAND_IN_CASE_DIR/held"
made_container="$STAND_IN_CASE_DIR/made-container"
# The process group of a process: the third field after its name in /proc/<pid>/stat.
process_group_of() { sed 's/.*) //' "/proc/$1/stat" | cut -d' ' -f3; }
case "$1" in
  info) exit "${STAND_IN_INFO_STATUS:-0}" ;;
  container) [[ -e "$made_container" ]] ;;
  image) grep -Fxqs -- "$3" "$STAND_IN_CASE_DIR/images" ;;
  build)
    printf 'the last line of the build\n'
    printf 'an edit made during the build\n' >>"$STAND_IN_CASE_DIR/checkout/$STAND_IN_EXAMPLE_PATH"
    if [[ -n "${STAND_IN_BUILD_SECONDS:-}" ]]; then
      mkfifo "$STAND_IN_CASE_DIR/held-build"
      printf '%s' "$$" >"$STAND_IN_CASE_DIR/held-pid"
      read -r -t "$STAND_IN_BUILD_SECONDS" _ <>"$STAND_IN_CASE_DIR/held-build"
    fi
    (( ${STAND_IN_BUILD_STATUS:-0} == 0 )) || exit "$STAND_IN_BUILD_STATUS"
    while (( $# > 0 )); do
      [[ "$1" == --tag ]] && printf '%s\n' "$2" >>"$STAND_IN_CASE_DIR/images"
      shift
    done ;;
  run)
    printf '%s\n' "$@" >"$STAND_IN_CASE_DIR/run-arguments"
    mounted_checkout='' mounted_records=''
    for argument in "$@"; do
      [[ "$argument" == *:/checkout* ]] && mounted_checkout="${argument%%:*}"
      [[ "$argument" == *:/records ]] && mounted_records="${argument%%:*}"
    done
    printf 'an edit made meanwhile\n' >>"$STAND_IN_CASE_DIR/checkout/$STAND_IN_EXAMPLE_PATH"
    (cd "$mounted_checkout" && find . -type f -printf '%P\n' | sort) >"$STAND_IN_CASE_DIR/mounted-files"
    cp -- "$mounted_checkout/$STAND_IN_EXAMPLE_PATH" "$STAND_IN_CASE_DIR/mounted-example"
    if [[ -n "${STAND_IN_MAKING_SECONDS:-}" ]]; then
      # A TERM ends the client that asked, half a second later; the daemon still finishes the container it is making.
      trap 'sleep 0.5; printf "the client is gone\n" >>"$STAND_IN_CASE_DIR/docker-calls"; exit 143' TERM
      if [[ "$STAND_IN_MAKING_SECONDS" == never ]]; then
        mkfifo "$STAND_IN_CASE_DIR/never-made"
        read -r -t "$STAND_IN_HELD_SECONDS" _ <>"$STAND_IN_CASE_DIR/never-made" &
      else
        (
          trap '' TERM
          sleep "$STAND_IN_MAKING_SECONDS"
          printf 'the container is made\n' >>"$STAND_IN_CASE_DIR/docker-calls"
          : >"$made_container"
        ) &
      fi
      printf '%s' "$$" >"$STAND_IN_CASE_DIR/held-pid"
      wait
      exit 0
    fi
    if [[ -n "${STAND_IN_HELD_SECONDS:-}" ]]; then
      # Open before the table is told, so that an end written at once is not lost.
      mkfifo "$held_fifo"
      exec {held_fd}<>"$held_fifo"
      printf '%s' "$$" >"$STAND_IN_CASE_DIR/held-pid"
      read -r -t "$STAND_IN_HELD_SECONDS" -u "$held_fd" _
    fi
    run_status="${STAND_IN_RUN_STATUS:-0}"
    case "$run_status" in
      0) verdict='passed' ;;
      1) verdict='found a fault' ;;
      *) verdict='' ;;
    esac
    verdict="${STAND_IN_RUN_VERDICT-$verdict}"
    [[ -z "$verdict" ]] || printf 'cockpit: %s (stand-in)\n' "$verdict" >"$mounted_records/verdicts.txt"
    exit "$run_status" ;;
  stop | rm)
    [[ "$1" == stop ]] || rm -f -- "$made_container"
    if [[ -n "${STAND_IN_SIGNALS_DURING_STOP:-}" ]]; then
      if [[ "$1" == stop ]]; then
        for signal in $STAND_IN_SIGNALS_DURING_STOP; do kill -"$signal" "$PPID"; done
      fi
      [[ "$(process_group_of "$$")" != "$(process_group_of "$PPID")" ]] || exit 130
      printf 'the %s goes on\n' "$1" >>"$STAND_IN_CASE_DIR/docker-calls"
    fi
    # As for a container that is not there, when none is held.
    [[ -p "$held_fifo" ]] || exit 1
    printf 'end\n' 1<>"$held_fifo" ;;
  *) exit 2 ;;
esac
DOCKER_STAND_IN
)"
# shellcheck disable=SC2016  # Expanded by the stub's own bash.
install_stub "$RUNNER_BIN" nproc '#!/usr/bin/env bash
printf "%s\n" "${STAND_IN_CPU_COUNT:-16}"'
# The runner asks git nothing: what is committed makes no difference to what it copies.
# shellcheck disable=SC2016  # Expanded by the stub's own bash.
install_stub "$RUNNER_BIN" git '#!/usr/bin/env bash
printf "git %s\n" "$*" >>"$STAND_IN_CASE_DIR/git-calls"
exit 1'

# timeout, for both scripts: the limit it is given, and what it runs, recorded, then the real one.
REAL_TIMEOUT_PATH="$(command -v timeout)"
TIMEOUT_STAND_IN="#!/usr/bin/env bash
printf '%s\n' \"\${*:1:3}\" >>\"\$STAND_IN_CASE_DIR/limits\"
exec '$REAL_TIMEOUT_PATH' \"\$@\""
install_stub "$RUNNER_BIN" timeout "$TIMEOUT_STAND_IN"

CONTAINER_BIN="$WIRING_TMP/container-bin"
install_stub "$CONTAINER_BIN" timeout "$TIMEOUT_STAND_IN"
# What the container's own programs answer for environment.txt. The waits take no time.
install_stub "$CONTAINER_BIN" sleep '#!/usr/bin/env bash
exit 0'
install_stub "$CONTAINER_BIN" gnome-shell '#!/usr/bin/env bash
printf "GNOME Shell stand-in\n"'
install_stub "$CONTAINER_BIN" eglinfo '#!/usr/bin/env bash
printf "OpenGL core profile renderer: renderer stand-in\nOpenGL core profile version: none\n"'
# shellcheck disable=SC2016  # Expanded by the stub's own bash.
install_stub "$CONTAINER_BIN" dpkg-query '#!/usr/bin/env bash
printf "version of %s" "${*: -1}"'
EXPECTED_ENVIRONMENT_LINES='GNOME Shell stand-in|libmutter version of libmutter-*-0|'
EXPECTED_ENVIRONMENT_LINES+='Mesa version of libgl1-mesa-dri|renderer: renderer stand-in|'
DRAWING_LINE_COUNT=4

# The checkout each case copies: the three scripts as they are here, and beside them the stand-ins they call.
TEMPLATE_CHECKOUT="$WIRING_TMP/template-checkout"
mkdir -p "$TEMPLATE_CHECKOUT/scripts" "$TEMPLATE_CHECKOUT/${RECIPE_RELATIVE_PATH%/*}" \
  "$TEMPLATE_CHECKOUT/${EXAMPLE_RELATIVE_PATH%/*}" "$TEMPLATE_CHECKOUT/${BUILD_OUTPUT_RELATIVE_PATH%/*}" \
  || fatal "cannot lay out the fixture checkout"
cp -- "$HERE/$RUNNER_NAME" "$HERE/$IN_CONTAINER_NAME" "$HERE/$WAIT_LIB_NAME" "$TEMPLATE_CHECKOUT/scripts/" \
  || fatal "cannot copy the scripts under test"
printf 'FROM scratch\n' >"$TEMPLATE_CHECKOUT/$RECIPE_RELATIVE_PATH"
printf 'as the runner started\n' >"$TEMPLATE_CHECKOUT/$EXAMPLE_RELATIVE_PATH"
printf 'of no use to a check\n' >"$TEMPLATE_CHECKOUT/$BUILD_OUTPUT_RELATIVE_PATH"
# The nested harness: `start` makes a run directory and names it as the harness does, `eval` answers the extension's
# states in turn, then the last one again, and `check cockpit` takes a screenshot. All but `start` answer only for the
# run `start` made.
install_stub "$TEMPLATE_CHECKOUT/scripts" "$NESTED_HARNESS_NAME" "$(cat <<'NESTED_STAND_IN'
#!/usr/bin/env bash
set -uo pipefail
calls="$STAND_IN_CASE_DIR/check-calls"
start_run() {
  local run_path
  printf '%s\n' "${RESOURCE_PULSE_NESTED_LIFETIME_SECONDS:-none}" >"$STAND_IN_CASE_DIR/run-lifetime"
  run_path="$(mktemp -d "$RESOURCE_PULSE_NESTED_BASE/rpn.XXXXXXXX")" || exit 2
  mkdir "$run_path/log" "$run_path/state" "$run_path/shots" "$run_path/home"
  printf 'what the shell logged\n' >"$run_path/log/shell.log"
  printf 'a value\n' >"$run_path/state/run.values"
  printf 'a setting\n' >"$run_path/home/setting"
  if [[ -n "${STAND_IN_SOCKET:-}" ]]; then
    cp -a -- "$STAND_IN_SOCKET" "$run_path/state/control.socket"
    mkfifo "$run_path/state/control.pipe"
  fi
  printf '%s' "$run_path" >"$STAND_IN_CASE_DIR/run-path"
  if [[ "${STAND_IN_START_STATUS:-0}" != 0 ]]; then
    printf 'resource-pulse-nested: the shell did not answer\n' >&2
    exit "$STAND_IN_START_STATUS"
  fi
  printf 'resource-pulse-nested: running for at most 1 s; run directory: %s\n' "$run_path" >&2
  printf 'resource-pulse-nested: with more than one run live: export RESOURCE_PULSE_NESTED_DIR=%s\n' \
    "$run_path" >&2
}
answer_extension_state() {
  local -a states
  local asked_count
  read -r -a states <<<"${STAND_IN_EXTENSION_STATES:-1}"
  asked_count="$(grep -c '^eval' "$calls")"
  (( asked_count < ${#states[@]} )) || asked_count=$(( ${#states[@]} - 1 ))
  printf 'eval: %s\n' "${states[asked_count]}" >>"$calls"
  [[ "${states[asked_count]}" != unanswered ]] || exit 1
  printf '%s\n' "${states[asked_count]}"
}
check_cockpit() {
  local step_counts="${STAND_IN_COCKPIT_COUNTS-3 ok, 0 bad, 0 could not judge}"
  printf 'a screenshot\n' >"$RESOURCE_PULSE_NESTED_DIR/shots/cockpit-1.png"
  printf 'ok cards\n'
  if [[ -n "${STAND_IN_HELD_SECONDS:-}" ]]; then
    mkfifo "$STAND_IN_CASE_DIR/held"
    printf '%s' "$$" >"$STAND_IN_CASE_DIR/held-pid"
    read -r -t "$STAND_IN_HELD_SECONDS" _ <>"$STAND_IN_CASE_DIR/held"
  fi
  [[ -z "$step_counts" ]] || printf 'check cockpit: %s\n' "$step_counts"
  exit "${STAND_IN_COCKPIT_STATUS:-0}"
}
if [[ "$1" == start ]]; then
  printf '%s\n' "$*" >>"$calls"
  start_run
  exit 0
fi
if [[ "${RESOURCE_PULSE_NESTED_DIR:-}" != "$(<"$STAND_IN_CASE_DIR/run-path")" ]]; then
  printf '%s, of no run\n' "$1" >>"$calls"
  exit 2
fi
case "$1" in
  eval)
    [[ "$2" == "$STAND_IN_STATE_EXPRESSION" ]] || { printf 'eval of something else\n' >>"$calls"; exit 2; }
    answer_extension_state ;;
  check) printf '%s\n' "$*" >>"$calls"; check_cockpit ;;
  stop) printf '%s\n' "$*" >>"$calls"; : >"$RESOURCE_PULSE_NESTED_DIR/state/ended" ;;
  *) printf '%s\n' "$*" >>"$calls" ;;
esac
NESTED_STAND_IN
)"
EXTENSION_STATE_EXPRESSION="Main.extensionManager.lookup('$EXTENSION_UUID')?.state"

# ---------------------------------------------------------------------------
# The cases: a row's checkout, caches, records and what its stand-ins recorded.
# ---------------------------------------------------------------------------
# new_case <name>: makes the case folder CASE_DIR, with a checkout, a home, a cache, a runtime folder and an empty
# records folder. A name already used is fatal: what the earlier case left would answer for the new one.
new_case() {
  CASE_DIR="$WIRING_TMP/case-$1"
  [[ ! -e "$CASE_DIR" ]] || fatal "two cases are named $1"
  if ! mkdir -p "$CASE_DIR/home" "$CASE_DIR/cache" "$CASE_DIR/runtime" "$CASE_DIR/records" ||
    ! cp -a -- "$TEMPLATE_CHECKOUT" "$CASE_DIR/checkout"; then
    fatal "cannot lay out the case $1"
  fi
}
# set_runner_command <case folder> [argument…] puts in SCRIPT_COMMAND the case's copy of the runner, and
# set_container_command <case folder> <check>… that of the script in the container, each with its environment: the
# stand-ins first on PATH, every folder the case's own, and behind the barrier.
set_runner_command() {
  local case_dir="$1"
  shift
  SCRIPT_COMMAND=(env "${LIVE_SETTINGS_BARRIER[@]}" HOME="$case_dir/home" XDG_CACHE_HOME="$case_dir/cache"
    PATH="$RUNNER_BIN:$PATH" STAND_IN_CASE_DIR="$case_dir" STAND_IN_EXAMPLE_PATH="$EXAMPLE_RELATIVE_PATH"
    "$case_dir/checkout/scripts/$RUNNER_NAME" "$@")
}
set_container_command() {
  local case_dir="$1"
  shift
  SCRIPT_COMMAND=(env "${LIVE_SETTINGS_BARRIER[@]}" HOME="$case_dir/home" XDG_RUNTIME_DIR="$case_dir/runtime"
    PATH="$CONTAINER_BIN:$PATH" STAND_IN_CASE_DIR="$case_dir" STAND_IN_STATE_EXPRESSION="$EXTENSION_STATE_EXPRESSION"
    "$case_dir/checkout/scripts/$IN_CONTAINER_NAME" "$case_dir/records" "$@")
}
# run_runner <case folder> [argument…] and run_in_container <case folder> <check>…: that script, run to its end; its
# lines go to the case's output file and its status to the case's status file.
run_runner() { set_runner_command "$@"; run_script_to_its_end "$1"; }
run_in_container() { set_container_command "$@"; run_script_to_its_end "$1"; }
run_script_to_its_end() {
  timeout --kill-after="$RUN_KILL_AFTER_SECONDS" "$RUN_BOUND_SECONDS" "${SCRIPT_COMMAND[@]}" \
    </dev/null >"$1/output" 2>&1
  printf '%s' "$?" >"$1/status"
}
# joined_lines <file>: the file's lines, each with a "|" after it; "no file" without one.
joined_lines() { [[ -f "$1" ]] && tr '\n' '|' <"$1" || printf 'no file'; }
# leftovers <case folder>: what the runner's cache holds, for a case whose records go elsewhere: a copy not removed.
leftovers() { find "$1/cache/$RUNNER_CACHE_FOLDER" -mindepth 1 -maxdepth 1 -printf '%f '; }
# building_calls <case folder>: the first word of each docker call that builds or runs, in order.
building_calls() { grep -oE '^(build|run)\b' "$1/docker-calls" 2>/dev/null | tr '\n' ' '; }
# image_of <checkout>: the image's name for the recipe there, as it is now, and this user.
IMAGE_TAG_LENGTH=12
image_of() {
  local recipe_sum
  recipe_sum="$(sha256sum "$1/$RECIPE_RELATIVE_PATH")" || fatal "cannot read the recipe in $1"
  printf 'resource-pulse-nested-shell:%s-%s' "${recipe_sum:0:IMAGE_TAG_LENGTH}" "$UID"
}
# container_options <case folder> <image>: the options `docker run` was given before the image, each with its value,
# sorted, a "|" after each; the two numbers in the container's name and the copy's random letters are left out.
container_options() {
  local argument
  local -a option_lines=()
  while IFS= read -r argument; do
    [[ "$argument" != "$2" ]] || break
    case "$argument" in
      run) ;;
      --*) option_lines+=("$argument") ;;
      *) (( ${#option_lines[@]} > 0 )) && option_lines[-1]+=" $argument" ;;
    esac
  done <"$1/run-arguments"
  printf '%s\n' "${option_lines[@]}" | LC_ALL=C sort | tr '\n' '|' |
    sed -E 's/(--name [a-z-]+)-[0-9]+-[0-9]+\|/\1-<pid>-<random>|/; s#/checkout\.[A-Za-z0-9]{6}:#/<copy>:#'
}
# container_command <case folder> <image>: what `docker run` was told to run in the image.
container_command() { sed -n "\\|^$2\$|,\$p" "$1/run-arguments" | tail -n +2 | tr '\n' ' '; }

# is_stand_in_running <pid> <script>: whether that process is still the stand-in, by the script its bash holds open.
is_stand_in_running() { [[ "$(readlink "/proc/$1/fd/255" 2>/dev/null)" == "$2" ]]; }
# end_with_signal <signal> <case folder> <held stand-in's script>: starts SCRIPT_COMMAND, waits until the stand-in is
# held, sends the script the signal once and waits for its end. Prints its status, whether it ended promptly, and
# whether the stand-in ended with it. The script has the three signals at their defaults, as from a terminal: a script
# cannot trap a signal it was started with ignored, bash starts what it runs in the background with INT ignored, and
# nohup starts this table with HUP ignored.
end_with_signal() {
  local signal="$1" case_dir="$2" stand_in_script="$3" script_pid stand_in_pid='' script_status tenth
  local signalled_at_seconds promptness=late stand_in_fate=running
  env --default-signal=HUP,INT,TERM "${SCRIPT_COMMAND[@]}" </dev/null >"$case_dir/output" 2>&1 &
  script_pid=$!
  for (( tenth = 0; tenth < HELD_WAIT_TENTHS; tenth++ )); do
    [[ ! -s "$case_dir/held-pid" ]] || { stand_in_pid="$(<"$case_dir/held-pid")"; break; }
    sleep 0.1
  done
  [[ -n "$stand_in_pid" ]] && register_stand_in "$stand_in_pid" "$stand_in_script"
  signalled_at_seconds=$SECONDS
  kill -"$signal" "$script_pid" 2>/dev/null
  wait "$script_pid"
  script_status=$?
  (( SECONDS - signalled_at_seconds > PROMPT_END_SECONDS )) || promptness=promptly
  for (( tenth = 0; tenth < STAND_IN_END_WAIT_TENTHS; tenth++ )); do
    is_stand_in_running "$stand_in_pid" "$stand_in_script" || { stand_in_fate=ended; break; }
    sleep 0.1
  done
  [[ -n "$stand_in_pid" ]] || stand_in_fate='never started'
  printf 'exit=%s %s, what was under way %s' "$script_status" "$promptness" "$stand_in_fate"
}

printf '\nthe runner (scripts/%s), against a stand-in docker\n' "$RUNNER_NAME"
new_case no-image
NO_IMAGE_CASE="$CASE_DIR"
NO_IMAGE_REFERENCE="$(image_of "$NO_IMAGE_CASE/checkout")"
run_runner "$NO_IMAGE_CASE" --records "$NO_IMAGE_CASE/records"
EXPECTED_BUILD_CALL="build --network host --build-arg TESTER_UID=$UID --tag $NO_IMAGE_REFERENCE"
EXPECTED_BUILD_CALL+=" --file $NO_IMAGE_CASE/checkout/$RECIPE_RELATIVE_PATH"
EXPECTED_BUILD_CALL+=" $NO_IMAGE_CASE/checkout/${RECIPE_RELATIVE_PATH%/*}"
EXPECTED_CONTAINER_COMMAND="/checkout/scripts/$IN_CONTAINER_NAME /records cockpit "
check "with no image it builds one from the recipe, for the caller's user id, then runs the check in it: exit 0" \
  "exit=$(<"$NO_IMAGE_CASE/status") [$(grep '^build' "$NO_IMAGE_CASE/docker-calls")] then [$(
    container_command "$NO_IMAGE_CASE" "$NO_IMAGE_REFERENCE")] in order: $(building_calls "$NO_IMAGE_CASE")" \
  "exit=0 [$EXPECTED_BUILD_CALL] then [$EXPECTED_CONTAINER_COMMAND] in order: build run "

# 3 CPUs, or as many as the machine has, 4 GiB and no swap (the two memory limits are one), and 2048 tasks. It is the
# whole list, so that a device, a bus, a runtime folder, a variable or a third volume handed to the container is a
# fault here, whatever its name. The one runtime folder named is the container's own, in its memory.
EXPECTED_CONTAINER_OPTIONS=(
  '--cap-drop ALL'
  '--cpus 3'
  '--init'
  '--memory 4g'
  '--memory-swap 4g'
  '--name resource-pulse-functional-checks-<pid>-<random>'
  '--network none'
  '--oom-score-adj 500'
  '--pids-limit 2048'
  '--rm'
  '--security-opt no-new-privileges'
  '--shm-size 512m'
  '--tmpfs /tmp'
  "--tmpfs /run/user/$UID:uid=$UID,gid=$UID,mode=700"
  "--volume $NO_IMAGE_CASE/cache/$RUNNER_CACHE_FOLDER/<copy>:/checkout:ro"
  "--volume $NO_IMAGE_CASE/records:/records"
)
new_case two-cpus
TWO_CPUS_CASE="$CASE_DIR"
STAND_IN_CPU_COUNT=2 run_runner "$TWO_CPUS_CASE" --records "$TWO_CPUS_CASE/records"
TWO_CPUS_OPTIONS="$(container_options "$TWO_CPUS_CASE" "$NO_IMAGE_REFERENCE")"
check "the container: no network, no capability, its limits, two volumes (the checkout's read-only), nothing else" \
  "$(container_options "$NO_IMAGE_CASE" "$NO_IMAGE_REFERENCE") $(grep -o -- '--cpus [0-9.]*' <<<"$TWO_CPUS_OPTIONS")" \
  "$(printf '%s\n' "${EXPECTED_CONTAINER_OPTIONS[@]}" | LC_ALL=C sort | tr '\n' '|') --cpus 2"

new_case image-reuse
REUSE_CASE="$CASE_DIR"
FIRST_IMAGE="$(image_of "$REUSE_CASE/checkout")"
# image_run [argument…]: one more run of the case; prints its status, and whether and with which options it built.
image_run() {
  local build_call rebuild_options='' built_image='none'
  rm -f -- "$REUSE_CASE/docker-calls"
  run_runner "$REUSE_CASE" "$@"
  if build_call="$(grep '^build' "$REUSE_CASE/docker-calls")"; then
    built_image="$(sed -E 's/.* --tag ([^ ]+) .*/\1/' <<<"$build_call")"
    [[ "$build_call" != *' --no-cache --pull '* ]] || rebuild_options=' without the cache, its base pulled'
  fi
  printf 'exit=%s built=%s%s; ' "$(<"$REUSE_CASE/status")" "$built_image" "$rebuild_options"
}
image_runs="$(image_run; image_run; image_run --rebuild)"
printf 'LABEL changed=yes\n' >>"$REUSE_CASE/checkout/$RECIPE_RELATIVE_PATH"
CHANGED_IMAGE="$(image_of "$REUSE_CASE/checkout")"
[[ "$CHANGED_IMAGE" != "$FIRST_IMAGE" ]] || fatal "the changed recipe has the same image name as the first one"
image_runs+="$(image_run; image_run)"
expected_image_runs="exit=0 built=$FIRST_IMAGE; exit=0 built=none; "
expected_image_runs+="exit=0 built=$FIRST_IMAGE without the cache, its base pulled; "
expected_image_runs+="exit=0 built=$CHANGED_IMAGE; exit=0 built=none; "
check "the image there is used again, --rebuild builds it from a new base with no cache, a changed recipe is another" \
  "$image_runs" "$expected_image_runs"

# The five runs above named no folder for their records.
records_lines="$(sed -n 's/^records: //p' "$REUSE_CASE/output" | sort | uniq -c | sed -E 's/^ +//')"
default_records_folders="$(find "$REUSE_CASE/cache/$RUNNER_CACHE_FOLDER" -mindepth 1 -maxdepth 1 -type d | wc -l)"
last_records_path="${records_lines#* }"
check "with no --records each run has a new folder of its own in the cache, its path printed at both ends" \
  "folders=$default_records_folders printed=${records_lines%% *} in=${last_records_path%/*} there=$(
    [[ -d "$last_records_path" ]] && printf yes)" \
  "folders=5 printed=2 in=$REUSE_CASE/cache/$RUNNER_CACHE_FOLDER there=yes"

new_case checkout-copy
COPY_CASE="$CASE_DIR"
printf 'a change not committed\n' >>"$COPY_CASE/checkout/$EXAMPLE_RELATIVE_PATH"
run_runner "$COPY_CASE" --records "$COPY_CASE/records"
expected_mounted_files="$(cd "$COPY_CASE/checkout" && find examples gnome-shell scripts -type f | sort | tr '\n' '|')"
expected_mounted_example='as the runner started|a change not committed|'
# git is never asked, so a change not committed cannot be told from any other; an edit made meanwhile is not there.
check "the container sees the files on disk as the runner started, in the folders the checks read; the copy goes" \
  "[$(joined_lines "$COPY_CASE/mounted-example")] [$(joined_lines "$COPY_CASE/mounted-files")] git=$(
    joined_lines "$COPY_CASE/git-calls") left=[$(leftovers "$COPY_CASE")]" \
  "[$expected_mounted_example] [$expected_mounted_files] git=no file left=[]"

# docker's own statuses among them: 125 when the container could not be made, 137 when it was killed.
status_summary="" expected_status_summary=""
for container_status in 0 1 2 125 137; do
  new_case "container-status-$container_status"
  STAND_IN_RUN_STATUS="$container_status" run_runner "$CASE_DIR" --records "$CASE_DIR/records"
  status_summary+="$container_status:$(<"$CASE_DIR/status")"
  status_summary+="$(grep -o 'ended with status.*' "$CASE_DIR/output") "
  case "$container_status" in
    0 | 1 | 2) expected_status_summary+="$container_status:$container_status " ;;
    *) expected_status_summary+="$container_status:2ended with status $container_status: not judged " ;;
  esac
done
check "the container's 0, 1 and 2 are the runner's own, with its verdict; any other status is 2, and it says which" \
  "$status_summary" "$expected_status_summary"

# borne_out <status> <verdict>: the runner's own status, for a container that ends with that status and leaves that
# verdict on the cockpit's check, or none.
borne_out() {
  new_case "container-status-$1-verdict-${2// /-}"
  STAND_IN_RUN_STATUS="$1" STAND_IN_RUN_VERDICT="$2" run_runner "$CASE_DIR" --records "$CASE_DIR/records"
  printf '%s with "%s": exit=%s %s; ' "$1" "$2" "$(<"$CASE_DIR/status")" "$(grep -o 'which no .*' "$CASE_DIR/output")"
}
NOT_BORNE_OUT='exit=2 which no verdict bears out: not judged; '
expected_not_borne_out="0 with \"\": ${NOT_BORNE_OUT}0 with \"found a fault\": $NOT_BORNE_OUT"
expected_not_borne_out+="1 with \"\": ${NOT_BORNE_OUT}1 with \"passed\": $NOT_BORNE_OUT"
check "a 0 or a 1 that the verdicts in the records do not bear out is 2: docker's own client also ends with 1" \
  "$(borne_out 0 ''; borne_out 0 'found a fault'; borne_out 1 ''; borne_out 1 passed)" "$expected_not_borne_out"

new_case build-fails
BUILD_FAILS_CASE="$CASE_DIR"
STAND_IN_BUILD_STATUS=1 run_runner "$BUILD_FAILS_CASE" --records "$BUILD_FAILS_CASE/records"
BUILD_LOG_PATH="$BUILD_FAILS_CASE/records/image-build.txt"
expected_build_failure='exit=2 build [the last line of the build|'
expected_build_failure+="functional checks: the image did not build: $BUILD_LOG_PATH|] kept=the last line of the build|"
check "a build that fails is exit 2, shows the end of its log, which the records keep, and runs no container" \
  "exit=$(<"$BUILD_FAILS_CASE/status") $(building_calls "$BUILD_FAILS_CASE")[$(
    tail -2 "$BUILD_FAILS_CASE/output" | tr '\n' '|')] kept=$(joined_lines "$BUILD_LOG_PATH")" \
  "$expected_build_failure"

# refusal <case name> <argument>…: the runner's status, what it built or ran, and its last line.
refusal() {
  local case_name="$1"
  shift
  new_case "refused-$case_name"
  printf 'of another run\n' >"$CASE_DIR/records/verdicts.txt"
  run_runner "$CASE_DIR" "${@//@records@/"$CASE_DIR/records"}"
  printf '%s: exit=%s started=[%s] %s; ' "$case_name" "$(<"$CASE_DIR/status")" "$(building_calls "$CASE_DIR")" \
    "$(tail -1 "$CASE_DIR/output" | sed "s#$CASE_DIR/##")"
}
new_case refused-no-home
SCRIPT_COMMAND=(env -u HOME -u XDG_CACHE_HOME "${LIVE_SETTINGS_BARRIER[@]}" PATH="$RUNNER_BIN:$PATH"
  STAND_IN_CASE_DIR="$CASE_DIR" "$CASE_DIR/checkout/scripts/$RUNNER_NAME")
run_script_to_its_end "$CASE_DIR"
no_home_refusal="no-home: exit=$(<"$CASE_DIR/status") started=[$(building_calls "$CASE_DIR")] $(
  tail -1 "$CASE_DIR/output")"
refusals="$(refusal records-in-use --records @records@; refusal unknown-word cockpit panel
  refusal records-of-nothing --records; STAND_IN_INFO_STATUS=1 refusal no-daemon)"
REFUSED='exit=2 started=[] functional checks:'
expected_refusals="records-in-use: $REFUSED the records folder records is not empty; "
expected_refusals+="unknown-word: $REFUSED no such check or option: panel; "
expected_refusals+="records-of-nothing: $REFUSED --records takes a folder; "
expected_refusals+="no-daemon: $REFUSED the docker daemon does not answer this user; "
expected_refusals+="no-home: $REFUSED HOME or XDG_CACHE_HOME has to name a folder"
check "exit 2, nothing started: a records folder in use or not named, an unknown word, no daemon, no home folder" \
  "$refusals$no_home_refusal" "$expected_refusals"

# calls_after_run <case folder>: the docker calls after `run`, a "|" after each, the container's name as <container>
# where it is the one `run` was given.
calls_after_run() {
  local container_name
  container_name="$(grep -A1 -x -- --name "$1/run-arguments" | tail -1)"
  sed '1,/^run /d' "$1/docker-calls" | sed "s/ $container_name\$/ <container>/" | tr '\n' '|'
}
# signalled_runner <signal> <case name>: a runner that takes it while the container runs: how it ends, its last docker
# calls, and what it leaves.
signalled_runner() {
  new_case "$2"
  set_runner_command "$CASE_DIR" --records "$CASE_DIR/records"
  printf '%s: %s; calls=%s left=[%s]; ' "$1" \
    "$(STAND_IN_HELD_SECONDS="$HELD_STAND_IN_SECONDS" end_with_signal "$1" "$CASE_DIR" "$RUNNER_BIN/docker")" \
    "$(calls_after_run "$CASE_DIR")" "$(leftovers "$CASE_DIR")"
}
# The 6 s are the container's, to keep the records of the check under way.
ENDED_CLEANLY='promptly, what was under way ended; calls=stop -t 6 <container>|rm --force <container>| left=[]; '
check "a TERM, an INT or a HUP while the container runs stops it, removes it and the copy, and ends promptly" \
  "$(signalled_runner TERM runner-term; signalled_runner INT runner-int; signalled_runner HUP runner-hup)" \
  "TERM: exit=143 ${ENDED_CLEANLY}INT: exit=130 ${ENDED_CLEANLY}HUP: exit=129 $ENDED_CLEANLY"
calls_that_went_on='stop -t 6 <container>|the stop goes on|rm --force <container>|the rm goes on|'
check "signals during the clean-up, to docker's stop and rm too, cut nothing short: the container and the copy go" \
  "$(STAND_IN_SIGNALS_DURING_STOP='HUP TERM INT' signalled_runner HUP runner-hup-then-more)" \
  "HUP: exit=129 promptly, what was under way ended; calls=$calls_that_went_on left=[]; "
# Read by the runner's bash before its first line (BASH_ENV): it sends the runner a TERM, once, right before a command
# of one of its functions, STAND_IN_TERM_MOMENT: a pattern for "<function>: <command>".
TERM_SENDER="$WIRING_TMP/term-sender.sh"
cat >"$TERM_SENDER" <<'TERM_SENDER' || fatal 'cannot write what sends the runner a TERM'
set -o functrace
send_term_at_its_moment() {
  # shellcheck disable=SC2053  # A pattern.
  [[ "$1" == $STAND_IN_TERM_MOMENT ]] || return 0
  trap - DEBUG
  printf 'a TERM\n' >>"$STAND_IN_CASE_DIR/docker-calls"
  kill -TERM "$$"
}
trap 'send_term_at_its_moment "${FUNCNAME[0]:-}: $BASH_COMMAND"' DEBUG
TERM_SENDER
# The clean-up's first command: no signal is ignored yet, unless the trap of an earlier one did so.
CLEAN_UP_START='clean_up: *'
new_case runner-term-at-its-end
TERM_AT_END_CASE="$CASE_DIR"
BASH_ENV="$TERM_SENDER" STAND_IN_TERM_MOMENT="$CLEAN_UP_START" \
  run_runner "$TERM_AT_END_CASE" --records "$TERM_AT_END_CASE/records"
term_after_hup="$(BASH_ENV="$TERM_SENDER" STAND_IN_TERM_MOMENT="$CLEAN_UP_START" \
  signalled_runner HUP runner-hup-then-term-at-once)"
term_at_end="at its end: exit=$(<"$TERM_AT_END_CASE/status") calls=$(calls_after_run "$TERM_AT_END_CASE")"
WHOLE_CLEAN_UP='calls=a TERM|stop -t 6 <container>|rm --force <container>|'
check "a signal as the clean-up starts skips none of it, after another signal and at the runner's own end" \
  "$term_after_hup$term_at_end left=[$(leftovers "$TERM_AT_END_CASE")]" \
  "HUP: exit=129 promptly, what was under way ended; $WHOLE_CLEAN_UP left=[]; $(
    )at its end: exit=143 $WHOLE_CLEAN_UP left=[]"
# docker, left to itself, would make the container a second after it was started: over when the last call is read. Here
# the TERM can come before it was asked to, and the runner then looks for a container that never comes.
new_case runner-term-before-pid-kept
BEFORE_PID_CASE="$CASE_DIR"
MAKING_SECONDS=1
BASH_ENV="$TERM_SENDER" STAND_IN_TERM_MOMENT='run_container: DOCKER_CLIENT_PID=$!' \
  STAND_IN_MAKING_SECONDS="$MAKING_SECONDS" run_runner "$BEFORE_PID_CASE" --records "$BEFORE_PID_CASE/records"
sleep "$(( MAKING_SECONDS + 1 ))"
check "a TERM right after docker was started, its process id not kept yet, ends it too: the last call is the removal" \
  "exit=$(<"$BEFORE_PID_CASE/status") sent=$(grep -c '^a TERM$' "$BEFORE_PID_CASE/docker-calls") last=$(
    tail -1 "$BEFORE_PID_CASE/docker-calls" | cut -d' ' -f1-2) left=[$(leftovers "$BEFORE_PID_CASE")]" \
  'exit=143 sent=1 last=rm --force left=[]'

new_case runner-term-while-building
BUILDING_TERM_CASE="$CASE_DIR"
set_runner_command "$BUILDING_TERM_CASE" --records "$BUILDING_TERM_CASE/records"
building_term_end="$(STAND_IN_BUILD_SECONDS="$HELD_STAND_IN_SECONDS" \
  end_with_signal TERM "$BUILDING_TERM_CASE" "$RUNNER_BIN/docker")"
check "a TERM while the image is built ends the build too, promptly, runs no container and leaves no copy" \
  "$building_term_end; $(building_calls "$BUILDING_TERM_CASE")left=[$(leftovers "$BUILDING_TERM_CASE")]" \
  "exit=143 promptly, what was under way ended; build left=[]"

# calls_while_making <case folder>: the docker calls after `run`, the same ones in a row as one with their number.
calls_while_making() {
  sed '1,/^run /d' "$1/docker-calls" | sed -E 's/^(stop|rm) .*/\1/; s/^container inspect .*/look/' | uniq -c |
    sed -E 's/^ +1 //; s/^ +([0-9]+) look/\1 looks/' | tr '\n' '|'
}
new_case runner-term-while-making
MAKING_TERM_CASE="$CASE_DIR"
set_runner_command "$MAKING_TERM_CASE" --records "$MAKING_TERM_CASE/records"
making_term_end="$(STAND_IN_MAKING_SECONDS=2 end_with_signal TERM "$MAKING_TERM_CASE" "$RUNNER_BIN/docker")"
check "a TERM while the container is still being made leaves none: it is looked for until it is there, then removed" \
  "$making_term_end; calls=$(calls_while_making "$MAKING_TERM_CASE" | sed -E 's/[0-9]+ looks/look/') left=$(
    [[ -e "$MAKING_TERM_CASE/made-container" ]] && printf 'a container')" \
  "exit=143 promptly, what was under way ended; $(
    )calls=stop|rm|the client is gone|look|the container is made|look|rm| left="


# The runner's waits take no time here, and nothing else in the row depends on one.
NO_WAIT_BIN="$WIRING_TMP/no-wait-bin"
install_stub "$NO_WAIT_BIN" sleep '#!/usr/bin/env bash
exit 0'
new_case runner-term-never-made
NEVER_MADE_CASE="$CASE_DIR"
PATH="$NO_WAIT_BIN:$PATH" set_runner_command "$NEVER_MADE_CASE" --records "$NEVER_MADE_CASE/records"
never_made_end="$(STAND_IN_MAKING_SECONDS=never STAND_IN_HELD_SECONDS="$HELD_STAND_IN_SECONDS" \
  end_with_signal TERM "$NEVER_MADE_CASE" "$RUNNER_BIN/docker")"
sed -i '/^the client is gone$/d' "$NEVER_MADE_CASE/docker-calls"
check "a container that is never made after all is looked for 20 times, no more: the runner still ends" \
  "$never_made_end; calls=$(calls_while_making "$NEVER_MADE_CASE") left=[$(leftovers "$NEVER_MADE_CASE")]" \
  "exit=143 promptly, what was under way ended; calls=stop|rm|20 looks|rm| left=[]"

printf '\nin the container (scripts/%s), against a stand-in harness\n' "$IN_CONTAINER_NAME"
# A socket, which only a program that listens can make: the stand-in harness puts a copy of it, and a pipe, in the state
# of the run whose records a row reads. It is made by its name alone, since a socket's path must be short.
SOCKET_NAME='control.socket'
(cd "$WIRING_TMP" && env "${LIVE_SETTINGS_BARRIER[@]}" timeout "$GLUE_PARSE_TIMEOUT_SECONDS" gjs -c "
  const {Gio} = imports.gi;
  new Gio.SocketListener().add_address(Gio.UnixSocketAddress.new('$SOCKET_NAME'), Gio.SocketType.STREAM,
    Gio.SocketProtocol.DEFAULT, null);") || fatal "gjs could not make a socket"
[[ -S "$WIRING_TMP/$SOCKET_NAME" ]] || fatal "gjs left no socket at $WIRING_TMP/$SOCKET_NAME"

# verdict_lines <file>: the verdicts, without the seconds each check took.
verdict_lines() { sed -E 's/, [0-9]+ s$//' "$1" | tr '\n' '|'; }
new_case pass
PASS_CASE="$CASE_DIR"
STAND_IN_EXTENSION_STATES='unanswered 3 1' STAND_IN_SOCKET="$WIRING_TMP/$SOCKET_NAME" \
  run_in_container "$PASS_CASE" cockpit
PASS_VERDICTS='cockpit: passed (check cockpit: 3 ok, 0 bad, 0 could not judge)|'
# Over the 900 s the check itself is given.
EXPECTED_RUN_LIFETIME_SECONDS=1200
START_CALL='start --gc-log --replay --checks fixture'
PASS_CALLS="$START_CALL|eval: unanswered|eval: 3|eval: 1|check cockpit --no-budgets|stop|"
pass_summary="exit=$(<"$PASS_CASE/status") lifetime=$(<"$PASS_CASE/run-lifetime")"
pass_summary+=" calls=$(joined_lines "$PASS_CASE/check-calls")"
pass_summary+=" verdicts=$(verdict_lines "$PASS_CASE/records/verdicts.txt")"
pass_summary+=" shown=$(grep -c '^ok cards$' "$PASS_CASE/output")"
pass_summary+=" printed last=$(verdict_lines <(tail -1 "$PASS_CASE/output"))"
expected_pass_summary="exit=0 lifetime=$EXPECTED_RUN_LIFETIME_SECONDS calls=$PASS_CALLS verdicts=$PASS_VERDICTS"
expected_pass_summary+=" shown=1 printed last=$PASS_VERDICTS"
check "the check passes: asked once the extension's state reads 1, its lines shown, its run stopped; exit 0" \
  "$pass_summary" \
  "$expected_pass_summary"

# kept_run_files <case folder>: each file the records keep of the nested runs, with its type, the run's random letters
# left out.
kept_run_files() {
  find "$1/records/nested-runs" -mindepth 1 ! -type d -printf '%y %P\n' 2>/dev/null | LC_ALL=C sort |
    sed -E 's#rpn\.[A-Za-z0-9]{8}/#<run>/#' | tr '\n' '|'
}
KEPT_LOG='f <run>/log/shell.log|'
KEPT_SHOT='f <run>/shots/cockpit-1.png|'
KEPT_VALUES='f <run>/state/run.values|'
KEPT_AFTER_A_CHECK="$KEPT_LOG${KEPT_SHOT}f <run>/state/ended|$KEPT_VALUES"
records_summary="$(head -"$DRAWING_LINE_COUNT" "$PASS_CASE/records/environment.txt" | tr '\n' '|')"
records_summary+=" cockpit=$(find "$PASS_CASE/records/cockpit" -type f -printf '%f\n' | LC_ALL=C sort | tr '\n' '|')"
records_summary+=" lines=$(joined_lines "$PASS_CASE/records/cockpit/check.txt") run=$(kept_run_files "$PASS_CASE")"
expected_records_summary="$EXPECTED_ENVIRONMENT_LINES cockpit=check.txt|cockpit-1.png|start.txt|stop.txt|"
expected_records_summary+=" lines=ok cards|check cockpit: 3 ok, 0 bad, 0 could not judge| run=$KEPT_AFTER_A_CHECK"
check "the records: what drew, the check's lines and shots, and the run's log, state and shots, no socket or pipe" \
  "$records_summary" "$expected_records_summary"

# The counts a closing line carries, and what stands for a check that printed none.
ALL_OK_COUNTS='3 ok, 0 bad, 0 could not judge'
ONE_BAD_COUNTS='2 ok, 1 bad, 0 could not judge'
ONE_UNJUDGED_COUNTS='2 ok, 0 bad, 1 could not judge'
NOTHING_JUDGED_COUNTS='0 ok, 0 bad, 0 could not judge'
NO_CLOSING_LINE=''
# A name that is no check's: asked for beside the cockpit's, it is a second check that could not be judged.
UNKNOWN_CHECK=no-such-check
# start_verdict_case <name> <cockpit's status> <its counts> <check>…: those checks, in the background beside the other
# cases of the row, since a run can wait a second for each check's lines to be shown.
start_verdict_case() {
  local cockpit_status="$2" cockpit_counts="$3"
  new_case "verdict-$1"
  shift 3
  STAND_IN_COCKPIT_STATUS="$cockpit_status" STAND_IN_COCKPIT_COUNTS="$cockpit_counts" \
    run_in_container "$CASE_DIR" "$@" &
}
# verdict_of <name>: the case's status and its verdicts, without what each is drawn from.
verdict_of() {
  printf '%s: exit=%s %s; ' "$1" "$(<"$WIRING_TMP/case-verdict-$1/status")" \
    "$(sed -E 's/ \(.*$//' "$WIRING_TMP/case-verdict-$1/records/verdicts.txt" | tr '\n' ',')"
}
start_verdict_case bad 1 "$ONE_BAD_COUNTS" cockpit
start_verdict_case unjudged 2 "$ONE_UNJUDGED_COUNTS" cockpit
start_verdict_case unjudged-then-ok 0 "$ALL_OK_COUNTS" "$UNKNOWN_CHECK" cockpit
start_verdict_case ok-then-unjudged 0 "$ALL_OK_COUNTS" cockpit "$UNKNOWN_CHECK"
start_verdict_case unjudged-then-bad 1 "$ONE_BAD_COUNTS" "$UNKNOWN_CHECK" cockpit
start_verdict_case bad-then-unjudged 1 "$ONE_BAD_COUNTS" cockpit "$UNKNOWN_CHECK"
# None of these is a pass, though its own status, or its closing line, says nothing is wrong.
start_verdict_case no-closing-line 0 "$NO_CLOSING_LINE" cockpit
start_verdict_case nothing-judged 0 "$NOTHING_JUDGED_COUNTS" cockpit
start_verdict_case status-0-with-a-bad 0 "$ONE_BAD_COUNTS" cockpit
start_verdict_case status-0-with-an-unjudged 0 "$ONE_UNJUDGED_COUNTS" cockpit
start_verdict_case status-1-with-all-ok 1 "$ALL_OK_COUNTS" cockpit
start_verdict_case status-3-with-all-ok 3 "$ALL_OK_COUNTS" cockpit
wait
COCKPIT_NOT_JUDGED='exit=2 cockpit: could not judge,; '
COCKPIT_AT_FAULT='exit=1 cockpit: found a fault,; '
expected_verdicts="bad: ${COCKPIT_AT_FAULT}unjudged: $COCKPIT_NOT_JUDGED"
expected_verdicts+="unjudged-then-ok: exit=2 $UNKNOWN_CHECK: could not judge,cockpit: passed,; "
expected_verdicts+="ok-then-unjudged: exit=2 cockpit: passed,$UNKNOWN_CHECK: could not judge,; "
expected_verdicts+="unjudged-then-bad: exit=1 $UNKNOWN_CHECK: could not judge,cockpit: found a fault,; "
expected_verdicts+="bad-then-unjudged: exit=1 cockpit: found a fault,$UNKNOWN_CHECK: could not judge,; "
check "a bad step is exit 1, one that could not be judged 2 whatever passes beside it, the two in either order 1" \
  "$(verdict_of bad; verdict_of unjudged; verdict_of unjudged-then-ok; verdict_of ok-then-unjudged
    verdict_of unjudged-then-bad; verdict_of bad-then-unjudged)" \
  "$expected_verdicts"
expected_verdicts="no-closing-line: ${COCKPIT_NOT_JUDGED}nothing-judged: $COCKPIT_NOT_JUDGED"
expected_verdicts+="status-0-with-a-bad: ${COCKPIT_AT_FAULT}status-0-with-an-unjudged: $COCKPIT_NOT_JUDGED"
expected_verdicts+="status-1-with-all-ok: ${COCKPIT_AT_FAULT}status-3-with-all-ok: $COCKPIT_NOT_JUDGED"
check "never a pass: no closing line, one of 0 ok, and a status that its closing line does not bear out" \
  "$(verdict_of no-closing-line; verdict_of nothing-judged; verdict_of status-0-with-a-bad
    verdict_of status-0-with-an-unjudged; verdict_of status-1-with-all-ok; verdict_of status-3-with-all-ok)" \
  "$expected_verdicts"

# never_active <state it reads each time>: the status, the check's lines, and the calls, the same ones in a row as one
# with their number.
never_active() {
  new_case "never-active-$1"
  STAND_IN_EXTENSION_STATES="$1" run_in_container "$CASE_DIR" cockpit
  printf 'exit=%s %scalls=%s; ' "$(<"$CASE_DIR/status")" "$(joined_lines "$CASE_DIR/records/cockpit/check.txt")" \
    "$(uniq -c "$CASE_DIR/check-calls" | sed -E 's/^ +1 //; s/^ +([0-9]+) /\1 times /' | tr '\n' '|')"
}
NEVER_ACTIVE='exit=2 the extension did not become active: its state is'
expected_never_active="$NEVER_ACTIVE 3|calls=$START_CALL|60 times eval: 3|stop|; "
expected_never_active+="$NEVER_ACTIVE unread|calls=$START_CALL|60 times eval: unanswered|stop|; "
check "an extension that never becomes active is exit 2 with its last state: no check asked, and the run stopped" \
  "$(never_active 3; never_active unanswered)" \
  "$expected_never_active"

new_case start-fails
START_FAILS_CASE="$CASE_DIR"
STAND_IN_START_STATUS=2 run_in_container "$START_FAILS_CASE" cockpit
expected_start_failure='exit=2 the nested shell did not start:|resource-pulse-nested: the shell did not answer|'
expected_start_failure+="calls=$START_CALL|stop| run=${KEPT_LOG}f <run>/state/ended|f <run>/state/run.values|"
check "a start that fails is exit 2 with the end of its log, its run stopped and what it kept in the records" \
  "exit=$(<"$START_FAILS_CASE/status") $(joined_lines "$START_FAILS_CASE/records/cockpit/check.txt")calls=$(
    joined_lines "$START_FAILS_CASE/check-calls") run=$(kept_run_files "$START_FAILS_CASE")" \
  "$expected_start_failure"

# signalled_in_container <signal>: the script in the container, taking it during the first of two: how it ends, the
# check's lines, what is kept of its run, and the last call made.
signalled_in_container() {
  new_case "container-$1"
  set_container_command "$CASE_DIR" cockpit cockpit
  printf '%s: %s; lines=%s run=%s last=%s; ' "$1" \
    "$(STAND_IN_HELD_SECONDS="$HELD_STAND_IN_SECONDS" \
      end_with_signal "$1" "$CASE_DIR" "$CASE_DIR/checkout/scripts/$NESTED_HARNESS_NAME")" \
    "$(joined_lines "$CASE_DIR/records/cockpit/check.txt")" "$(kept_run_files "$CASE_DIR")" \
    "$(tail -1 "$CASE_DIR/check-calls")"
}
ENDED_WITH_RECORDS="exit=143 promptly, what was under way ended; lines=ok cards| run=$KEPT_LOG$KEPT_SHOT$KEPT_VALUES"
ENDED_WITH_RECORDS+=' last=check cockpit --no-budgets; '
check "a TERM or an INT during a check ends it, keeps its records, starts no other check and ends with 143 promptly" \
  "$(signalled_in_container TERM; signalled_in_container INT)" "TERM: ${ENDED_WITH_RECORDS}INT: $ENDED_WITH_RECORDS"

# The check's 900 s fit in the container's 1200, with its run's start and stop, so a check ends by its own limit.
# The one-check stage is the script in the container itself, called again under each limit.
limits_of() { sed -E "s#$1/##" "$1/limits" | tr '\n' '|'; }
CHECK_LIMIT="--kill-after=30 900 checkout/scripts/$IN_CONTAINER_NAME|"
check "the limits: 900 s for the check and 1200 s for its container, each with a KILL 30 s after its TERM" \
  "$(limits_of "$NO_IMAGE_CASE")$(limits_of "$PASS_CASE")" "--kill-after=30 1200 docker|$CHECK_LIMIT"

# This table's own total. The guide states it.
EXPECTED_ROWS=24

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
if (( PASS + FAIL != EXPECTED_ROWS )); then
  printf '\033[1;31m✗\033[0m row total: expected %d, ran %d: a check did not run\n' \
    "$EXPECTED_ROWS" "$((PASS + FAIL))"
  FAIL=$((FAIL + 1))
fi
(( FAIL == 0 ))
