//! Whether the machine runs on battery, from the kernel's mains supplies. The cockpit service asks
//! UPower over the system bus, to which this program has no connection.
//!
//! The two can disagree where a laptop charges by USB-C and its firmware shows no mains supply: the
//! kernel then has only `USB` supplies, one for each port, which do not say whether the machine runs
//! on them. Such a machine reads as on mains here, the pace that shows more.

use std::path::{Path, PathBuf};

use crate::ports::{DirectoryLister, FileReader};

/// Where the kernel lists the power supplies, under the root.
const POWER_SUPPLIES_RELATIVE_PATH: &str = "sys/class/power_supply";
/// A supply's file that says what it is.
const SUPPLY_TYPE_FILE_NAME: &str = "type";
/// What that file says of a mains supply.
const MAINS_SUPPLY_TYPE: &str = "Mains";
/// A supply's file that says whether it gives power.
const SUPPLY_ONLINE_FILE_NAME: &str = "online";
/// What that file says of a supply that gives none; any other number is one that does.
const OFFLINE_TEXT: &str = "0";

/// The machine's mains supplies, as they were when it was asked for them.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct MainsSupplies {
    online_paths: Vec<PathBuf>,
}

impl MainsSupplies {
    /// Lists the mains supplies under `fs_root`, and reads each supply's type once. None where the
    /// kernel lists no supply, as on most desktops.
    pub fn list(
        fs_root: &Path,
        lister: &dyn DirectoryLister,
        reader: &dyn FileReader,
    ) -> MainsSupplies {
        let supplies_path = fs_root.join(POWER_SUPPLIES_RELATIVE_PATH);
        let mut supply_names = lister
            .subdirectory_names(&supplies_path)
            .unwrap_or_default();
        supply_names.sort_unstable();
        let is_mains = |supply_path: &PathBuf| {
            reader
                .read_to_text(&supply_path.join(SUPPLY_TYPE_FILE_NAME))
                .is_ok_and(|supply_type| supply_type.trim_end() == MAINS_SUPPLY_TYPE)
        };
        let online_paths = supply_names
            .iter()
            .map(|supply_name| supplies_path.join(supply_name))
            .filter(is_mains)
            .map(|supply_path| supply_path.join(SUPPLY_ONLINE_FILE_NAME))
            .collect();
        MainsSupplies { online_paths }
    }

    /// Whether the machine runs on battery now: some mains supply says it gives no power, and none
    /// says it does. A supply that cannot be read, as one unplugged with its dock, says nothing.
    pub fn is_on_battery(&self, reader: &dyn FileReader) -> bool {
        let mut has_offline_supply = false;
        for online_path in &self.online_paths {
            match reader.read_to_text(online_path) {
                Ok(online_text) if online_text.trim_end() == OFFLINE_TEXT => {
                    has_offline_supply = true;
                }
                Ok(_) => return false,
                Err(_) => {}
            }
        }
        has_offline_supply
    }
}

#[cfg(test)]
mod tests;
