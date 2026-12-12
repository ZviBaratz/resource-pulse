//! Which of a pane's foreground processes is its Claude session, as herdr's `pane.process_info`
//! reply says it (`claudeProcessAmong` in the extension's `service/sources/sessions.js`).

use serde::de::{IgnoredAny, MapAccess};

use super::json_fields::{
    EntriesOfList, FirstTextOfList, ListEntry, NumberOrNull, ObjectFields, ObjectOrNull, TextOrNull,
};
use super::process_files::pid_from_number;

/// The basename of Claude Code's launcher, and the name herdr reports for it.
const CLAUDE_PROCESS_NAME: &str = "claude";
/// Part of the path of the versioned binary Claude Code runs teammates as, whose process name is
/// the bare version.
const CLAUDE_VERSIONED_BINARY_PATH_FRAGMENT: &str = "/claude/versions/";

/// A pane's Claude process, as herdr describes it.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct ClaudeProcess {
    /// Its pid; `None` when herdr gives none that a process can have.
    pub pid: Option<u32>,
    /// Its working directory, which names its transcript's project directory.
    pub cwd: Option<String>,
}

/// The fields of one of a pane's foreground processes the rule below reads.
#[derive(Default)]
pub(super) struct ForegroundProcessFields {
    argv: FirstTextOfList,
    argv0: TextOrNull,
    cwd: TextOrNull,
    name: TextOrNull,
    pid: NumberOrNull,
}

impl ObjectFields for ForegroundProcessFields {
    fn read_field<'de, Map: MapAccess<'de>>(
        &mut self,
        name: &str,
        map: &mut Map,
    ) -> Result<(), Map::Error> {
        match name {
            "argv" => self.argv = map.next_value()?,
            "argv0" => self.argv0 = map.next_value()?,
            "cwd" => self.cwd = map.next_value()?,
            "name" => self.name = map.next_value()?,
            "pid" => self.pid = map.next_value()?,
            _ => {
                map.next_value::<IgnoredAny>()?;
            }
        }
        Ok(())
    }
}

impl ForegroundProcessFields {
    /// Whether the process is a Claude session: its first argument (else `argv0`, else its name)
    /// has the basename `claude` or is a path of the versioned binary, or its name is `claude`.
    fn is_claude(&self) -> bool {
        let process_name = self.name.0.as_deref();
        let command = self
            .argv
            .0
            .as_deref()
            .or(self.argv0.0.as_deref())
            .or(process_name)
            .unwrap_or_default();
        let command_basename = command.rsplit('/').next();
        command_basename == Some(CLAUDE_PROCESS_NAME)
            || command.contains(CLAUDE_VERSIONED_BINARY_PATH_FRAGMENT)
            || process_name == Some(CLAUDE_PROCESS_NAME)
    }
}

impl ListEntry for ClaudeProcess {
    type Fields = ForegroundProcessFields;

    /// The process, when it is a Claude session.
    fn from_fields(fields: ForegroundProcessFields) -> Option<Self> {
        fields.is_claude().then(|| Self {
            pid: fields.pid.0.and_then(pid_from_number),
            cwd: fields.cwd.0,
        })
    }
}

/// The fields of a reply's `process_info`.
#[derive(Default)]
struct ProcessInfoFields {
    foreground_processes: EntriesOfList<ClaudeProcess>,
}

impl ObjectFields for ProcessInfoFields {
    fn read_field<'de, Map: MapAccess<'de>>(
        &mut self,
        name: &str,
        map: &mut Map,
    ) -> Result<(), Map::Error> {
        match name {
            "foreground_processes" => self.foreground_processes = map.next_value()?,
            _ => {
                map.next_value::<IgnoredAny>()?;
            }
        }
        Ok(())
    }
}

/// The `result` of a `pane.process_info` reply, as far as its Claude process.
#[derive(Default)]
pub(super) struct ProcessInfoReply {
    process_info: ObjectOrNull<ProcessInfoFields>,
}

impl ProcessInfoReply {
    /// The first of the pane's foreground processes that is a Claude session; `None` when none is.
    pub fn into_claude_process(self) -> Option<ClaudeProcess> {
        let process_info = self.process_info.0?;
        process_info.foreground_processes.0.into_iter().next()
    }
}

impl ObjectFields for ProcessInfoReply {
    fn read_field<'de, Map: MapAccess<'de>>(
        &mut self,
        name: &str,
        map: &mut Map,
    ) -> Result<(), Map::Error> {
        match name {
            "process_info" => self.process_info = map.next_value()?,
            _ => {
                map.next_value::<IgnoredAny>()?;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests;
