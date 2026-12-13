//! The bus as the calls reach it, and the calls between ticks: each carried out and answered.

use std::time::Duration;

use crate::bus::{BusEvent, BusLink, IncomingCall, MessageFailure};
use crate::call_routing::{
    read_machine_id, route_call, CallDescription, CallRoute, ProgramMethod, FAILED_ERROR_NAME,
};
use crate::caught_panic::catching_panic;
use crate::checks_face::ChecksChange;
use crate::constants::{
    CHECKS_CHANGED_SIGNAL_NAME, CHECKS_INTERFACE_NAME, RESOURCE_PULSE_INTERFACE_NAME,
    SAMPLE_SIGNAL_NAME, SESSIONS_CHANGED_SIGNAL_NAME, SESSIONS_FOCUS_SESSION_METHOD_NAME,
    SESSIONS_INTERFACE_NAME, UNWATCH_CHECKS_METHOD_NAME, UNWATCH_DETAIL_METHOD_NAME,
    UNWATCH_SESSIONS_METHOD_NAME, WATCH_CHECKS_METHOD_NAME, WATCH_DETAIL_METHOD_NAME,
    WATCH_SESSIONS_METHOD_NAME,
};
use crate::sessions::focus_threads::FocusOutcome;
use crate::sessions::session_focus::{focus_reply_text, FocusError};
use crate::sessions::sessions_worker::SessionsOutcome;
use crate::sessions_face::SessionsChange;

use super::sampler_service::{SamplerService, WatchKind};
use super::{
    CALL_FAILURE_LOG_KEY, CHECKS_SEND_FAILURE_LOG_KEY, FOCUS_FAILURE_LOG_KEY,
    MESSAGE_FAILURE_LOG_KEY, REPLY_FAILURE_LOG_KEY, SAMPLE_SEND_FAILURE_LOG_KEY,
    SESSIONS_SEND_FAILURE_LOG_KEY, VANISHED_CALLER_FAILURE_LOG_KEY, WATCH_CALL_FAILURE_LOG_KEY,
};

/// What the bus's outlet reaches the bus through, besides what the watch calls need: the next event,
/// and the replies. `BusLink` is the real one; the rows hand in a scripted one.
pub(super) trait ProgramBus: WatchBus {
    /// The next call, vanished caller, failed message or ending, or None once `wait` has passed.
    fn next_event(&mut self, wait: Duration) -> Result<Option<BusEvent>, String>;
    /// Sends a call's reply; a call flagged "no reply expected" gets none.
    fn send_reply(&self, call: &IncomingCall, reply: CallReply) -> Result<(), String>;
}

impl ProgramBus for BusLink {
    /// `BusLink::next_event`.
    fn next_event(&mut self, wait: Duration) -> Result<Option<BusEvent>, String> {
        BusLink::next_event(self, wait).map_err(|error| error.to_string())
    }

    /// The `BusLink` reply method for the reply's kind, each of which sends nothing to a call flagged
    /// "no reply expected".
    fn send_reply(&self, call: &IncomingCall, reply: CallReply) -> Result<(), String> {
        let sent = match reply {
            CallReply::Text(text) => self.reply_with_string(call, &text),
            CallReply::Empty => self.reply_empty(call),
            CallReply::EmptyPropertyMap => self.reply_with_empty_property_map(call),
            CallReply::Error { name, message } => self.reply_with_error(call, name, &message),
            CallReply::Later => Ok(()),
        };
        sent.map_err(|error| error.to_string())
    }
}

/// What the watch calls and a vanished caller need of the bus: following a caller's name, letting
/// it go, and sending a Sample, a change of the sessions and a change of the checks. `BusLink` is the real one; the rows
/// hand in their own.
pub(super) trait WatchBus {
    /// Starts following a caller, so its departure is reported.
    fn follow_caller(&self, unique_name: &str) -> Result<(), String>;
    /// Stops following a caller.
    fn unfollow_caller(&self, unique_name: &str) -> Result<(), String>;
    /// Emits one Sample.
    fn send_sample_text(&self, sample_text: &str) -> Result<(), String>;
    /// Emits one `SessionsChanged`.
    fn send_sessions_changed_text(&self, changed_text: &str) -> Result<(), String>;
    /// Emits one `ChecksChanged`.
    fn send_checks_changed_text(&self, changed_text: &str) -> Result<(), String>;
}

