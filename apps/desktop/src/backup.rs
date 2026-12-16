//! Automatic backups as plain files: one small ZIP of the records per backup, and beside them every
//! attachment once, named by its hash. They lie outside the app's own data folder, so uninstalling
//! or a damaged database does not take them along.

use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::Manager;

const NEWEST: usize = 5;
const DAYS: usize = 14;
const MONTHS: usize = 12;

#[derive(Serialize)]
pub struct Backup {
    name: String,
    size: u64,
}

pub fn folder(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    // Not the Documents folder: OneDrive often uploads that one.
    match std::env::var_os("SHIORI_BACKUP_DIR") {
        Some(dir) => Ok(dir.into()),
        None => app.path().home_dir().map(|home| home.join("ShiOri").join("backup")).map_err(text),
    }
}

fn text(error: impl std::fmt::Display) -> String {
    error.to_string()
}

/// `shiori-20261216-213045`
fn is_stamp(stem: &str) -> bool {
    stem.len() == 22
        && stem.starts_with("shiori-")
        && stem.bytes().skip(7).enumerate().all(|(i, b)| if i == 8 { b == b'-' } else { b.is_ascii_digit() })
}

fn is_hash(name: &str) -> bool {
    name.len() == 64 && name.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn checked(ok: bool) -> Result<(), String> {
    if ok { Ok(()) } else { Err("invalid name".into()) }
}

/// A power cut leaves either the whole file or none, never half of one under its real name.
fn write_whole(path: &Path, bytes: &[u8]) -> io::Result<()> {
    fs::create_dir_all(path.parent().expect("a file in a folder"))?;
    let part = path.with_extension("part");
    let mut file = File::create(&part)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    drop(file);
    fs::rename(part, path)
}

fn names(dir: &Path) -> io::Result<Vec<String>> {
    match fs::read_dir(dir) {
        Ok(entries) => entries.map(|e| Ok(e?.file_name().to_string_lossy().into_owned())).collect(),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(vec![]),
        Err(e) => Err(e),
    }
}

/// Newest first.
fn stamps(dir: &Path) -> io::Result<Vec<String>> {
    let mut stems: Vec<String> = names(dir)?.iter().filter_map(|n| n.strip_suffix(".zip")).filter(|s| is_stamp(s)).map(String::from).collect();
    stems.sort_unstable_by(|a, b| b.cmp(a));
    Ok(stems)
}

/// The newest few, then the last one of each recent day and of each recent month.
fn kept(newest_first: &[String]) -> HashSet<&str> {
    let mut keep: HashSet<&str> = newest_first.iter().take(NEWEST).map(String::as_str).collect();
    for (prefix, limit) in [(15, DAYS), (13, MONTHS)] {
        let mut periods = HashSet::new();
        for stem in newest_first {
            if !periods.contains(&stem[..prefix]) && periods.len() < limit {
                periods.insert(&stem[..prefix]);
                keep.insert(stem);
            }
        }
    }
    keep
}

/// Drops old backups, then the attachments that no remaining one names.
fn prune(dir: &Path) -> io::Result<()> {
    let all = stamps(dir)?;
    let keep = kept(&all);
    for stem in all.iter().filter(|s| !keep.contains(s.as_str())) {
        fs::remove_file(dir.join(format!("{stem}.zip")))?;
    }
    for name in names(dir)? {
        if name.strip_suffix(".files").is_some_and(|stem| !keep.contains(stem)) {
            fs::remove_file(dir.join(name))?;
        }
    }
    let mut used = HashSet::new();
    for stem in keep {
        // Without its list it is unknown what a backup needs, so nothing is thrown away.
        let Ok(list) = fs::read_to_string(dir.join(format!("{stem}.files"))) else { return Ok(()) };
        used.extend(list.lines().map(String::from));
    }
    let attachments = dir.join("attachments");
    for name in names(&attachments)? {
        if !used.contains(&name) {
            fs::remove_file(attachments.join(name))?;
        }
    }
    Ok(())
}

fn header<'a>(request: &'a Request<'_>, key: &str) -> Result<&'a str, String> {
    request.headers().get(key).and_then(|v| v.to_str().ok()).ok_or_else(|| format!("missing {key}"))
}

fn body<'a>(request: &'a Request<'_>) -> Result<&'a [u8], String> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes),
        InvokeBody::Json(_) => Err("bytes expected".into()),
    }
}

#[tauri::command(async)]
pub fn backup_folder(app: tauri::AppHandle) -> Result<String, String> {
    Ok(folder(&app)?.to_string_lossy().into_owned())
}

#[tauri::command(async)]
pub fn backup_list(app: tauri::AppHandle) -> Result<Vec<Backup>, String> {
    let dir = folder(&app)?;
    let stems = stamps(&dir).map_err(text)?;
    stems.into_iter().map(|stem| Ok(Backup { size: fs::metadata(dir.join(format!("{stem}.zip"))).map_err(text)?.len(), name: stem })).collect()
}

