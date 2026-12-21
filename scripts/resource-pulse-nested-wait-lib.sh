#!/usr/bin/env bash
# shellcheck shell=bash
#
# scripts/resource-pulse-nested-wait-lib.sh
# =========================================
#
# The wait a check needs between `resource-pulse-nested.sh start` and its first step. `start` returns once the nested
# shell answers; a shell that draws no animations answers while it still loads the extension, so a step asked at once
# would find no card and no cockpit.
#
# Sourced, never run: sourcing it only defines names.

# GNOME Shell's ExtensionState.ACTIVE.
readonly NESTED_EXTENSION_ACTIVE_STATE=1
readonly NESTED_EXTENSION_STATE_JS="Main.extensionManager.lookup('resource-pulse@zvibaratz.github.io')?.state"
readonly NESTED_EXTENSION_WAIT_ATTEMPTS=60      # 30 s, beside the time the requests take
readonly NESTED_EXTENSION_WAIT_INTERVAL_SECONDS=0.5

#######################################
# Wait until the extension of the run RESOURCE_PULSE_NESTED_DIR names is active. An eval that fails counts as not
# active yet, and the next one is asked.
# Arguments:
#   $1 - the path of scripts/resource-pulse-nested.sh
# Outputs:
#   the last state read, on stdout; "unread" when no eval answered
# Returns:
#   0 once it is active, 1 when it is not after the last attempt
#######################################
wait_for_active_extension() {
    local nested_script_path="$1" extension_state='' attempt
    for (( attempt = 0; attempt < NESTED_EXTENSION_WAIT_ATTEMPTS; attempt++ )); do
        extension_state="$("$nested_script_path" eval "$NESTED_EXTENSION_STATE_JS" 2>/dev/null)"
        if [[ "$extension_state" == "$NESTED_EXTENSION_ACTIVE_STATE" ]]; then
            printf '%s\n' "$extension_state"
            return 0
        fi
        sleep "$NESTED_EXTENSION_WAIT_INTERVAL_SECONDS"
    done
    printf '%s\n' "${extension_state:-unread}"
    return 1
}
