#!/usr/bin/env bash
#
# scripts/test-resource-pulse-cockpit-memory.sh
# =============================================
#
# State table for the cockpit service's memory over a long run: service/cockpit.js serving a changing desk of 42
# Claude Code sessions for END_SNAPSHOTS sessions samples, read from its /proc/<pid>/status and smaps as it goes.
#
# The run is a copy of the extension whose scheduler runs SPEED_FACTOR times faster: its whole-second timeouts become
# timeouts of MILLISECONDS_PER_COPY_SECOND ms, and the sessions source's three ages (the process answers', the facts'
# and the garbage collection's) are divided by SPEED_FACTOR, so every ratio between them is the shipped one (a
# collection every fifth watched sample). Nothing else of the copy differs. A watch is held, so the sessions source
# runs at its watched pace: a sample every 100 ms, where the shipped service takes one every 10 s. The fake herdr
# (gnome-shell/tests/fakeHerdrDesk.js) changes a session's status every third snapshot and replaces a session every
# twentieth, answers no foreground process, so herdr's replies come as often as the source asks, and sends snapshots of
# the size herdr sends for a desk this full, about 90 KB. The home's projects directory holds over a thousand idle
# projects, which the source searches for a transcript that is not where it looks first: one or two of the sessions'.
#
# The copy runs twice at once, each on a private bus of its own (dbus-run-session, a bus config of this run, no
# service directory), under a HOME and XDG directories of its run and a system bus address that names nothing, as the
# private-bus table runs the service:
#   - with the allocator settings resource-pulse-cockpit.service gives it (its Environment=GLIBC_TUNABLES=), so the
#     rows judge what ships;
#   - with glibc's defaults (GLIBC_TUNABLES removed), the control: it shows the unnamed mappings' row sees, on the host
#     that runs the table, the memory one arena stops. Its growth is printed, not judged.
# glibc's older variables (LEGACY_MALLOC_VARIABLES) are removed from both.
# What is read:
#   - At the end, the anonymous memory of the mappings smaps gives no name. With glibc's defaults most of it is the
#     other threads' malloc arenas (D-Bus's worker, GJS's helper threads), which hold on to freed memory. Their stacks
#     are in it too, and any block of 64 KiB or more mapped apart and not freed yet: with the unit's settings those rise
#     between two garbage collections and fall at each, so the median of UNNAMED_READING_COUNT readings is judged, taken
#     over several collections. The main heap ([heap]) and the JS heap's chunks ([anon:js-gc-heap]) are not in it: they
#     have names.
#   - The whole anonymous memory, about once a second, against the snapshot count the fake herdr writes. The growth is
#     the median over the last MEASURE_WINDOW_SNAPSHOTS snapshots less the median over the MEASURE_WINDOW_SNAPSHOTS
#     after the first WARM_UP_SNAPSHOTS. The last window's median is also held to a bound of its own: a service that
#     leaves more to each collection grows to its highest point within the warm-up, and the main heap then stays there,
#     which a growth read after the warm-up does not show.
# Both count what the kernel moved to swap (VmSwap, a mapping's Swap) with what is resident (RssAnon, Anonymous): the
# unit gives the service no swap, but a copy run here can be swapped on a busy host, and would then read too low.
# The unnamed mappings' row is the one that tells the unit's settings from glibc's defaults, and it sees one arena, not
# the mmap threshold, whose value the units table holds. The last window's bound is the one that sees garbage: a search
# that leaves objects behind for each directory without the transcript. The growth row bounds growth of any other kind,
# a leak in the JS heap or in the main heap: over a run this short glibc's defaults can pass it too.
#
# "Could not run" is exit 2, never a pass: a missing tool, no extension to copy, a copy that cannot be made, a private
# bus that did not start, or a kernel that does not name the JS heap's chunks (it needs CONFIG_ANON_VMA_NAME), where the
# unnamed mappings would count the JS heap. A run that does not reach END_SNAPSHOTS within RUN_LIMIT_SECONDS fails its
# rows instead. The table asserts its own row total. It runs for about three minutes.
#
# A table that is stopped leaves nothing behind: its exit trap ends both runs before it removes their directories. After
# a KILL of the table alone, which runs no trap, each run's driver sees at its next reading that the table is gone, and
# ends its run.
#
# Requires: bash, gjs, timeout, setsid, dbus-run-session (Ubuntu: dbus-daemon) and gdbus. No network, no live bus.
#
# Usage: scripts/test-resource-pulse-cockpit-memory.sh

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="$(cd "$HERE/.." && pwd -P)"
TABLE_LIB="$HERE/resource-pulse-table-lib.sh"
# shellcheck source=SCRIPTDIR/resource-pulse-table-lib.sh
source "$TABLE_LIB" || { printf '\033[1;31mFATAL\033[0m: cannot source %s\n' "$TABLE_LIB" >&2; exit 2; }
start_table

