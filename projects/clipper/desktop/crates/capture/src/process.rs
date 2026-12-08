//! Finding processes: to capture audio from, and to tell when a game's exited.

use windows::Win32::Foundation::CloseHandle;
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
};
use windows::Win32::System::Threading::{
    GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
};

/// What GetExitCodeProcess reports for a process that hasn't exited.
const STILL_ACTIVE: u32 = 259;

/// Whether the process is running.
pub fn process_alive(pid: u32) -> bool {
    unsafe {
        let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return false;
        };
        let mut code = 0;
        let alive = GetExitCodeProcess(process, &mut code).is_ok() && code == STILL_ACTIVE;
        let _ = CloseHandle(process);
        alive
    }
}

struct Process {
    pid: u32,
    parent: u32,
    exe: String,
}

fn processes() -> Vec<Process> {
    let mut list = Vec::new();
    unsafe {
        let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return list;
        };
        let mut entry = PROCESSENTRY32W {
            dwSize: size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        let mut ok = Process32FirstW(snapshot, &mut entry).is_ok();
        while ok {
            let len = entry
                .szExeFile
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(entry.szExeFile.len());
            list.push(Process {
                pid: entry.th32ProcessID,
                parent: entry.th32ParentProcessID,
                exe: String::from_utf16_lossy(&entry.szExeFile[..len]),
            });
            ok = Process32NextW(snapshot, &mut entry).is_ok();
        }
        let _ = CloseHandle(snapshot);
    }
    list
}

/// The top of the process tree running one of `exes` (e.g. `Discord.exe`): a process with one of
/// those names whose parent doesn't have one. Apps like Discord run as several processes, and
/// their audio comes from a child, so the whole tree is captured from its top.
pub(crate) fn find_process_tree(exes: &[String]) -> Option<u32> {
    let all = processes();
    let matches = |p: &Process| exes.iter().any(|e| e.eq_ignore_ascii_case(&p.exe));
    all.iter()
        .filter(|p| matches(p))
        .find(|p| {
            !all.iter()
                .any(|parent| parent.pid == p.parent && matches(parent))
        })
        .map(|p| p.pid)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_this_process_and_knows_its_alive() {
        assert!(process_alive(std::process::id()));
        let exe = std::env::current_exe().unwrap();
        let name = exe.file_name().unwrap().to_string_lossy().into_owned();
        // The test binary's parent is cargo, not another test binary, so it's the top.
        assert_eq!(find_process_tree(&[name]), Some(std::process::id()));
        assert_eq!(find_process_tree(&["not-a-real-process.exe".into()]), None);
    }
}
