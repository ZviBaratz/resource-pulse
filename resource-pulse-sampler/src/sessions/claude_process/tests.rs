use super::*;
use crate::sessions::json_fields::parse_json_object;

/// The Claude process among these foreground processes, each a JSON object.
fn claude_process_among(foreground_processes: &str) -> Option<ClaudeProcess> {
    let reply_text =
        format!(r#"{{"process_info":{{"foreground_processes":{foreground_processes}}}}}"#);
    parse_json_object::<ProcessInfoReply>(&reply_text)
        .unwrap()
        .into_claude_process()
}

/// Whether a process of these fields is a Claude session.
fn is_claude(fields: &str) -> bool {
    claude_process_among(&format!(r#"[{{"pid":7,{fields}}}]"#)).is_some()
}

/// The first argument's basename says it, or a path of the versioned binary, or the process's name.
#[test]
fn a_claude_process_is_known_by_its_first_argument_or_its_name() {
    for fields in [
        r#""argv":["claude"],"name":"node""#,
        r#""argv":["/usr/local/bin/claude","--resume"],"name":"node""#,
        r#""argv":["/home/a/.local/share/claude/versions/2.1.251"],"name":"2.1.251""#,
        r#""argv":["node","/opt/claude-code/cli.js"],"name":"claude""#,
    ] {
        assert!(is_claude(fields), "{fields}");
    }
    for fields in [
        r#""argv":["-zsh"],"name":"zsh""#,
        r#""argv":["node","/usr/bin/claude"],"name":"node""#,
        r#""argv":["/usr/bin/claude-squad"],"name":"claude-squad""#,
        r#""argv":["claude/"],"name":"node""#,
        r#""name":7"#,
    ] {
        assert!(!is_claude(fields), "{fields}");
    }
}

/// Without a first argument that is text, `argv0` says it, and without that the name.
#[test]
fn without_a_first_argument_argv0_says_it_then_the_name() {
    for no_first_argument in [r#""argv":[]"#, r#""argv":[7]"#, r#""argv":"claude""#] {
        assert!(is_claude(&format!(
            r#"{no_first_argument},"argv0":"/usr/bin/claude""#
        )));
        assert!(!is_claude(&format!(
            r#"{no_first_argument},"argv0":"node""#
        )));
    }
    assert!(is_claude(r#""name":"/x/claude/versions/2.1.251""#));
    // An empty first argument is text, so `argv0` is not looked at.
    assert!(!is_claude(r#""argv":[""],"argv0":"claude""#));
}

/// The first Claude process of the list is taken, its pid only when a process can have it.
#[test]
fn the_first_claude_process_is_taken() {
    let process = claude_process_among(
        r#"[7,{"pid":1,"name":"zsh"},{"pid":2,"name":"claude","cwd":"/srv/a"},{"pid":3,"name":"claude"}]"#,
    );
    assert_eq!(
        process,
        Some(ClaudeProcess {
            pid: Some(2),
            cwd: Some("/srv/a".to_string())
        })
    );
    for pid in ["0", "-1", "1.5", r#""2""#, "null"] {
        let process = claude_process_among(&format!(r#"[{{"pid":{pid},"name":"claude"}}]"#));
        assert_eq!(process.unwrap().pid, None, "{pid}");
    }
}

/// A reply without a list of foreground processes has no Claude.
#[test]
fn a_reply_of_another_shape_has_no_claude() {
    for reply_text in [
        "{}",
        r#"{"process_info":null}"#,
        r#"{"process_info":{}}"#,
        r#"{"process_info":{"foreground_processes":{"name":"claude"}}}"#,
    ] {
        let reply = parse_json_object::<ProcessInfoReply>(reply_text).unwrap();
        assert_eq!(reply.into_claude_process(), None, "{reply_text}");
    }
}
