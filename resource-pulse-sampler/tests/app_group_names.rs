//! The group keys of control groups against the table the extension shares. A click on a ranked app
//! finds its window by the group its process is in, so `lib/appGroups.js` names a group as
//! `describe_cgroup` does. Each side is held to
//! `gnome-shell/tests/golden/app-groups/leaf-names.json`, so neither can change alone.

// A failing test should say so loudly: it may unwrap, index a JSON value and panic.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::indexing_slicing)]

use resource_pulse_sampler::apps::describe_cgroup;
use serde_json::Value;
use std::fs;
use std::path::Path;

/// The shared table, from the crate.
const LEAF_NAMES_TABLE: &str = "../gnome-shell/tests/golden/app-groups/leaf-names.json";

#[test]
fn every_name_of_the_shared_table_has_its_group_key() {
    let table_path = Path::new(env!("CARGO_MANIFEST_DIR")).join(LEAF_NAMES_TABLE);
    let table_text = fs::read_to_string(table_path).expect("the shared table reads");
    let table: Value = serde_json::from_str(&table_text).expect("the shared table is JSON");
    let rows = table.as_array().expect("the shared table is a list");
    assert!(!rows.is_empty(), "the shared table lists no name");
    for row in rows {
        let leaf_name = row["leafName"].as_str().expect("a leaf name is text");
        let group_key = row["groupKey"].as_str().expect("a group key is text");
        assert_eq!(
            describe_cgroup(leaf_name).group_key,
            group_key,
            "{leaf_name}"
        );
    }
}
