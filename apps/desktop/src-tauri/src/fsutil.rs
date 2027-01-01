//! Small file helpers.

use crate::Result;
use std::io::Write;
use std::path::Path;

/// Reads a text file, or None when it doesn't exist.
pub fn read_opt(path: &Path) -> Result<Option<String>> {
    match std::fs::read_to_string(path) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("Couldn't read {}: {e}", path.display())),
    }
}

/// Reads a text file a person named: a plain file no larger than `max` bytes.
pub fn read_small(path: &Path, max: usize) -> Result<String> {
    use std::io::Read;
    let bad = |e: String| format!("Couldn't read {}: {e}", path.display());
    // Looked at before opening too: opening a pipe would wait for ever.
    if !std::fs::metadata(path).map_err(|e| bad(e.to_string()))?.is_file() {
        return Err(bad("it isn't a file.".into()));
    }
    let mut text = String::new();
    let f = std::fs::File::open(path).map_err(|e| bad(e.to_string()))?;
    f.take(max as u64 + 1).read_to_string(&mut text).map_err(|e| bad(e.to_string()))?;
    if text.len() > max {
        return Err(bad("it's too large.".into()));
    }
    Ok(text)
}

/// Writes a file that mustn't exist yet, readable only by its owner on Linux.
pub fn write_new(path: &Path, bytes: &[u8]) -> Result<()> {
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    opts.open(path).and_then(|mut f| f.write_all(bytes)).map_err(|e| format!("Couldn't write {}: {e}", path.display()))
}

/// Writes a file whole or not at all (a temporary file beside it, then a
/// rename), creating its folders. On Linux the file is 0644 (readable by all,
/// writable only by its owner, root).
pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    let dir = path.parent().ok_or_else(|| format!("{} has no folder", path.display()))?;
    std::fs::create_dir_all(dir).map_err(|e| format!("Couldn't create {}: {e}", dir.display()))?;
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("file");
    let tmp = dir.join(format!(".{name}.kairos-locker-tmp"));
    let result = (|| -> std::io::Result<()> {
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o644);
        }
        let mut f = opts.open(&tmp)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            f.set_permissions(std::fs::Permissions::from_mode(0o644))?;
        }
        f.write_all(bytes)?;
        f.sync_all()?;
        drop(f);
        std::fs::rename(&tmp, path)
    })();
    result.map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("Couldn't write {}: {e}", path.display())
    })
}

pub fn remove_opt(path: &Path) -> Result<()> {
    match std::fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Couldn't delete {}: {e}", path.display())),
    }
}
