use super::*;

#[test]
fn a_refusal_and_a_phase_read_back_from_their_words_and_no_other_word_names_one() {
    for refusal in MachineRefusal::ALL {
        assert_eq!(MachineRefusal::from_word(refusal.word()), Some(refusal));
    }
    for phase in RemoteRunPhase::ALL {
        assert_eq!(RemoteRunPhase::from_word(phase.word()), Some(phase));
    }
    assert_eq!(MachineRefusal::from_word("run"), None);
    assert_eq!(MachineRefusal::from_word("Slots"), None);
    assert_eq!(RemoteRunPhase::from_word("ended"), None);
    assert_eq!(RemoteRunPhase::from_word(""), None);
}