impl WatchBus for BusLink {
    /// `BusLink::follow_name`.
    fn follow_caller(&self, unique_name: &str) -> Result<(), String> {
        self.follow_name(unique_name)
            .map_err(|error| error.to_string())
    }

    /// `BusLink::unfollow_name`.
    fn unfollow_caller(&self, unique_name: &str) -> Result<(), String> {
        self.unfollow_name(unique_name)
            .map_err(|error| error.to_string())
    }

    /// The `Sample` signal.
    fn send_sample_text(&self, sample_text: &str) -> Result<(), String> {
        self.emit_string_signal(
            RESOURCE_PULSE_INTERFACE_NAME,
            SAMPLE_SIGNAL_NAME,
            sample_text,
        )
        .map_err(|error| error.to_string())
    }

    /// The `SessionsChanged` signal.
    fn send_sessions_changed_text(&self, changed_text: &str) -> Result<(), String> {
        self.emit_string_signal(
            SESSIONS_INTERFACE_NAME,
            SESSIONS_CHANGED_SIGNAL_NAME,
            changed_text,
        )
        .map_err(|error| error.to_string())
    }

    /// The `ChecksChanged` signal.
    fn send_checks_changed_text(&self, changed_text: &str) -> Result<(), String> {
        self.emit_string_signal(
            CHECKS_INTERFACE_NAME,
            CHECKS_CHANGED_SIGNAL_NAME,
            changed_text,
        )
        .map_err(|error| error.to_string())
    }
}

/// The methods each kind of watch is started and ended by.
impl WatchKind {
    /// The method that starts one.
    fn start_method_name(self) -> &'static str {
        match self {
            WatchKind::Detail => WATCH_DETAIL_METHOD_NAME,
            WatchKind::Sessions => WATCH_SESSIONS_METHOD_NAME,
            WatchKind::Checks => WATCH_CHECKS_METHOD_NAME,
        }
    }

    /// The method that ends one.
    fn end_method_name(self) -> &'static str {
        match self {
            WatchKind::Detail => UNWATCH_DETAIL_METHOD_NAME,
            WatchKind::Sessions => UNWATCH_SESSIONS_METHOD_NAME,
            WatchKind::Checks => UNWATCH_CHECKS_METHOD_NAME,
        }
    }
}

/// Sends a Sample; one that cannot be sent is logged, and the loop goes on. Its sequence number is
/// spent all the same, so a client sees the gap (`_emitSample`).
pub(super) fn send_sample(bus: &dyn WatchBus, service: &mut SamplerService, sample_text: &str) {
    if let Err(error) = bus.send_sample_text(sample_text) {
        service.log_failure(
            &format!("cannot send a Sample: {error}"),
            SAMPLE_SEND_FAILURE_LOG_KEY,
        );
    }
}

/// Takes what came of a sessions sample and, when it changed the sessions, sends them
/// ([`send_sessions_change`]).
pub(super) fn publish_sessions_outcome(
    bus: &dyn ProgramBus,
    service: &mut SamplerService,
    outcome: SessionsOutcome,
) {
    if let Some(change) = service.take_changed_sessions(outcome) {
        send_sessions_change(bus, service, change);
    }
}

/// Sends a change of the sessions. One that cannot be sent is logged, and the loop goes on:
/// `GetSessions` has it all the same.
pub(super) fn send_sessions_change(
    bus: &dyn ProgramBus,
    service: &mut SamplerService,
    change: SessionsChange,
) {
    match bus.send_sessions_changed_text(&change.payload_text) {
        Ok(()) => service
            .sessions_face
            .record_published(change.published_at_usec),
        Err(error) => service.log_failure(
            &format!("cannot send the sessions: {error}"),
            SESSIONS_SEND_FAILURE_LOG_KEY,
        ),
    }
}

