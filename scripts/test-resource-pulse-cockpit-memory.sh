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
# the size herdr sends for a desk this full, about 90 KB. Claude Code's session files are those of 42 sessions herdr
# does not show: the source stats them all and can use none, so a sample is the work of both its ways of reading a
# session. The home's projects directory holds over a thousand idle projects, which the source searches for a transcript
# that is not where it looks first: one or two of the sessions'.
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
COCKPIT_RUN_LIB="$HERE/resource-pulse-cockpit-run-lib.sh"
# shellcheck source=SCRIPTDIR/resource-pulse-cockpit-run-lib.sh
source "$COCKPIT_RUN_LIB" || fatal "cannot source $COCKPIT_RUN_LIB"

# The sessions source's ages (service/sources/sessions.js), each divided by SPEED_FACTOR in the copy.
SESSIONS_SOURCE_AGE_NAMES=(PROCESS_INFO_MAX_AGE_SECONDS SESSION_FACTS_MAX_AGE_SECONDS GARBAGE_COLLECTION_INTERVAL_SECONDS)
# The run's length, in sessions samples (the fake herdr's snapshots), and its windows.
WARM_UP_SNAPSHOTS=600
MEASURE_WINDOW_SNAPSHOTS=300
END_SNAPSHOTS=1800
# The longest a run may take to reach END_SNAPSHOTS: about four times what an 8-core laptop takes (180 s).
RUN_LIMIT_SECONDS=720
READING_INTERVAL_SECONDS=1
# The unnamed mappings' readings: over two and a half seconds, about five of the copy's garbage collections (one every
# 0.5 s), at an interval that falls on a different point of each.
UNNAMED_READING_COUNT=21
UNNAMED_READING_INTERVAL_SECONDS=0.12
# The bounds, against what this table read in three runs on an 8-core laptop, in KiB:
#   - the unnamed mappings held 544 to 672 with the unit's settings and 8580 to 11972 with glibc's defaults;
#   - the whole anonymous memory over the last window was 16080 to 17804, and 29316 with a search for a transcript that
#     leaves an object and an error for each directory without it;
#   - the growth was 28 to 456. Over 900 samples, from the middle of one window to the middle of the other, its bound is
#     about 1.1 a sample.
UNNAMED_ANON_MAX_KIB=2048
ANON_GROWTH_MAX_KIB=1024
ANON_MAX_KIB=20480

# glibc's malloc variables from before GLIBC_TUNABLES, which it still obeys: removed, so a host that sets one changes
# neither run.
LEGACY_MALLOC_VARIABLES=(MALLOC_ARENA_MAX MALLOC_ARENA_TEST MALLOC_MMAP_MAX_ MALLOC_MMAP_THRESHOLD_ MALLOC_PERTURB_
  MALLOC_TOP_PAD_ MALLOC_TRIM_THRESHOLD_)

# memory_run_driver <run dir> <copy dir> <allocator settings, empty for glibc's defaults>: one run, on the private bus
# dbus-run-session gave it; off such a bus it starts nothing and exits 2. Writes <run dir>/readings (`<snapshots>
# <anonymous KiB>` a line) and <run dir>/result (`snapshots= process-info= churns= elapsed-s= unnamed-anon-kib=
# named-js-heap-mappings=`), and stops everything it started, as it does as soon as the table (TABLE_PID) is gone. It
# runs in a shell of its own (start_cockpit_run), and reads only its arguments and what it is handed there.
memory_run_driver() {
  local run_dir="$1" copy_dir="$2" allocator_settings="$3"
  require_own_private_bus "$run_dir"
  local count_path="$run_dir/snapshot-count" attempt desk_pid watch_pid
  local snapshots=0 process_infos=0 churns=0 anon_kib started_at=$SECONDS
  local unnamed_anon_kib="" named_js_heap_mappings=""
  start_fake_desk "$run_dir"
  local -a allocator_environment=(-u GLIBC_TUNABLES)
  local legacy_malloc_variable
  for legacy_malloc_variable in $LEGACY_MALLOC_VARIABLE_NAMES; do
    allocator_environment+=(-u "$legacy_malloc_variable")
  done
  [[ -n "$allocator_settings" ]] && allocator_environment+=("GLIBC_TUNABLES=$allocator_settings")
  local -a cockpit_service_environment
  set_cockpit_service_environment "$run_dir"
  env "${allocator_environment[@]}" "${cockpit_service_environment[@]}" \
    gjs -m "$copy_dir/service/cockpit.js" >>"$run_dir/service.log" 2>&1 &
  local service_pid=$!
  hold_cockpit_watch "$run_dir"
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

# start_memory_run <run name> <copy dir> <allocator settings>: starts memory_run_driver (start_cockpit_run) in
# <run name>'s directory.
start_memory_run() {
  local run_dir="$WIRING_TMP/$1" copy_dir="$2" allocator_settings="$3"
  start_cockpit_run "$run_dir" "$RUN_LIMIT_SECONDS" memory_run_driver \
    END_SNAPSHOTS="$END_SNAPSHOTS" READING_INTERVAL_SECONDS="$READING_INTERVAL_SECONDS" \
    UNNAMED_READING_COUNT="$UNNAMED_READING_COUNT" \
    UNNAMED_READING_INTERVAL_SECONDS="$UNNAMED_READING_INTERVAL_SECONDS" \
    LEGACY_MALLOC_VARIABLE_NAMES="${LEGACY_MALLOC_VARIABLES[*]}" -- "$run_dir" "$copy_dir" "$allocator_settings"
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
copy_summary="$(make_fast_copy "$FAST_COPY_DIR" "${SESSIONS_SOURCE_AGE_NAMES[@]}")" || exit 2
check "the copy's scheduler takes its whole-second timeouts as ${MILLISECONDS_PER_COPY_SECOND} ms ones, and its sessions source's three ages are divided by $SPEED_FACTOR, each found once" \
  "$copy_summary" "$(fast_copy_summary_as_intended "${SESSIONS_SOURCE_AGE_NAMES[@]}")"

UNIT_ALLOCATOR_SETTINGS="$(unit_allocator_settings)"
start_memory_run unit "$FAST_COPY_DIR" "$UNIT_ALLOCATOR_SETTINGS"
unit_run_pid=$cockpit_run_pid
start_memory_run defaults "$FAST_COPY_DIR" ""
defaults_run_pid=$cockpit_run_pid
wait "$unit_run_pid" "$defaults_run_pid"
# Both have ended, so their pids may name other processes from here on.
cockpit_run_groups=()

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
