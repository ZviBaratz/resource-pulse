//! Where a session's transcript may be (`transcriptPathCandidates` in the extension's
//! `lib/sessions.js`).

/// Where Claude Code keeps session transcripts, under the home directory.
const CLAUDE_PROJECTS_RELATIVE_PATH: &str = ".claude/projects";
/// Where clauth keeps per-profile runtime directories (each holds its own `projects/`), under the
/// home directory.
const CLAUTH_PROFILES_RELATIVE_PATH: &str = ".clauth/profiles";

/// The extension of a transcript's name, after its session's id.
const TRANSCRIPT_FILE_EXTENSION: &str = ".jsonl";

/// The name of a session's transcript, in whichever project directory holds it.
pub(super) fn transcript_file_name(session_id: &str) -> String {
    format!("{session_id}{TRANSCRIPT_FILE_EXTENSION}")
}

/// Where to look for one session's transcript, in this order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TranscriptPaths {
    /// The transcript's own path, when Claude Code named its project directory after the working
    /// directory known here.
    pub exact_path: String,
    /// The directory whose every project directory may hold it.
    pub claude_projects_root: String,
    /// The directory whose every profile's `runtime-*` directories may hold it, under `projects`.
    pub clauth_profiles_root: String,
}

impl TranscriptPaths {
    /// The places of the transcript of the session `session_id` in the working directory `cwd`;
    /// `None` without both.
    pub fn of_session(
        cwd: Option<&str>,
        session_id: Option<&str>,
        home_directory: &str,
    ) -> Option<Self> {
        let cwd = cwd.filter(|cwd| !cwd.is_empty())?;
        let session_id = session_id.filter(|session_id| !session_id.is_empty())?;
        let claude_projects_root = format!("{home_directory}/{CLAUDE_PROJECTS_RELATIVE_PATH}");
        // Claude Code names a project directory after the working directory, with `-` for each `/`
        // and `.`.
        let project_directory_name = cwd.replace(['/', '.'], "-");
        let file_name = transcript_file_name(session_id);
        Some(Self {
            exact_path: format!("{claude_projects_root}/{project_directory_name}/{file_name}"),
            claude_projects_root,
            clauth_profiles_root: format!("{home_directory}/{CLAUTH_PROFILES_RELATIVE_PATH}"),
        })
    }
}

#[cfg(test)]
mod tests;