/// Sends a change of the checks. One that cannot be sent is logged, and the loop goes on:
/// `GetChecks` has it all the same.
pub(super) fn send_checks_change(
    bus: &dyn WatchBus,
    service: &mut SamplerService,
    change: ChecksChange,
) {
    match bus.send_checks_changed_text(&change.payload_text) {
        Ok(()) => service
            .checks_face
            .record_published(change.published_at_usec),
        Err(error) => service.log_failure(
            &format!("cannot send the checks: {error}"),
            CHECKS_SEND_FAILURE_LOG_KEY,
        ),
    }
}

/// Answers a `FocusSession` with what came of it, or with the code for a fault here when it
/// panicked; what there is to log of it is logged.
pub(super) fn answer_focus(
    bus: &dyn ProgramBus,
    service: &mut SamplerService,
    outcome: FocusOutcome,
) {
    service.count_one_focus_ended();
    for (line, template_key) in &outcome.log_lines {
        service.log_failure(line, template_key);
    }
    let result = outcome.result.unwrap_or_else(|panic_text| {
        service.log_failure(
            &format!("{SESSIONS_FOCUS_SESSION_METHOD_NAME} failed: {panic_text}"),
            FOCUS_FAILURE_LOG_KEY,
        );
        Err(FocusError::Internal)
    });
    let reply = CallReply::Text(focus_reply_text(&result));
    send_reply(bus, service, &outcome.call, reply);
}

/// What a call is replied with, once carried out.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum CallReply {
    Text(String),
    Empty,
    EmptyPropertyMap,
    Error {
        name: &'static str,
        message: String,
    },
    /// Nothing now: a thread has the call, and what comes of it answers it.
    Later,
}

/// Carries out a call inside a catch and answers it: every call that wants a reply gets one, an
/// error reply when the catch caught something. `FocusSession` gets its own once herdr was asked.
pub(super) fn answer_call(bus: &dyn ProgramBus, service: &mut SamplerService, call: &IncomingCall) {
    let reply = reply_or_failure(service, &call.member, &call.sender, |service| {
        carry_out_call(bus, service, call)
    });
    send_reply(bus, service, call, reply);
}

/// A call's reply, carried out inside a catch: when it panicked, a `Failed` error reply saying
/// `<method> from <caller> failed: <panic>` (`_answerWatchCall`'s), logged under the watch calls' key
/// for a watch call and under "call failed" for another.
pub(super) fn reply_or_failure(
    service: &mut SamplerService,
    member: &str,
    sender: &str,
    carry_out: impl FnOnce(&mut SamplerService) -> CallReply,
) -> CallReply {
    match catching_panic(|| carry_out(service)) {
        Ok(reply) => reply,
        Err(panic_text) => {
            let message = format!("{member} from {sender} failed: {panic_text}");
            let is_watch_call = WatchKind::ALL
                .iter()
                .any(|kind| [kind.start_method_name(), kind.end_method_name()].contains(&member));
            let template_key = if is_watch_call {
                WATCH_CALL_FAILURE_LOG_KEY
            } else {
                CALL_FAILURE_LOG_KEY
            };
            service.log_failure(&message, template_key);
            CallReply::Error {
                name: FAILED_ERROR_NAME,
                message,
            }
        }
    }
}

