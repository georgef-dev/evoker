//! Signing in with a password or a passkey, beside the link. Whoever has the computer can always make a
//! link, so neither is the only way in.
//!
//! A passkey signs what the browser says about where it is used. The browser is trusted for that only as
//! far as every site trusts it: a passkey made here is never offered to another address.

use std::collections::HashSet;
use std::num::NonZeroU32;
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

use base64::Engine;
use base64::prelude::BASE64_URL_SAFE_NO_PAD as B64;
use ring::{digest, hmac, pbkdf2, signature};
use serde::Deserialize;

use crate::api::Api;
use crate::caller::Caller;
use crate::error::{Result, refused};
use crate::store::{Passkey, Password, Store};

/// As OWASP says for this kind. Tests are not kept waiting.
const ROUNDS: u32 = if cfg!(test) { 1000 } else { 600_000 };
const LEAST: usize = 12;
const MOST: usize = 200;
/// Wrong passwords in a row that cost nothing. Each one after makes everyone wait twice as long.
const FREE: u32 = 5;
const LONGEST: u64 = 60;
const CHALLENGE_SECONDS: i64 = 10 * 60;

const ES256: i64 = -7;
const RS256: i64 = -257;

const WRONG: &str = "that is not right";

/// What a browser gives when a passkey is made. All but the numbers is base64url.
#[derive(Debug, Deserialize)]
pub struct NewPasskey {
    pub id: String,
    /// What the browser signed for, as JSON.
    pub client: String,
    pub data: String,
    pub key: String,
    pub alg: i64,
}

/// What it gives when one is used.
#[derive(Debug, Deserialize)]
pub struct Used {
    pub id: String,
    pub client: String,
    pub data: String,
    pub signature: String,
}

#[derive(Default)]
struct Wrong {
    count: u32,
    until: Option<Instant>,
}

/// What is known of those who try, for as long as Evoker runs.
pub struct Door {
    key: hmac::Key,
    used: Mutex<HashSet<String>>,
    wrong: Mutex<Wrong>,
}

fn now() -> i64 {
    jiff::Timestamp::now().as_second()
}

fn random<const N: usize>() -> Result<[u8; N]> {
    let mut bytes = [0u8; N];
    std::io::Read::read_exact(&mut std::fs::File::open("/dev/urandom")?, &mut bytes)?;
    Ok(bytes)
}

fn read(text: &str) -> Result<Vec<u8>> {
    B64.decode(text.trim_end_matches('='))
        .or_else(|_| refused(WRONG))
}

fn slow_hash(password: &str, salt: &[u8], rounds: u32) -> [u8; 32] {
    let mut out = [0u8; 32];
    let rounds = NonZeroU32::new(rounds).unwrap_or(NonZeroU32::MIN);
    pbkdf2::derive(
        pbkdf2::PBKDF2_HMAC_SHA256,
        rounds,
        salt,
        password.as_bytes(),
        &mut out,
    );
    out
}

/// Keeps a new password for the person.
pub fn set_password(host: &Api, by: &Caller, password: &str) -> Result<()> {
    let count = password.chars().count();
    if count < LEAST {
        return refused(format!(
            "it needs at least {LEAST} characters. A few words are good"
        ));
    }
    let kinds: HashSet<char> = password.chars().collect();
    if count > MOST || kinds.len() < 5 {
        return refused(if count > MOST {
            "that is too long"
        } else {
            "that is too easy to guess"
        });
    }
    let salt = random::<16>()?;
    let hash = slow_hash(password, &salt, ROUNDS);
    let kept = Password {
        salt: B64.encode(salt),
        hash: B64.encode(hash),
        rounds: ROUNDS,
    };
    // Only now, as nobody can use the store meanwhile.
    host.store().set_password(by, Some(&kept))
}

impl Door {
    pub fn new() -> Result<Door> {
        Ok(Door {
            key: hmac::Key::new(hmac::HMAC_SHA256, &random::<32>()?),
            used: Mutex::default(),
            wrong: Mutex::default(),
        })
    }

    /// Something to sign that was never signed before. Nothing is kept for it until it was.
    pub fn challenge(&self) -> Result<String> {
        self.challenge_until(now() + CHALLENGE_SECONDS)
    }

    fn challenge_until(&self, until: i64) -> Result<String> {
        let mut bytes = random::<16>()?.to_vec();
        bytes.extend(until.to_be_bytes());
        let mark = hmac::sign(&self.key, &bytes);
        bytes.extend(mark.as_ref());
        Ok(B64.encode(bytes))
    }

