use std::fs;
use std::os::unix::fs::symlink;
use std::sync::atomic::{AtomicU32, Ordering};

use super::*;
use crate::real_ports::{FileSystemLister, FileSystemReader};

static NEXT_ROOT_NUMBER: AtomicU32 = AtomicU32::new(0);

/// A root whose `/sys` lists supplies as the kernel does, each a link to a device's directory;
/// removed when dropped.
struct FakeRoot(PathBuf);

impl FakeRoot {
    fn of_supplies(supplies: &[(&str, &str, Option<&str>)]) -> FakeRoot {
        let root_number = NEXT_ROOT_NUMBER.fetch_add(1, Ordering::Relaxed);
        let root_name = format!("rp-mains-power-{}-{root_number}", std::process::id());
        let root = FakeRoot(std::env::temp_dir().join(root_name));
        fs::create_dir_all(root.0.join(POWER_SUPPLIES_RELATIVE_PATH)).unwrap();
        for (name, supply_type, online) in supplies {
            let device_path = root.0.join("sys/devices").join(name);
            fs::create_dir_all(&device_path).unwrap();
            fs::write(device_path.join("type"), format!("{supply_type}\n")).unwrap();
            if let Some(online) = online {
                fs::write(device_path.join("online"), format!("{online}\n")).unwrap();
            }
            symlink(&device_path, root.supply_path(name)).unwrap();
        }
        root
    }

    fn supply_path(&self, name: &str) -> PathBuf {
        self.0.join(POWER_SUPPLIES_RELATIVE_PATH).join(name)
    }

    fn supplies(&self) -> MainsSupplies {
        MainsSupplies::list(&self.0, &FileSystemLister, &FileSystemReader)
    }

    fn is_on_battery(&self) -> bool {
        self.supplies().is_on_battery(&FileSystemReader)
    }
}

impl Drop for FakeRoot {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn only_the_mains_supplies_are_kept() {
    let root = FakeRoot::of_supplies(&[
        ("ucsi-source", "USB", Some("0")),
        ("BAT0", "Battery", None),
        ("AC", "Mains", Some("1")),
    ]);
    assert_eq!(
        root.supplies().online_paths,
        [root.supply_path("AC").join("online")]
    );
}

#[test]
fn a_laptop_is_on_battery_while_its_mains_supply_gives_no_power() {
    let root = FakeRoot::of_supplies(&[("AC", "Mains", Some("0")), ("BAT0", "Battery", None)]);
    let supplies = root.supplies();
    assert!(supplies.is_on_battery(&FileSystemReader));
    fs::write(root.supply_path("AC").join("online"), "1\n").unwrap();
    assert!(!supplies.is_on_battery(&FileSystemReader));
}

#[test]
fn one_mains_supply_that_gives_power_is_enough() {
    let root = FakeRoot::of_supplies(&[("AC0", "Mains", Some("0")), ("AC1", "Mains", Some("1"))]);
    assert!(!root.is_on_battery());
}

#[test]
fn a_machine_without_a_readable_mains_supply_is_not_on_battery() {
    assert!(!FakeRoot::of_supplies(&[]).is_on_battery());
    assert!(!FakeRoot::of_supplies(&[("BAT0", "Battery", None)]).is_on_battery());
    assert!(!FakeRoot::of_supplies(&[("AC", "Mains", None)]).is_on_battery());
    let no_supplies_directory = MainsSupplies::list(
        Path::new("/nonexistent"),
        &FileSystemLister,
        &FileSystemReader,
    );
    assert_eq!(no_supplies_directory, MainsSupplies::default());
}
