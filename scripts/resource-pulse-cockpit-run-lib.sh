#!/usr/bin/env bash
# shellcheck shell=bash
# shellcheck disable=SC2034  # Its constants are read by the tables that source it, never here.
#
# scripts/resource-pulse-cockpit-run-lib.sh
# =========================================
#
# What the two tables that run service/cockpit.js for a while share: the cockpit memory table
# (scripts/test-resource-pulse-cockpit-memory.sh) and the cockpit work table
# (scripts/test-resource-pulse-cockpit-work.sh).
# - The fast copy: a copy of the extension whose scheduler runs SPEED_FACTOR times faster. Its whole-second timeouts
#   become timeouts of MILLISECONDS_PER_COPY_SECOND ms, and the scheduler's two collection intervals
#   (COLLECTION_INTERVAL_NAMES) are divided by SPEED_FACTOR, so every ratio between them is the shipped one. Nothing
#   else of the copy differs.
# - A run: the service on a private bus of its own (dbus-run-session, a bus config of this run, no service directory),
#   under a HOME and XDG directories of its run and a system bus address that names nothing, behind the live-settings
#   barrier. Its home holds SSH_SOCKET_STAND_IN_COUNT names in the SSH control sockets' directory, which the network
#   source counts. A watch is held, so the network source runs at its watched pace: a sample every
#   NETWORK_SAMPLE_INTERVAL_MS ms, where the shipped service takes one every NETWORK_WATCHED_INTERVAL_SECONDS s.
# - The end of a run: a table that is stopped ends its runs before it removes their directories. After a KILL of the
#   table alone, which runs no trap, a run's driver must see by itself that the table (TABLE_PID) is gone.
#
# Sourced, never run, after scripts/resource-pulse-table-lib.sh and start_table, whose names it uses. It owns no row and
# no total. Sourcing it defines names and puts the runs' end into the table's exit trap. The table sets HERE, its own
# directory, before that.

[[ -n "${WIRING_TMP:-}" ]] || fatal "start_table runs before scripts/resource-pulse-cockpit-run-lib.sh is sourced"

COCKPIT_UNIT="$REPO_ROOT/systemd/resource-pulse-cockpit.service"
# The table's own process, which each run's driver watches for.
TABLE_PID=$$
# The copy's speed-up, and what one of the scheduler's seconds becomes in it.
SPEED_FACTOR=100
MILLISECONDS_PER_COPY_SECOND=10
# The scheduler's timeouts (service/cockpitSources.js's GLIB_TIMEOUTS.addSeconds), as shipped and in the copy.
SCHEDULER_RELATIVE_PATH='service/cockpitSources.js'
SCHEDULER_TIMEOUT_SHIPPED='GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, intervalSeconds, callback)'
SCHEDULER_TIMEOUT_COPY="GLib.timeout_add(GLib.PRIORITY_DEFAULT, Math.max(1, Math.round(intervalSeconds * $MILLISECONDS_PER_COPY_SECOND)), callback)"
# Any whole-second timeout left in that file would run at the shipped pace.
WHOLE_SECOND_TIMEOUT_CALL='GLib.timeout_add_seconds('
# The scheduler's collection intervals (exported whole numbers of seconds in that file), each divided by SPEED_FACTOR in
# the copy: the least time between two of its garbage collections, and between two that also drop compiled code.
COLLECTION_INTERVAL_NAMES=(GARBAGE_COLLECTION_INTERVAL_SECONDS COMPILED_CODE_DROP_INTERVAL_SECONDS)
# The network source's watched interval, and so how often the copy samples the network while a watch is held.
CONSTANTS_MODULE="$EXT_DIR/lib/constants.js"
# The bus's own limit around a run, beyond the run's: its start, its stop, and the KILL after a TERM.
RUN_TEARDOWN_SECONDS=60
RUN_KILL_AFTER_SECONDS=10
# How long the exit trap waits for a run it ended, in tenths of a second.
RUN_END_WAIT_TENTHS=50
BUS_NAME_WAIT_SECONDS=15
WATCH_CALL_TIMEOUT_MS=5000
# The names in the run's SSH control sockets' directory (under its home, where the network source looks): never opened,
# only counted, so plain files stand in for the sockets.
SSH_SOCKETS_RELATIVE_PATH='home/.ssh/sockets'
SSH_SOCKET_STAND_IN_COUNT=2

