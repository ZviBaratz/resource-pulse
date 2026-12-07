#!/usr/bin/env bash
# shellcheck shell=bash
# shellcheck disable=SC2034  # Its constants are read by the tables that source it, never here.
#
# scripts/resource-pulse-cockpit-run-lib.sh
# =========================================
#
# What the two tables that run service/cockpit.js over a changing desk share: the cockpit memory table
# (scripts/test-resource-pulse-cockpit-memory.sh) and the cockpit work table
# (scripts/test-resource-pulse-cockpit-work.sh).
# - The fast copy: a copy of the extension whose scheduler runs SPEED_FACTOR times faster. Its whole-second timeouts
#   become timeouts of MILLISECONDS_PER_COPY_SECOND ms, and the ages of the sessions source the table names are divided
#   by SPEED_FACTOR, so every ratio between them is the shipped one. Nothing else of the copy differs.
# - A run: the service on a private bus of its own (dbus-run-session, a bus config of this run, no service directory),
#   under a HOME and XDG directories of its run and a system bus address that names nothing, behind the live-settings
#   barrier. A fake herdr (gnome-shell/tests/fakeHerdrDesk.js) serves it the desk, and a watch is held, so the sessions
#   source runs at its watched pace: a sample every 100 ms, where the shipped service takes one every 10 s.
# - The end of a run: a table that is stopped ends its runs before it removes their directories. After a KILL of the
#   table alone, which runs no trap, a run's driver must see by itself that the table (TABLE_PID) is gone.
#
# Sourced, never run, after scripts/resource-pulse-table-lib.sh and start_table, whose names it uses. It owns no row and
# no total. Sourcing it defines names and puts the runs' end into the table's exit trap.

[[ -n "${WIRING_TMP:-}" ]] || fatal "start_table runs before scripts/resource-pulse-cockpit-run-lib.sh is sourced"

COCKPIT_UNIT="$REPO_ROOT/systemd/resource-pulse-cockpit.service"
FAKE_DESK_MODULE="$REPO_ROOT/gnome-shell/tests/fakeHerdrDesk.js"
# The table's own process, which each run's driver watches for.
TABLE_PID=$$
# The copy's speed-up, and what one of the scheduler's seconds becomes in it.
SPEED_FACTOR=100
MILLISECONDS_PER_COPY_SECOND=10
# The scheduler's timeouts (service/cockpitSources.js's GLIB_TIMEOUTS.addSeconds), as shipped and in the copy.
SCHEDULER_TIMEOUT_SHIPPED='GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, intervalSeconds, callback)'
SCHEDULER_TIMEOUT_COPY="GLib.timeout_add(GLib.PRIORITY_DEFAULT, Math.max(1, Math.round(intervalSeconds * $MILLISECONDS_PER_COPY_SECOND)), callback)"
# Any whole-second timeout left in that file would run at the shipped pace.
WHOLE_SECOND_TIMEOUT_CALL='GLib.timeout_add_seconds('
# The bus's own limit around a run, beyond the run's: its start, its stop, and the KILL after a TERM.
RUN_TEARDOWN_SECONDS=60
RUN_KILL_AFTER_SECONDS=10
# How long the exit trap waits for a run it ended, in tenths of a second.
RUN_END_WAIT_TENTHS=50
DESK_SOCKET_WAIT_TENTHS=50
BUS_NAME_WAIT_SECONDS=15
WATCH_CALL_TIMEOUT_MS=5000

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

# make_fast_copy <copy dir> <age name>…: copies the extension, speeds its scheduler up and divides each named age of
# the sessions source (an exported whole number of seconds in service/sources/sessions.js) by SPEED_FACTOR. Prints, for
# the table's row, what the copy holds once rewritten, as `shipped-timeouts=<n> fast-timeouts=<n> <age name>=<n> ...`:
# how many lines still have the scheduler's shipped timeouts, how many have the fast ones, and how many set each age to
# its divided value. fast_copy_summary_as_intended prints what that must be. It runs in a command substitution, so its
# caller passes its exit status on.
make_fast_copy() {
  local copy_dir="$1" scheduler_path sessions_path age_name age_line age_value divided_value
  local shipped_timeout_lines fast_timeout_lines replacement_summary
  shift
  cp -R -L -- "$EXT_DIR" "$copy_dir" || fatal "cannot copy $EXT_DIR to $copy_dir"
  scheduler_path="$copy_dir/service/cockpitSources.js"
  sessions_path="$copy_dir/service/sources/sessions.js"
  sed -i "s|${SCHEDULER_TIMEOUT_SHIPPED//./\\.}|$SCHEDULER_TIMEOUT_COPY|" "$scheduler_path" \
    || fatal "cannot rewrite $scheduler_path"
  shipped_timeout_lines="$(grep -c -F -- "$WHOLE_SECOND_TIMEOUT_CALL" "$scheduler_path")"
  fast_timeout_lines="$(grep -c -F -- "$SCHEDULER_TIMEOUT_COPY" "$scheduler_path")"
  replacement_summary="shipped-timeouts=$shipped_timeout_lines fast-timeouts=$fast_timeout_lines"
  for age_name in "$@"; do
    age_line="$(grep -E "^export const $age_name = [0-9]+;$" "$sessions_path")"
    if [[ "$age_line" =~ ^export\ const\ $age_name\ =\ ([0-9]+)\;$ ]]; then
      age_value="${BASH_REMATCH[1]}"
      divided_value="$(awk -v value="$age_value" -v factor="$SPEED_FACTOR" 'BEGIN { printf "%g", value / factor }')"
      sed -i "s|^export const $age_name = $age_value;$|export const $age_name = $divided_value;|" "$sessions_path" \
        || fatal "cannot rewrite $sessions_path"
      replacement_summary+=" $age_name=$(grep -c -E "^export const $age_name = $divided_value;$" "$sessions_path")"
    else
      replacement_summary+=" $age_name=0"
    fi
  done
  printf '%s\n' "$replacement_summary"
}

