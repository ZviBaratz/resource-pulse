use super::*;

/// The user's places by an environment of these variables, with these settings.
fn locations_of(settings: &SessionsSettings, variables: &[(&str, &str)]) -> (String, String) {
    let environment = |name: &str| {
        variables
            .iter()
            .find(|(variable_name, _)| *variable_name == name)
            .map(|(_, value)| value.to_string())
    };
    let locations = settings.locations(&environment);
    (
        locations.home_directory,
        locations.herdr_socket_path.display().to_string(),
    )
}

fn places(home_directory: &str, herdr_socket_path: &str) -> (String, String) {
    (home_directory.to_string(), herdr_socket_path.to_string())
}

#[test]
fn the_sessions_are_read_from_the_users_home_and_config_home() {
    let settings = SessionsSettings::default();
    let in_home = places("/home/someone", "/home/someone/.config/herdr/herdr.sock");
    assert_eq!(
        locations_of(&settings, &[("HOME", "/home/someone")]),
        in_home
    );
    let empty_config_home = [("HOME", "/home/someone"), ("XDG_CONFIG_HOME", "")];
    assert_eq!(locations_of(&settings, &empty_config_home), in_home);
    let own_config_home = [
        ("HOME", "/home/someone"),
        ("XDG_CONFIG_HOME", "/srv/config"),
    ];
    assert_eq!(
        locations_of(&settings, &own_config_home),
        places("/home/someone", "/srv/config/herdr/herdr.sock")
    );
}

#[test]
fn places_that_were_given_win_over_the_environments() {
    let settings = SessionsSettings {
        home_directory: Some("/made-up".to_string()),
        herdr_socket_path: Some(PathBuf::from("/fake.sock")),
    };
    let environment = [
        ("HOME", "/home/someone"),
        ("XDG_CONFIG_HOME", "/srv/config"),
    ];
    assert_eq!(
        locations_of(&settings, &environment),
        places("/made-up", "/fake.sock")
    );
}

#[test]
fn an_environment_without_an_absolute_home_reads_nothing_relative() {
    let settings = SessionsSettings::default();
    let no_home = places("/", "/.config/herdr/herdr.sock");
    assert_eq!(locations_of(&settings, &[]), no_home);
    let relative = [("HOME", "somewhere"), ("XDG_CONFIG_HOME", "config")];
    assert_eq!(locations_of(&settings, &relative), no_home);
}
