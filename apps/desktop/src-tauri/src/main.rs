#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if let Some(code) = openscale_desktop_lib::try_run_cli(std::env::args().skip(1)) {
        std::process::exit(code);
    }
    openscale_desktop_lib::run();
}
