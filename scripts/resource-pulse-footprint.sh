#!/usr/bin/env bash
#
# scripts/resource-pulse-footprint.sh
# ===================================
#
# Record Resource Pulse's footprint on a running desktop, one line a run, so the
# services' and GNOME Shell's cost can be followed hour by hour over days.
# systemd/resource-pulse-footprint.timer runs it once an hour; it can also be
# run by hand. It reads the system, and writes only its own log.
#
# Each run appends one tab-separated line to
#   ${XDG_STATE_HOME:-~/.local/state}/resource-pulse/footprint.tsv
# whose first line names the columns:
#   - time, epoch_s: when the line was taken (local time, and Unix seconds);
#   - boot, uptime_s, suspends: the kernel's boot id, the seconds since boot
#     (/proc/uptime) and the count of suspends so far
#     (/sys/power/suspend_stats/success), which tell the next line whether the
#     machine was awake all the time between the two (a hibernation is not
#     counted, so its time reads as awake and that line's CPU figures read low);
#   - interval_s: the seconds since the line before, when the machine was awake
#     all that time (the same boot, no suspend between); "-" otherwise;
#   - checkout: the version of the checkout this script belongs to, as
#     `git describe --tags --always` gives it;
#   - claude_sessions: how many Claude Code sessions are running, the *.json
#     files in ${CLAUDE_CONFIG_DIR:-~/.claude}/sessions, counted by name and
#     never opened, since the cockpit service's cost grows with its sessions;
#   - for the sampler (sampler_*, resource-pulse.service) and the cockpit
#     service (cockpit_*, resource-pulse-cockpit.service):
#       since: when the unit last started (Unix seconds);
#       cpu_ns: systemd's count of its CPU time (CPUUsageNSec);
#       cpu_pct: its CPU since the line before, as a % of one core, when the
#         interval is known, at least MIN_CPU_INTERVAL_SECONDS, and the unit has
#         not restarted since;
#       rss_kib: its main process's resident memory (VmRSS), what its budget
#         in docs/guide.md is set on;
#       mem_kib, anon_kib, file_kib, peak_kib: its cgroup's memory.current,
#         the anon and file lines of memory.stat, and memory.peak;
#   - shell_since, shell_rss_kib, shell_hwm_kib: when GNOME Shell's unit
#     (org.gnome.Shell@<mode>.service) started, and its process's resident
#     memory and high-water mark (VmRSS, VmHWM);
#   - breaches: the budgets this line breaks, comma-separated, or "-";
#   - shell_anon_kib, shell_swap_kib: GNOME Shell's resident anonymous memory
#     and its memory swapped out (RssAnon, VmSwap), so that memory swapped out
#     does not read as memory freed. They come after breaches because they were
#     added later: every column since the first version's last, breaches
#     (FIRST_VERSION_LAST_COLUMN), is added at the end.
# A value that cannot be read, or a unit that is not running, is "-".
#
# The budgets it checks are docs/guide.md's: the sampler's resident memory at
# most SAMPLER_RSS_BUDGET_KIB, the cockpit service's at most
# COCKPIT_RSS_BUDGET_KIB, and each service's CPU under (never at) its budget
# with a watch held (the higher of its two), since an hour mixes watched and
# unwatched time.
# "Flat over 24 h" needs a day of lines, not one: compare the lines.
#
# A log an earlier version wrote, whose first line names this version's columns
# up to breaches or later but not the last ones, is kept: its first line is
# widened to name them all, and its earlier lines stay as they are, without the
# columns added since. A log whose first line names any other columns is set
# aside as footprint.old.tsv, replacing any earlier one, and a new log starts.
# Past LOG_MAX_READINGS lines the oldest are dropped, down to LOG_KEPT_READINGS.
#
# Reads only systemd's properties of the three units (one `systemctl --user
# show`), /proc/uptime, the boot id, and <proc root>/<pid>/status of each
# unit's main process, their cgroups' memory files, the suspend count, and the
# names in the sessions folder: no argument list, no environment and no
# process-listing tool, all of which print what other processes were started
# with.
#
# Usage: scripts/resource-pulse-footprint.sh   (no arguments)
# Environment: RESOURCE_PULSE_ROOT (the checkout whose version is recorded;
#              default: the parent of this script's directory, a link to the
#              script resolved first), XDG_STATE_HOME, CLAUDE_CONFIG_DIR, HOME;
#              PROC_ROOT (default /proc) and SYS_ROOT (default /sys), overridable
#              for the test fixture.
# Exit: 0 recorded, within every budget; 1 recorded, a budget broken (each
#       named on stderr); 2 nothing recorded (bad usage, no answer from
#       systemctl, a state folder it cannot create, another run holding the
#       log for LOG_LOCK_WAIT_SECONDS, or a log that cannot be written).

