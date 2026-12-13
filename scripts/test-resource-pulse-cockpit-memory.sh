#!/usr/bin/env bash
#
# scripts/test-resource-pulse-cockpit-memory.sh
# =============================================
#
# State table for the cockpit service's memory over a long run: service/cockpit.js sampling the network and the mounts
# with a watch held, for END_SAMPLES network samples, read as it goes from its /proc/<pid>/smaps and from the line
# SpiderMonkey writes for each garbage collection (JS_GC_PROFILE).
#
# The run is the fast copy of scripts/resource-pulse-cockpit-run-lib.sh: its scheduler runs SPEED_FACTOR times faster,
# its whole-second timeouts become timeouts of MILLISECONDS_PER_COPY_SECOND ms, and its two collection intervals are
# divided by SPEED_FACTOR, so every ratio between them is the shipped one (a collection after every fifth watched
# network sample, and once in 360 network samples one that also drops SpiderMonkey's compiled code). Nothing else of the
# copy differs. A watch is held, so the network source runs at its watched pace: a sample every 100 ms, where the shipped
# service takes one every 10 s, and the mounts source one every 300 ms. A network sample is so little work that the
# copy keeps that pace, so the run counts its network samples by the clock, from the moment the watch holder starts
# (its WatchCockpit lands a little later, and the service's own collections count from its start, unwatched moments
# included: both drifts are a few samples, far inside the tolerance); the row on the service's own collections holds
# that count to what the service did. Its home holds the SSH control sockets' directory with a few names in it, which
# the network source counts.
#
# The copy runs three times at once, each on a private bus of its own (dbus-run-session, a bus config of this run, no
# service directory), under a HOME and XDG directories of its run and a system bus address that names nothing, as the
# private-bus table runs the service:
#   - with the allocator settings resource-pulse-cockpit.service gives it (its Environment=GLIBC_TUNABLES=), so the
#     rows judge what ships;
#   - with glibc's defaults (GLIBC_TUNABLES removed), the control: it shows the unnamed mappings' row sees, on the host
#     that runs the table, the memory one arena stops;
#   - with the unit's settings and without SpiderMonkey's compilers (GJS_DISABLE_JIT), where growth is judged. With them
#     the main heap can move by a MiB or more at a time with nothing leaked. The service is the same, so what it leaks
#     is there in both.
# glibc's older variables (LEGACY_MALLOC_VARIABLES) and a GJS_DISABLE_JIT of the host's are removed from all three.
# What is read:
#   - At the end, the anonymous memory of the mappings smaps gives no name. With glibc's defaults most of it is the
#     other threads' malloc arenas (D-Bus's worker, GJS's and GIO's helper threads), which hold on to freed memory.
#     Their stacks are in it too, and any block of 64 KiB or more mapped apart and not freed yet, which rise between two
#     garbage collections and fall at each, so the median of UNNAMED_READING_COUNT readings is judged, taken over
#     several collections. The main heap ([heap]) and the JS heap's chunks ([anon:js-gc-heap]) are not in it: they have
#     names.
#   - The whole anonymous memory, about once a second. Its median over the last MEASURE_WINDOW_SAMPLES network samples
#     is held to a bound: a service that leaves more to each collection, or collects no longer, grows past it.
#   - The memory in use, at the same moments: the anonymous memory outside the JS heap, and what the JS heap held after
#     the last collection. The JS heap's own mappings are left out because SpiderMonkey keeps or gives back empty chunks
#     of 1008 KiB, one or two at a time, so they move by that much with nothing leaked. The growth is the low reading
#     (LOW_READING_PERCENT) over the last MEASURE_WINDOW_SAMPLES samples less the one over the MEASURE_WINDOW_SAMPLES
#     after the first WARM_UP_SAMPLES: the higher readings hold the blocks that wait for the next collection.
#   - The service's own collections (SpiderMonkey's reason API, a System.gc): how many there were by the end, which the
#     scheduler's interval sets to about one per NETWORK_SAMPLES_PER_COLLECTION network samples, and which of them left
#     no compiled code. The native memory SpiderMonkey counts to the JS heap holds what it keeps for compiled scripts,
#     and only a collection that drops it all leaves as little as CODELESS_NATIVE_MAX_KIB. GJS makes such collections
#     too, on some starts every 10 s and on others hardly ever: they have another reason in the log and are not counted.
# The memory counts what the kernel moved to swap (a mapping's Swap) with what is resident (Anonymous): the unit gives
# the service no swap, but a copy run here can be swapped on a busy host, and would then read too low.
# The unnamed mappings' row is the one that tells the unit's settings from glibc's defaults, and it sees one arena, not
# the mmap threshold, whose value the units table holds. The last window's bound and the growth row see a service that
# no longer collects its garbage: its reads pile up as native memory outside the JS heap. The growth row bounds a leak
# of memory outside the JS heap and of JS objects. Of JS arrays it sees less than half: their elements are native
# memory inside the JS heap's mappings, which are left out, and what the JS heap held does not count all of it. The row
# on the collections that drop compiled code sees that memory. The growth row does not see what grows only with the
# compilers either, nor a JS heap that fragments, whose mappings grow while what it holds does not. For compiled code
# there is the row on the drops, and for the rest the last window's bound alone.
#
# "Could not run" is exit 2, never a pass: a missing tool, no extension to copy, a copy that cannot be made, a private
# bus that did not start, a service that never took its bus name, a kernel that does not name the JS heap's chunks (it
# needs CONFIG_ANON_VMA_NAME), where the unnamed mappings would count the JS heap, or a SpiderMonkey that writes no line
# for any collection of a whole run. A service that stops, or a watch that is lost, before END_SAMPLES fails its rows
# instead. The table asserts its own row total. It runs for about three and a half minutes.
#
# A table that is stopped leaves nothing behind: its exit trap ends the runs before it removes their directories. After
# a KILL of the table alone, which runs no trap, each run's driver sees at its next reading that the table is gone, and
# ends its run.
#
# Requires: bash, gjs, timeout, setsid, dbus-run-session (Ubuntu: dbus-daemon) and gdbus. No network, no live bus.
#
# Usage: scripts/test-resource-pulse-cockpit-memory.sh
#   RESOURCE_PULSE_EXT_DIR=<dir> runs a copy of the extension instead of the tree's (for a mutation trial).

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

