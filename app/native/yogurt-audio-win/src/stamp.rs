//! When a buffer was heard, from the time the device puts on it (WASAPI's QPC position), if that time can be believed.
//! Some drivers stamp buffers far off the computer's clock: the C-Media driver of a MCHOSE V9 PRO headset puts its
//! loopback buffers 2^32 × 10 ms (about 497 days) ahead. Taken as it is, the track writes silence up to that time and
//! the recorder never gets back to the mic or to stdin. Shared mode holds 200 ms, so a buffer stamped seconds away from
//! when it arrived is the driver's mistake: the time it arrived stands in.
use crate::out::log;

/// How far a buffer's own time may be from when it arrived (ms) and still be taken
const TRUST: f64 = 5_000.0;

pub struct Stamps {
    side: &'static str,
    /// the log already says this device's times are off
    told: bool,
}

impl Stamps {
    pub fn new(side: &'static str) -> Stamps {
        Stamps { side, told: false }
    }

    /// Meeting time a buffer of `frames` (48 kHz) was heard at: device_ms when it is believable, else when it arrived
    pub fn heard(&mut self, device_ms: f64, now_ms: f64, frames: usize) -> f64 {
        let arrived = now_ms - frames as f64 / 48.0;
        if (device_ms - arrived).abs() <= TRUST {
            return device_ms;
        }
        if !self.told {
            self.told = true;
            log(&format!(
                "{}: the device's buffer times are {} ms off the computer's clock: timing its audio by arrival instead",
                self.side,
                (device_ms - arrived).round()
            ));
        }
        arrived
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn believable_times_are_kept() {
        let mut s = Stamps::new("output");
        // a buffer heard 10 ms before it arrived, as WASAPI stamps them
        assert_eq!(s.heard(990.0, 1010.0, 480), 990.0);
        // jitter both ways stays the device's own time
        assert_eq!(s.heard(1003.0, 1010.0, 480), 1003.0);
        assert!(!s.told);
    }

    #[test]
    fn a_time_days_away_becomes_the_arrival_time() {
        let mut s = Stamps::new("output");
        // the MCHOSE V9 PRO's loopback: 2^32 × 10 ms ahead of the clock
        let off = 4_294_967_296.0 * 10.0;
        assert_eq!(s.heard(1000.0 + off, 1010.0, 480), 1000.0);
        assert!(s.told);
        // and every later buffer too, on the computer's clock
        assert_eq!(s.heard(1010.0 + off, 1020.0, 480), 1010.0);
    }

    #[test]
    fn a_time_far_in_the_past_becomes_the_arrival_time() {
        let mut s = Stamps::new("microphone");
        assert_eq!(s.heard(-60_000.0, 1010.0, 480), 1000.0);
    }
}
