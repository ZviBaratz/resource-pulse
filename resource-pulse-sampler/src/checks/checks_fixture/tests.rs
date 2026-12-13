//! The checks fixture: what it serves, when it reads its file again, and what it keeps when that
//! file stops serving. Each row's file is under a root of its own, read by the real reader.

use super::*;
use crate::checks::test_support::{set_modified_usec, TestRoot};
use crate::real_ports::SessionFileSystem;

const FIXTURE_NAME: &str = "checks-fixture.json";
const FIRST_MODIFIED_USEC: u64 = 1_000_000;
const SECOND_MODIFIED_USEC: u64 = 2_000_000;
const THIRD_MODIFIED_USEC: u64 = 3_000_000;
/// Checks with one waiting, as a fixture spells them.
const ONE_WAITING_TEXT: &str = r#"{"isGateInstalled":true,"running":[],"waiting":[{"label":"npm test","arrivedAtUsec":5}],"waitingCount":1}"#;

/// Writes the fixture under `root` with this text, modified then; returns its path.
fn write_fixture(root: &TestRoot, text: &str, modified_usec: u64) -> PathBuf {
    root.write(FIXTURE_NAME, text);
    let path = root.path.join(FIXTURE_NAME);
    set_modified_usec(&path, modified_usec);
    path
}

/// The fixture at `path`, opened by the real reader.
fn opened(path: &Path) -> Result<ChecksFixture, String> {
    ChecksFixture::open(path, Box::new(SessionFileSystem::new()))
}

/// A checks object is served as read, `null` as checks that could not be read, and anything else,
/// or a missing file, is refused with why.
#[test]
fn it_serves_an_object_or_null_and_refuses_anything_else() {
    let root = TestRoot::new();
    let object_path = write_fixture(&root, ONE_WAITING_TEXT, FIRST_MODIFIED_USEC);
    let served = opened(&object_path).unwrap();
    let waiting_count = served.checks().and_then(|checks| checks.waiting_count);
    let null_path = write_fixture(&root, "null", FIRST_MODIFIED_USEC);
    let null_served = opened(&null_path).unwrap();
    assert_eq!((waiting_count, null_served.checks()), (Some(1.0), None));
    let array_path = write_fixture(&root, "[1]", FIRST_MODIFIED_USEC);
    let refusals = [
        opened(&array_path).err().unwrap(),
        opened(&root.path.join("missing.json")).err().unwrap(),
    ];
    assert!(
        refusals[0].starts_with("cannot serve the checks fixture: ")
            && refusals[0].ends_with(MALFORMED_FIXTURE_REASON),
        "{refusals:?}"
    );
    assert!(
        refusals[1].starts_with("cannot serve the checks fixture: "),
        "{refusals:?}"
    );
}

/// A look reads the file only when its time moved; one that no longer serves keeps the checks
/// before and is read again at the next look, until it serves.
#[test]
fn a_look_reads_again_only_when_the_time_moved_and_keeps_the_last_good_checks() {
    let root = TestRoot::new();
    let path = write_fixture(&root, ONE_WAITING_TEXT, FIRST_MODIFIED_USEC);
    let mut fixture = opened(&path).unwrap();
    let unchanged = fixture.look();
    write_fixture(&root, "not json", SECOND_MODIFIED_USEC);
    let failed = fixture.look();
    let kept_count = fixture.checks().and_then(|checks| checks.waiting_count);
    let failed_again = fixture.look();
    write_fixture(&root, "null", THIRD_MODIFIED_USEC);
    let read_null = fixture.look();
    let unchanged_after = fixture.look();
    assert_eq!(
        (unchanged, kept_count, read_null, unchanged_after),
        (
            Ok(ChecksFixtureLook::Unchanged),
            Some(1.0),
            Ok(ChecksFixtureLook::Read(None)),
            Ok(ChecksFixtureLook::Unchanged),
        )
    );
    assert!(
        failed
            .as_ref()
            .is_err_and(|line| line.starts_with("the checks fixture no longer serves"))
            && failed_again.is_err(),
        "{failed:?} {failed_again:?}"
    );
}
