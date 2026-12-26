//! Yuri TV's local TS decoder. WebAssembly ABI: TS188 → I420 and stereo PCM.
use mediadecoder::{
    audio::{Decoder as _, aac::Aac, adts::Header},
    es::{Codec, Framing, Splitter, Structure},
    video::{Decoder as Video, Frame, h264::H264, hevc::Hevc, mpeg2::Mpeg2},
};
use std::cell::RefCell;
use std::io::{self, Write};
#[allow(dead_code)]
mod mix;
mod transport;

// All times are signed microseconds from this session's first PES timestamp.
// Sample rate / display width occupy the final word. No TS leaves the decoder.
fn header(
    out: &mut dyn Write,
    kind: &[u8; 4],
    len: usize,
    time: i64,
    w: u16,
    h: u16,
    extra: u32,
) -> io::Result<()> {
    out.write_all(kind)?;
    out.write_all(&(len as u32).to_le_bytes())?;
    out.write_all(&time.to_le_bytes())?;
    out.write_all(&w.to_le_bytes())?;
    out.write_all(&h.to_le_bytes())?;
    out.write_all(&extra.to_le_bytes())
}
fn picture(out: &mut dyn Write, f: Frame, time: i64) -> io::Result<()> {
    // Mirror ZeroWave's field::first_field. A field-coded picture's order
    // comes from its structure, not the frame-only top_field_first flag.
    let first = match f.structure {
        Structure::Top => 0,
        Structure::Bottom => 1,
        Structure::Frame => usize::from(!f.top_field_first),
    };
    write_field(out, &f, time, first)?;
    let (num, den) = f.format.rate;
    if !f.progressive && num > 0 && den > 0 && num <= 30_u32.saturating_mul(den) {
        let half = 500_000 * i64::from(den) / i64::from(num);
        write_field(out, &f, time + half, 1 - first)?;
        if f.repeat_first_field {
            write_field(out, &f, time + 2 * half, first)?;
        }
    }
    Ok(())
}
fn write_field(out: &mut dyn Write, f: &Frame, time: i64, field: usize) -> io::Result<()> {
    let (w, h) = (f.format.width, f.format.height);
    if w % 2 != 0 || h % 2 != 0 || f.format.depth != 8 || f.format.chroma != 1 {
        return Err(io::Error::other("Unsupported broadcast pixel layout"));
    }
    let (x, y) = f.format.aspect;
    let display = if x > 0 && y > 0 {
        (h as u64 * x as u64 / y as u64) as u32
    } else {
        w
    };
    header(
        out,
        b"YV01",
        (w * h * 3 / 2) as usize,
        time,
        w as u16,
        h as u16,
        display,
    )?;
    let mut line = vec![0; w as usize];
    for (i, p) in f.planes.iter().enumerate() {
        let (width, height) = (
            (w as usize) >> usize::from(i != 0),
            (h as usize) >> usize::from(i != 0),
        );
        if p.stride < width || p.data.len() < height * p.stride {
            return Err(io::Error::other("Short plane"));
        }
        for row in 0..height {
            let src = &p.row(row)[..width];
            if f.progressive || row % 2 == field || row == 0 || row + 1 == height {
                out.write_all(src)?;
            } else {
                // Preserve static detail; interpolate only combed samples.
                let a = &p.row(row - 1)[..width];
                let b = &p.row(row + 1)[..width];
                for j in 0..width {
                    let (u, v, s) = (a[j] as i32, b[j] as i32, src[j] as i32);
                    line[j] = if (s - u) * (s - v) > 100 {
                        ((u + v + 1) / 2) as u8
                    } else {
                        src[j]
                    };
                }
                out.write_all(&line[..width])?;
            }
        }
    }
    out.flush()
}
struct Decoder {
    split: Splitter,
    video: Box<dyn Video>,
    audio: Aac,
    base: Option<i64>,
    carry: Vec<u8>,
    carry_time: i64,
    next_audio: Option<i64>,
    mix: mix::Mix,
}
impl Decoder {
    fn new(codec: Codec) -> Self {
        Self {
            split: Splitter::new(codec, Framing::StartCodes),
            video: match codec {
                Codec::Mpeg2 => Box::new(Mpeg2::new()),
                Codec::H264 => Box::new(H264::new()),
                Codec::Hevc => Box::new(Hevc::new()),
            },
            audio: Aac::new(),
            base: None,
            carry: vec![],
            carry_time: 0,
            next_audio: None,
            mix: mix::Mix::default(),
        }
    }
    fn time(&mut self, pts: u64) -> i64 {
        let base = *self.base.get_or_insert(pts as i64);
        let delta = (pts as i64 - base + (1 << 32)).rem_euclid(1 << 33) - (1 << 32);
        delta * 100 / 9
    }
    fn video(&mut self, pts: u64, es: &[u8], out: &mut dyn Write) -> io::Result<()> {
        let mut time = self.time(pts);
        let mut units = vec![];
        self.split.push(es, &mut units);
        for unit in units {
            let Some(format) = unit.format else { continue };
            if format.width > 3840
                || format.height > 2160
                || format.width < 16
                || format.height < 16
            {
                continue;
            }
            if self
                .video
                .decode(time as u64, &unit.picture, format, &es[unit.range])
                .is_err()
            {
                self.video.reset();
                continue;
            }
            while let Some(f) = self.video.take() {
                let t = f.tag as i64;
                picture(out, f, t)?;
            }
            if format.rate.0 > 0 {
                time += 1_000_000 * format.rate.1 as i64 / format.rate.0 as i64
            }
        }
        Ok(())
    }
    fn audio_discontinuity(&mut self) {
        self.carry.clear();
        self.next_audio = None;
        self.audio.reset();
    }
    fn audio(&mut self, pts: Option<u64>, payload: &[u8], out: &mut dyn Write) -> io::Result<()> {
        // Japanese HD broadcasts split ADTS frames across fixed-size PES.
        // The PES stamp applies to the first frame BEGINNING in that PES.
        let stamp = pts.map(|t| self.time(t));
        let Some(mut time) = stamp.or(self.next_audio) else {
            return Ok(());
        };
        self.next_audio = Some(time);
        let mut bytes = std::mem::take(&mut self.carry);
        let boundary = bytes.len();
        bytes.extend_from_slice(payload);
        let mut es = &bytes[..];
        while !es.is_empty() {
            if es[0] != 255 {
                es = &es[1..];
                continue;
            }
            let previous = bytes.len() - es.len() < boundary;
            if es.len() < 7 {
                self.carry_time = if previous { self.carry_time } else { time };
                self.carry.extend_from_slice(es);
                break;
            }
            let Some(h) = Header::read(es) else {
                es = &es[1..];
                continue;
            };
            if h.length > es.len() {
                self.carry_time = if previous { self.carry_time } else { time };
                self.carry.extend_from_slice(es);
                break;
            }
            if previous {
                time = self.carry_time
            }
            let result = self.audio.decode(h.format, &es[h.prefix..h.length]);
            es = &es[h.length..];
            if result.is_err() {
                self.audio.reset();
                if previous {
                    time = stamp.unwrap_or(time);
                }
                continue;
            }
            while let Some(sound) = self.audio.take() {
                let stereo = mix::mix(&sound, 2, &self.mix);
                let Some(left) = stereo.channels.first() else {
                    continue;
                };
                let right = stereo.channels.get(1).unwrap_or(left);
                let count = left.len().min(right.len());
                header(out, b"YA01", count * 8, time, 0, 0, stereo.rate)?;
                for samples in [left, right] {
                    for x in &samples[..count] {
                        out.write_all(&x.to_le_bytes())?
                    }
                }
                time += count as i64 * 1_000_000 / stereo.rate as i64;
            }
            if previous {
                time = stamp.unwrap_or(time);
            }
            self.next_audio = Some(time);
        }
        out.flush()
    }
}
// One WebAssembly instance per selected service. Memory views are borrowed
// only until the next push; WebCodecs copies planes before returning to Rust.
const MAX: usize = 188 * 128;
struct Session {
    input: [u8; MAX],
    output: Vec<u8>,
    ts: transport::Transport,
}
thread_local! {static SESSION:RefCell<Option<Session>>=const{RefCell::new(None)};}
#[unsafe(no_mangle)]
pub extern "C" fn open_service(sid: u16) -> *mut u8 {
    SESSION.with_borrow_mut(|slot| {
        let s = slot.insert(Session {
            input: [0; MAX],
            output: Vec::new(),
            ts: transport::Transport::new(sid),
        });
        s.input.as_mut_ptr()
    })
}
#[unsafe(no_mangle)]
pub extern "C" fn push_ts(size: usize) -> i32 {
    SESSION.with_borrow_mut(|slot| {
        let s = slot.as_mut().unwrap();
        if size > MAX || size % 188 != 0 {
            return -1;
        }
        s.output.clear();
        for packet in s.input[..size].chunks_exact(188) {
            if s.ts
                .push(packet.try_into().unwrap(), &mut s.output)
                .is_err()
                || s.output.len() > 32 * 1024 * 1024
            {
                return -1;
            }
        }
        s.output.len() as i32
    })
}
#[unsafe(no_mangle)]
pub extern "C" fn decoded() -> *const u8 {
    SESSION.with_borrow(|slot| slot.as_ref().unwrap().output.as_ptr())
}
