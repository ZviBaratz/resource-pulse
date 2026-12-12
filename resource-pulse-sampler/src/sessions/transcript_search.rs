//! When a session's transcript was last written, wherever Claude Code keeps it: at its own path, or
//! in another project's directory, which a search finds and remembers. A transcript is stat'ed and
//! never opened. Ported from `_findTranscriptMtimeUsec` and what it calls in the extension's
//! `service/sources/sessions.js`.

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::rc::Rc;

use super::ports::SessionFileReader;
use super::transcript_paths::{transcript_file_name, TranscriptPaths};
use crate::js_string::js_string_order;

/// Under a clauth profile, the directories whose `projects` hold transcripts start with this.
const CLAUTH_RUNTIME_DIRECTORY_PREFIX: &str = "runtime-";
/// Under such a directory, where its project directories are.
const CLAUTH_RUNTIME_PROJECTS_DIRECTORY_NAME: &str = "projects";

/// The directories one sample has listed, each at most once however many sessions are searched for.
pub(super) struct SampleListings<'a> {
    files: &'a dyn SessionFileReader,
    entry_names_by_directory: HashMap<String, Rc<[String]>>,
}

impl<'a> SampleListings<'a> {
    /// No directory listed yet.
    pub fn new(files: &'a dyn SessionFileReader) -> Self {
        Self {
            files,
            entry_names_by_directory: HashMap::new(),
        }
    }

    /// A directory's entry names in the order JavaScript sorts them (`_listDirectoryOnce`); none for
    /// one that cannot be listed, where a search can find nothing: a missing root is the common case.
    fn sorted_entry_names(&mut self, directory: String) -> Rc<[String]> {
        let files = self.files;
        let entry_names = self
            .entry_names_by_directory
            .entry(directory)
            .or_insert_with_key(|directory| {
                let mut names = files.entry_names(Path::new(directory)).unwrap_or_default();
                names.sort_by(|name, other_name| js_string_order(name, other_name));
                names.into()
            });
        Rc::clone(entry_names)
    }
}

/// A transcript a search found.
struct FoundTranscript {
    path: String,
    modified_usec: u64,
}

/// Where searches found the sessions' transcripts, so that each is searched for once.
#[derive(Default)]
pub(super) struct TranscriptSearch {
    found_path_by_session_id: HashMap<String, String>,
}

impl TranscriptSearch {
    /// When the transcript of the session `session_id` in the working directory `cwd` was last
    /// written, in microseconds since the epoch; `None` when no transcript is found, or either is
    /// not known.
    ///
    /// Its own path is looked at first, then where a search last found it. Only when neither holds
    /// it is every project directory looked in, Claude's and then each clauth profile's, each in
    /// name order; the first that holds it is remembered.
    pub fn modified_usec_of(
        &mut self,
        cwd: Option<&str>,
        session_id: Option<&str>,
        home_directory: &str,
        listings: &mut SampleListings,
    ) -> Option<u64> {
        let session_id = session_id?;
        let paths = TranscriptPaths::of_session(cwd, Some(session_id), home_directory)?;
        let files = listings.files;
        if let Some(modified_usec) = files.modified_usec(Path::new(&paths.exact_path)) {
            return Some(modified_usec);
        }
        if let Some(found_path) = self.found_path_by_session_id.get(session_id) {
            if let Some(modified_usec) = files.modified_usec(Path::new(found_path)) {
                return Some(modified_usec);
            }
        }
        self.found_path_by_session_id.remove(session_id);
        let transcript = search_for(&transcript_file_name(session_id), &paths, listings)?;
        self.found_path_by_session_id
            .insert(session_id.to_string(), transcript.path);
        Some(transcript.modified_usec)
    }

    /// Forgets every session but these.
    pub fn keep_only(&mut self, session_ids: &HashSet<&str>) {
        self.found_path_by_session_id
            .retain(|session_id, _| session_ids.contains(session_id.as_str()));
    }
}

/// Looks for a transcript in every `<Claude's projects>/<project>`, then in every `<clauth's
/// profiles>/<profile>/runtime-*/projects/<project>` (`transcriptProjectDirectories`). A directory
/// is listed only once the search comes to it, so one that ends early lists no further.
fn search_for(
    file_name: &str,
    paths: &TranscriptPaths,
    listings: &mut SampleListings,
) -> Option<FoundTranscript> {
    if let Some(transcript) =
        search_projects_directory(file_name, &paths.claude_projects_root, listings)
    {
        return Some(transcript);
    }
    let profile_names = listings.sorted_entry_names(paths.clauth_profiles_root.clone());
    for profile_name in profile_names.iter() {
        let profile_directory = format!("{}/{profile_name}", paths.clauth_profiles_root);
        let profile_entry_names = listings.sorted_entry_names(profile_directory.clone());
        let runtime_names = profile_entry_names
            .iter()
            .filter(|entry_name| entry_name.starts_with(CLAUTH_RUNTIME_DIRECTORY_PREFIX));
        for runtime_name in runtime_names {
            let projects_directory = format!(
                "{profile_directory}/{runtime_name}/{CLAUTH_RUNTIME_PROJECTS_DIRECTORY_NAME}"
            );
            let transcript = search_projects_directory(file_name, &projects_directory, listings);
            if transcript.is_some() {
                return transcript;
            }
        }
    }
    None
}

/// Looks for a transcript in each project directory of one directory of them.
fn search_projects_directory(
    file_name: &str,
    projects_directory: &str,
    listings: &mut SampleListings,
) -> Option<FoundTranscript> {
    let project_names = listings.sorted_entry_names(projects_directory.to_string());
    project_names.iter().find_map(|project_name| {
        let path = format!("{projects_directory}/{project_name}/{file_name}");
        let modified_usec = listings.files.modified_usec(Path::new(&path))?;
        Some(FoundTranscript {
            path,
            modified_usec,
        })
    })
}
