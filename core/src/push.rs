//! Notifications on a person's devices, as web push. The service of the browser's maker passes them
//! on. What they say is encrypted for the one device (RFC 8291), and signed as from this Evoker
//! (RFC 8292).

use std::collections::HashMap;
use std::sync::{Arc, PoisonError};
use std::time::{Duration, Instant};

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD as BASE64;
use ring::agreement::{ECDH_P256, EphemeralPrivateKey, UnparsedPublicKey, agree_ephemeral};
use ring::hkdf::{HKDF_SHA256, KeyType, Salt};
use ring::rand::{SecureRandom, SystemRandom};
use ring::signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, KeyPair};
use ring::{aead, hkdf};
use serde_json::json;

use crate::error::{Error, Result, refused};
use crate::host::Host;
use crate::store::{Note, Push, Store, Waits};

const LOOK_EVERY: Duration = Duration::from_secs(1);
/// So long after a page was last seen in front of a person, they are not there.
const THERE: Duration = Duration::from_secs(40);
/// The setting with the key that signs. It is this Evoker's own.
const KEY: &str = "push.key";
/// A push service wants somebody to write to when something is wrong. This tells it nothing.
const CONTACT: &str = "https://example.com";

/// Tells the devices what is new, for as long as Evoker runs.
pub fn start(host: Arc<Host>) {
    std::thread::spawn(move || {
        let mut waited = host.api.store().waits().ok().flatten();
        loop {
            std::thread::sleep(LOOK_EVERY);
            if host.is_resting() {
                continue;
            }
            if let Err(error) = look(&host, &mut waited) {
                eprintln!("evoker: notifications: {error}");
            }
        }
    });
}

fn look(host: &Host, waited: &mut Option<Waits>) -> Result<()> {
    let (mut notes, pushes, waits) = {
        let mut store = host.api.store();
        (store.news()?, store.pushes()?, store.waits()?)
    };
    // That the disk is full is on the list of what waits, which is told as such.
    if waits.is_some_and(|waits| waits != Waits::Disk) && waited.is_none() {
        let text = match waits {
            Some(Waits::Day) => {
                "What you let it spend in 24 hours is spent. The chat still answers."
            }
            _ => "What is left of your week is yours, as you set it. The chat still answers.",
        };
        notes.push(Note {
            kind: "stopped",
            title: "New work waits".into(),
            text: text.into(),
            open: "/".into(),
            name: "waits".into(),
        });
    }
    *waited = waits;
    if notes.is_empty() || host.somebody_is_there() {
        return Ok(());
    }
    for push in pushes {
        for note in notes
            .iter()
            .filter(|note| push.kinds.iter().any(|kind| kind == note.kind))
        {
            if let Err(error) = send(host, &push, note) {
                eprintln!("evoker: a notification was not sent: {error}");
            }
        }
    }
    Ok(())
}

impl Host {
    /// Notes that a page of Evoker is in front of a person now, or that it no longer is.
    pub fn seen(&self, device: &str, there: bool) {
        let mut seen = self.there.lock().unwrap_or_else(PoisonError::into_inner);
        if there {
            seen.insert(device.into(), Instant::now());
        } else {
            seen.remove(device);
        }
    }

    fn somebody_is_there(&self) -> bool {
        let mut seen: std::sync::MutexGuard<'_, HashMap<String, Instant>> =
            self.there.lock().unwrap_or_else(PoisonError::into_inner);
        seen.retain(|_, at| at.elapsed() < THERE);
        !seen.is_empty()
    }
}

/// Sends one to a device. One that wants no more is forgotten.
pub fn send(host: &Host, push: &Push, note: &Note) -> Result<()> {
    let key = key(&mut host.api.store())?;
    let body =
        json!({ "title": note.title, "text": note.text, "open": note.open, "name": note.name });
    let decode = |text: &str| {
        BASE64
            .decode(text.trim_end_matches('='))
            .map_err(|_| Error::Refused("that is not a key of a browser".into()))
    };
    let body = encrypt(
        &decode(&push.key)?,
        &decode(&push.auth)?,
        body.to_string().as_bytes(),
    )?;
    let origin = url::Url::parse(&push.endpoint)
        .map_err(|_| Error::Refused("that is no address".into()))?
        .origin()
        .ascii_serialization();
    let signed = sign(
        &key,
        &origin,
        jiff::Timestamp::now().as_second() + 12 * 60 * 60,
    )?;
    let urgency = if note.kind == "needs" {
        "high"
    } else {
        "normal"
    };
    let headers = [
        (
            "Authorization",
            format!("vapid t={signed}, k={}", public(&key)),
        ),
        ("Content-Encoding", "aes128gcm".into()),
        ("Content-Type", "application/octet-stream".into()),
        ("TTL", "86400".into()),
        ("Urgency", urgency.into()),
    ];
    match crate::outside::post(&push.endpoint, &headers, &body)? {
        (200..300, _) => Ok(()),
        (404 | 410, _) => host.api.store().no_push(push),
        (status, said) => refused(format!("{origin} answered {status}: {said}")),
    }
}

/// The key that signs, made when it is first needed.
fn key(store: &mut Store) -> Result<EcdsaKeyPair> {
    let kept = match store.setting(KEY)? {
        Some(kept) => BASE64.decode(kept).unwrap_or_default(),
        None => {
            let made = EcdsaKeyPair::generate_pkcs8(
                &ECDSA_P256_SHA256_FIXED_SIGNING,
                &SystemRandom::new(),
            )
            .map_err(broken)?;
            store.keep(KEY, &BASE64.encode(made.as_ref()))?;
            made.as_ref().to_vec()
        }
    };
    EcdsaKeyPair::from_pkcs8(
        &ECDSA_P256_SHA256_FIXED_SIGNING,
        &kept,
        &SystemRandom::new(),
    )
    .map_err(|_| Error::Refused("the key for notifications is damaged".into()))
}

