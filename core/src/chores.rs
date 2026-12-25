//! What Evoker does by itself beside the work: backups, and clearing away.

use std::sync::Arc;
use std::time::Duration;

use crate::host::Host;

const EVERY: Duration = Duration::from_secs(60);

pub fn start(host: Arc<Host>) {
    std::thread::spawn(move || {
        loop {
            for id in host.api.store().forget_files().unwrap_or_default() {
                let _ = std::fs::remove_file(host.data.join("files").join(id.to_string()));
            }
            let done = crate::backup::make_if_due(&host);
            let why = done.err().map(|error| error.to_string());
            if let Some(why) = &why {
                eprintln!("evoker: the backup failed: {why}");
            }
            *host
                .no_backup
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner) = why;
            std::thread::sleep(EVERY);
        }
    });
}
