//! What Evoker does by itself beside the work: backups, for now.

use std::sync::Arc;
use std::time::Duration;

use crate::host::Host;

const EVERY: Duration = Duration::from_secs(60);

pub fn start(host: Arc<Host>) {
    std::thread::spawn(move || {
        loop {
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