fn public(key: &EcdsaKeyPair) -> String {
    BASE64.encode(key.public_key().as_ref())
}

/// What a browser needs to let this Evoker, and nobody else, send to it.
pub fn public_key(store: &mut Store) -> Result<String> {
    Ok(public(&key(store)?))
}

fn broken(_: impl std::fmt::Debug) -> Error {
    Error::Refused("the notification could not be encrypted".into())
}

fn sign(key: &EcdsaKeyPair, to: &str, until: i64) -> Result<String> {
    let part = |value: serde_json::Value| BASE64.encode(value.to_string());
    let text = format!(
        "{}.{}",
        part(json!({ "typ": "JWT", "alg": "ES256" })),
        part(json!({ "aud": to, "exp": until, "sub": CONTACT }))
    );
    let signed = key
        .sign(&SystemRandom::new(), text.as_bytes())
        .map_err(broken)?;
    Ok(format!("{text}.{}", BASE64.encode(signed.as_ref())))
}

struct Length(usize);

impl KeyType for Length {
    fn len(&self) -> usize {
        self.0
    }
}

fn expand(from: &hkdf::Prk, about: &[&[u8]], length: usize) -> Result<Vec<u8>> {
    let mut made = vec![0; length];
    from.expand(about, Length(length))
        .and_then(|okm| okm.fill(&mut made))
        .map_err(broken)?;
    Ok(made)
}

/// The key and nonce of a message, from what only the two sides know.
fn secrets(
    shared: &[u8],
    auth: &[u8],
    theirs: &[u8],
    ours: &[u8],
    salt: &[u8],
) -> Result<(Vec<u8>, Vec<u8>)> {
    let first = Salt::new(HKDF_SHA256, auth).extract(shared);
    let both = expand(&first, &[b"WebPush: info\0", theirs, ours], 32)?;
    let last = Salt::new(HKDF_SHA256, salt).extract(&both);
    Ok((
        expand(&last, &[b"Content-Encoding: aes128gcm\0"], 16)?,
        expand(&last, &[b"Content-Encoding: nonce\0"], 12)?,
    ))
}

fn encrypt(theirs: &[u8], auth: &[u8], text: &[u8]) -> Result<Vec<u8>> {
    let random = SystemRandom::new();
    let private = EphemeralPrivateKey::generate(&ECDH_P256, &random).map_err(broken)?;
    let ours = private.compute_public_key().map_err(broken)?;
    let mut salt = [0; 16];
    random.fill(&mut salt).map_err(broken)?;
    let (key, nonce) = agree_ephemeral(
        private,
        &UnparsedPublicKey::new(&ECDH_P256, theirs),
        |shared| secrets(shared, auth, theirs, ours.as_ref(), &salt),
    )
    .map_err(broken)??;
    // One piece, and the 2 says it is the last.
    let mut sealed = [text, &[2]].concat();
    aead::LessSafeKey::new(aead::UnboundKey::new(&aead::AES_128_GCM, &key).map_err(broken)?)
        .seal_in_place_append_tag(
            aead::Nonce::try_assume_unique_for_key(&nonce).map_err(broken)?,
            aead::Aad::empty(),
            &mut sealed,
        )
        .map_err(broken)?;
    let mut all = salt.to_vec();
    all.extend(4096_u32.to_be_bytes());
    all.push(u8::try_from(ours.as_ref().len()).unwrap_or_default());
    all.extend(ours.as_ref());
    all.extend(sealed);
    Ok(all)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// From RFC 8291, appendix A.
    #[test]
    fn the_secrets_are_those_of_the_standard() {
        let decode = |text: &str| BASE64.decode(text).unwrap();
        let (key, nonce) = secrets(
            &decode("kyrL1jIIOHEzg3sM2ZWRHDRB62YACZhhSlknJ672kSs"),
            &decode("BTBZMqHH6r4Tts7J_aSIgg"),
            &decode("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"),
            &decode("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8"),
            &decode("DGv6ra1nlYgDCS1FRnbzlw"),
        )
        .unwrap();
        assert_eq!(BASE64.encode(key), "oIhVW04MRdy2XN9CiKLxTg");
        assert_eq!(BASE64.encode(nonce), "4h_95klXJ5E_qnoN");
    }

    #[test]
    fn what_is_sent_can_be_read_by_the_device_only() {
        let random = SystemRandom::new();
        let device = EphemeralPrivateKey::generate(&ECDH_P256, &random).unwrap();
        let theirs = device.compute_public_key().unwrap();
        let sent = encrypt(theirs.as_ref(), b"0123456789abcdef", b"Hello").unwrap();
        let (salt, ours) = (&sent[..16], &sent[21..86]);
        let (key, nonce) = agree_ephemeral(
            device,
            &UnparsedPublicKey::new(&ECDH_P256, ours),
            |shared| secrets(shared, b"0123456789abcdef", theirs.as_ref(), ours, salt).unwrap(),
        )
        .unwrap();
        let mut text = sent[86..].to_vec();
        let text = aead::LessSafeKey::new(aead::UnboundKey::new(&aead::AES_128_GCM, &key).unwrap())
            .open_in_place(
                aead::Nonce::try_assume_unique_for_key(&nonce).unwrap(),
                aead::Aad::empty(),
                &mut text,
            )
            .unwrap();
        assert_eq!(text, b"Hello\x02");
    }
}
