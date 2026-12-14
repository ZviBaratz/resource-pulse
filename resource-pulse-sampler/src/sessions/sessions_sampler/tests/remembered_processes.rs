//! When herdr is asked for a pane's Claude process, and when its last answer stands.

use super::*;
use crate::sessions::pane_processes::PROCESS_INFO_MAX_AGE_SECONDS;

/// A desk and a sampler that has taken its first sample of it, its requests forgotten.
fn sampled_desk(pane_ids: &[&str]) -> (Desk, SessionsSampler<Rc<FakeHerdr>>) {
    let desk = Desk::of_panes(pane_ids);
    let mut sampler = desk.sampler();
    sample_of(&mut sampler);
    assert_eq!(desk.panes_asked(), pane_ids);
    (desk, sampler)
}

/// The next full sample of a desk, and the panes it asked herdr about.
fn next_full_sample(
    desk: &Desk,
    sampler: &mut SessionsSampler<Rc<FakeHerdr>>,
) -> (SessionsSource, Vec<String>) {
    desk.age_facts();
    let source = sample_of(sampler);
    (source, desk.panes_asked())
}

/// A pane's process is asked for once: the remembered one still names the row's memory, read again,
/// and gives its idle age.
#[test]
fn a_panes_process_is_asked_for_once_while_it_lives() {
    let (desk, mut sampler) = sampled_desk(&["p1", "p2"]);
    desk.files
        .write(status_path(FIRST_PID + 1), status_text(2048, 0));
    let (source, panes_asked) = next_full_sample(&desk, &mut sampler);
    assert!(panes_asked.is_empty(), "{panes_asked:?}");
    let facts = ["p1", "p2"]
        .map(|pane_id| row_of(&source, pane_id))
        .map(|row| {
            (
                row.memory_bytes,
                row.idle_seconds,
                row.is_idle_from_process_age,
            )
        });
    assert_eq!(
        facts,
        [
            (
                Some(1024.0 * BYTES_PER_KIB),
                Some(PROCESS_AGE_SECONDS),
                true
            ),
            (
                Some(2048.0 * BYTES_PER_KIB),
                Some(PROCESS_AGE_SECONDS),
                true
            ),
        ]
    );
}

/// Each row carries its pane's Claude process, from herdr's answer at the first sample and from the
/// remembered one after it: what a check's chain of parents is matched against.
#[test]
fn each_row_carries_its_claude_process_asked_for_or_remembered() {
    let desk = Desk::of_panes(&["p1", "p2"]);
    let mut sampler = desk.sampler();
    let first_source = sample_of(&mut sampler);
    assert_eq!(desk.panes_asked(), ["p1", "p2"]);
    let (later_source, panes_asked) = next_full_sample(&desk, &mut sampler);
    assert!(panes_asked.is_empty(), "{panes_asked:?}");
    for source in [&first_source, &later_source] {
        let process_ids = ["p1", "p2"].map(|pane_id| row_of(source, pane_id).process_id);
        assert_eq!(process_ids, [Some(FIRST_PID), Some(FIRST_PID + 1)]);
    }
}

/// A Claude suspended to its shell lives on, out of its terminal's foreground: herdr is asked again.
#[test]
fn a_pane_whose_process_left_the_foreground_is_asked_about_again() {
    let (desk, mut sampler) = sampled_desk(&["p1", "p2"]);
    desk.files.write(
        stat_path(FIRST_PID),
        stat_text(FIRST_PID, START_TICKS, ProcessCondition::Suspended),
    );
    assert_eq!(next_full_sample(&desk, &mut sampler).1, ["p1"]);
}

/// `p1`'s Claude exited and another runs there; `p2`'s pid names a later process; `p3`'s is as it
/// was. Herdr is asked about the first two, and the new answer names the row's memory.
#[test]
fn a_pane_whose_process_exited_or_whose_pid_names_another_is_asked_about_again() {
    let (desk, mut sampler) = sampled_desk(&["p1", "p2", "p3"]);
    desk.end_process(FIRST_PID);
    desk.run_claude("p1", 2001, LATER_START_TICKS, 4096);
    desk.start_process(FIRST_PID + 1, LATER_START_TICKS, PROCESS_MEMORY_KIB);
    let (source, panes_asked) = next_full_sample(&desk, &mut sampler);
    assert_eq!(panes_asked, ["p1", "p2"]);
    let memory_bytes = row_of(&source, "p1").memory_bytes;
    assert_eq!(memory_bytes, Some(4096.0 * BYTES_PER_KIB));
}

/// A process that exited before its stat line was read cannot be recognised again, so the answer
/// that named it is not remembered.
#[test]
fn a_process_whose_start_cannot_be_read_is_not_remembered() {
    let desk = Desk::of_panes(&["p1"]);
    desk.files.remove(&stat_path(FIRST_PID));
    let mut sampler = desk.sampler();
    sample_of(&mut sampler);
    desk.forget_work();
    assert_eq!(next_full_sample(&desk, &mut sampler).1, ["p1"]);
}

/// A pane left with its shell alone is asked about at each full sample, and keeps its row.
#[test]
fn a_pane_with_only_its_shell_is_asked_about_at_each_full_sample() {
    let desk = Desk::of_panes(&["p1", "p2"]);
    let shell = json!({"pid": 900, "name": "zsh", "argv": ["-zsh"]});
    desk.run_in_pane("p1", shell, "/srv/p1");
    let mut sampler = desk.sampler();
    sample_of(&mut sampler);
    desk.forget_work();
    let (source, panes_asked) = next_full_sample(&desk, &mut sampler);
    assert_eq!(panes_asked, ["p1"]);
    assert_eq!(row_of(&source, "p1").memory_bytes, None);
    assert_eq!(row_of(&source, "p1").process_id, None);
}

/// An answer stands for a second short of its longest age, and not at it.
#[test]
fn an_answer_is_asked_for_again_once_it_is_old() {
    assert_eq!(PROCESS_INFO_MAX_AGE_SECONDS, 600);
    let (desk, mut sampler) = sampled_desk(&["p1"]);
    desk.pass_seconds(PROCESS_INFO_MAX_AGE_SECONDS - 1);
    assert!(next_full_sample(&desk, &mut sampler).1.is_empty());
    desk.pass_seconds(1);
    assert_eq!(next_full_sample(&desk, &mut sampler).1, ["p1"]);
}

/// A wall clock set back says nothing of how old an answer is.
#[test]
fn an_answer_is_asked_for_again_when_the_wall_clock_went_back() {
    let (desk, mut sampler) = sampled_desk(&["p1"]);
    desk.wall_clock_usec.set(START_USEC - USEC_PER_SECOND);
    assert_eq!(next_full_sample(&desk, &mut sampler).1, ["p1"]);
}

/// A pane gone from the snapshot is forgotten, so its return is asked about.
#[test]
fn a_pane_gone_from_the_snapshot_is_forgotten() {
    let (desk, mut sampler) = sampled_desk(&["p1", "p2"]);
    let agent = desk.remove_agent("p1");
    assert!(next_full_sample(&desk, &mut sampler).1.is_empty());
    desk.add_agent(agent);
    assert_eq!(next_full_sample(&desk, &mut sampler).1, ["p1"]);
}