# extension_number <module> <constant>: the whole number the module exports as the constant; "could not run" without
# one, so a renamed constant never reads as zero. It runs in a command substitution, so its caller passes its exit
# status on.
extension_number() {
  local constant_value
  constant_value="$(sed -n -E "s/^export const $2 = ([0-9]+);$/\\1/p" "$1")"
  [[ "$constant_value" =~ ^[0-9]+$ ]] || fatal "$1 exports $2 as no whole number"
  printf '%s\n' "$constant_value"
}
NETWORK_WATCHED_INTERVAL_SECONDS="$(extension_number "$CONSTANTS_MODULE" NETWORK_WATCHED_INTERVAL_SECONDS)" || exit 2
NETWORK_SAMPLE_INTERVAL_MS=$((NETWORK_WATCHED_INTERVAL_SECONDS * MILLISECONDS_PER_COPY_SECOND))

# unit_allocator_settings <unit file>: the GLIBC_TUNABLES the unit gives its service; empty when it gives none. The
# sampler's tables read their unit the same way (scripts/resource-pulse-desk-lib.sh).
unit_allocator_settings() {
  sed -n 's/^Environment=GLIBC_TUNABLES=//p' "$1" | head -n 1
}

# The watch the shell's client holds while the cockpit is in view: one WatchCockpit, then the connection held, as long
# as the process lives. The service drops the watch when the caller leaves the bus.
WATCH_HOLDER_JS='
const {Gio, GLib} = imports.gi;
const [busName, objectPath, callTimeoutMs] = ARGV;
const sessionBus = Gio.bus_get_sync(Gio.BusType.SESSION, null);
sessionBus.call_sync(busName, objectPath, busName, "WatchCockpit", null, null, Gio.DBusCallFlags.NONE,
    Number(callTimeoutMs), null);
new GLib.MainLoop(null, false).run();
'

# Each run's process group, the cockpit_run_pid of its start. A table empties it once it has waited for its runs: their
# pids may name other processes from then on.
cockpit_run_groups=()
# end_cockpit_runs: sends TERM to each run's process group still there and waits for it to end, so nothing writes into
# the runs' directories while the exit trap removes them.
end_cockpit_runs() {
  local run_group attempt
  for run_group in "${cockpit_run_groups[@]}"; do
    kill -TERM -- "-$run_group" 2>/dev/null
    for (( attempt = 0; attempt < RUN_END_WAIT_TENTHS; attempt++ )); do
      kill -0 -- "-$run_group" 2>/dev/null || break
      sleep 0.1
    done
  done
}
# start_table's exit trap, with the runs ended first.
trap 'end_cockpit_runs; end_table_stand_ins; restore_unsearchable_fixtures; rm -rf "$WIRING_TMP"' EXIT

