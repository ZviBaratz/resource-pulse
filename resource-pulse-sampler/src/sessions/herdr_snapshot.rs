//! herdr's snapshot (the `snapshot` of its `session.snapshot` reply), as far as the sessions rows
//! need it: the panes running Claude, and what each workspace is called. A desk's reply is tens of
//! kilobytes, so it is read in one pass and only this is kept: an agent that is not Claude's is
//! dropped as it is read, and so is every field and sidebar token no row reads.
//!
//! The readers are the extension's: `workspaceLabelsByIdFromSnapshot` and the fields
//! `buildSessionsSource` (`lib/sessions.js`) reads. One id reads differently: a workspace whose id is
//! `__proto__` names its sessions here, and not in the JavaScript, whose lookup object cannot hold
//! that name. The facts of a pane or a session of that id are lost there for the same reason, and
//! kept here. herdr gives no such id.

use std::collections::HashMap;

use serde::de::{IgnoredAny, MapAccess};

use super::json_fields::{EntriesOfList, ListEntry, ObjectFields, ObjectOrNull, TextOrNull};
use super::state_history::SessionState;

/// The `agent` of the snapshot's agents that are Claude Code sessions.
const CLAUDE_AGENT_NAME: &str = "claude";

/// What a snapshot says of the Claude sessions. One with no list of agents has none.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct HerdrSnapshot {
    /// The agents that are Claude Code sessions, in the snapshot's order.
    pub claude_agents: Vec<ClaudeAgent>,
    /// Each workspace's label by its id; one without both is left out, and the last of one id
    /// stands.
    pub workspace_labels_by_id: HashMap<String, String>,
}

impl ObjectFields for HerdrSnapshot {
    fn read_field<'de, Map: MapAccess<'de>>(
        &mut self,
        name: &str,
        map: &mut Map,
    ) -> Result<(), Map::Error> {
        match name {
            "agents" => self.claude_agents = map.next_value::<EntriesOfList<ClaudeAgent>>()?.0,
            "workspaces" => {
                let workspaces = map.next_value::<EntriesOfList<WorkspaceLabel>>()?.0;
                self.workspace_labels_by_id = workspaces
                    .into_iter()
                    .map(|workspace| (workspace.id, workspace.label))
                    .collect();
            }
            _ => {
                map.next_value::<IgnoredAny>()?;
            }
        }
        Ok(())
    }
}

/// One agent of the snapshot that is a Claude Code session. Each text is `None` when the snapshot
/// does not give it as text.
#[derive(Debug, Clone, PartialEq)]
pub struct ClaudeAgent {
    /// The herdr pane it runs in.
    pub pane_id: Option<String>,
    /// The herdr workspace of that pane.
    pub workspace_id: Option<String>,
    /// The Claude session id (`agent_session.value`).
    pub session_id: Option<String>,
    /// herdr's state for it (`sessionStateFromAgentStatus`): unknown when herdr gives none, or one
    /// not listed.
    pub state: SessionState,
    /// Its working directory.
    pub cwd: Option<String>,
    /// What its pane's sidebar publishes.
    pub tokens: SidebarTokens,
}

/// The fields of a snapshot's agent the model reads.
#[derive(Default)]
pub struct AgentFields {
    agent: TextOrNull,
    agent_session: ObjectOrNull<AgentSessionFields>,
    agent_status: TextOrNull,
    cwd: TextOrNull,
    pane_id: TextOrNull,
    tokens: ObjectOrNull<SidebarTokens>,
    workspace_id: TextOrNull,
}

impl ObjectFields for AgentFields {
    fn read_field<'de, Map: MapAccess<'de>>(
        &mut self,
        name: &str,
        map: &mut Map,
    ) -> Result<(), Map::Error> {
        match name {
            "agent" => self.agent = map.next_value()?,
            "agent_session" => self.agent_session = map.next_value()?,
            "agent_status" => self.agent_status = map.next_value()?,
            "cwd" => self.cwd = map.next_value()?,
            "pane_id" => self.pane_id = map.next_value()?,
            "tokens" => self.tokens = map.next_value()?,
            "workspace_id" => self.workspace_id = map.next_value()?,
            _ => {
                map.next_value::<IgnoredAny>()?;
            }
        }
        Ok(())
    }
}

