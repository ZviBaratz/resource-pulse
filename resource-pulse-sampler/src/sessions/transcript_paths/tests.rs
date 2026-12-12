use super::*;

/// The project directory is named after the working directory, a dash for each slash and dot.
#[test]
fn a_transcript_is_looked_for_under_its_working_directorys_name() {
    let paths = TranscriptPaths::of_session(Some("/home/u/a.b"), Some("abc"), "/home/u").unwrap();
    assert_eq!(
        paths.exact_path,
        "/home/u/.claude/projects/-home-u-a-b/abc.jsonl"
    );
    assert_eq!(paths.claude_projects_root, "/home/u/.claude/projects");
    assert_eq!(paths.clauth_profiles_root, "/home/u/.clauth/profiles");
}

/// Without a working directory or a session id there is nowhere to look.
#[test]
fn nowhere_is_looked_without_a_directory_and_a_session() {
    for (cwd, session_id) in [(None, Some("s")), (Some("/x"), None), (Some(""), Some("s"))] {
        assert_eq!(
            TranscriptPaths::of_session(cwd, session_id, "/home/u"),
            None
        );
    }
}