# make_fast_copy <copy dir>: copies the extension, speeds its scheduler up and divides each of its collection intervals
# (COLLECTION_INTERVAL_NAMES) by SPEED_FACTOR. Prints, for the table's row, what the copy holds once rewritten, as
# `shipped-timeouts=<n> fast-timeouts=<n> <interval name>=<n> ...`: how many lines still have the scheduler's shipped
# timeouts, how many have the fast ones, and how many set each interval to its divided value.
# fast_copy_summary_as_intended prints what that must be. It runs in a command substitution, so its caller passes its
# exit status on.
make_fast_copy() {
  local copy_dir="$1" scheduler_path interval_name interval_line interval_value divided_value
  local shipped_timeout_lines fast_timeout_lines replacement_summary
  cp -R -L -- "$EXT_DIR" "$copy_dir" || fatal "cannot copy $EXT_DIR to $copy_dir"
  scheduler_path="$copy_dir/$SCHEDULER_RELATIVE_PATH"
  sed -i "s|${SCHEDULER_TIMEOUT_SHIPPED//./\\.}|$SCHEDULER_TIMEOUT_COPY|" "$scheduler_path" \
    || fatal "cannot rewrite $scheduler_path"
  shipped_timeout_lines="$(grep -c -F -- "$WHOLE_SECOND_TIMEOUT_CALL" "$scheduler_path")"
  fast_timeout_lines="$(grep -c -F -- "$SCHEDULER_TIMEOUT_COPY" "$scheduler_path")"
  replacement_summary="shipped-timeouts=$shipped_timeout_lines fast-timeouts=$fast_timeout_lines"
  for interval_name in "${COLLECTION_INTERVAL_NAMES[@]}"; do
    interval_line="$(grep -E "^export const $interval_name = [0-9]+;$" "$scheduler_path")"
    if [[ "$interval_line" =~ ^export\ const\ $interval_name\ =\ ([0-9]+)\;$ ]]; then
      interval_value="${BASH_REMATCH[1]}"
      divided_value="$(awk -v value="$interval_value" -v factor="$SPEED_FACTOR" 'BEGIN { printf "%g", value / factor }')"
      sed -i "s|^export const $interval_name = $interval_value;$|export const $interval_name = $divided_value;|" \
        "$scheduler_path" || fatal "cannot rewrite $scheduler_path"
      replacement_summary+=" $interval_name=$(grep -c -E "^export const $interval_name = $divided_value;$" \
        "$scheduler_path")"
    else
      replacement_summary+=" $interval_name=0"
    fi
  done
  printf '%s\n' "$replacement_summary"
}

# fast_copy_summary_as_intended: make_fast_copy's summary of a copy rewritten as intended: no shipped timeout left, one
# fast one, and each collection interval divided once.
fast_copy_summary_as_intended() {
  local interval_name intended_summary="shipped-timeouts=0 fast-timeouts=1"
  for interval_name in "${COLLECTION_INTERVAL_NAMES[@]}"; do intended_summary+=" $interval_name=1"; done
  printf '%s\n' "$intended_summary"
}

# ---------------------------------------------------------------------------
# What a run's driver calls, on the run's private bus. start_cockpit_run hands these functions and the names they read
# to the driver's shell.
# ---------------------------------------------------------------------------

# require_own_private_bus <run dir>: off a private bus of the run's own, says so and exits 2. On it, makes
# <run dir>/bus-is-up, by which the table knows that the run had its bus.
require_own_private_bus() {
  if ! is_private_bus_address "${DBUS_SESSION_BUS_ADDRESS:-}" "$1/bus"; then
    printf 'not on a private bus under %s\n' "$1/bus"
    exit 2
  fi
  : >"$1/bus-is-up"
}

# set_cockpit_service_environment <run dir>: sets cockpit_service_environment to the assignments the service runs
# under: the run's home and XDG directories, no system bus, no fixture.
set_cockpit_service_environment() {
  cockpit_service_environment=(HOME="$1/home" XDG_CONFIG_HOME="$1/config" XDG_STATE_HOME="$1/state"
    XDG_CACHE_HOME="$1/cache" DBUS_SYSTEM_BUS_ADDRESS="unix:path=$1/no-system-bus" RESOURCE_PULSE_COCKPIT_FIXTURE=)
}

# hold_cockpit_watch <run dir>: waits for the service's bus name, then holds a watch on the cockpit, cut off from the
# system bus, where GJS would look for a memory monitor. Makes <run dir>/service-is-up once the name is there, by which
# the table knows that the service started; without the name it holds no watch. Sets watch_pid, empty without a watch.
hold_cockpit_watch() {
  watch_pid=""
  timeout "$BUS_NAME_WAIT_SECONDS" gdbus wait --session "$COCKPIT_BUS_NAME" >>"$1/service.log" 2>&1 || return 0
  : >"$1/service-is-up"
  env DBUS_SYSTEM_BUS_ADDRESS="unix:path=$1/no-system-bus" GIO_USE_MEMORY_MONITOR=psi \
    gjs -c "$WATCH_HOLDER_JS" "$COCKPIT_BUS_NAME" "$COCKPIT_OBJECT_PATH" "$WATCH_CALL_TIMEOUT_MS" >>"$1/watch.log" 2>&1 &
  watch_pid=$!
}

