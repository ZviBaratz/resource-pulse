#!/usr/bin/env bash
#
# scripts/resource-pulse-functional-checks.sh
# ===========================================
#
# The cockpit's functional checks in a real GNOME Shell, drawn by the CPU in a container: whether the cockpit is laid
# out as it should be, a click lands, a tooltip shows. They need no GPU, no seat and no logged-in desktop, so
# they run at any hour on a desktop that is in use, over SSH, and on a CI runner. What they cannot show is what a GPU
# or a quiet machine decides: animations, frame counts, CPU and memory figures. For those see
# `scripts/resource-pulse-nested.sh perf`.
#
# The checks (all of them unless some are named):
#   cockpit   `resource-pulse-nested.sh check cockpit --no-budgets`
#
# What runs is this checkout as it is when the script starts, changes not committed included: it is copied first, so an
# edit made meanwhile changes nothing. The container's image is built from gnome-shell/tests/nested-container/Dockerfile
# the first time, and again when that file changes; it keeps the GNOME Shell it was built with, so after an upgrade of
# the desktop's own, rebuild it (--rebuild).
#
# The container reaches nothing of the caller's desktop: no GPU, no network, no bus and no runtime folder is passed in,
# every capability is dropped, and it sees two folders, the copy of the checkout (read-only) and the records. It is held
# to 3 CPUs (fewer where the machine has fewer), 4 GiB of memory with no swap and 2048 tasks, and is the first to go
# when memory runs out. It is removed however the script ends, short of a KILL of the script itself; one docker is still
# making when a signal comes is looked for during 10 s, then left to docker.
#
# Usage: scripts/resource-pulse-functional-checks.sh [--records <folder>] [--rebuild] [cockpit]
#   --records   where the records go: an empty folder, or one to make (default: a new one under
#               ${XDG_CACHE_HOME:-~/.cache}/resource-pulse-functional-checks/). Its path is printed at both ends.
#   --rebuild   build the image again, from the packages of today
#
# The records: verdicts.txt, a line a check; a folder a check, with its lines, screenshots and logs; environment.txt,
# what drew; nested-runs/, what each nested shell kept.
#
# Exit: 0 every check passed, 1 one found a fault, 2 one could not run or could not judge a step: never a pass; 129, 130
#       or 143 after a HUP, an INT or a TERM
# Requires: bash, docker (a daemon this user may call), setsid, sha256sum, timeout

set -uo pipefail

SCRIPTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
readonly SCRIPTS_DIR
CHECKOUT_ROOT="$(dirname "$SCRIPTS_DIR")"
readonly CHECKOUT_ROOT
readonly IMAGE_RECIPE_PATH="$CHECKOUT_ROOT/gnome-shell/tests/nested-container/Dockerfile"
# The default records, a folder a run, and each run's copy of the checkout.
readonly CACHE_PATH="${XDG_CACHE_HOME:-${HOME:-}/.cache}/resource-pulse-functional-checks"
readonly IMAGE_NAME='resource-pulse-nested-shell'
readonly IMAGE_TAG_LENGTH=12
# What the checks read of the checkout: the rest, a build's output among it, is not copied.
readonly CHECKED_FOLDERS=(examples gnome-shell scripts)
readonly KNOWN_CHECKS=(cockpit)

readonly EXIT_FAULT_FOUND=1
readonly EXIT_NOT_JUDGED=2
readonly EXIT_HUNG_UP=129
readonly EXIT_INTERRUPTED=130
readonly EXIT_TERMINATED=143

readonly CONTAINER_CPU_LIMIT=3
readonly CONTAINER_MEMORY_LIMIT='4g'
readonly CONTAINER_TASK_LIMIT=2048
readonly CONTAINER_SHARED_MEMORY='512m'
# Of 1000: the container's processes before the desktop's.
readonly CONTAINER_OOM_SCORE_ADJUSTMENT=500
# Where the container sees the copy of the checkout and the records.
readonly CONTAINER_CHECKOUT_PATH=/checkout
readonly CONTAINER_RECORDS_PATH=/records
# Over the check's own limit (15 min) and its run's start and stop, so a check ends by its own, with its records.
readonly CONTAINER_TIMEOUT_SECONDS=1200
readonly CONTAINER_KILL_AFTER_SECONDS=30
# Between the TERM that lets the container keep the records of the check under way and its end.
readonly CONTAINER_STOP_SECONDS=6
# How long a container is looked for whose making was cut short: the daemon can finish it after its client has gone.
readonly LATE_CONTAINER_ATTEMPTS=20       # 10 s, beside the time the requests take
readonly LATE_CONTAINER_INTERVAL_SECONDS=0.5