require_tools gjs timeout setsid dbus-run-session gdbus
[[ -d "$EXT_DIR" ]] || fatal "no extension at $EXT_DIR"

COCKPIT_UNIT="$REPO_ROOT/systemd/resource-pulse-cockpit.service"
FAKE_DESK_MODULE="$REPO_ROOT/gnome-shell/tests/fakeHerdrDesk.js"
# This table's own process, which each run's driver watches for.
TABLE_PID=$$
# The copy's speed-up, and what one of the scheduler's seconds becomes in it.
SPEED_FACTOR=100
MILLISECONDS_PER_COPY_SECOND=10
# The scheduler's timeouts (service/cockpitSources.js's GLIB_TIMEOUTS.addSeconds), as shipped and in the copy.
SCHEDULER_TIMEOUT_SHIPPED='GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, intervalSeconds, callback)'
SCHEDULER_TIMEOUT_COPY="GLib.timeout_add(GLib.PRIORITY_DEFAULT, Math.max(1, Math.round(intervalSeconds * $MILLISECONDS_PER_COPY_SECOND)), callback)"
# Any whole-second timeout left in that file would run at the shipped pace.
WHOLE_SECOND_TIMEOUT_CALL='GLib.timeout_add_seconds('
# The sessions source's ages (service/sources/sessions.js), each divided by SPEED_FACTOR in the copy.
SESSIONS_SOURCE_AGE_NAMES=(PROCESS_INFO_MAX_AGE_SECONDS SESSION_FACTS_MAX_AGE_SECONDS GARBAGE_COLLECTION_INTERVAL_SECONDS)
# The run's length, in sessions samples (the fake herdr's snapshots), and its windows.
WARM_UP_SNAPSHOTS=600
MEASURE_WINDOW_SNAPSHOTS=300
END_SNAPSHOTS=1800
# The longest a run may take to reach END_SNAPSHOTS: about four times what an 8-core laptop takes (180 s).
RUN_LIMIT_SECONDS=720
# The bus's own limit around a run, beyond RUN_LIMIT_SECONDS: its start, its stop, and the KILL after a TERM.
RUN_TEARDOWN_SECONDS=60
RUN_KILL_AFTER_SECONDS=10
READING_INTERVAL_SECONDS=1
# The unnamed mappings' readings: over two and a half seconds, about five of the copy's garbage collections (one every
# 0.5 s), at an interval that falls on a different point of each.
UNNAMED_READING_COUNT=21
UNNAMED_READING_INTERVAL_SECONDS=0.12
# How long the exit trap waits for a run it ended, in tenths of a second.
RUN_END_WAIT_TENTHS=50
DESK_SOCKET_WAIT_TENTHS=50
BUS_NAME_WAIT_SECONDS=15
WATCH_CALL_TIMEOUT_MS=5000
# The bounds, against what this table read on an 8-core laptop, in KiB:
#   - the unnamed mappings held 1304 with the unit's settings and 6464 with glibc's defaults;
#   - the whole anonymous memory over the last window was 15208, and 30528 when a search for a transcript still left an
#     object and an error for each directory without it;
#   - the growth was 132, and 440 in another run. Over 900 samples, from the middle of one window to the middle of the
#     other, its bound is about 1.1 a sample.
UNNAMED_ANON_MAX_KIB=2048
ANON_GROWTH_MAX_KIB=1024
ANON_MAX_KIB=20480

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

# glibc's malloc variables from before GLIBC_TUNABLES, which it still obeys: removed, so a host that sets one changes
# neither run.
LEGACY_MALLOC_VARIABLES=(MALLOC_ARENA_MAX MALLOC_ARENA_TEST MALLOC_MMAP_MAX_ MALLOC_MMAP_THRESHOLD_ MALLOC_PERTURB_
  MALLOC_TOP_PAD_ MALLOC_TRIM_THRESHOLD_)

