//! Just enough of H.264's bitstream to file encoded frames: splitting an access unit into its NAL
//! units, telling keyframes apart, and pulling out the parameter sets an MP4 keeps in its header.

/// NAL unit types (the low five bits of a NAL unit's first byte).
pub const IDR: u8 = 5;
pub const SPS: u8 = 7;
pub const PPS: u8 = 8;
pub const AUD: u8 = 9;

pub fn nal_type(nal: &[u8]) -> u8 {
    nal.first().map_or(0, |b| b & 0x1f)
}

/// The NAL units of an Annex B stream (each after a 00 00 01 or 00 00 00 01 start code), without
/// their start codes.
pub fn nal_units(data: &[u8]) -> Vec<&[u8]> {
    let mut starts = Vec::new();
    let mut i = 0;
    while i + 3 <= data.len() {
        if data[i] == 0 && data[i + 1] == 0 && data[i + 2] == 1 {
            starts.push((i, i + 3));
            i += 3;
        } else {
            i += 1;
        }
    }
    let mut units = Vec::with_capacity(starts.len());
    for (n, &(_, begin)) in starts.iter().enumerate() {
        let mut end = starts.get(n + 1).map_or(data.len(), |&(code, _)| code);
        // A four-byte start code's leading zero belongs to it, not to the unit before. (Trailing
        // zeros aren't allowed at the end of a NAL unit, so this never eats real data.)
        while end > begin && data[end - 1] == 0 {
            end -= 1;
        }
        if end > begin {
            units.push(&data[begin..end]);
        }
    }
    units
}

/// Whether the access unit holds an IDR picture: decoding can start there.
pub fn has_idr(data: &[u8]) -> bool {
    nal_units(data).iter().any(|nal| nal_type(nal) == IDR)
}

/// The access unit's SPS and PPS, if it carries them (keyframes do).
pub fn parameter_sets(data: &[u8]) -> Option<(Vec<u8>, Vec<u8>)> {
    let units = nal_units(data);
    let sps = units.iter().find(|n| nal_type(n) == SPS)?;
    let pps = units.iter().find(|n| nal_type(n) == PPS)?;
    Some((sps.to_vec(), pps.to_vec()))
}

/// The access unit as an MP4 sample: each NAL unit prefixed with its length (four bytes, big
/// endian) instead of a start code, and without the parameter sets and delimiters, which the MP4
/// keeps in its header instead.
pub fn to_sample(data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(data.len());
    for nal in nal_units(data) {
        if matches!(nal_type(nal), SPS | PPS | AUD) {
            continue;
        }
        out.extend_from_slice(&(nal.len() as u32).to_be_bytes());
        out.extend_from_slice(nal);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// An access unit as an encoder writes one: delimiter, SPS, PPS, then an IDR slice.
    const KEYFRAME: &[u8] = &[
        0, 0, 0, 1, 0x09, 0xf0, // AUD
        0, 0, 0, 1, 0x67, 0x64, 0x00, 0x28, // SPS
        0, 0, 1, 0x68, 0xee, 0x3c, 0x80, // PPS, three-byte start code
        0, 0, 0, 1, 0x65, 0x88, 0x84, 0x00, 0x21, // IDR slice
    ];

    #[test]
    fn splits_an_access_unit_into_nal_units() {
        let units = nal_units(KEYFRAME);
        assert_eq!(units.len(), 4);
        assert_eq!(
            units.iter().map(|n| nal_type(n)).collect::<Vec<_>>(),
            [AUD, SPS, PPS, IDR]
        );
        assert_eq!(units[1], &[0x67, 0x64, 0x00, 0x28]);
        // A zero inside a unit's data that isn't a start code stays.
        assert_eq!(units[3], &[0x65, 0x88, 0x84, 0x00, 0x21]);
    }

    #[test]
    fn tells_keyframes_apart() {
        assert!(has_idr(KEYFRAME));
        assert!(!has_idr(&[0, 0, 0, 1, 0x41, 0x9a, 0x02]));
        assert_eq!(
            parameter_sets(KEYFRAME),
            Some((vec![0x67, 0x64, 0x00, 0x28], vec![0x68, 0xee, 0x3c, 0x80]))
        );
        assert_eq!(parameter_sets(&[0, 0, 0, 1, 0x41, 0x9a]), None);
    }

    #[test]
    fn writes_length_prefixed_samples_without_parameter_sets() {
        assert_eq!(
            to_sample(KEYFRAME),
            [0, 0, 0, 5, 0x65, 0x88, 0x84, 0x00, 0x21]
        );
    }
}