# The process id alone can be that of another run on the same daemon, from a container of its own.
CONTAINER_NAME="resource-pulse-functional-checks-$$-$RANDOM"
readonly CONTAINER_NAME
CHECKOUT_COPY_PATH=""
RECORDS_PATH=""
# The docker command under way, a child in the background so that a signal reaches the traps at once.
DOCKER_CLIENT_PID=""
# Whether docker was asked for the container and has not ended since.
IS_CONTAINER_UNDER_WAY=false
IS_IMAGE_REBUILT=false
REQUESTED_CHECKS=()

#######################################
# Print why nothing was judged to stderr, and exit 2.
# Arguments:
#   $* - the reason
#######################################
die() {
    printf 'functional checks: %s\n' "$*" >&2
    exit "$EXIT_NOT_JUDGED"
}

print_usage() {
    printf 'usage: scripts/resource-pulse-functional-checks.sh [--records <folder>] [--rebuild] [cockpit]\n' >&2
}

#######################################
# Read the arguments into RECORDS_PATH, IS_IMAGE_REBUILT and REQUESTED_CHECKS.
# Arguments:
#   the script's own
#######################################
parse_arguments() {
    while (( $# > 0 )); do
        case "$1" in
            --records)
                [[ -n "${2:-}" ]] || { print_usage; die '--records takes a folder'; }
                RECORDS_PATH="$2"
                shift 2 ;;
            --rebuild)
                IS_IMAGE_REBUILT=true
                shift ;;
            cockpit)
                REQUESTED_CHECKS+=("$1")
                shift ;;
            *)
                print_usage
                die "no such check or option: $1" ;;
        esac
    done
    (( ${#REQUESTED_CHECKS[@]} > 0 )) || REQUESTED_CHECKS=("${KNOWN_CHECKS[@]}")
}

#######################################
# Make the records folder, and refuse one that holds something: two runs' records in one folder read as one run.
#######################################
prepare_records() {
    local started_at
    started_at="$(date +%Y%m%d-%H%M%S)"
    [[ -n "$RECORDS_PATH" ]] || RECORDS_PATH="$CACHE_PATH/$started_at-$$"
    mkdir -p "$CACHE_PATH" "$RECORDS_PATH" || die "cannot make the records folder $RECORDS_PATH"
    RECORDS_PATH="$(cd "$RECORDS_PATH" && pwd -P)" || die "cannot enter the records folder"
    [[ -z "$(ls -A "$RECORDS_PATH")" ]] || die "the records folder $RECORDS_PATH is not empty"
}

#######################################
# The image's name: its tag is the recipe's sum and the caller's user id, so a changed recipe is another image.
#######################################
image_reference() {
    local recipe_sum
    recipe_sum="$(sha256sum "$IMAGE_RECIPE_PATH" | cut -c "1-$IMAGE_TAG_LENGTH")"
    [[ ${#recipe_sum} == "$IMAGE_TAG_LENGTH" ]] || return 1
    printf '%s:%s-%s' "$IMAGE_NAME" "$recipe_sum" "$UID"
}

#######################################
# Build the image, unless it is there and --rebuild was not asked. The build uses the host's network, as a machine whose
# docker bridge reaches nothing needs it; the checks' container uses none.
# Arguments:
#   $1 - the image's reference
#######################################
build_image() {
    local -a build_options=()
    if [[ "$IS_IMAGE_REBUILT" == true ]]; then
        build_options=(--no-cache --pull)
    elif docker image inspect "$1" > /dev/null 2>&1; then
        return 0
    fi
    printf 'building the image %s: some minutes, about 2 GB\n' "$1"
    # Its context is the recipe's own folder, which holds nothing else: the checkout is mounted, never copied in.
    docker build --network host --build-arg "TESTER_UID=$UID" --tag "$1" "${build_options[@]}" \
        --file "$IMAGE_RECIPE_PATH" "$(dirname "$IMAGE_RECIPE_PATH")" > "$RECORDS_PATH/image-build.txt" 2>&1 &
    DOCKER_CLIENT_PID=$!
    wait "$DOCKER_CLIENT_PID" \
        || { tail -20 "$RECORDS_PATH/image-build.txt" >&2; die "the image did not build: $RECORDS_PATH/image-build.txt"; }
    DOCKER_CLIENT_PID=""
}

#######################################
# Copy what the checks read of the checkout to a folder of its own.
#######################################
copy_checkout() {
    local checked_folder
    CHECKOUT_COPY_PATH="$(mktemp -d "$CACHE_PATH/checkout.XXXXXX")" \
        || die 'cannot make a folder for the copy of the checkout'
    for checked_folder in "${CHECKED_FOLDERS[@]}"; do
        cp -a "$CHECKOUT_ROOT/$checked_folder" "$CHECKOUT_COPY_PATH/" || die "cannot copy $checked_folder"
    done
}

#######################################
# Call docker, quietly, where the terminal's signals do not reach it: its client also takes an INT or a TERM it was
# started with ignored.
# Arguments:
#   docker's own
#######################################
# shellcheck disable=SC2317,SC2329  # Called by the traps.
docker_apart() {
    setsid --wait docker "$@" > /dev/null 2>&1
}

#######################################
# Wait for a container the daemon may still be making, until it is there or the attempts are over.
#######################################
# shellcheck disable=SC2317,SC2329  # Called by the traps.
wait_for_late_container() {
    local attempt
    for (( attempt = 0; attempt < LATE_CONTAINER_ATTEMPTS; attempt++ )); do
        docker_apart container inspect "$CONTAINER_NAME" && return 0
        sleep "$LATE_CONTAINER_INTERVAL_SECONDS"
    done
}

#######################################
# However the script ends: the container gone, first with the time to keep the records of a check under way, and the
# copy of the checkout removed. The docker command under way is ended too and waited for: once the container is removed,
# since one stopped between its making and its start is started by that command all the same. A command ended before
# there was a container to stop may leave the daemon making it, so the container is then waited for, and removed once it
# is there. A signal meanwhile changes nothing: a closed terminal can send two.
#######################################
# shellcheck disable=SC2317,SC2329  # Called by the traps.
clean_up() {
    local is_container_found=false
    trap '' TERM INT HUP
    # A signal can come between the start of a docker command and the line that keeps its process id.
    [[ -n "$DOCKER_CLIENT_PID" ]] || DOCKER_CLIENT_PID="$(jobs -p)"
    [[ -n "$DOCKER_CLIENT_PID" ]] && kill -TERM "$DOCKER_CLIENT_PID" 2>/dev/null
    docker_apart stop -t "$CONTAINER_STOP_SECONDS" "$CONTAINER_NAME" && is_container_found=true
    docker_apart rm --force "$CONTAINER_NAME"
    [[ -n "$DOCKER_CLIENT_PID" ]] && wait "$DOCKER_CLIENT_PID" 2>/dev/null
    if [[ "$IS_CONTAINER_UNDER_WAY" == true && "$is_container_found" == false ]]; then
        wait_for_late_container
        docker_apart rm --force "$CONTAINER_NAME"
    fi
    [[ -n "$CHECKOUT_COPY_PATH" ]] && rm -rf -- "$CHECKOUT_COPY_PATH"
}

#######################################
# The trap of a signal. It cleans up itself, and leaves nothing to the EXIT trap: bash runs that one once, so a signal
# taken when it has begun and ignores none yet would end the script with the clean-up not done.
# Arguments:
#   $1 - the status to exit with
#######################################
# shellcheck disable=SC2317,SC2329  # Called by the traps.
end_on_signal() {
    trap '' TERM INT HUP
    trap - EXIT
    clean_up
    exit "$1"
}

#######################################
# Whether the verdicts in the records say what the container's status says. The status alone does not: docker's client
# ends with 1 for some failures of its own too.
# Arguments:
#   $1 - the container's status, 0 or EXIT_FAULT_FOUND
#######################################
do_verdicts_bear_out() {
    local verdicts_path="$RECORDS_PATH/verdicts.txt" check_name
    if (( $1 == EXIT_FAULT_FOUND )); then
        grep -q '^[a-z-]*: found a fault ' "$verdicts_path" 2>/dev/null
        return
    fi
    for check_name in "${REQUESTED_CHECKS[@]}"; do
        grep -q "^$check_name: passed " "$verdicts_path" 2>/dev/null || return 1
    done
}

#######################################
# Run the checks in the container.
# Arguments:
#   $1 - the image's reference
# Returns:
#   the in-container script's 0 or 1 where its verdicts bear it out; 2 for its 2 and for anything else (docker's own
#   failures, a time-out, a kill)
#######################################
run_container() {
    local machine_cpu_count cpu_limit container_status
    machine_cpu_count="$(nproc)"
    cpu_limit=$(( machine_cpu_count < CONTAINER_CPU_LIMIT ? machine_cpu_count : CONTAINER_CPU_LIMIT ))
    IS_CONTAINER_UNDER_WAY=true
    timeout --kill-after="$CONTAINER_KILL_AFTER_SECONDS" "$CONTAINER_TIMEOUT_SECONDS" \
        docker run --rm --init --name "$CONTAINER_NAME" --network none \
        --cap-drop ALL --security-opt no-new-privileges \
        --cpus "$cpu_limit" --memory "$CONTAINER_MEMORY_LIMIT" --memory-swap "$CONTAINER_MEMORY_LIMIT" \
        --pids-limit "$CONTAINER_TASK_LIMIT" --shm-size "$CONTAINER_SHARED_MEMORY" \
        --oom-score-adj "$CONTAINER_OOM_SCORE_ADJUSTMENT" \
        --tmpfs /tmp --tmpfs "/run/user/$UID:uid=$UID,gid=$UID,mode=700" \
        --volume "$CHECKOUT_COPY_PATH:$CONTAINER_CHECKOUT_PATH:ro" --volume "$RECORDS_PATH:$CONTAINER_RECORDS_PATH" \
        "$1" "$CONTAINER_CHECKOUT_PATH/scripts/resource-pulse-functional-checks-in-container.sh" \
        "$CONTAINER_RECORDS_PATH" "${REQUESTED_CHECKS[@]}" &
    DOCKER_CLIENT_PID=$!
    wait "$DOCKER_CLIENT_PID"
    container_status=$?
    IS_CONTAINER_UNDER_WAY=false
    DOCKER_CLIENT_PID=""
    case "$container_status" in
        "$EXIT_NOT_JUDGED") ;;
        0 | "$EXIT_FAULT_FOUND")
            do_verdicts_bear_out "$container_status" && return "$container_status"
            printf 'functional checks: status %s, which no verdict bears out: not judged\n' "$container_status" >&2 ;;
        *) printf 'functional checks: the container ended with status %s: not judged\n' "$container_status" >&2 ;;
    esac
    return "$EXIT_NOT_JUDGED"
}

main() {
    local image checks_status
    parse_arguments "$@"
    [[ -n "${XDG_CACHE_HOME:-${HOME:-}}" ]] || die 'HOME or XDG_CACHE_HOME has to name a folder'
    command -v docker > /dev/null || die 'docker is required'
    (( UID != 0 )) || die 'run it as a plain user that may call docker: the checks refuse nothing to root'
    docker info > /dev/null 2>&1 || die 'the docker daemon does not answer this user'
    image="$(image_reference)" || die "cannot read $IMAGE_RECIPE_PATH"
    prepare_records
    printf 'records: %s\n' "$RECORDS_PATH"
    trap clean_up EXIT
    trap 'end_on_signal "$EXIT_TERMINATED"' TERM
    trap 'end_on_signal "$EXIT_INTERRUPTED"' INT
    trap 'end_on_signal "$EXIT_HUNG_UP"' HUP
    # Copied before the image is built, which can take minutes someone works in.
    copy_checkout
    build_image "$image"
    run_container "$image"
    checks_status=$?
    printf 'records: %s\n' "$RECORDS_PATH"
    return "$checks_status"
}

main "$@"
exit "$?"