# The run's length, in network samples, and its windows.
WARM_UP_SAMPLES=600
MEASURE_WINDOW_SAMPLES=300
END_SAMPLES=1900
# The longest a run may take: its END_SAMPLES take 190 s by the clock, after the service took its name and the watch was
# held.
RUN_LIMIT_SECONDS=300
READING_INTERVAL_SECONDS=1
# The unnamed mappings' readings: over two and a half seconds, about five of the copy's garbage collections (one every
# 0.5 s), at an interval that falls on a different point of each.
UNNAMED_READING_COUNT=21
UNNAMED_READING_INTERVAL_SECONDS=0.12
# How many network samples the scheduler's collection interval spans while watched (five as shipped), and how far the
# count of the service's own collections may be from END_SAMPLES / that. A collection after every sixth sample would be
# 17 % short of it.
GARBAGE_COLLECTION_INTERVAL_SECONDS="$(extension_number "$EXT_DIR/$SCHEDULER_RELATIVE_PATH" \
  GARBAGE_COLLECTION_INTERVAL_SECONDS)" || exit 2
NETWORK_SAMPLES_PER_COLLECTION=$((GARBAGE_COLLECTION_INTERVAL_SECONDS / NETWORK_WATCHED_INTERVAL_SECONDS))
OWN_COLLECTIONS_TOLERANCE_PERCENT=10
# The bounds, against what this table read in six runs on an 8-core laptop, in KiB:
#   - the unnamed mappings held 360 to 376 with the unit's settings and 2840 to 3488 with glibc's defaults;
#   - the whole anonymous memory over the last window was 6940 to 7196. A copy whose scheduler collects nothing read
#     22464 and 26836 in two runs, and was still climbing;
#   - the memory in use grew by -32 to 88 without the compilers, and by -464 to -8 with them. The copy that collects
#     nothing grew by 6936 and 7280 without them. From the middle of one window to the middle of the other are 1000
#     samples, 2.8 hours at the watched pace, so the bound is about 180 KiB an hour there for memory outside the JS heap;
#   - the service's own collections numbered 375 to 377 by the end of the run, against the 380 of one per five samples.
UNNAMED_ANON_MAX_KIB=1024
IN_USE_GROWTH_MAX_KIB=512
ANON_MAX_KIB=10240
# The window readings' fields, and which reading of a window is judged: the one this share of them is at or below.
ANON_READING_FIELD=2
IN_USE_READING_FIELD=3
OUTSIDE_JS_HEAP_READING_FIELD=4
MEDIAN_READING_PERCENT=50
LOW_READING_PERCENT=10
# SpiderMonkey's reason for a collection that System.gc() asked for: the service's own.
OWN_COLLECTION_REASON=API
# In the same runs, each of the service's own collections that dropped the compiled code left 241 KiB of native memory,
# and each that did not 280 or more, the least of them at the first two, just after the start. A leak of memory that
# counts as native hides the drops once it is about 20 KiB, so it fails their row. A run has five drops, one in 360
# samples. Over half of all its collections must keep code, or there was none to drop.
CODELESS_NATIVE_MAX_KIB=260
CODE_DROPS_MIN=4

