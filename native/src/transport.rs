//! Selected-service TS188 reader. Table changes invalidate both PES assemblers.
use crate::Decoder;
use mediadecoder::es::Codec;
use std::io;

fn word(p: &[u8]) -> u16 {
    u16::from_be_bytes([p[0], p[1]])
}
fn pid(p: &[u8]) -> u16 {
    word(p) & 8191
}
fn length(p: &[u8]) -> usize {
    (word(p) & 4095) as usize
}
fn valid(section: &[u8]) -> bool {
    section.len() >= 12
        && section[5] & 1 != 0
        && section.iter().fold(!0u32, |mut c, &v| {
            c ^= (v as u32) << 24;
            for _ in 0..8 {
                c = if c >> 31 != 0 {
                    (c << 1) ^ 0x04c11db7
                } else {
                    c << 1
                };
            }
            c
        }) == 0
}

#[derive(Default)]
struct Collect {
    cc: Option<u8>,
    buf: Vec<u8>,
}
impl Collect {
    fn accept(&mut self, cc: u8) -> bool {
        if let Some(last) = self.cc.replace(cc) {
            if cc == last {
                return false;
            }
            if cc != (last + 1) & 15 {
                self.buf.clear()
            }
        }
        true
    }
    fn tables(&mut self, p: &[u8], start: bool, got: &mut dyn FnMut(&[u8])) {
        if start {
            let Some((&pointer, data)) = p.split_first() else {
                return;
            };
            let Some((tail, rest)) = data.split_at_checked(pointer as usize) else {
                self.buf.clear();
                return;
            };
            if !self.buf.is_empty() {
                self.tables(tail, false, got);
            }
            self.buf.clear();
            self.buf.extend_from_slice(rest);
        } else if !self.buf.is_empty() {
            self.buf.extend_from_slice(p)
        }
        while self.buf.len() >= 3 {
            if self.buf[0] == 255 {
                self.buf.clear();
                break;
            }
            let size = 3 + length(&self.buf[1..]);
            if self.buf.len() < size {
                break;
            }
            if valid(&self.buf[..size]) {
                got(&self.buf[..size])
            }
            self.buf.drain(..size);
        }
    }
    fn pes(
        &mut self,
        p: &[u8],
        start: bool,
        mut got: impl FnMut(Option<u64>, &[u8]) -> io::Result<()>,
    ) -> io::Result<()> {
        if start {
            if self.buf.len() >= 6 && word(&self.buf[4..]) == 0 {
                Self::emit(&self.buf, &mut got)?;
            }
            self.buf.clear();
        }
        if start || !self.buf.is_empty() {
            self.buf.extend_from_slice(p)
        }
        if self.buf.len() >= 6 {
            let n = word(&self.buf[4..]) as usize;
            if n != 0 && self.buf.len() >= 6 + n {
                Self::emit(&self.buf[..6 + n], &mut got)?;
                self.buf.clear();
            } else if self.buf.len() > 4 * 1024 * 1024 {
                self.buf.clear()
            }
        }
        Ok(())
    }
    fn emit(p: &[u8], got: &mut impl FnMut(Option<u64>, &[u8]) -> io::Result<()>) -> io::Result<()> {
        if p.len() < 9 || p[..3] != [0, 0, 1] {
            return Ok(());
        }
        let Some(body) = p.get(9 + p[8] as usize..) else {
            return Ok(());
        };
        // A PES carrying only the middle of an ADTS frame has no PTS.
        // Its payload is still required by the audio assembler.
        if p[7] & 0xc0 == 0 {
            return got(None, body);
        }
        if p[7] & 128 == 0 || p[8] < 5 {
            return Ok(());
        }
        let pts = ((p[9] as u64 & 14) << 29)
            | (((word(&p[10..]) >> 1) as u64) << 15)
            | (word(&p[12..]) >> 1) as u64;
        got(Some(pts), body)
    }
}