impl ListEntry for ClaudeAgent {
    type Fields = AgentFields;

    /// The agent, when it is a Claude Code session.
    fn from_fields(fields: AgentFields) -> Option<Self> {
        if fields.agent.0.as_deref() != Some(CLAUDE_AGENT_NAME) {
            return None;
        }
        Some(Self {
            pane_id: fields.pane_id.0,
            workspace_id: fields.workspace_id.0,
            session_id: fields.agent_session.0.and_then(|session| session.value.0),
            state: SessionState::from_name(fields.agent_status.0.as_deref()),
            cwd: fields.cwd.0,
            tokens: fields.tokens.0.unwrap_or_default(),
        })
    }
}

/// An agent's `agent_session`.
#[derive(Default)]
struct AgentSessionFields {
    /// The session id.
    value: TextOrNull,
}

impl ObjectFields for AgentSessionFields {
    fn read_field<'de, Map: MapAccess<'de>>(
        &mut self,
        name: &str,
        map: &mut Map,
    ) -> Result<(), Map::Error> {
        match name {
            "value" => self.value = map.next_value()?,
            _ => {
                map.next_value::<IgnoredAny>()?;
            }
        }
        Ok(())
    }
}

/// The sidebar tokens of a pane a row reads, each `None` when the pane does not publish it as text.
/// They are the card's own interface with whatever publishes them.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct SidebarTokens {
    /// `acct`: the account the session bills.
    pub account: Option<String>,
    /// `ctx_ok`: the context used, while there is plenty left.
    pub context_ok: Option<String>,
    /// `ctx_warn`: the context used, once it is running low.
    pub context_warning: Option<String>,
    /// `ctx_crit`: the context used, once it has almost run out.
    pub context_critical: Option<String>,
    /// `need_since`: since when the session's question waits on you.
    pub need_since: Option<String>,
    /// `ask`: the first line of that question.
    pub ask: Option<String>,
}

impl ObjectFields for SidebarTokens {
    fn read_field<'de, Map: MapAccess<'de>>(
        &mut self,
        name: &str,
        map: &mut Map,
    ) -> Result<(), Map::Error> {
        let token = match name {
            "acct" => &mut self.account,
            "ctx_ok" => &mut self.context_ok,
            "ctx_warn" => &mut self.context_warning,
            "ctx_crit" => &mut self.context_critical,
            "need_since" => &mut self.need_since,
            "ask" => &mut self.ask,
            _ => {
                map.next_value::<IgnoredAny>()?;
                return Ok(());
            }
        };
        *token = map.next_value::<TextOrNull>()?.0;
        Ok(())
    }
}

/// A workspace's id and what it is called.
struct WorkspaceLabel {
    id: String,
    label: String,
}

/// The fields of a snapshot's workspace the model reads.
#[derive(Default)]
struct WorkspaceFields {
    workspace_id: TextOrNull,
    label: TextOrNull,
}

impl ObjectFields for WorkspaceFields {
    fn read_field<'de, Map: MapAccess<'de>>(
        &mut self,
        name: &str,
        map: &mut Map,
    ) -> Result<(), Map::Error> {
        match name {
            "workspace_id" => self.workspace_id = map.next_value()?,
            "label" => self.label = map.next_value()?,
            _ => {
                map.next_value::<IgnoredAny>()?;
            }
        }
        Ok(())
    }
}

impl ListEntry for WorkspaceLabel {
    type Fields = WorkspaceFields;

    /// The workspace, when the snapshot gives both its id and its label as text.
    fn from_fields(fields: WorkspaceFields) -> Option<Self> {
        Some(Self {
            id: fields.workspace_id.0?,
            label: fields.label.0?,
        })
    }
}

#[cfg(test)]
mod tests;