#[tauri::command(async)]
pub fn backup_attachments(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    Ok(names(&folder(&app)?.join("attachments")).map_err(text)?.into_iter().filter(|n| is_hash(n)).collect())
}

#[tauri::command(async)]
pub fn backup_write_attachment(app: tauri::AppHandle, request: Request<'_>) -> Result<(), String> {
    let hash = header(&request, "name")?;
    checked(is_hash(hash))?;
    write_whole(&folder(&app)?.join("attachments").join(hash), body(&request)?).map_err(text)
}

/// Names the attachments of the backup about to be written.
#[tauri::command(async)]
pub fn backup_write_list(app: tauri::AppHandle, name: String, hashes: Vec<String>) -> Result<(), String> {
    checked(is_stamp(&name) && hashes.iter().all(|h| is_hash(h)))?;
    write_whole(&folder(&app)?.join(format!("{name}.files")), hashes.join("\n").as_bytes()).map_err(text)
}

#[tauri::command(async)]
pub fn backup_write(app: tauri::AppHandle, request: Request<'_>) -> Result<(), String> {
    let name = header(&request, "name")?;
    checked(is_stamp(name))?;
    let dir = folder(&app)?;
    write_whole(&dir.join(format!("{name}.zip")), body(&request)?).map_err(text)?;
    prune(&dir).map_err(text)
}

#[tauri::command(async)]
pub fn backup_read(app: tauri::AppHandle, name: String) -> Result<Response, String> {
    checked(is_stamp(&name))?;
    fs::read(folder(&app)?.join(format!("{name}.zip"))).map(Response::new).map_err(text)
}

/// Empty when there is no such attachment.
#[tauri::command(async)]
pub fn backup_read_attachment(app: tauri::AppHandle, hash: String) -> Result<Response, String> {
    checked(is_hash(&hash))?;
    match fs::read(folder(&app)?.join("attachments").join(hash)) {
        Ok(bytes) => Ok(Response::new(bytes)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Response::new(vec![])),
        Err(e) => Err(text(e)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_cannot_leave_the_folder() {
        assert!(is_stamp("shiori-20261216-213045"));
        for bad in ["shiori-20261216-21304", "shiori-../../../../abc", "shiori-20261216x213045", ""] {
            assert!(!is_stamp(bad), "{bad}");
        }
        assert!(is_hash(&"0a".repeat(32)));
        assert!(!is_hash(&"0A".repeat(32)) && !is_hash("..") && !is_hash(&"/.".repeat(32)));
    }

    #[test]
    fn keeps_recent_days_and_months() {
        let mut all = vec![];
        for month in 1..=12 {
            for day in 1..=28 {
                for hour in [9, 21] {
                    all.push(format!("shiori-2026{month:02}{day:02}-{hour:02}0000"));
                }
            }
        }
        all.reverse();
        let keep = kept(&all);
        assert!(keep.contains("shiori-20261228-210000") && keep.contains("shiori-20261228-090000"));
        assert!(keep.contains("shiori-20261215-210000") && !keep.contains("shiori-20261215-090000"));
        assert!(!keep.contains("shiori-20261214-210000"));
        assert!(keep.contains("shiori-20260128-210000"));
        // 14 days, 2 more among the newest five, 11 more months.
        assert_eq!(keep.len(), 14 + 2 + 11);
    }

    #[test]
    fn prunes_attachments_only_when_no_backup_needs_them() {
        let dir = std::env::temp_dir().join(format!("shiori-prune-{}", std::process::id()));
        let (old, new) = ("a".repeat(64), "b".repeat(64));
        for hash in [&old, &new] {
            write_whole(&dir.join("attachments").join(hash), b"x").unwrap();
        }
        let stem = |day: usize| format!("shiori-202612{day:02}-000000");
        for day in 1..=20 {
            write_whole(&dir.join(format!("{}.files", stem(day))), if day <= 2 { &old } else { &new }.as_bytes()).unwrap();
            write_whole(&dir.join(format!("{}.zip", stem(day))), b"zip").unwrap();
        }
        prune(&dir).unwrap();
        assert_eq!(names(&dir.join("attachments")).unwrap(), [new]);
        assert_eq!(stamps(&dir).unwrap().len(), 14);
        assert!(!dir.join(format!("{}.files", stem(1))).exists());
        // A backup whose list is gone stops the attachments from being thrown away.
        write_whole(&dir.join("attachments").join(&old), b"x").unwrap();
        fs::remove_file(dir.join(format!("{}.files", stem(20)))).unwrap();
        prune(&dir).unwrap();
        assert_eq!(names(&dir.join("attachments")).unwrap().len(), 2);
        fs::remove_dir_all(dir).unwrap();
    }
}