set -uo pipefail
shopt -s nullglob

readonly PROC_ROOT="${PROC_ROOT:-/proc}"
readonly SYS_ROOT="${SYS_ROOT:-/sys}"
readonly SAMPLER_UNIT="resource-pulse.service"
readonly COCKPIT_UNIT="resource-pulse-cockpit.service"
# GNOME Shell's own unit: its instance names the session mode (gnome, ubuntu, ...).
readonly SHELL_UNIT_PATTERN="org.gnome.Shell@*.service"
readonly UNIT_PROPERTIES="Id,ActiveState,MainPID,ActiveEnterTimestamp,CPUUsageNSec,ControlGroup"
readonly SYSTEMCTL_TIMEOUT_SECONDS=10
readonly GIT_DESCRIBE_TIMEOUT_SECONDS=5
readonly LOG_LOCK_WAIT_SECONDS=30
# docs/guide.md's budgets: resident memory, and CPU with a watch held, in
# thousandths of a percent of one core.
readonly SAMPLER_RSS_BUDGET_KIB=8192
readonly COCKPIT_RSS_BUDGET_KIB=49152
readonly SAMPLER_CPU_BUDGET_MILLIPERCENT=100
readonly COCKPIT_CPU_BUDGET_MILLIPERCENT=150
# A little over a year of hourly lines, trimmed to a year of them.
readonly LOG_MAX_READINGS=9000
readonly LOG_KEPT_READINGS=8760
readonly NO_VALUE='-'
readonly BYTES_PER_KIB=1024
# The shortest interval a CPU figure is given for: over less, a figure says
# more about where a service's 2 s sample fell than about what it costs.
readonly MIN_CPU_INTERVAL_SECONDS=600
readonly CENTISECONDS_PER_SECOND=100
readonly MILLIPERCENT_PER_PERCENT=1000
# The CPU time, in ns, that a thousandth of a percent of one core spends in one
# centisecond: 10^7 ns * 10^-5.
readonly NANOSECONDS_PER_MILLIPERCENT_CENTISECOND=100
readonly EXIT_BUDGET_BROKEN=1
readonly EXIT_NOT_RECORDED=2
readonly MESSAGE_PREFIX="resource-pulse-footprint:"
readonly LOG_COLUMNS=(
  time epoch_s boot uptime_s suspends interval_s checkout claude_sessions
  sampler_since sampler_cpu_ns sampler_cpu_pct sampler_rss_kib sampler_mem_kib sampler_anon_kib sampler_file_kib
  sampler_peak_kib
  cockpit_since cockpit_cpu_ns cockpit_cpu_pct cockpit_rss_kib cockpit_mem_kib cockpit_anon_kib cockpit_file_kib
  cockpit_peak_kib
  shell_since shell_rss_kib shell_hwm_kib
  breaches
  shell_anon_kib shell_swap_kib
)
# The first version's last column. Every column since is added at the end of
# LOG_COLUMNS, so a line an earlier version wrote holds the leading columns
# alone, at least up to this one, and reads as having none of the others.
readonly FIRST_VERSION_LAST_COLUMN="breaches"

# not_recorded <message>: says why nothing was recorded, and exits 2.
not_recorded() {
  printf '%s %s; nothing recorded\n' "$MESSAGE_PREFIX" "$1" >&2
  exit "$EXIT_NOT_RECORDED"
}