#[derive(PartialEq, Eq, Clone, Copy)]
struct Tracks {
    video: u16,
    audio: u16,
    codec: Codec,
}
fn tracks(s: &[u8], sid: u16) -> Option<Tracks> {
    if s.len() < 16 || s[0] != 2 || word(&s[3..]) != sid {
        return None;
    }
    let mut rest = s.get(12 + length(&s[10..])..s.len() - 4)?;
    let (mut video, mut audio) = (None, None);
    while rest.len() >= 5 {
        let id = pid(&rest[1..]);
        if rest[0] == 15 {
            audio.get_or_insert(id);
        }
        if let Some(c) = Codec::of_stream_type(rest[0]) {
            video.get_or_insert((id, c));
        }
        rest = rest.get(5 + length(&rest[3..])..)?;
    }
    let (video, codec) = video?;
    Some(Tracks {
        video,
        codec,
        audio: audio.unwrap_or(0x1fff),
    })
}

pub struct Transport {
    sid: u16,
    pat: Collect,
    pmt: Collect,
    pmt_pid: u16,
    video: Collect,
    audio: Collect,
    map: Option<Tracks>,
    decoder: Option<Decoder>,
    startup: Vec<[u8; 188]>,
}
impl Transport {
    pub fn new(sid: u16) -> Self {
        Self {
            sid,
            pat: Collect::default(),
            pmt: Collect::default(),
            pmt_pid: 8191,
            video: Collect::default(),
            audio: Collect::default(),
            map: None,
            decoder: None,
            startup: vec![],
        }
    }
    pub fn push(&mut self, ts: &[u8; 188], out: &mut dyn io::Write) -> io::Result<()> {
        if ts[0] != 71 {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "TS sync lost"));
        }
        let id = pid(&ts[1..]);
        if id == 8191 || ts[1] & 128 != 0 || ts[3] & 0xd0 != 0x10 {
            return Ok(());
        }
        let start = ts[1] & 64 != 0;
        let cc = ts[3] & 15;
        let at = if ts[3] & 32 == 0 {
            4
        } else {
            5 + ts[4] as usize
        };
        let Some(p) = ts.get(at..) else { return Ok(()) };
        if self.map.is_none() && self.startup.len() < 4096 {
            self.startup.push(*ts)
        }
        if id == 0 && self.pat.accept(cc) {
            let mut next = None;
            self.pat.tables(p, start, &mut |s: &[u8]| {
                if s[0] == 0 {
                    for row in s[8..s.len() - 4].chunks_exact(4) {
                        if word(row) == self.sid {
                            next = Some(pid(&row[2..]))
                        }
                    }
                }
            });
            if let Some(n) = next.filter(|n| *n != self.pmt_pid) {
                self.pmt_pid = n;
                self.pmt = Collect::default();
                self.map = None;
                self.decoder = None;
            }
        } else if id == self.pmt_pid && self.pmt.accept(cc) {
            let mut next = None;
            self.pmt.tables(p, start, &mut |s: &[u8]| {
                if let Some(m) = tracks(s, self.sid) {
                    next = Some(m)
                }
            });
            if let Some(m) = next.filter(|m| Some(*m) != self.map) {
                self.map = Some(m);
                self.decoder = Some(Decoder::new(m.codec));
                self.video = Collect::default();
                self.audio = Collect::default();
                // Keep the first GOP even if the repeating PAT follows it.
                for packet in std::mem::take(&mut self.startup) {
                    let old = pid(&packet[1..]);
                    if old == m.video || old == m.audio {
                        self.push(&packet, out)?
                    }
                }
            }
        } else if let (Some(m), Some(d)) = (self.map, &mut self.decoder) {
            if id == m.video && self.video.accept(cc) {
                self.video.pes(p, start, |pts, es| match pts {
                    Some(t) => d.video(t, es, out),
                    None => Ok(()),
                })?
            }
            if id == m.audio {
                let last = self.audio.cc;
                if self.audio.accept(cc) {
                    if last.is_some_and(|prev| cc != (prev + 1) & 15) {
                        d.audio_discontinuity();
                    }
                    self.audio.pes(p, start, |pts, es| d.audio(pts, es, out))?
                }
            }
        }
        Ok(())
    }
}
