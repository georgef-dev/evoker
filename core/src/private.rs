//! Files only the host user can read (spec 04#trust-boundary): directories 0700, files 0600,
//! whatever the umask.

use std::fs::{DirBuilder, File, OpenOptions, Permissions};
use std::io::{self, Write};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
use std::path::Path;

const DIRECTORY: u32 = 0o700;
const FILE: u32 = 0o600;

/// Creates a directory and its missing parents as 0700, and makes sure `path` itself is 0700.
pub fn create_dir_all(path: &Path) -> io::Result<()> {
    DirBuilder::new()
        .recursive(true)
        .mode(DIRECTORY)
        .create(path)?;
    std::fs::set_permissions(path, Permissions::from_mode(DIRECTORY))
}

/// Creates a disposable directory at mode 0700 for files that may hold secrets.
pub fn tempdir_in(path: &Path) -> io::Result<tempfile::TempDir> {
    tempfile::Builder::new()
        .permissions(Permissions::from_mode(DIRECTORY))
        .tempdir_in(path)
}

/// Options that create a file as 0600.
pub fn options() -> OpenOptions {
    let mut options = OpenOptions::new();
    options.mode(FILE);
    options
}

/// Creates (or truncates) a file as 0600.
pub fn create(path: &Path) -> io::Result<File> {
    let file = options()
        .write(true)
        .create(true)
        .truncate(true)
        .open(path)?;
    file.set_permissions(Permissions::from_mode(FILE))?;
    Ok(file)
}

/// Writes a file as 0600.
pub fn write(path: &Path, content: impl AsRef<[u8]>) -> io::Result<()> {
    create(path)?.write_all(content.as_ref())
}

/// Publishes a 0600 file whole, so concurrent readers see only complete contents.
pub fn write_atomic(path: &Path, content: impl AsRef<[u8]>) -> io::Result<()> {
    let directory = path
        .parent()
        .filter(|directory| !directory.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let mut file = tempfile::Builder::new()
        .permissions(Permissions::from_mode(FILE))
        .tempfile_in(directory)?;
    file.as_file()
        .set_permissions(Permissions::from_mode(FILE))?;
    file.write_all(content.as_ref())?;
    file.persist(path)?;
    Ok(())
}

/// Opens a file for appending, creating it as 0600.
pub fn append(path: &Path) -> io::Result<File> {
    let file = options().create(true).append(true).open(path)?;
    file.set_permissions(Permissions::from_mode(FILE))?;
    Ok(file)
}

/// Makes the one file `path` 0600. A missing file is fine.
pub fn tighten_file(path: &Path) -> io::Result<()> {
    match std::fs::set_permissions(path, Permissions::from_mode(FILE)) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        other => other,
    }
}

/// Makes the one directory `path` 0700. A missing directory is fine.
pub fn tighten_dir(path: &Path) -> io::Result<()> {
    match std::fs::set_permissions(path, Permissions::from_mode(DIRECTORY)) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        other => other,
    }
}

/// Makes `path` 0700 and everything in it 0700 (directories) or 0600 (files). A missing path
/// is fine. Symbolic links are left alone.
pub fn tighten(path: &Path) -> io::Result<()> {
    let meta = match std::fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error),
    };
    if meta.is_dir() {
        std::fs::set_permissions(path, Permissions::from_mode(DIRECTORY))?;
        for entry in std::fs::read_dir(path)? {
            tighten(&entry?.path())?;
        }
    } else if meta.is_file() {
        std::fs::set_permissions(path, Permissions::from_mode(FILE))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mode(path: &Path) -> u32 {
        std::fs::metadata(path).unwrap().permissions().mode() & 0o777
    }

    #[test]
    fn creates_private_whatever_the_umask() {
        let dir = tempfile::tempdir().unwrap();
        let old = unsafe { libc_umask(0) };
        let sub = dir.path().join("a/b");
        create_dir_all(&sub).unwrap();
        write(&sub.join("f"), "x").unwrap();
        append(&sub.join("g")).unwrap();
        unsafe { libc_umask(old) };
        assert_eq!(mode(&sub), 0o700);
        assert_eq!(mode(&sub.join("f")), 0o600);
        assert_eq!(mode(&sub.join("g")), 0o600);
    }

    #[test]
    fn tightens_what_exists() {
        let dir = tempfile::tempdir().unwrap();
        let sub = dir.path().join("sessions");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::write(sub.join("1.jsonl"), "x").unwrap();
        std::fs::set_permissions(&sub, Permissions::from_mode(0o755)).unwrap();
        std::fs::set_permissions(sub.join("1.jsonl"), Permissions::from_mode(0o644)).unwrap();
        tighten(&sub).unwrap();
        tighten(&dir.path().join("missing")).unwrap();
        assert_eq!(mode(&sub), 0o700);
        assert_eq!(mode(&sub.join("1.jsonl")), 0o600);
    }

    unsafe fn libc_umask(mask: u32) -> u32 {
        unsafe extern "C" {
            fn umask(mask: u32) -> u32;
        }
        unsafe { umask(mask) }
    }
}