# glibc's malloc variables from before GLIBC_TUNABLES, which it still obeys: removed, so a host that sets one changes
# neither run.
LEGACY_MALLOC_VARIABLES=(MALLOC_ARENA_MAX MALLOC_ARENA_TEST MALLOC_MMAP_MAX_ MALLOC_MMAP_THRESHOLD_ MALLOC_PERTURB_
  MALLOC_TOP_PAD_ MALLOC_TRIM_THRESHOLD_)

# From a service's log, a line for each collection SpiderMonkey logged (JS_GC_PROFILE): `<reason> <JS heap KiB> <native
# KiB>`, what the JS heap held after it and the native memory counted to it. The flags between a collection's states and
# its sizes are letters with gaps between them, so the sizes are found by what precedes them, not by their field.
# shellcheck disable=SC2016  # awk's own fields and variables.
COLLECTION_LINES_AWK='
$1 == "MajorGC:" && $2 ~ /^[0-9]+$/ {
  reason = $5; sizes = $0
  if (sub(/^.* -> [0-9]+ +[A-Z ]*/, "", sizes) && split(sizes, fields, " ") >= 2) print reason, fields[1], fields[2]
}'

# memory_run_driver <run dir> <copy dir> <allocator settings, empty for glibc's defaults> [<NAME=value>…]: one run, with
# those variables given to the service, on the private bus dbus-run-session gave it; off such a bus it starts nothing
# and exits 2. Writes <run dir>/readings (`<network samples> <anonymous KiB> <in use KiB> <anonymous KiB outside the JS
# heap>` a line) and <run dir>/result (`samples= watch= own-collections= elapsed-s= rss-kib= unnamed-anon-kib=
# named-js-heap-mappings=`), and stops everything it started, as it does as soon as the table (TABLE_PID) is gone. The
# network samples are counted by the copy's clock from the moment the watch is held: one every
# NETWORK_SAMPLE_INTERVAL_MS. It runs in a shell of its own (start_cockpit_run), and reads only its arguments and what
# it is handed there.
memory_run_driver() {
  local run_dir="$1" copy_dir="$2" allocator_settings="$3"
  shift 3
  require_own_private_bus "$run_dir"
  local attempt watch_pid watch_state=lost watched_since_us samples=0 started_at=$SECONDS
  local anon_kib outside_js_heap_kib js_heap_in_use_kib own_collections="" rss_kib=""
  local unnamed_anon_kib="" named_js_heap_mappings=""
  local -a allocator_environment=(-u GLIBC_TUNABLES)
  local legacy_malloc_variable
  for legacy_malloc_variable in $LEGACY_MALLOC_VARIABLE_NAMES; do
    allocator_environment+=(-u "$legacy_malloc_variable")
  done
  [[ -n "$allocator_settings" ]] && allocator_environment+=("GLIBC_TUNABLES=$allocator_settings")
  local -a cockpit_service_environment
  set_cockpit_service_environment "$run_dir"
  env -u GJS_DISABLE_JIT "${allocator_environment[@]}" "${cockpit_service_environment[@]}" JS_GC_PROFILE=0 "$@" \
    gjs -m "$copy_dir/service/cockpit.js" >>"$run_dir/service.log" 2>&1 &
  local service_pid=$!
  hold_cockpit_watch "$run_dir"
  # The clock in microseconds, whatever the locale's decimal mark.
  watched_since_us="${EPOCHREALTIME//[!0-9]/}"
  : >"$run_dir/readings"
  while [[ -n "$watch_pid" ]] && (( SECONDS - started_at < RUN_LIMIT_SECONDS )) && kill -0 "$TABLE_PID" 2>/dev/null
  do
    samples=$(( (${EPOCHREALTIME//[!0-9]/} - watched_since_us) / (NETWORK_SAMPLE_INTERVAL_MS * 1000) ))
    anon_kib="" outside_js_heap_kib=""
    read -r anon_kib outside_js_heap_kib < <(awk '
      /^[0-9a-f]+-[0-9a-f]+ / { is_js_heap = ($6 == "[anon:js-gc-heap]"); next }
      /^(Anonymous|Swap):/ { anon_kib += $2; if (!is_js_heap) outside_js_heap_kib += $2 }
      END { if (NR > 0) print anon_kib + 0, outside_js_heap_kib + 0 }' "/proc/$service_pid/smaps" 2>/dev/null)
    [[ -n "$outside_js_heap_kib" ]] || break
    js_heap_in_use_kib="$(awk "$COLLECTION_LINES_AWK" "$run_dir/service.log" \
      | awk '{ last_js_heap_kib = $2 } END { print last_js_heap_kib + 0 }')"
    printf '%s %s %s %s\n' "$samples" "$anon_kib" "$((outside_js_heap_kib + js_heap_in_use_kib))" \
      "$outside_js_heap_kib" >>"$run_dir/readings"
    if (( samples >= END_SAMPLES )); then
      own_collections="$(awk "$COLLECTION_LINES_AWK" "$run_dir/service.log" \
        | awk -v own_reason="$OWN_COLLECTION_REASON" '$1 == own_reason { count++ } END { print count + 0 }')"
      kill -0 "$watch_pid" 2>/dev/null && watch_state=held
      rss_kib="$(awk '$1 == "VmRSS:" { print $2 }' "/proc/$service_pid/status" 2>/dev/null)"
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
  printf 'samples=%s watch=%s own-collections=%s elapsed-s=%s rss-kib=%s ' "$samples" "$watch_state" \
    "$own_collections" "$((SECONDS - started_at))" "$rss_kib" >"$run_dir/result"
  printf 'unnamed-anon-kib=%s named-js-heap-mappings=%s\n' "$unnamed_anon_kib" "$named_js_heap_mappings" \
    >>"$run_dir/result"
  kill "$watch_pid" "$service_pid" 2>/dev/null
  wait 2>/dev/null
  return 0
}

# start_memory_run <run name> <copy dir> <allocator settings> [<NAME=value>…]: starts memory_run_driver
# (start_cockpit_run) in <run name>'s directory.
start_memory_run() {
  local run_dir="$WIRING_TMP/$1" copy_dir="$2" allocator_settings="$3"
  shift 3
  start_cockpit_run "$run_dir" "$RUN_LIMIT_SECONDS" memory_run_driver \
    END_SAMPLES="$END_SAMPLES" NETWORK_SAMPLE_INTERVAL_MS="$NETWORK_SAMPLE_INTERVAL_MS" \
    READING_INTERVAL_SECONDS="$READING_INTERVAL_SECONDS" UNNAMED_READING_COUNT="$UNNAMED_READING_COUNT" \
    UNNAMED_READING_INTERVAL_SECONDS="$UNNAMED_READING_INTERVAL_SECONDS" \
    OWN_COLLECTION_REASON="$OWN_COLLECTION_REASON" \
    LEGACY_MALLOC_VARIABLE_NAMES="${LEGACY_MALLOC_VARIABLES[*]}" COLLECTION_LINES_AWK="$COLLECTION_LINES_AWK" -- \
    "$run_dir" "$copy_dir" "$allocator_settings" "$@"
}

# result_field <run name> <field>: a field of the run's result line; empty when the run wrote none.
result_field() {
  local result_line
  result_line="$(cat "$WIRING_TMP/$1/result" 2>/dev/null)"
  [[ " $result_line" =~ \ $2=([^ ]*) ]] && printf '%s\n' "${BASH_REMATCH[1]}"
}

# window_reading_kib <run name> <field> <percent> <first sample> <last sample>: of the values that field of the readings
# has over that span of network samples, the one that percent of them are at or below; empty when none was taken.
window_reading_kib() {
  awk -v field="$2" -v first="$4" -v last="$5" '$1 >= first && $1 <= last { print $field }' \
    "$WIRING_TMP/$1/readings" 2>/dev/null | sort -n | awk -v percent="$3" '{ values[NR] = $1 }
      END { if (NR > 0) print values[int((NR * percent + 99) / 100)] }'
}

# warm_window_reading_kib <run name> <field> <percent>: that reading over the MEASURE_WINDOW_SAMPLES samples after the
# warm-up.
warm_window_reading_kib() {
  window_reading_kib "$1" "$2" "$3" "$WARM_UP_SAMPLES" "$((WARM_UP_SAMPLES + MEASURE_WINDOW_SAMPLES))"
}

# last_window_reading_kib <run name> <field> <percent>: that reading over the last MEASURE_WINDOW_SAMPLES samples.
last_window_reading_kib() {
  window_reading_kib "$1" "$2" "$3" "$((END_SAMPLES - MEASURE_WINDOW_SAMPLES))" "$END_SAMPLES"
}

# last_window_median_kib <run name>: the median anonymous memory over the last window.
last_window_median_kib() {
  last_window_reading_kib "$1" "$ANON_READING_FIELD" "$MEDIAN_READING_PERCENT"
}

# low_reading_growth_kib <run name> <field>: the low reading of that field of the readings over the last window less the
# one over the window after the warm-up; empty without both.
low_reading_growth_kib() {
  local warm_kib end_kib
  warm_kib="$(warm_window_reading_kib "$1" "$2" "$LOW_READING_PERCENT")"
  end_kib="$(last_window_reading_kib "$1" "$2" "$LOW_READING_PERCENT")"
  [[ -n "$warm_kib" && -n "$end_kib" ]] && printf '%s\n' "$((end_kib - warm_kib))"
}

# own_collections_native_kib <run name>: the native memory each of the service's own collections left, one a line.
own_collections_native_kib() {
  awk "$COLLECTION_LINES_AWK" "$WIRING_TMP/$1/service.log" 2>/dev/null \
    | awk -v own_reason="$OWN_COLLECTION_REASON" '$1 == own_reason { print $3 }'
}

# own_collection_counts <run name>: how many collections of the service's own there were, and how many of them left no
# compiled code, as `<n> <n>`.
own_collection_counts() {
  own_collections_native_kib "$1" \
    | awk -v most_kib="$CODELESS_NATIVE_MAX_KIB" '$1 <= most_kib { codeless++ } END { print NR, codeless + 0 }'
}

# code_drop_verdict <run name>: dropped when at least CODE_DROPS_MIN of the service's own collections left no compiled
# code and most of them left some; otherwise the counts.
code_drop_verdict() {
  local own_count codeless_count
  read -r own_count codeless_count < <(own_collection_counts "$1")
  if (( codeless_count >= CODE_DROPS_MIN && 2 * codeless_count < own_count )); then
    printf 'dropped\n'
  else
    printf 'not dropped (%d of %d collections without compiled code)\n' "$codeless_count" "$own_count"
  fi
}

# own_collections_verdict <run name>: on pace when the service's own collections by the end of the run number
# END_SAMPLES / NETWORK_SAMPLES_PER_COLLECTION, within OWN_COLLECTIONS_TOLERANCE_PERCENT of that; otherwise the count.
own_collections_verdict() {
  local own_collections expected_collections=$((END_SAMPLES / NETWORK_SAMPLES_PER_COLLECTION))
  local allowed_difference=$((expected_collections * OWN_COLLECTIONS_TOLERANCE_PERCENT / 100))
  own_collections="$(result_field "$1" own-collections)"
  if [[ -n "$own_collections" ]] && (( own_collections - expected_collections <= allowed_difference \
    && expected_collections - own_collections <= allowed_difference )); then
    printf 'on pace\n'
  else
    printf 'off pace (%s collections)\n' "${own_collections:-no count of}"
  fi
}

# has_logged_collection <run name>: whether SpiderMonkey logged a collection of any reason in the run.
has_logged_collection() {
  [[ -n "$(awk "$COLLECTION_LINES_AWK" "$WIRING_TMP/$1/service.log" 2>/dev/null)" ]]
}

# reached_verdict <run name>: whether the run reached END_SAMPLES with the service still there and the watch held.
reached_verdict() {
  local samples watch_state
  samples="$(result_field "$1" samples)"
  watch_state="$(result_field "$1" watch)"
  if (( ${samples:-0} >= END_SAMPLES )) && [[ "$watch_state" == held ]]; then
    printf 'reached\n'
  else
    printf 'not reached (samples=%s watch=%s)\n' "${samples:-none}" "${watch_state:-none}"
  fi
}

# bound_verdict <value> <bound>: within when the value is at most the bound, over when above it, none without one.
bound_verdict() {
  if [[ -z "$1" ]]; then printf 'none\n'
  elif (( $1 <= $2 )); then printf 'within\n'
  else printf 'over\n'
  fi
}

printf '\nservice/cockpit.js over %d network samples with a watch held, at %d times its watched pace\n' \
  "$END_SAMPLES" "$SPEED_FACTOR"
RUN_NAMES=(unit defaults uncompiled)
FAST_COPY_DIR="$WIRING_TMP/fast-extension"
copy_summary="$(make_fast_copy "$FAST_COPY_DIR")" || exit 2
check "the copy's scheduler takes its whole-second timeouts as ${MILLISECONDS_PER_COPY_SECOND} ms ones, and its two collection intervals are divided by $SPEED_FACTOR, each found once" \
  "$copy_summary" "$(fast_copy_summary_as_intended)"

UNIT_ALLOCATOR_SETTINGS="$(unit_allocator_settings "$COCKPIT_UNIT")"
start_memory_run unit "$FAST_COPY_DIR" "$UNIT_ALLOCATOR_SETTINGS"
unit_run_pid=$cockpit_run_pid
start_memory_run defaults "$FAST_COPY_DIR" ""
defaults_run_pid=$cockpit_run_pid
start_memory_run uncompiled "$FAST_COPY_DIR" "$UNIT_ALLOCATOR_SETTINGS" GJS_DISABLE_JIT=1
uncompiled_run_pid=$cockpit_run_pid
wait "$unit_run_pid" "$defaults_run_pid" "$uncompiled_run_pid"
# All have ended, so their pids may name other processes from here on.
cockpit_run_groups=()

for run_name in "${RUN_NAMES[@]}"; do
  require_run_started "$WIRING_TMP/$run_name" "$run_name"
  [[ "$(result_field "$run_name" named-js-heap-mappings)" != 0 ]] \
    || fatal "this kernel does not name the JS heap's mappings ([anon:js-gc-heap]), so they would count as unnamed"
  # Without a line for any collection of a whole run the log cannot be judged. A service that stopped fails its rows.
  [[ "$(reached_verdict "$run_name")" != reached ]] || has_logged_collection "$run_name" \
    || fatal "SpiderMonkey logged no collection in the $run_name run (JS_GC_PROFILE)"
  read -r own_collection_count codeless_collection_count < <(own_collection_counts "$run_name")
  own_native_kib="$(own_collections_native_kib "$run_name" | sort -n)"
  printf '  %s: %s; anonymous %s KiB over the last window\n' "$run_name" \
    "$(cat "$WIRING_TMP/$run_name/result" 2>/dev/null)" "$(last_window_median_kib "$run_name")"
  printf '    memory in use: growth %s KiB, outside the JS heap alone %s\n' \
    "$(low_reading_growth_kib "$run_name" "$IN_USE_READING_FIELD")" \
    "$(low_reading_growth_kib "$run_name" "$OUTSIDE_JS_HEAP_READING_FIELD")"
  printf '    its own collections: %s, %s without compiled code, native %s to %s KiB\n' \
    "$own_collection_count" "$codeless_collection_count" \
    "$(head -n 1 <<<"$own_native_kib")" "$(tail -n 1 <<<"$own_native_kib")"
done
unit_unnamed_verdict="$(bound_verdict "$(result_field unit unnamed-anon-kib)" "$UNNAMED_ANON_MAX_KIB")"
unit_level_verdict="$(bound_verdict "$(last_window_median_kib unit)" "$ANON_MAX_KIB")"
uncompiled_growth_kib="$(low_reading_growth_kib uncompiled "$IN_USE_READING_FIELD")"
uncompiled_growth_verdict="$(bound_verdict "$uncompiled_growth_kib" "$IN_USE_GROWTH_MAX_KIB")"
check "with resource-pulse-cockpit.service's allocator settings ($UNIT_ALLOCATOR_SETTINGS), the run reaches $END_SAMPLES network samples within $RUN_LIMIT_SECONDS s, the service still there and the watch held" \
  "$(reached_verdict unit)" reached
check "with them, the service's own garbage collections by then number one per $NETWORK_SAMPLES_PER_COLLECTION network samples, within $OWN_COLLECTIONS_TOLERANCE_PERCENT %: the scheduler collects at its pace, and the service samples at the pace the run counts" \
  "$(own_collections_verdict unit)" "on pace"
check "with them, the service's unnamed anonymous mappings (its other threads' arenas and stacks, and large blocks) hold at most $UNNAMED_ANON_MAX_KIB KiB after $END_SAMPLES samples" \
  "$(reached_verdict unit) unnamed=$unit_unnamed_verdict" "reached unnamed=within"
check "with them, its whole anonymous memory is at most $ANON_MAX_KIB KiB over the last $MEASURE_WINDOW_SAMPLES samples" \
  "$(reached_verdict unit) level=$unit_level_verdict" "reached level=within"
check "with them, at least $CODE_DROPS_MIN of its own garbage collections leave no compiled code (at most $CODELESS_NATIVE_MAX_KIB KiB of native memory), and most of them leave some" \
  "$(reached_verdict unit) $(code_drop_verdict unit)" "reached dropped"
check "with them and without SpiderMonkey's compilers, its memory in use grows by at most $IN_USE_GROWTH_MAX_KIB KiB from the $MEASURE_WINDOW_SAMPLES samples after the first $WARM_UP_SAMPLES to the last $MEASURE_WINDOW_SAMPLES" \
  "$(reached_verdict uncompiled) growth=$uncompiled_growth_verdict" "reached growth=within"
defaults_unnamed_verdict="$(bound_verdict "$(result_field defaults unnamed-anon-kib)" \
  "$UNNAMED_ANON_MAX_KIB")"
check "with glibc's defaults the same run's unnamed mappings hold over $UNNAMED_ANON_MAX_KIB KiB, so the row above on them can see on this host what one arena stops" \
  "$(reached_verdict defaults) unnamed=$defaults_unnamed_verdict" "reached unnamed=over"

if (( FAIL > 0 )); then
  for run_name in "${RUN_NAMES[@]}"; do
    for run_log in service watch bus; do
      # Without SpiderMonkey's hundreds of lines, which the figures above sum up.
      sed -e '/^MajorGC:/d' -e "s/^/    $run_name $run_log log: /" "$WIRING_TMP/$run_name/$run_log.log" 2>/dev/null
    done
  done
fi

# This table's own total. The guide states it.
EXPECTED_ROWS=8

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
if (( PASS + FAIL != EXPECTED_ROWS )); then
  printf '\033[1;31m✗\033[0m row total: expected %d, ran %d — a check did not run\n' \
    "$EXPECTED_ROWS" "$((PASS + FAIL))"
  FAIL=$((FAIL + 1))
fi
(( FAIL == 0 ))