# unit_allocator_settings: the GLIBC_TUNABLES resource-pulse-cockpit.service gives the service; empty when it gives
# none.
unit_allocator_settings() {
  sed -n 's/^Environment=GLIBC_TUNABLES=//p' "$COCKPIT_UNIT" | head -n 1
}

# fast_copy_summary_as_intended <age name>…: make_fast_copy's summary of a copy rewritten as intended: no shipped
# timeout left, one fast one, and each age divided once.
fast_copy_summary_as_intended() {
  local age_name intended_summary="shipped-timeouts=0 fast-timeouts=1"
  for age_name in "$@"; do intended_summary+=" $age_name=1"; done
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

# start_fake_desk <run dir> [<claude pid> <session pids>]: starts the fake herdr on the run's herdr socket, with the pids
# fakeHerdrDesk.js takes, and waits for the socket. Sets desk_pid. The desk writes its counts to <run
# dir>/snapshot-count, and what it was at each snapshot to <run dir>/snapshot-count.desk.
start_fake_desk() {
  local run_dir="$1" desk_socket="$1/config/herdr/herdr.sock" attempt
  shift
  gjs -m "$FAKE_DESK_MODULE" "$desk_socket" "$run_dir/home" "$run_dir/snapshot-count" "$@" >>"$run_dir/desk.log" 2>&1 &
  desk_pid=$!
  for (( attempt = 0; attempt < DESK_SOCKET_WAIT_TENTHS; attempt++ )); do
    [[ -S "$desk_socket" ]] && break
    sleep 0.1
  done
}

# set_cockpit_service_environment <run dir>: sets cockpit_service_environment to the assignments the service runs
# under: the run's home and XDG directories, no system bus, no fixture.
set_cockpit_service_environment() {
  cockpit_service_environment=(HOME="$1/home" XDG_CONFIG_HOME="$1/config" XDG_STATE_HOME="$1/state"
    XDG_CACHE_HOME="$1/cache" DBUS_SYSTEM_BUS_ADDRESS="unix:path=$1/no-system-bus" RESOURCE_PULSE_COCKPIT_FIXTURE=)
}

# hold_cockpit_watch <run dir>: waits for the service's bus name, then holds a watch on the cockpit. Sets watch_pid.
hold_cockpit_watch() {
  timeout "$BUS_NAME_WAIT_SECONDS" gdbus wait --session "$COCKPIT_BUS_NAME" >>"$1/service.log" 2>&1
  gjs -c "$WATCH_HOLDER_JS" "$COCKPIT_BUS_NAME" "$COCKPIT_OBJECT_PATH" "$WATCH_CALL_TIMEOUT_MS" >>"$1/watch.log" 2>&1 &
  watch_pid=$!
}

# lay_out_cockpit_run <run dir>: the run's directories, its cockpit config (the shipped template) and its bus's config.
lay_out_cockpit_run() {
  local run_dir="$1" run_subdir
  for run_subdir in home config/herdr config/resource-pulse state cache bus; do
    mkdir -p "$run_dir/$run_subdir" || fatal "cannot create $run_dir/$run_subdir"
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
  driver_source="$(declare -f require_own_private_bus start_fake_desk set_cockpit_service_environment \
    hold_cockpit_watch "$driver_function"); $driver_function \"\$@\""
  env "${LIVE_SETTINGS_BARRIER[@]}" GIO_USE_VFS=local TABLE_PID="$TABLE_PID" FAKE_DESK_MODULE="$FAKE_DESK_MODULE" \
    DESK_SOCKET_WAIT_TENTHS="$DESK_SOCKET_WAIT_TENTHS" BUS_NAME_WAIT_SECONDS="$BUS_NAME_WAIT_SECONDS" \
    COCKPIT_BUS_NAME="$COCKPIT_BUS_NAME" COCKPIT_OBJECT_PATH="$COCKPIT_OBJECT_PATH" \
    WATCH_CALL_TIMEOUT_MS="$WATCH_CALL_TIMEOUT_MS" WATCH_HOLDER_JS="$WATCH_HOLDER_JS" \
    RUN_LIMIT_SECONDS="$run_limit_seconds" "${driver_environment[@]}" \
    setsid --wait timeout --kill-after="$RUN_KILL_AFTER_SECONDS" "$((run_limit_seconds + RUN_TEARDOWN_SECONDS))" \
    dbus-run-session --config-file="$run_dir/bus.conf" -- \
    bash -c "$driver_source" "$driver_function" "$@" >>"$run_dir/bus.log" 2>&1 &
  cockpit_run_pid=$!
  # setsid, a background job's own process, starts its session in place: the run's process group has its pid.
  cockpit_run_groups+=("$cockpit_run_pid")
}
