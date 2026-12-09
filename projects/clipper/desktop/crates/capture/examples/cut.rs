//! Cuts part of a clip into a new MP4, as the editor does for a recording on this PC.
//!
//! cargo run -p clipper-capture --example cut -- <in.mp4> <out.mp4> <start sec> <end sec>

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [input, output, start, end] = args.as_slice() else {
        eprintln!("usage: cut <in.mp4> <out.mp4> <start sec> <end sec>");
        std::process::exit(2);
    };
    let (start, end) = (
        start.parse().expect("a start in seconds"),
        end.parse().expect("an end in seconds"),
    );
    let started = std::time::Instant::now();
    match clipper_capture::cut::cut(input.as_ref(), output.as_ref(), start, end) {
        Ok(cut) => println!("{cut:?} in {:?}", started.elapsed()),
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(1);
        }
    }
}