/// Routes a call and carries it out: the interface's methods here, everything else as GDBus answers
/// it (`call_routing.rs`).
pub(super) fn carry_out_call(
    bus: &dyn ProgramBus,
    service: &mut SamplerService,
    call: &IncomingCall,
) -> CallReply {
    let signature = call.signature();
    let string_arguments = call.string_arguments();
    let route = route_call(&CallDescription {
        object_path: &call.object_path,
        interface: call.interface.as_deref(),
        member: &call.member,
        signature: &signature,
        string_arguments: &string_arguments,
    });
    match route {
        CallRoute::Program(ProgramMethod::GetState) => {
            CallReply::Text(service.face.state_text(&service.sampler))
        }
        CallRoute::Program(ProgramMethod::WatchDetail) => {
            start_watch(WatchKind::Detail, bus, service, &call.sender)
        }
        CallRoute::Program(ProgramMethod::UnwatchDetail) => {
            end_watch(WatchKind::Detail, bus, service, &call.sender)
        }
        CallRoute::Program(ProgramMethod::GetSessions) => {
            service.start_sessions_if_first_ask();
            CallReply::Text(service.sessions_face.state_text())
        }
        CallRoute::Program(ProgramMethod::WatchSessions) => {
            start_watch(WatchKind::Sessions, bus, service, &call.sender)
        }
        CallRoute::Program(ProgramMethod::UnwatchSessions) => {
            end_watch(WatchKind::Sessions, bus, service, &call.sender)
        }
        CallRoute::Program(ProgramMethod::GetChecks) => {
            service.read_checks_for_call();
            CallReply::Text(service.checks_face.state_text())
        }
        CallRoute::Program(ProgramMethod::WatchChecks) => {
            start_watch(WatchKind::Checks, bus, service, &call.sender)
        }
        CallRoute::Program(ProgramMethod::UnwatchChecks) => {
            end_watch(WatchKind::Checks, bus, service, &call.sender)
        }
        CallRoute::Program(ProgramMethod::FocusSession) => {
            if let Some(focus_reply_text) = service.sessions_fixture_focus_reply_text() {
                return CallReply::Text(focus_reply_text);
            }
            let session_id = string_arguments.first().map_or("", String::as_str);
            match service.start_focus(session_id, call.clone()) {
                Ok(()) => CallReply::Later,
                Err(focus_error) => CallReply::Text(focus_reply_text(&Err(focus_error))),
            }
        }
        CallRoute::Introspection(xml) => CallReply::Text(xml),
        CallRoute::Empty => CallReply::Empty,
        CallRoute::EmptyPropertyMap => CallReply::EmptyPropertyMap,
        CallRoute::MachineId => match read_machine_id() {
            Ok(machine_id) => CallReply::Text(machine_id),
            Err(message) => CallReply::Error {
                name: FAILED_ERROR_NAME,
                message,
            },
        },
        CallRoute::Error { name, message } => CallReply::Error { name, message },
    }
}

/// Starts a watch, in `_addWatch`'s order: a caller that holds no watch of either kind is followed
/// first, and a follow that fails is answered with an error with nothing counted (a watch held for
/// a caller nobody follows would keep the sampling at the watched pace for the life of the
/// program); then the watch is counted, and what it watches is told when "any watch held" changed.
/// For a detail watch the reveal's Sample is sent, all before the reply, as the gjs service emitted
/// it inside `setDetailWatched` before it returned the call. A sessions watch is told to the
/// sessions' turns, whose next tick samples. The first checks watch of all reads the checks, before
/// the reply.
pub(super) fn start_watch(
    kind: WatchKind,
    bus: &dyn WatchBus,
    service: &mut SamplerService,
    sender: &str,
) -> CallReply {
    if !service.is_any_watch_held_by(sender) {
        if let Err(error) = bus.follow_caller(sender) {
            let method_name = kind.start_method_name();
            let message = format!("{method_name} from {sender} failed: {error}");
            service.log_failure(&message, WATCH_CALL_FAILURE_LOG_KEY);
            return CallReply::Error {
                name: FAILED_ERROR_NAME,
                message,
            };
        }
    }
    service.watches_mut(kind).add(sender);
    tell_if_watched_changed(kind, bus, service);
    CallReply::Empty
}

/// Ends a watch, in `_removeWatch`'s order: a caller holding no watch of the kind is left alone
/// (not an error); else one watch fewer is counted, the caller is unfollowed once it holds no watch
/// of either kind, and what was watched is told when "any watch held" changed. The watch is gone
/// even if the bus could not be told to stop routing the caller's departure, which is logged: a
/// departure no longer followed is dropped when it comes.
pub(super) fn end_watch(
    kind: WatchKind,
    bus: &dyn WatchBus,
    service: &mut SamplerService,
    sender: &str,
) -> CallReply {
    let change = service.watches_mut(kind).remove(sender);
    if !change.sender_had_watches {
        return CallReply::Empty;
    }
    if !service.is_any_watch_held_by(sender) {
        if let Err(error) = bus.unfollow_caller(sender) {
            let method_name = kind.end_method_name();
            service.log_failure(
                &format!("{method_name} from {sender}: cannot stop following it: {error}"),
                WATCH_CALL_FAILURE_LOG_KEY,
            );
        }
    }
    tell_if_watched_changed(kind, bus, service);
    CallReply::Empty
}