    fn take_challenge(&self, said: &str) -> Result<()> {
        let bytes = read(said)?;
        let until = |bytes: &[u8]| bytes[16..24].try_into().map(i64::from_be_bytes).ok();
        let ours = bytes.len() == 56 && hmac::verify(&self.key, &bytes[..24], &bytes[24..]).is_ok();
        if !ours || until(&bytes).is_none_or(|until| until < now()) {
            return refused("that took too long: try again");
        }
        let mut used = self.used.lock().unwrap_or_else(PoisonError::into_inner);
        // One that is too old is refused anyway.
        used.retain(|one| {
            read(one).is_ok_and(|bytes| until(&bytes).is_some_and(|until| until >= now()))
        });
        // The same bytes can be written in more than one way.
        if !used.insert(B64.encode(&bytes)) {
            return refused("that was used: try again");
        }
        Ok(())
    }

    /// Reads what the browser says, and gives the address it was at.
    fn heard(&self, client: &[u8], what: &str, data: &[u8]) -> Result<String> {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Client {
            r#type: String,
            challenge: String,
            origin: String,
            #[serde(default)]
            cross_origin: bool,
        }
        let Ok(client) = serde_json::from_slice::<Client>(client) else {
            return refused(WRONG);
        };
        if client.r#type != what || client.cross_origin {
            return refused(WRONG);
        }
        let place = url::Url::parse(&client.origin).ok();
        let Some(name) = place.as_ref().and_then(|place| place.host_str()) else {
            return refused(WRONG);
        };
        // Its name, that a person was there, and that it knew them by a finger, a face or a code.
        let named = digest::digest(&digest::SHA256, name.as_bytes());
        if data.len() < 37 || data[..32] != *named.as_ref() || data[32] & 0b101 != 0b101 {
            return refused(WRONG);
        }
        self.take_challenge(&client.challenge)?;
        Ok(client.origin)
    }

    pub fn add_passkey(
        &self,
        store: &mut Store,
        by: &Caller,
        new: &NewPasskey,
        title: &str,
    ) -> Result<()> {
        let data = read(&new.data)?;
        let origin = self.heard(&read(&new.client)?, "webauthn.create", &data)?;
        let id = read(&new.id)?;
        // After what every answer has come 16 bytes for its maker, then the id with its length.
        let told = data.get(53..55).map(|two| [two[0], two[1]]);
        let len = told.map_or(0, |two| usize::from(u16::from_be_bytes(two)));
        if id.is_empty() || len != id.len() || data.get(55..55 + len) != Some(&id[..]) {
            return refused(WRONG);
        }
        let key = read(&new.key)?;
        let Some(key) = bare(&key, new.alg) else {
            return refused("this kind of passkey is not known here");
        };
        store.add_passkey(
            by,
            &Passkey {
                id: B64.encode(id),
                key: B64.encode(key),
                alg: new.alg,
                origin,
                title: title.into(),
            },
        )
    }

    /// Whose passkey this is, when it really is.
    pub fn with_passkey(&self, store: &Store, used: &Used) -> Result<i64> {
        let (client, mut signed) = (read(&used.client)?, read(&used.data)?);
        let origin = self.heard(&client, "webauthn.get", &signed)?;
        let id = B64.encode(read(&used.id)?);
        let Some((person, passkey)) = store.passkey(&id)? else {
            return refused("this passkey was removed here. Use another way");
        };
        if passkey.origin != origin {
            return refused("this passkey is for another address");
        }
        signed.extend(digest::digest(&digest::SHA256, &client).as_ref());
        let how: &dyn signature::VerificationAlgorithm = match passkey.alg {
            ES256 => &signature::ECDSA_P256_SHA256_ASN1,
            RS256 => &signature::RSA_PKCS1_2048_8192_SHA256,
            _ => return refused(WRONG),
        };
        let key = signature::UnparsedPublicKey::new(how, read(&passkey.key)?);
        match key.verify(&signed, &read(&used.signature)?) {
            Ok(()) => Ok(person),
            Err(_) => refused(WRONG),
        }
    }

    /// Whose password this is. The name may be left out while only one person has one. One try at a time,
    /// as each is a lot of work on purpose.
    pub fn with_password(&self, host: &Api, name: &str, password: &str) -> Result<i64> {
        let mut wrong = self.wrong.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(wait) = wrong
            .until
            .and_then(|until| until.checked_duration_since(Instant::now()))
        {
            return refused(format!(
                "too many wrong tries: wait {} seconds",
                wait.as_secs() + 1
            ));
        }
        let found = host.store().password_of(name.trim())?;
        // As much work when there is nobody by that name, so that the time tells nothing.
        let (person, kept) = match found {
            Some((person, kept)) => (Some(person), kept),
            None => (
                None,
                Password {
                    salt: B64.encode([0u8; 16]),
                    hash: B64.encode([0u8; 32]),
                    rounds: ROUNDS,
                },
            ),
        };
        let right = password.len() <= MOST * 4 && {
            let rounds = NonZeroU32::new(kept.rounds).unwrap_or(NonZeroU32::MIN);
            pbkdf2::verify(
                pbkdf2::PBKDF2_HMAC_SHA256,
                rounds,
                &read(&kept.salt)?,
                password.as_bytes(),
                &read(&kept.hash)?,
            )
            .is_ok()
        };
        if let (Some(person), true) = (person, right) {
            *wrong = Wrong::default();
            return Ok(person);
        }
        wrong.count += 1;
        if wrong.count >= FREE {
            let wait = 2u64.saturating_pow(wrong.count - FREE).min(LONGEST);
            wrong.until = Some(Instant::now() + Duration::from_secs(wait));
        }
        refused(WRONG)
    }
}

