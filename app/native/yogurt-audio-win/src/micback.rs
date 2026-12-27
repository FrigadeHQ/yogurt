//! A chosen mic that was unplugged during a recording gives way to the default. When it is plugged in again the
//! recording goes back to it (#363: it stayed on the default, and a default that hears nothing lost the person's side).

/// The mic to go back to: the chosen one that went away during this recording (left), once it is here again and the
/// recording is still on Auto (using is None).
pub fn mic_back(using: Option<&str>, left: Option<&str>, here: impl Fn(&str) -> bool) -> Option<String> {
    if using.is_some() {
        return None;
    }
    left.filter(|l| here(l)).map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn goes_back_once_the_mic_that_went_away_is_here_again() {
        assert_eq!(mic_back(None, Some("desk-mic"), |u| ["built-in"].contains(&u)), None);
        assert_eq!(mic_back(None, Some("desk-mic"), |u| ["built-in", "desk-mic"].contains(&u)), Some("desk-mic".to_string()));
    }

    #[test]
    fn leaves_auto_alone_when_no_chosen_mic_went_away() {
        assert_eq!(mic_back(None, None, |_| true), None);
    }

    #[test]
    fn stays_on_a_mic_the_person_picked_meanwhile() {
        assert_eq!(mic_back(Some("headset"), Some("desk-mic"), |_| true), None);
    }
}