/// Drops every watch of a caller whose name vanished (`_onSenderVanished`): for each of the three
/// kinds, a caller holding none is left alone; else its watches are forgotten, and what was watched
/// is told when "any watch held" changed. Each kind has a catch of its own, so that a panic in one cannot leave
/// the others held for good. The bus link has already stopped following the caller.
pub(super) fn drop_vanished_caller(
    bus: &dyn WatchBus,
    service: &mut SamplerService,
    unique_name: &str,
) {
    for kind in WatchKind::ALL {
        drop_watches_inside_catch(service, unique_name, |service| {
            let change = service.watches_mut(kind).drop_sender(unique_name);
            if change.sender_had_watches {
                tell_if_watched_changed(kind, bus, service);
            }
        });
    }
}

/// Tells what a kind of watch is for whether any is held, when that differs from what it last took.
fn tell_if_watched_changed(kind: WatchKind, bus: &dyn WatchBus, service: &mut SamplerService) {
    match kind {
        WatchKind::Detail => send_reveal_if_watched_changed(bus, service),
        WatchKind::Sessions => service.tell_sessions_whether_watched(),
        WatchKind::Checks => service.tell_checks_whether_watched(),
    }
}

/// Tells the sampler whether any watch is held, when that differs from what it last took, and sends
/// the reveal's Sample a starting watch publishes.
pub(super) fn send_reveal_if_watched_changed(bus: &dyn WatchBus, service: &mut SamplerService) {
    if let Some(reveal_text) = service.tell_sampler_if_watched_changed() {
        send_sample(bus, service, &reveal_text);
    }
}

/// Runs the dropping of a vanished caller's watches inside a catch: a panic there is logged under
/// the gjs service's key, `dropping the watches of <caller> failed: <panic>`, and the program goes
/// on. The step is a parameter, as `reply_or_failure`'s is, so that a row can make it panic.
pub(super) fn drop_watches_inside_catch(
    service: &mut SamplerService,
    unique_name: &str,
    drop_watches: impl FnOnce(&mut SamplerService),
) {
    let dropped = catching_panic(|| drop_watches(service));
    if let Err(panic_text) = dropped {
        service.log_failure(
            &format!("dropping the watches of {unique_name} failed: {panic_text}"),
            VANISHED_CALLER_FAILURE_LOG_KEY,
        );
    }
}

/// Logs a message whose handling panicked on the receiving thread and, when it was a call, answers
/// it with an error, from this thread, as every reply is sent.
pub(super) fn answer_failed_message(
    bus: &dyn ProgramBus,
    service: &mut SamplerService,
    failure: MessageFailure,
) {
    if let Some((call, reply)) = failed_message_reply(service, failure) {
        send_reply(bus, service, &call, reply);
    }
}

/// Logs a message whose handling panicked, under one key, and gives the call it was with its
/// `Failed` reply (`<method> from <caller> failed: <panic>`), or `None` when it was not a call.
pub(super) fn failed_message_reply(
    service: &mut SamplerService,
    failure: MessageFailure,
) -> Option<(IncomingCall, CallReply)> {
    let Some(call) = failure.call else {
        service.log_failure(
            &format!("receiving a message failed: {}", failure.panic_text),
            MESSAGE_FAILURE_LOG_KEY,
        );
        return None;
    };
    let message = format!(
        "{} from {} failed: {}",
        call.member, call.sender, failure.panic_text
    );
    service.log_failure(&format!("receiving {message}"), MESSAGE_FAILURE_LOG_KEY);
    let reply = CallReply::Error {
        name: FAILED_ERROR_NAME,
        message,
    };
    Some((call, reply))
}

/// Sends a call's reply; one that cannot be sent is logged.
pub(super) fn send_reply(
    bus: &dyn ProgramBus,
    service: &mut SamplerService,
    call: &IncomingCall,
    reply: CallReply,
) {
    if let Err(error) = bus.send_reply(call, reply) {
        service.log_failure(
            &format!(
                "cannot answer {} from {}: {error}",
                call.member, call.sender
            ),
            REPLY_FAILURE_LOG_KEY,
        );
    }
}