/// The key itself, out of the wrapping browsers give it in.
fn bare(wrapped: &[u8], alg: i64) -> Option<Vec<u8>> {
    // One length and what it is the length of.
    fn inside(bytes: &[u8], tag: u8) -> Option<(&[u8], &[u8])> {
        let (first, rest) = bytes.split_first()?;
        let (len, rest) = rest.split_first()?;
        let (len, rest) = match len {
            0..=0x7f => (usize::from(*len), rest),
            0x81 => (usize::from(*rest.first()?), rest.get(1..)?),
            0x82 => (
                usize::from(u16::from_be_bytes([*rest.first()?, *rest.get(1)?])),
                rest.get(2..)?,
            ),
            _ => return None,
        };
        (*first == tag && rest.len() >= len).then(|| rest.split_at(len))
    }
    const P256: [u8; 19] = [
        0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a, 0x86, 0x48, 0xce,
        0x3d, 0x03, 0x01, 0x07,
    ];
    const RSA: [u8; 13] = [
        0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00,
    ];
    let (all, _) = inside(wrapped, 0x30)?;
    let (kind, rest) = inside(all, 0x30)?;
    let (bits, _) = inside(rest, 0x03)?;
    let (0, key) = bits.split_first().map(|(unused, key)| (*unused, key))? else {
        return None;
    };
    let good = match alg {
        ES256 => kind == P256 && key.len() == 65 && key[0] == 4,
        // 2048 bits and more, which is what is taken when it is used.
        RS256 => kind == RSA && key.len() >= 266,
        _ => false,
    };
    good.then(|| key.to_vec())
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::KeyPair;

    const HERE: &str = "https://evoker.example";

    fn place() -> (Door, Api, Caller) {
        let mut store = Store::in_memory().unwrap();
        let code = store.invite("ann").unwrap();
        let secret = store.sign_in(&code).unwrap();
        let ann = store.signed_in(&secret).unwrap().unwrap();
        (
            Door::new().unwrap(),
            Api::new(store, &[]).unwrap(),
            Caller::Person(ann),
        )
    }

    /// A device with a passkey for a place.
    struct Device(signature::EcdsaKeyPair);

    impl Device {
        fn new() -> Device {
            let (how, random) = (
                &signature::ECDSA_P256_SHA256_ASN1_SIGNING,
                ring::rand::SystemRandom::new(),
            );
            let made = signature::EcdsaKeyPair::generate_pkcs8(how, &random).unwrap();
            Device(signature::EcdsaKeyPair::from_pkcs8(how, made.as_ref(), &random).unwrap())
        }

        fn client(what: &str, challenge: &str, origin: &str) -> Vec<u8> {
            serde_json::json!({ "type": what, "challenge": challenge, "origin": origin, "crossOrigin": false })
                .to_string()
                .into_bytes()
        }

        fn data(origin: &str, flags: u8) -> Vec<u8> {
            let name = origin.split("//").nth(1).unwrap();
            let mut data = digest::digest(&digest::SHA256, name.as_bytes())
                .as_ref()
                .to_vec();
            data.push(flags);
            data.extend([0; 4]);
            data
        }

        fn make(&self, challenge: &str, origin: &str) -> NewPasskey {
            let mut data = Self::data(origin, 0b100_0101);
            data.extend([0; 16]);
            data.extend([0, 3, 7, 7, 7]);
            let mut key = vec![0x30, 0x59, 0x30, 0x13];
            key.extend([
                0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a, 0x86, 0x48,
                0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00,
            ]);
            key.extend(self.0.public_key().as_ref());
            NewPasskey {
                id: B64.encode([7, 7, 7]),
                client: B64.encode(Self::client("webauthn.create", challenge, origin)),
                data: B64.encode(data),
                key: B64.encode(key),
                alg: ES256,
            }
        }

        fn sign(&self, challenge: &str, origin: &str, flags: u8) -> Used {
            let client = Self::client("webauthn.get", challenge, origin);
            let data = Self::data(origin, flags);
            let mut all = data.clone();
            all.extend(digest::digest(&digest::SHA256, &client).as_ref());
            let signed = self.0.sign(&ring::rand::SystemRandom::new(), &all).unwrap();
            Used {
                id: B64.encode([7, 7, 7]),
                client: B64.encode(client),
                data: B64.encode(data),
                signature: B64.encode(signed.as_ref()),
            }
        }
    }

    #[test]
    fn a_passkey_signs_in_whose_it_is_and_only_here() {
        let (door, store, ann) = place();
        let mut store = store.store();
        let (device, other) = (Device::new(), Device::new());
        let new = device.make(&door.challenge().unwrap(), HERE);
        door.add_passkey(&mut store, &ann, &new, "Phone").unwrap();
        // The same words again make no second one.
        assert!(door.add_passkey(&mut store, &ann, &new, "Phone").is_err());

        let fresh = || door.challenge().unwrap();
        let used = device.sign(&fresh(), HERE, 0b101);
        assert_eq!(
            Caller::Person(door.with_passkey(&store, &used).unwrap()),
            ann
        );
        assert!(door.with_passkey(&store, &used).is_err(), "used twice");

        let no = |store: &Store, used: Used| assert!(door.with_passkey(store, &used).is_err());
        no(&store, other.sign(&fresh(), HERE, 0b101));
        no(&store, device.sign(&fresh(), "https://evil.example", 0b101));
        no(
            &store,
            device.sign(&fresh(), "https://evoker.example:8443", 0b101),
        );
        // Nobody was there, or it did not know who.
        no(&store, device.sign(&fresh(), HERE, 0b100));
        no(&store, device.sign(&fresh(), HERE, 0b001));
        no(
            &store,
            device.sign(&door.challenge_until(now() - 1).unwrap(), HERE, 0b101),
        );
        no(
            &store,
            device.sign(&Door::new().unwrap().challenge().unwrap(), HERE, 0b101),
        );
        no(&store, device.sign("", HERE, 0b101));
        // What was signed to make one signs nobody in.
        let mut mixed = device.sign(&fresh(), HERE, 0b101);
        mixed.client = B64.encode(Device::client("webauthn.create", &fresh(), HERE));
        no(&store, mixed);

        store.remove_passkey(&ann, &B64.encode([7, 7, 7])).unwrap();
        no(&store, device.sign(&fresh(), HERE, 0b101));
    }

    #[test]
    fn a_password_signs_in_and_wrong_ones_make_everyone_wait() {
        let (door, store, ann) = place();
        let good = "four plain words here";
        assert!(door.with_password(&store, "", "").is_err());
        for bad in ["short", "aaaaaaaaaaaaaaaa", &"abcdefg".repeat(40)] {
            assert!(set_password(&store, &ann, bad).is_err());
        }
        set_password(&store, &ann, good).unwrap();
        for name in ["", "ann", " Ann "] {
            let found = door.with_password(&store, name, good).unwrap();
            assert_eq!(Caller::Person(found), ann);
        }
        assert!(door.with_password(&store, "ben", good).is_err());
        for _ in 1..FREE {
            assert!(door.with_password(&store, "", "something else").is_err());
        }
        // Even the right one waits then.
        let said = door.with_password(&store, "", good).unwrap_err();
        assert!(said.to_string().contains("wait"));
        door.wrong.lock().unwrap().until = None;
        door.with_password(&store, "", good).unwrap();

        store.store().set_password(&ann, None).unwrap();
        assert!(door.with_password(&store, "", good).is_err());
    }

    #[test]
    fn a_key_is_taken_out_of_its_wrapping_or_not_at_all() {
        assert_eq!(bare(&[], ES256), None);
        assert_eq!(bare(&[0x30, 0x82], ES256), None);
        assert_eq!(bare(&[0x30, 0x7f, 1], RS256), None);
    }
}