# Each run's process group, the memory_run_pid of its start.
memory_run_groups=()
# end_memory_runs: sends TERM to each run's process group still there and waits for it to end, so nothing writes into
# the runs' directories while the exit trap removes them.
end_memory_runs() {
  local run_group attempt
  for run_group in "${memory_run_groups[@]}"; do
    kill -TERM -- "-$run_group" 2>/dev/null
    for (( attempt = 0; attempt < RUN_END_WAIT_TENTHS; attempt++ )); do
      kill -0 -- "-$run_group" 2>/dev/null || break
      sleep 0.1
    done
  done
}
# start_table's exit trap, with the runs ended first.
trap 'end_memory_runs; end_table_stand_ins; restore_unsearchable_fixtures; rm -rf "$WIRING_TMP"' EXIT

# make_fast_copy <copy dir>: copies the extension and speeds its scheduler up (see the header). Prints, for the row,
# what the copy holds once rewritten, as `shipped-timeouts=<n> fast-timeouts=<n> <age name>=<n> ...`: how many lines
# still have the scheduler's shipped timeouts (0 as intended), how many have the fast ones, and how many set each age
# to its divided value (1 each). It runs in a command substitution, so its caller passes its exit status on.
make_fast_copy() {
  local copy_dir="$1" scheduler_path sessions_path age_name age_line age_value divided_value
  local shipped_timeout_lines fast_timeout_lines replacement_summary
  cp -R -L -- "$EXT_DIR" "$copy_dir" || fatal "cannot copy $EXT_DIR to $copy_dir"
  scheduler_path="$copy_dir/service/cockpitSources.js"
  sessions_path="$copy_dir/service/sources/sessions.js"
  sed -i "s|${SCHEDULER_TIMEOUT_SHIPPED//./\\.}|$SCHEDULER_TIMEOUT_COPY|" "$scheduler_path" \
    || fatal "cannot rewrite $scheduler_path"
  shipped_timeout_lines="$(grep -c -F -- "$WHOLE_SECOND_TIMEOUT_CALL" "$scheduler_path")"
  fast_timeout_lines="$(grep -c -F -- "$SCHEDULER_TIMEOUT_COPY" "$scheduler_path")"
  replacement_summary="shipped-timeouts=$shipped_timeout_lines fast-timeouts=$fast_timeout_lines"
  for age_name in "${SESSIONS_SOURCE_AGE_NAMES[@]}"; do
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

# memory_run_driver <run dir> <copy dir> <fake desk module> <allocator settings, empty for glibc's defaults>: one run,
# on the private bus dbus-run-session gave it. Off such a bus it starts nothing and exits 2; on one it first makes
# <run dir>/bus-is-up. Writes <run dir>/readings (`<snapshots> <anonymous KiB>` a line) and <run dir>/result (`snapshots=
# process-info= churns= elapsed-s= unnamed-anon-kib= named-js-heap-mappings=`), and stops everything it started, as it
# does as soon as the table (TABLE_PID) is gone. Run through `declare -f`, so it reads only its arguments and the names
# exported to it.
memory_run_driver() {
  local run_dir="$1" copy_dir="$2" fake_desk_module="$3" allocator_settings="$4"
  if ! is_private_bus_address "${DBUS_SESSION_BUS_ADDRESS:-}" "$run_dir/bus"; then
    printf 'not on a private bus under %s\n' "$run_dir/bus"
    exit 2
  fi
  : >"$run_dir/bus-is-up"
  local desk_socket="$run_dir/config/herdr/herdr.sock" count_path="$run_dir/snapshot-count" attempt
  local snapshots=0 process_infos=0 churns=0 anon_kib started_at=$SECONDS
  local unnamed_anon_kib="" named_js_heap_mappings=""
  gjs -m "$fake_desk_module" "$desk_socket" "$run_dir/home" "$count_path" >>"$run_dir/desk.log" 2>&1 &
  local desk_pid=$!
  for (( attempt = 0; attempt < DESK_SOCKET_WAIT_TENTHS; attempt++ )); do
    [[ -S "$desk_socket" ]] && break
    sleep 0.1
  done
  local -a allocator_environment=(-u GLIBC_TUNABLES)
  local legacy_malloc_variable
  for legacy_malloc_variable in $LEGACY_MALLOC_VARIABLE_NAMES; do
    allocator_environment+=(-u "$legacy_malloc_variable")
  done
  [[ -n "$allocator_settings" ]] && allocator_environment+=("GLIBC_TUNABLES=$allocator_settings")
  env "${allocator_environment[@]}" HOME="$run_dir/home" XDG_CONFIG_HOME="$run_dir/config" \
    XDG_STATE_HOME="$run_dir/state" XDG_CACHE_HOME="$run_dir/cache" \
    DBUS_SYSTEM_BUS_ADDRESS="unix:path=$run_dir/no-system-bus" RESOURCE_PULSE_COCKPIT_FIXTURE= \
    gjs -m "$copy_dir/service/cockpit.js" >>"$run_dir/service.log" 2>&1 &
  local service_pid=$!
  timeout "$BUS_NAME_WAIT_SECONDS" gdbus wait --session "$COCKPIT_BUS_NAME" >>"$run_dir/service.log" 2>&1
  gjs -c "$WATCH_HOLDER_JS" "$COCKPIT_BUS_NAME" "$COCKPIT_OBJECT_PATH" "$WATCH_CALL_TIMEOUT_MS" \
    >>"$run_dir/watch.log" 2>&1 &
  local watch_pid=$!
  : >"$run_dir/readings"
  while (( SECONDS - started_at < RUN_LIMIT_SECONDS )) && kill -0 "$TABLE_PID" 2>/dev/null; do
    read -r snapshots process_infos churns 2>/dev/null <"$count_path" || snapshots=0
    anon_kib="$(awk '$1 == "RssAnon:" || $1 == "VmSwap:" { anon_kib += $2; has_anon = 1 }
      END { if (has_anon) print anon_kib }' "/proc/$service_pid/status" 2>/dev/null)"
    [[ -n "$anon_kib" ]] || break
    printf '%s %s\n' "$snapshots" "$anon_kib" >>"$run_dir/readings"
    if (( snapshots >= END_SNAPSHOTS )); then
      for (( attempt = 0; attempt < UNNAMED_READING_COUNT; attempt++ )); do
        # A mapping's line has a sixth field when smaps names it (see the table's header).
        awk '
          /^[0-9a-f]+-[0-9a-f]+ / { is_unnamed = (NF < 6); if ($6 == "[anon:js-gc-heap]") js_heap_mappings++; next }
          /^(Anonymous|Swap):/ && is_unnamed { unnamed_kib += $2 }
          END { if (NR > 0) print unnamed_kib + 0, js_heap_mappings + 0 }' "/proc/$service_pid/smaps" 2>/dev/null
        sleep "$UNNAMED_READING_INTERVAL_SECONDS"
      done | sort -n >"$run_dir/unnamed-readings"
      # The median reading.
      read -r unnamed_anon_kib named_js_heap_mappings < <(awk '{ lines[NR] = $0 }
        END { if (NR > 0) print lines[int((NR + 1) / 2)] }' "$run_dir/unnamed-readings")
      break
    fi
    sleep "$READING_INTERVAL_SECONDS"
  done
  printf 'snapshots=%s process-info=%s churns=%s elapsed-s=%s unnamed-anon-kib=%s named-js-heap-mappings=%s\n' \
    "$snapshots" "${process_infos:-0}" "${churns:-0}" "$((SECONDS - started_at))" "$unnamed_anon_kib" \
    "$named_js_heap_mappings" >"$run_dir/result"
  kill "$watch_pid" "$service_pid" "$desk_pid" 2>/dev/null
  wait 2>/dev/null
  return 0
}

# start_memory_run <run name> <copy dir> <allocator settings>: lays out the run's directories and bus config, and runs
# memory_run_driver on a private bus of its own, in the background, behind the live-settings barrier. Sets
# memory_run_pid.
start_memory_run() {
  local run_name="$1" copy_dir="$2" allocator_settings="$3" run_dir="$WIRING_TMP/$1" run_subdir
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
  local driver_source
  driver_source="$(declare -f memory_run_driver); memory_run_driver \"\$@\""
  env "${LIVE_SETTINGS_BARRIER[@]}" GIO_USE_VFS=local TABLE_PID="$TABLE_PID" END_SNAPSHOTS="$END_SNAPSHOTS" \
    RUN_LIMIT_SECONDS="$RUN_LIMIT_SECONDS" READING_INTERVAL_SECONDS="$READING_INTERVAL_SECONDS" \
    UNNAMED_READING_COUNT="$UNNAMED_READING_COUNT" \
    UNNAMED_READING_INTERVAL_SECONDS="$UNNAMED_READING_INTERVAL_SECONDS" \
    LEGACY_MALLOC_VARIABLE_NAMES="${LEGACY_MALLOC_VARIABLES[*]}" \
    DESK_SOCKET_WAIT_TENTHS="$DESK_SOCKET_WAIT_TENTHS" BUS_NAME_WAIT_SECONDS="$BUS_NAME_WAIT_SECONDS" \
    COCKPIT_BUS_NAME="$COCKPIT_BUS_NAME" COCKPIT_OBJECT_PATH="$COCKPIT_OBJECT_PATH" \
    WATCH_CALL_TIMEOUT_MS="$WATCH_CALL_TIMEOUT_MS" WATCH_HOLDER_JS="$WATCH_HOLDER_JS" \
    setsid --wait timeout --kill-after="$RUN_KILL_AFTER_SECONDS" "$((RUN_LIMIT_SECONDS + RUN_TEARDOWN_SECONDS))" \
    dbus-run-session --config-file="$run_dir/bus.conf" -- \
    bash -c "$driver_source" memory-run-driver "$run_dir" "$copy_dir" "$FAKE_DESK_MODULE" "$allocator_settings" \
    >>"$run_dir/bus.log" 2>&1 &
  memory_run_pid=$!
  # setsid, a background job's own process, starts its session in place: the run's process group has its pid.
  memory_run_groups+=("$memory_run_pid")
}

# result_field <run name> <field>: a field of the run's result line; empty when the run wrote none.
result_field() {
  local result_line
  result_line="$(cat "$WIRING_TMP/$1/result" 2>/dev/null)"
  [[ " $result_line" =~ \ $2=([^ ]*) ]] && printf '%s\n' "${BASH_REMATCH[1]}"
}

# window_median_kib <run name> <first snapshot> <last snapshot>: the median anonymous memory of the readings taken in that
# span of snapshots; empty when none was.
window_median_kib() {
  awk -v first="$2" -v last="$3" '$1 >= first && $1 <= last { print $2 }' "$WIRING_TMP/$1/readings" 2>/dev/null \
    | sort -n | awk '{ values[NR] = $1 } END { if (NR > 0) print values[int((NR + 1) / 2)] }'
}

# last_window_median_kib <run name>: that median over the last MEASURE_WINDOW_SNAPSHOTS snapshots of the run.
last_window_median_kib() {
  window_median_kib "$1" "$((END_SNAPSHOTS - MEASURE_WINDOW_SNAPSHOTS))" "$END_SNAPSHOTS"
}

# growth_kib <run name>: the median of the last window less that of the window after the warm-up; empty without both.
growth_kib() {
  local warm_median end_median
  warm_median="$(window_median_kib "$1" "$WARM_UP_SNAPSHOTS" "$((WARM_UP_SNAPSHOTS + MEASURE_WINDOW_SNAPSHOTS))")"
  end_median="$(last_window_median_kib "$1")"
  [[ -n "$warm_median" && -n "$end_median" ]] && printf '%s\n' "$((end_median - warm_median))"
}

# reached_verdict <run name>: whether the run did its work: reached END_SNAPSHOTS, asked herdr for processes and saw
# sessions replaced.
reached_verdict() {
  local snapshots process_infos churns
  snapshots="$(result_field "$1" snapshots)"
  process_infos="$(result_field "$1" process-info)"
  churns="$(result_field "$1" churns)"
  if (( ${snapshots:-0} >= END_SNAPSHOTS && ${process_infos:-0} > 0 && ${churns:-0} > 0 )); then
    printf 'reached\n'
  else
    printf 'not reached (snapshots=%s process-info=%s churns=%s)\n' "${snapshots:-none}" "${process_infos:-none}" \
      "${churns:-none}"
  fi
}

# bound_verdict <value> <bound>: within when the value is at most the bound, over when above it, none without one.
bound_verdict() {
  if [[ -z "$1" ]]; then printf 'none\n'
  elif (( $1 <= $2 )); then printf 'within\n'
  else printf 'over\n'
  fi
}

printf '\nservice/cockpit.js over %d sessions samples of a changing 42-session desk, at %d times its watched pace\n' \
  "$END_SNAPSHOTS" "$SPEED_FACTOR"
FAST_COPY_DIR="$WIRING_TMP/fast-extension"
copy_summary="$(make_fast_copy "$FAST_COPY_DIR")" || exit 2
expected_copy_summary="shipped-timeouts=0 fast-timeouts=1"
for age_name in "${SESSIONS_SOURCE_AGE_NAMES[@]}"; do expected_copy_summary+=" $age_name=1"; done
check "the copy's scheduler takes its whole-second timeouts as ${MILLISECONDS_PER_COPY_SECOND} ms ones, and its sessions source's three ages are divided by $SPEED_FACTOR, each found once" \
  "$copy_summary" "$expected_copy_summary"

UNIT_ALLOCATOR_SETTINGS="$(sed -n 's/^Environment=GLIBC_TUNABLES=//p' "$COCKPIT_UNIT" | head -n 1)"
start_memory_run unit "$FAST_COPY_DIR" "$UNIT_ALLOCATOR_SETTINGS"
unit_run_pid=$memory_run_pid
start_memory_run defaults "$FAST_COPY_DIR" ""
defaults_run_pid=$memory_run_pid
wait "$unit_run_pid" "$defaults_run_pid"
# Both have ended, so their pids may name other processes from here on.
memory_run_groups=()

for run_name in unit defaults; do
  [[ -e "$WIRING_TMP/$run_name/bus-is-up" ]] \
    || fatal "the $run_name run had no private bus: $(cat "$WIRING_TMP/$run_name/bus.log" 2>/dev/null)"
  [[ "$(result_field "$run_name" named-js-heap-mappings)" != 0 ]] \
    || fatal "this kernel does not name the JS heap's mappings ([anon:js-gc-heap]), so they would count as unnamed"
  printf '  %s: %s; anonymous %s KiB over the last window, growth %s KiB\n' "$run_name" \
    "$(cat "$WIRING_TMP/$run_name/result" 2>/dev/null)" "$(last_window_median_kib "$run_name")" \
    "$(growth_kib "$run_name")"
done
unit_unnamed_verdict="$(bound_verdict "$(result_field unit unnamed-anon-kib)" "$UNNAMED_ANON_MAX_KIB")"
unit_level_verdict="$(bound_verdict "$(last_window_median_kib unit)" "$ANON_MAX_KIB")"
unit_growth_verdict="$(bound_verdict "$(growth_kib unit)" "$ANON_GROWTH_MAX_KIB")"
check "with resource-pulse-cockpit.service's allocator settings ($UNIT_ALLOCATOR_SETTINGS), the run reaches $END_SNAPSHOTS samples within $RUN_LIMIT_SECONDS s, asking herdr for processes and seeing sessions replaced" \
  "$(reached_verdict unit)" reached
check "with them, the service's unnamed anonymous mappings (its other threads' arenas and stacks, and large blocks) hold at most $UNNAMED_ANON_MAX_KIB KiB after $END_SNAPSHOTS samples" \
  "$unit_unnamed_verdict" within
check "with them, its whole anonymous memory is at most $ANON_MAX_KIB KiB over the last $MEASURE_WINDOW_SNAPSHOTS samples, while it searches over a thousand projects for the transcripts that are not where it looks first" \
  "$unit_level_verdict" within
check "with them, its anonymous memory grows by at most $ANON_GROWTH_MAX_KIB KiB from the $MEASURE_WINDOW_SNAPSHOTS samples after the first $WARM_UP_SNAPSHOTS to the last $MEASURE_WINDOW_SNAPSHOTS" \
  "$unit_growth_verdict" within
defaults_unnamed_verdict="$(bound_verdict "$(result_field defaults unnamed-anon-kib)" \
  "$UNNAMED_ANON_MAX_KIB")"
check "with glibc's defaults the same run's unnamed mappings hold over $UNNAMED_ANON_MAX_KIB KiB, so the row above on them can see on this host what one arena stops" \
  "$(reached_verdict defaults) unnamed=$defaults_unnamed_verdict" "reached unnamed=over"

if (( FAIL > 0 )); then
  for run_name in unit defaults; do
    for run_log in service desk watch bus; do
      sed "s/^/    $run_name $run_log log: /" "$WIRING_TMP/$run_name/$run_log.log" 2>/dev/null
    done
  done
fi

# This table's own total. The guide states it.
EXPECTED_ROWS=6

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
if (( PASS + FAIL != EXPECTED_ROWS )); then
  printf '\033[1;31m✗\033[0m row total: expected %d, ran %d — a check did not run\n' \
    "$EXPECTED_ROWS" "$((PASS + FAIL))"
  FAIL=$((FAIL + 1))
fi
(( FAIL == 0 ))
