//! The JSON text of the published machines, every field in the order `parseChecks` in the
//! extension's `lib/checksProtocol.js` writes it, each number as `JSON.stringify` writes it.

use super::published_machines::{PublishedMachine, PublishedMachineJob};
use crate::js_number::js_json_number_text;
use crate::json_text::{
    push_array, push_boolean, push_null, push_optional_string, push_string, ObjectWriter,
};

/// Writes the machines, a list.
pub fn push_published_machines(text: &mut String, machines: &[PublishedMachine]) {
    push_array(text, machines, push_machine);
}

/// Writes one machine.
fn push_machine(text: &mut String, machine: &PublishedMachine) {
    let mut object = ObjectWriter::open(text);
    object.key("name");
    push_string(object.text, &machine.name);
    object.key("isAnswering");
    push_optional_boolean(object.text, machine.is_answering);
    object.key("lastAnswerAtUsec");
    push_number(object.text, machine.last_answer_at_usec);
    object.key("isAccepting");
    push_optional_boolean(object.text, machine.is_accepting);
    object.key("refusesBecause");
    push_optional_string(
        object.text,
        machine.refuses_because.map(|refusal| refusal.word()),
    );
    object.key("load");
    push_number(object.text, machine.load);
    object.key("loadLimit");
    push_number(object.text, machine.load_limit);
    object.key("cpuCount");
    push_number(object.text, machine.cpu_count);
    object.key("availableMemoryGib");
    push_number(object.text, machine.available_memory_gib);
    object.key("slotCount");
    push_number(object.text, machine.slot_count);
    object.key("waitingCount");
    push_number(object.text, machine.waiting_count);
    object.key("jobs");
    push_array(object.text, &machine.jobs, push_job);
    object.close();
}

/// Writes one job of a machine.
fn push_job(text: &mut String, job: &PublishedMachineJob) {
    let mut object = ObjectWriter::open(text);
    object.key("label");
    push_optional_string(object.text, job.label.as_deref());
    object.key("project");
    push_optional_string(object.text, job.project.as_deref());
    object.key("startedAtUsec");
    push_number(object.text, job.started_at_usec);
    object.key("isSentByChecks");
    push_optional_boolean(object.text, job.is_sent_by_checks);
    object.key("phase");
    push_optional_string(object.text, job.phase.map(|phase| phase.word()));
    object.key("sessionId");
    push_optional_string(object.text, job.session_id.as_deref());
    object.key("sessionName");
    push_optional_string(object.text, job.session_name.as_deref());
    object.close();
}

/// Writes a number as `JSON.stringify` does, or `null` for none.
fn push_number(text: &mut String, number: Option<f64>) {
    match number {
        Some(number) => text.push_str(&js_json_number_text(number)),
        None => push_null(text),
    }
}

/// Writes a boolean, or `null` for none.
fn push_optional_boolean(text: &mut String, value: Option<bool>) {
    match value {
        Some(value) => push_boolean(text, value),
        None => push_null(text),
    }
}
