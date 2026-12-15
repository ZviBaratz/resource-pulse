//! The machines as published: a name guarded and cut as a label, a job's label and project `None`
//! when not given, each job's session found from the process that sent it, the lists cut to their
//! most, and the whole written in the reader's order and read back from it.

use super::*;
use crate::checks::published_machines_reading::published_machines_of_value;
use crate::checks::published_machines_text::push_published_machines;
use crate::constants::COCKPIT_REDACTED_NAME;

/// A credential's shape the guard refuses (`nameGuard.test.js`'s GitHub token).
fn token() -> String {
    format!("ghp_{}", "A1".repeat(18))
}

/// The JSON text of these machines.
fn text_of(machines: &[PublishedMachine]) -> String {
    let mut text = String::new();
    push_published_machines(&mut text, machines);
    text
}

/// A job a `checks` call sent from the process `pid`, or one started on the machine with none.
fn job(label: Option<&str>, pid: Option<u32>) -> MachineJob {
    MachineJob {
        label: label.map(str::to_string),
        project: Some("web".to_string()),
        started_at_usec: Some(1_794_000_000_000_000),
        is_sent_by_checks: Some(pid.is_some()),
        phase: pid.map(|_| RemoteRunPhase::Running),
        pid,
    }
}

/// A machine that answers, with these jobs.
fn machine(name: &str, jobs: Vec<MachineJob>) -> Machine {
    Machine {
        name: name.to_string(),
        is_answering: true,
        last_answer_at_usec: None,
        is_accepting: Some(false),
        refuses_because: Some(MachineRefusal::Load),
        load: Some(15),
        load_limit: Some(14.5),
        cpu_count: Some(16),
        available_memory_gib: Some(21),
        slot_count: Some(2),
        waiting_count: Some(1),
        jobs,
    }
}

/// The session of the process 4242, and none for any other.
fn session_of_pid(pid: u32) -> Option<CheckSession> {
    (pid == 4242).then(|| CheckSession {
        id: "wT:p1".to_string(),
        name: "web-checkout-flow".to_string(),
    })
}

#[test]
fn a_machine_of_a_read_is_written_in_the_readers_order_its_jobs_sessions_by_their_process() {
    let machines = [machine(
        "build-box",
        vec![job(Some("npm test"), Some(4242)), job(None, None)],
    )];
    let published = published_machines(&machines, &mut session_of_pid);
    let expected_text = [
        r#"[{"name":"build-box","isAnswering":true,"lastAnswerAtUsec":null,"isAccepting":false,"#,
        r#""refusesBecause":"load","load":15,"loadLimit":14.5,"cpuCount":16,"availableMemoryGib":21,"#,
        r#""slotCount":2,"waitingCount":1,"jobs":[{"label":"npm test","project":"web","#,
        r#""startedAtUsec":1794000000000000,"isSentByChecks":true,"phase":"running","sessionId":"wT:p1","#,
        r#""sessionName":"web-checkout-flow"},{"label":null,"project":"web","#,
        r#""startedAtUsec":1794000000000000,"isSentByChecks":false,"phase":null,"sessionId":null,"#,
        r#""sessionName":null}]}]"#,
    ]
    .concat();
    assert_eq!(text_of(&published), expected_text);
    let read_back =
        published_machines_of_value(Some(&serde_json::from_str(&expected_text).unwrap()));
    assert_eq!(read_back, published);
}

#[test]
fn a_name_label_or_project_holding_a_credential_is_redacted_and_an_empty_label_is_none() {
    let mut sent_job = job(Some(&token()), Some(7));
    sent_job.project = Some(String::new());
    let machines = [machine(&token(), vec![sent_job, job(Some(""), None)])];
    let published = published_machines(&machines, &mut |_| {
        Some(CheckSession {
            id: "w".repeat(300),
            name: token(),
        })
    });
    let [published_machine] = published.as_slice() else {
        panic!("not one machine: {published:?}");
    };
    let jobs: Vec<_> = published_machine
        .jobs
        .iter()
        .map(|job| {
            (
                job.label.as_deref(),
                job.project.as_deref(),
                job.session_id.as_deref(),
                job.session_name.as_deref(),
            )
        })
        .collect();
    assert_eq!(published_machine.name, COCKPIT_REDACTED_NAME);
    assert_eq!(
        jobs,
        [
            (
                Some(COCKPIT_REDACTED_NAME),
                None,
                None,
                Some(COCKPIT_REDACTED_NAME)
            ),
            (None, Some("web"), None, None),
        ]
    );
    assert!(!text_of(&published).contains(&token()));
}

#[test]
fn at_most_eight_machines_and_sixteen_jobs_of_each_are_published_the_first() {
    let jobs: Vec<MachineJob> = (0..17)
        .map(|index| job(Some(&format!("job {index}")), None))
        .collect();
    let machines: Vec<Machine> = (0..9)
        .map(|index| machine(&format!("box-{index}"), jobs.clone()))
        .collect();
    let published = published_machines(&machines, &mut |_| None);
    assert_eq!(published.len(), CHECKS_MACHINES_MOST_LISTED);
    assert_eq!(published.last().unwrap().name, "box-7");
    assert_eq!(published[0].jobs.len(), CHECKS_MACHINE_JOBS_MOST_LISTED);
    assert_eq!(
        published[0].jobs.last().unwrap().label.as_deref(),
        Some("job 15")
    );
}

#[test]
fn machines_are_read_as_the_reader_reads_them_each_field_alone() {
    let value = serde_json::json!([
        3,
        {"name": 7, "isAnswering": "yes", "lastAnswerAtUsec": -1.5, "isAccepting": 1,
            "refusesBecause": "the moon", "load": -1, "loadLimit": "high", "cpuCount": 1.5,
            "availableMemoryGib": -2, "slotCount": "2", "jobs": [null, {"label": 3, "project": "",
            "startedAtUsec": "now", "isSentByChecks": "no", "phase": "flying", "sessionId": "",
            "sessionName": 5, "command": "npm test"}], "address": "10.0.0.2"},
    ]);
    let read = published_machines_of_value(Some(&value));
    let expected_text = [
        r#"[{"name":"—","isAnswering":null,"lastAnswerAtUsec":-1.5,"isAccepting":null,"refusesBecause":null,"#,
        r#""load":null,"loadLimit":null,"cpuCount":null,"availableMemoryGib":null,"slotCount":null,"#,
        r#""waitingCount":null,"jobs":[{"label":null,"project":null,"startedAtUsec":null,"#,
        r#""isSentByChecks":null,"phase":null,"sessionId":null,"sessionName":null}]}]"#,
    ]
    .concat();
    assert_eq!(text_of(&read), expected_text);
    assert!(published_machines_of_value(Some(&serde_json::json!("build-box"))).is_empty());
    assert!(published_machines_of_value(None).is_empty());
}