if (( $# != 0 )); then
  printf 'usage: %s   (no arguments)\n' "${BASH_SOURCE[0]}" >&2
  exit "$EXIT_NOT_RECORDED"
fi

script_file="$(readlink -f "${BASH_SOURCE[0]}")"
script_dir="${script_file%/*}"
readonly CHECKOUT_ROOT="${RESOURCE_PULSE_ROOT:-${script_dir%/*}}"
readonly STATE_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/resource-pulse"
readonly LOG_FILE="$STATE_DIR/footprint.tsv"
readonly WIDENED_LOG_FILE="$LOG_FILE.widened"
readonly SET_ASIDE_LOG_FILE="$STATE_DIR/footprint.old.tsv"
readonly LOG_LOCK_FILE="$STATE_DIR/footprint.lock"
readonly SESSIONS_DIR="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/sessions"

# The reading being taken, by column name; every column starts as NO_VALUE.
declare -A reading=()
for column in "${LOG_COLUMNS[@]}"; do reading[$column]="$NO_VALUE"; done
# The line before, by column name, when the log has one.
declare -A previous=()
# The units' properties, keyed "<unit id>|<property>".
declare -A unit_property=()
breach_names=()

# The helpers set variables rather than print, so a run forks only for the
# external tools it needs (systemctl, git, tail, wc, flock): a command
# substitution forks a subshell, and a run of this script is mostly helpers.

# set_reading_digits <column> <text>: the text when it is a whole number, NO_VALUE otherwise.
set_reading_digits() {
  if [[ "$2" =~ ^[0-9]+$ ]]; then reading[$1]="$2"; else reading[$1]="$NO_VALUE"; fi
}

# to_centiseconds <variable> <seconds with two decimals>: sets the variable to
# them as whole centiseconds, or fails.
to_centiseconds() {
  [[ "$2" =~ ^([0-9]+)\.([0-9]{2})$ ]] || return 1
  printf -v "$1" '%d' "$(( 10#${BASH_REMATCH[1]} * CENTISECONDS_PER_SECOND + 10#${BASH_REMATCH[2]} ))"
}

# format_centiseconds_as_seconds <variable> <centiseconds>: sets the variable to
# the seconds, with two decimals.
format_centiseconds_as_seconds() {
  printf -v "$1" '%d.%02d' "$(( $2 / CENTISECONDS_PER_SECOND ))" "$(( $2 % CENTISECONDS_PER_SECOND ))"
}

# format_millipercent_as_percent <variable> <thousandths of a percent>: sets the
# variable to the percentage, with three decimals.
format_millipercent_as_percent() {
  printf -v "$1" '%d.%03d' "$(( $2 / MILLIPERCENT_PER_PERCENT ))" "$(( $2 % MILLIPERCENT_PER_PERCENT ))"
}

# join_fields <variable> <separator> <field>...: sets the variable to the fields
# joined by the separator's one character.
join_fields() {
  local IFS="$2"
  printf -v "$1" '%s' "${*:3}"
}

# read_first_line <path>: sets first_line to the file's first line, or fails
# when it cannot be read.
read_first_line() {
  first_line=""
  [[ -r "$1" ]] || return 1
  IFS= read -r first_line 2>/dev/null <"$1" || [[ -n "$first_line" ]]
}

# read_unit_properties: asks systemd once for the three units' properties, into
# unit_property. Fails when systemctl gives no answer.
read_unit_properties() {
  local show_output line block_lines=()
  show_output="$(timeout "$SYSTEMCTL_TIMEOUT_SECONDS" systemctl --user show -p "$UNIT_PROPERTIES" \
    --timestamp=unix "$SAMPLER_UNIT" "$COCKPIT_UNIT" "$SHELL_UNIT_PATTERN" 2>/dev/null)" || return 1
  # Blocks of Key=Value lines, one block a unit, each ended by a blank line; the
  # order of the keys within a block is systemd's, so a block is keyed by its Id.
  while IFS= read -r line || [[ -n "$line" ]]; do
    if [[ -n "$line" ]]; then block_lines+=("$line"); continue; fi
    store_unit_block "${block_lines[@]}"
    block_lines=()
  done <<<"$show_output"
  store_unit_block "${block_lines[@]}"
}

# store_unit_block <Key=Value line>...: stores one unit's block in unit_property under its Id.
store_unit_block() {
  local line unit_id=""
  for line in "$@"; do
    [[ "$line" == Id=* ]] && unit_id="${line#Id=}"
  done
  [[ -n "$unit_id" ]] || return 0
  for line in "$@"; do
    [[ "$line" == *=* ]] && unit_property["$unit_id|${line%%=*}"]="${line#*=}"
  done
  return 0
}

# find_active_shell_unit: sets shell_unit to the Id of the active unit matching
# SHELL_UNIT_PATTERN, or to nothing.
find_active_shell_unit() {
  local property_key unit_id
  shell_unit=""
  for property_key in "${!unit_property[@]}"; do
    [[ "$property_key" == *"|Id" ]] || continue
    unit_id="${property_key%|Id}"
    # shellcheck disable=SC2053  # The pattern is meant to match as a glob.
    if [[ "$unit_id" == $SHELL_UNIT_PATTERN && "${unit_property[$unit_id|ActiveState]:-}" == active ]]; then
      shell_unit="$unit_id"
      return 0
    fi
  done
}

# set_reading_since <column> <unit id>: when the unit last started, in Unix seconds, or NO_VALUE.
set_reading_since() {
  local started="${unit_property[$2|ActiveEnterTimestamp]:-}"
  set_reading_digits "$1" "${started#@}"
}

# read_process_memory <pid> <status key>=<column>...: reads each named line of
# the process's status file (VmRSS, VmHWM, RssAnon, VmSwap: all in kB) into its
# column of reading, in KiB.
read_process_memory() {
  local pid="$1" key_and_column key value _unit
  local -A column_of_key=()
  for key_and_column in "${@:2}"; do column_of_key[${key_and_column%%=*}]="${key_and_column#*=}"; done
  [[ "$pid" =~ ^[1-9][0-9]*$ && -r "$PROC_ROOT/$pid/status" ]] || return 0
  while IFS=$': \t' read -r key value _unit; do
    [[ -n "$key" && -n "${column_of_key[$key]:-}" ]] && set_reading_digits "${column_of_key[$key]}" "$value"
  done 2>/dev/null <"$PROC_ROOT/$pid/status"
  return 0
}

# set_reading_kib_from_bytes_file <column> <path>: the whole number of bytes in
# the file, as KiB, or NO_VALUE.
set_reading_kib_from_bytes_file() {
  reading[$1]="$NO_VALUE"
  read_first_line "$2" || return 0
  [[ "$first_line" =~ ^[0-9]+$ ]] && reading[$1]="$(( first_line / BYTES_PER_KIB ))"
  return 0
}

# read_cgroup_memory <control group> <column prefix>: reads the cgroup's
# memory.current, memory.peak and memory.stat's anon and file into reading, in KiB.
read_cgroup_memory() {
  local control_group="$1" prefix="$2" cgroup_dir key value
  # A control group is an absolute path under the cgroup root, and never climbs out of it.
  [[ "$control_group" == /* && "$control_group" != *..* ]] || return 0
  cgroup_dir="$SYS_ROOT/fs/cgroup$control_group"
  set_reading_kib_from_bytes_file "${prefix}_mem_kib" "$cgroup_dir/memory.current"
  set_reading_kib_from_bytes_file "${prefix}_peak_kib" "$cgroup_dir/memory.peak"
  [[ -r "$cgroup_dir/memory.stat" ]] || return 0
  while read -r key value; do
    [[ "$value" =~ ^[0-9]+$ ]] || continue
    case "$key" in
      anon) reading[${prefix}_anon_kib]="$(( value / BYTES_PER_KIB ))" ;;
      file) reading[${prefix}_file_kib]="$(( value / BYTES_PER_KIB ))" ;;
    esac
  done 2>/dev/null <"$cgroup_dir/memory.stat"
}

# record_service <unit> <column prefix>: reads one service's columns into reading,
# leaving them NO_VALUE while it is not active.
record_service() {
  local unit="$1" prefix="$2"
  [[ "${unit_property[$unit|ActiveState]:-}" == active ]] || return 0
  set_reading_since "${prefix}_since" "$unit"
  set_reading_digits "${prefix}_cpu_ns" "${unit_property[$unit|CPUUsageNSec]:-}"
  read_process_memory "${unit_property[$unit|MainPID]:-0}" "VmRSS=${prefix}_rss_kib"
  read_cgroup_memory "${unit_property[$unit|ControlGroup]:-}" "$prefix"
}

# read_clock_columns: when the line is taken, and the boot, uptime and suspend
# count that tell the next line whether the machine was awake in between.
read_clock_columns() {
  local uptime_seconds _centiseconds
  printf -v 'reading[time]' '%(%Y-%m-%dT%H:%M:%S%z)T' -1
  printf -v 'reading[epoch_s]' '%(%s)T' -1
  if read_first_line "$PROC_ROOT/sys/kernel/random/boot_id" && [[ "$first_line" =~ ^[0-9a-f-]+$ ]]; then
    reading[boot]="$first_line"
  fi
  if read_first_line "$PROC_ROOT/uptime"; then
    uptime_seconds="${first_line%% *}"
    to_centiseconds _centiseconds "$uptime_seconds" && reading[uptime_s]="$uptime_seconds"
  fi
  read_first_line "$SYS_ROOT/power/suspend_stats/success"
  set_reading_digits suspends "$first_line"
}

# read_checkout_version: the checkout's version, as git describe gives it, kept
# to the characters a version uses.
read_checkout_version() {
  local described
  described="$(timeout "$GIT_DESCRIBE_TIMEOUT_SECONDS" git -C "$CHECKOUT_ROOT" describe --tags --always 2>/dev/null)" \
    || return 0
  [[ "$described" =~ ^[A-Za-z0-9._+-]+$ ]] && reading[checkout]="$described"
  return 0
}

# count_claude_sessions: the *.json files in the sessions folder, by name only.
count_claude_sessions() {
  local session_files=()
  [[ -d "$SESSIONS_DIR" ]] || return 0
  session_files=("$SESSIONS_DIR"/*.json)
  reading[claude_sessions]="${#session_files[@]}"
}

# read_previous_line: the log's last line, by column name, when the log holds one
# under its header: of this version's width, or of an earlier version's
# (FIRST_VERSION_COLUMN_COUNT fields or more), its later columns then unset.
read_previous_line() {
  local last_line fields=() column_index
  [[ -f "$LOG_FILE" ]] || return 0
  last_line="$(tail -n 1 "$LOG_FILE" 2>/dev/null)" || return 0
  [[ -n "$last_line" && "$last_line" != "$header_line" ]] || return 0
  IFS=$'\t' read -r -a fields <<<"$last_line"
  (( ${#fields[@]} >= FIRST_VERSION_COLUMN_COUNT && ${#fields[@]} <= ${#LOG_COLUMNS[@]} )) || return 0
  for column_index in "${!fields[@]}"; do
    previous[${LOG_COLUMNS[$column_index]}]="${fields[$column_index]}"
  done
}

# find_awake_interval: sets interval_cs to the centiseconds since the line before
# when the machine was awake all that time (the same boot, the same suspend
# count, a later uptime); fails otherwise.
find_awake_interval() {
  local now_cs previous_cs
  (( ${#previous[@]} > 0 )) || return 1
  [[ "${reading[boot]}" != "$NO_VALUE" && "${reading[boot]}" == "${previous[boot]}" ]] || return 1
  [[ "${reading[suspends]}" == "${previous[suspends]}" ]] || return 1
  to_centiseconds now_cs "${reading[uptime_s]}" || return 1
  to_centiseconds previous_cs "${previous[uptime_s]}" || return 1
  (( now_cs > previous_cs )) || return 1
  interval_cs=$(( now_cs - previous_cs ))
}

# record_cpu_percent <column prefix>: the service's CPU over interval_cs, as a %
# of one core, when it has not restarted since the line before.
record_cpu_percent() {
  local prefix="$1" cpu_now cpu_before cpu_delta_ns millipercent_ns millipercent
  [[ "${reading[${prefix}_since]}" != "$NO_VALUE" ]] || return 0
  [[ "${reading[${prefix}_since]}" == "${previous[${prefix}_since]:-}" ]] || return 0
  cpu_now="${reading[${prefix}_cpu_ns]}"
  cpu_before="${previous[${prefix}_cpu_ns]:-}"
  [[ "$cpu_now" =~ ^[0-9]+$ && "$cpu_before" =~ ^[0-9]+$ ]] || return 0
  (( cpu_now >= cpu_before )) || return 0
  cpu_delta_ns=$(( cpu_now - cpu_before ))
  # In thousandths of a percent of one core, rounded to the nearest: the CPU
  # time over what a thousandth of a percent spends in the interval.
  millipercent_ns=$(( interval_cs * NANOSECONDS_PER_MILLIPERCENT_CENTISECOND ))
  millipercent=$(( (cpu_delta_ns + millipercent_ns / 2) / millipercent_ns ))
  format_millipercent_as_percent "reading[${prefix}_cpu_pct]" "$millipercent"
}

# judge_memory_budget <column> <budget in KiB> <what>: names a breach when the
# column's resident memory is over its budget ("at most").
judge_memory_budget() {
  local column="$1" budget_kib="$2" what="$3" figure="${reading[$1]}"
  [[ "$figure" != "$NO_VALUE" ]] || return 0
  (( figure > budget_kib )) || return 0
  breach_names+=("$column>$budget_kib")
  printf '%s %s is %s KiB, over its budget of %s KiB\n' "$MESSAGE_PREFIX" "$what" "$figure" "$budget_kib" >&2
}

# judge_cpu_budget <column> <budget in thousandths of a percent> <what>: names a
# breach when the column's CPU figure is not under its budget ("under").
judge_cpu_budget() {
  local column="$1" budget_millipercent="$2" what="$3" figure="${reading[$1]}" figure_millipercent shown_budget
  [[ "$figure" != "$NO_VALUE" ]] || return 0
  figure_millipercent="${figure/./}"
  (( 10#$figure_millipercent >= budget_millipercent )) || return 0
  format_millipercent_as_percent shown_budget "$budget_millipercent"
  breach_names+=("$column>=$shown_budget")
  printf '%s %s is %s %% of one core, not under its budget of %s %% of one core\n' \
    "$MESSAGE_PREFIX" "$what" "$figure" "$shown_budget" >&2
}

# find_earlier_header_width <first line>: sets earlier_header_width to how many
# columns the line names when it is an earlier version's header: this version's
# leading columns, at least FIRST_VERSION_COLUMN_COUNT of them and not all.
# Fails otherwise.
find_earlier_header_width() {
  local header_fields=()
  [[ "$header_line" == "$1"$'\t'* ]] || return 1
  IFS=$'\t' read -r -a header_fields <<<"$1"
  (( ${#header_fields[@]} >= FIRST_VERSION_COLUMN_COUNT )) || return 1
  earlier_header_width="${#header_fields[@]}"
}

# widen_log_header: rewrites the log's first line as this version's, keeping
# every line under it as it is. Fails, leaving the log untouched, when it cannot.
widen_log_header() {
  if { printf '%s\n' "$header_line" && tail -n +2 "$LOG_FILE"; } >"$WIDENED_LOG_FILE" 2>/dev/null \
    && mv -f "$WIDENED_LOG_FILE" "$LOG_FILE" 2>/dev/null; then
    return 0
  fi
  rm -f "$WIDENED_LOG_FILE"
  return 1
}

# trim_log: past LOG_MAX_READINGS lines, keeps the header and the newest LOG_KEPT_READINGS.
trim_log() {
  local line_count trimmed_file="$LOG_FILE.trimmed"
  line_count="$(wc -l <"$LOG_FILE")" || return 0
  (( line_count - 1 > LOG_MAX_READINGS )) || return 0
  if { printf '%s\n' "$header_line" && tail -n "$LOG_KEPT_READINGS" "$LOG_FILE"; } >"$trimmed_file"; then
    mv -f "$trimmed_file" "$LOG_FILE" || printf '%s could not trim %s\n' "$MESSAGE_PREFIX" "$LOG_FILE" >&2
  else
    rm -f "$trimmed_file"
    printf '%s could not trim %s\n' "$MESSAGE_PREFIX" "$LOG_FILE" >&2
  fi
}

join_fields header_line $'\t' "${LOG_COLUMNS[@]}"
readonly header_line
FIRST_VERSION_COLUMN_COUNT=0
for column_index in "${!LOG_COLUMNS[@]}"; do
  [[ "${LOG_COLUMNS[$column_index]}" == "$FIRST_VERSION_LAST_COLUMN" ]] && FIRST_VERSION_COLUMN_COUNT=$(( column_index + 1 ))
done
readonly FIRST_VERSION_COLUMN_COUNT
(( FIRST_VERSION_COLUMN_COUNT > 0 )) || not_recorded "$FIRST_VERSION_LAST_COLUMN is not among the log's columns"

read_unit_properties || not_recorded "systemctl --user show gave no answer within ${SYSTEMCTL_TIMEOUT_SECONDS} s"
read_clock_columns
read_checkout_version
count_claude_sessions
record_service "$SAMPLER_UNIT" sampler
record_service "$COCKPIT_UNIT" cockpit
find_active_shell_unit
if [[ -n "$shell_unit" ]]; then
  set_reading_since shell_since "$shell_unit"
  read_process_memory "${unit_property[$shell_unit|MainPID]:-0}" VmRSS=shell_rss_kib VmHWM=shell_hwm_kib \
    RssAnon=shell_anon_kib VmSwap=shell_swap_kib
fi

[[ -d "$STATE_DIR" ]] || mkdir -p "$STATE_DIR" 2>/dev/null || not_recorded "cannot create $STATE_DIR"
exec {log_lock_fd}>"$LOG_LOCK_FILE" || not_recorded "cannot open $LOG_LOCK_FILE"
flock -w "$LOG_LOCK_WAIT_SECONDS" "$log_lock_fd" \
  || not_recorded "another run held $LOG_LOCK_FILE for ${LOG_LOCK_WAIT_SECONDS} s"

# A log written before the added columns is widened; one written under other
# columns is set aside, never mixed with this one's.
if [[ -s "$LOG_FILE" ]] && read_first_line "$LOG_FILE"; then
  if find_earlier_header_width "$first_line"; then
    widen_log_header || not_recorded "cannot widen the column names of $LOG_FILE"
    printf '%s %s now names %s too; its earlier lines stay without them\n' \
      "$MESSAGE_PREFIX" "$LOG_FILE" "${LOG_COLUMNS[*]:earlier_header_width}" >&2
  elif [[ "$first_line" != "$header_line" ]]; then
    mv -f "$LOG_FILE" "$SET_ASIDE_LOG_FILE" || not_recorded "cannot set aside $LOG_FILE, written under other columns"
    printf '%s %s was written under other columns, so it is now %s\n' \
      "$MESSAGE_PREFIX" "$LOG_FILE" "$SET_ASIDE_LOG_FILE" >&2
  fi
fi
read_previous_line
if find_awake_interval; then
  format_centiseconds_as_seconds 'reading[interval_s]' "$interval_cs"
  if (( interval_cs >= MIN_CPU_INTERVAL_SECONDS * CENTISECONDS_PER_SECOND )); then
    record_cpu_percent sampler
    record_cpu_percent cockpit
  fi
fi

judge_memory_budget sampler_rss_kib "$SAMPLER_RSS_BUDGET_KIB" "the sampler's resident memory"
judge_memory_budget cockpit_rss_kib "$COCKPIT_RSS_BUDGET_KIB" "the cockpit service's resident memory"
judge_cpu_budget sampler_cpu_pct "$SAMPLER_CPU_BUDGET_MILLIPERCENT" "the sampler's CPU since the line before"
judge_cpu_budget cockpit_cpu_pct "$COCKPIT_CPU_BUDGET_MILLIPERCENT" "the cockpit service's CPU since the line before"
(( ${#breach_names[@]} == 0 )) || join_fields 'reading[breaches]' , "${breach_names[@]}"

line_values=()
for column in "${LOG_COLUMNS[@]}"; do line_values+=("${reading[$column]}"); done
reading_line=""
join_fields reading_line $'\t' "${line_values[@]}"
if [[ ! -s "$LOG_FILE" ]]; then
  printf '%s\n' "$header_line" >"$LOG_FILE" 2>/dev/null || not_recorded "cannot write $LOG_FILE"
fi
printf '%s\n' "$reading_line" >>"$LOG_FILE" 2>/dev/null || not_recorded "cannot write $LOG_FILE"
trim_log

(( ${#breach_names[@]} == 0 )) || exit "$EXIT_BUDGET_BROKEN"
exit 0