# lay_out_cockpit_run <run dir>: the run's directories, its SSH socket stand-ins, its cockpit config (the shipped
# template) and its bus's config.
lay_out_cockpit_run() {
  local run_dir="$1" run_subdir socket_number
  for run_subdir in home "$SSH_SOCKETS_RELATIVE_PATH" config/resource-pulse state cache bus; do
    mkdir -p "$run_dir/$run_subdir" || fatal "cannot create $run_dir/$run_subdir"
  done
  for (( socket_number = 1; socket_number <= SSH_SOCKET_STAND_IN_COUNT; socket_number++ )); do
    : >"$run_dir/$SSH_SOCKETS_RELATIVE_PATH/control-master-$socket_number" \
      || fatal "cannot create the SSH socket stand-ins in $run_dir/$SSH_SOCKETS_RELATIVE_PATH"
  done
  chmod 700 "$run_dir/bus" || fatal "cannot make $run_dir/bus private"
  cp -- "$COCKPIT_CONFIG_TEMPLATE" "$run_dir/config/$COCKPIT_CONFIG_RELATIVE_PATH" \
    || fatal "cannot copy $COCKPIT_CONFIG_TEMPLATE"
  cat >"$run_dir/bus.conf" <<BUS_CONFIG || fatal "cannot write $run_dir/bus.conf"
<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN"
 "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig>
  <type>session</type>
  <listen>unix:dir=$run_dir/bus</listen>
  <auth>EXTERNAL</auth>
  <policy context="default">
    <allow send_destination="*"/>
    <allow receive_sender="*"/>
    <allow own="*"/>
  </policy>
</busconfig>
BUS_CONFIG
}

# start_cockpit_run <run dir> <run limit in seconds> <driver function> <NAME=value>… -- <driver argument>…: lays the
# run out and runs the driver on a private bus of its own, in the background, behind the live-settings barrier. The
# driver is handed over as its source (declare -f): it reads its arguments, the assignments given here, and what this
# library hands every driver, and nothing else of the table. Its output is <run dir>/bus.log. Sets cockpit_run_pid.
start_cockpit_run() {
  local run_dir="$1" run_limit_seconds="$2" driver_function="$3" driver_source
  local -a driver_environment=()
  shift 3
  while [[ "$1" != -- ]]; do driver_environment+=("$1"); shift; done
  shift
  lay_out_cockpit_run "$run_dir"
  driver_source="$(declare -f require_own_private_bus set_cockpit_service_environment hold_cockpit_watch \
    "$driver_function"); $driver_function \"\$@\""
  env "${LIVE_SETTINGS_BARRIER[@]}" GIO_USE_VFS=local TABLE_PID="$TABLE_PID" \
    BUS_NAME_WAIT_SECONDS="$BUS_NAME_WAIT_SECONDS" COCKPIT_BUS_NAME="$COCKPIT_BUS_NAME" \
    COCKPIT_OBJECT_PATH="$COCKPIT_OBJECT_PATH" WATCH_CALL_TIMEOUT_MS="$WATCH_CALL_TIMEOUT_MS" \
    WATCH_HOLDER_JS="$WATCH_HOLDER_JS" RUN_LIMIT_SECONDS="$run_limit_seconds" "${driver_environment[@]}" \
    setsid --wait timeout --kill-after="$RUN_KILL_AFTER_SECONDS" "$((run_limit_seconds + RUN_TEARDOWN_SECONDS))" \
    dbus-run-session --config-file="$run_dir/bus.conf" -- \
    bash -c "$driver_source" "$driver_function" "$@" >>"$run_dir/bus.log" 2>&1 &
  cockpit_run_pid=$!
  # setsid, a background job's own process, starts its session in place: the run's process group has its pid.
  cockpit_run_groups+=("$cockpit_run_pid")
}

# require_run_started <run dir> <run name>: "could not run" (exit 2) unless the run had its private bus and its service
# took its bus name: a start that failed is never a failed row.
require_run_started() {
  [[ -e "$1/bus-is-up" ]] || fatal "the $2 run had no private bus: $(cat "$1/bus.log" 2>/dev/null)"
  [[ -e "$1/service-is-up" ]] \
    || fatal "the $2 run's service never took its bus name: $(cat "$1/service.log" "$1/bus.log" 2>/dev/null)"
}
