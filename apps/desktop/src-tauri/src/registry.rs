//! The Windows registry under HKEY_LOCAL_MACHINE, behind a trait so the apply
//! and undo logic runs against an in-memory registry in tests on any system.

use crate::plan::RegData;
use crate::Result;
use std::collections::BTreeMap;

pub trait Registry {
    fn get(&self, key: &str, name: &str) -> Result<Option<RegData>>;
    /// Sets a value, creating the key and its parents.
    fn set(&mut self, key: &str, name: &str, data: &RegData) -> Result<()>;
    fn delete(&mut self, key: &str, name: &str) -> Result<()>;
    fn values(&self, key: &str) -> Result<Vec<(String, RegData)>>;
    fn key_exists(&self, key: &str) -> Result<bool>;
    /// Deletes a key only if it has no values and no subkeys.
    fn delete_key_if_empty(&mut self, key: &str) -> Result<()>;
}

/// Keys compare case-insensitively, as in Windows.
fn norm(key: &str) -> String {
    key.trim_matches('\\').to_ascii_lowercase()
}

/// An in-memory registry for tests.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct MemRegistry {
    /// key (lowercase) → (name → data). A key with no values still exists.
    pub keys: BTreeMap<String, BTreeMap<String, RegData>>,
}

impl MemRegistry {
    fn create(&mut self, key: &str) {
        let k = norm(key);
        let mut path = String::new();
        for part in k.split('\\') {
            if !path.is_empty() {
                path.push('\\');
            }
            path.push_str(part);
            self.keys.entry(path.clone()).or_default();
        }
    }
}

impl Registry for MemRegistry {
    fn get(&self, key: &str, name: &str) -> Result<Option<RegData>> {
        Ok(self.keys.get(&norm(key)).and_then(|v| v.get(&name.to_ascii_lowercase())).cloned())
    }
    fn set(&mut self, key: &str, name: &str, data: &RegData) -> Result<()> {
        self.create(key);
        self.keys.get_mut(&norm(key)).unwrap().insert(name.to_ascii_lowercase(), data.clone());
        Ok(())
    }
    fn delete(&mut self, key: &str, name: &str) -> Result<()> {
        if let Some(v) = self.keys.get_mut(&norm(key)) {
            v.remove(&name.to_ascii_lowercase());
        }
        Ok(())
    }
    fn values(&self, key: &str) -> Result<Vec<(String, RegData)>> {
        Ok(self.keys.get(&norm(key)).map(|v| v.iter().map(|(k, d)| (k.clone(), d.clone())).collect()).unwrap_or_default())
    }
    fn key_exists(&self, key: &str) -> Result<bool> {
        Ok(self.keys.contains_key(&norm(key)))
    }
    fn delete_key_if_empty(&mut self, key: &str) -> Result<()> {
        let k = norm(key);
        let prefix = format!("{k}\\");
        let has_sub = self.keys.keys().any(|other| other.starts_with(&prefix));
        if !has_sub && self.keys.get(&k).is_some_and(|v| v.is_empty()) {
            self.keys.remove(&k);
        }
        Ok(())
    }
}

#[cfg(windows)]
pub use win::WinRegistry;

#[cfg(windows)]
mod win {
    use super::*;
    use winreg::enums::*;
    use winreg::{RegKey, RegValue};

    /// HKEY_LOCAL_MACHINE, always the 64-bit view (where browsers read policy).
    pub struct WinRegistry {
        hklm: RegKey,
    }

    impl Default for WinRegistry {
        fn default() -> Self {
            Self::new()
        }
    }

    impl WinRegistry {
        pub fn new() -> Self {
            WinRegistry { hklm: RegKey::predef(HKEY_LOCAL_MACHINE) }
        }
        fn open(&self, key: &str, write: bool) -> std::io::Result<RegKey> {
            let access = if write { KEY_READ | KEY_WRITE } else { KEY_READ };
            self.hklm.open_subkey_with_flags(key, access | KEY_WOW64_64KEY)
        }
    }

    fn not_found(e: &std::io::Error) -> bool {
        e.kind() == std::io::ErrorKind::NotFound
    }

    fn to_data(v: RegValue) -> RegData {
        match v.vtype {
            REG_DWORD if v.bytes.len() >= 4 => {
                RegData::Dword(u32::from_le_bytes([v.bytes[0], v.bytes[1], v.bytes[2], v.bytes[3]]))
            }
            // REG_EXPAND_SZ stays as it is below, so undo puts back the same kind.
            REG_SZ => {
                let wide: Vec<u16> = v.bytes.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
                RegData::Sz(String::from_utf16_lossy(&wide).trim_end_matches('\0').to_string())
            }
            other => RegData::Other { vtype: other as u32, bytes: v.bytes },
        }
    }

    fn reg_type(n: u32) -> winreg::enums::RegType {
        match n {
            0 => REG_NONE,
            1 => REG_SZ,
            2 => REG_EXPAND_SZ,
            4 => REG_DWORD,
            5 => REG_DWORD_BIG_ENDIAN,
            6 => REG_LINK,
            7 => REG_MULTI_SZ,
            11 => REG_QWORD,
            _ => REG_BINARY,
        }
    }

    impl Registry for WinRegistry {
        fn get(&self, key: &str, name: &str) -> Result<Option<RegData>> {
            let k = match self.open(key, false) {
                Ok(k) => k,
                Err(e) if not_found(&e) => return Ok(None),
                Err(e) => return Err(format!("Couldn't read {key}: {e}")),
            };
            match k.get_raw_value(name) {
                Ok(v) => Ok(Some(to_data(v))),
                Err(e) if not_found(&e) => Ok(None),
                Err(e) => Err(format!("Couldn't read {key}\\{name}: {e}")),
            }
        }
        fn set(&mut self, key: &str, name: &str, data: &RegData) -> Result<()> {
            let (k, _) = self
                .hklm
                .create_subkey_with_flags(key, KEY_READ | KEY_WRITE | KEY_WOW64_64KEY)
                .map_err(|e| format!("Couldn't create {key}: {e}"))?;
            let r = match data {
                RegData::Dword(n) => k.set_value(name, n),
                RegData::Sz(s) => k.set_value(name, s),
                RegData::Other { vtype, bytes } => k.set_raw_value(
                    name,
                    &RegValue { vtype: reg_type(*vtype), bytes: bytes.clone() },
                ),
            };
            r.map_err(|e| format!("Couldn't write {key}\\{name}: {e}"))
        }
        fn delete(&mut self, key: &str, name: &str) -> Result<()> {
            match self.open(key, true).and_then(|k| k.delete_value(name)) {
                Ok(()) => Ok(()),
                Err(e) if not_found(&e) => Ok(()),
                Err(e) => Err(format!("Couldn't delete {key}\\{name}: {e}")),
            }
        }
        fn values(&self, key: &str) -> Result<Vec<(String, RegData)>> {
            let k = match self.open(key, false) {
                Ok(k) => k,
                Err(e) if not_found(&e) => return Ok(vec![]),
                Err(e) => return Err(format!("Couldn't read {key}: {e}")),
            };
            k.enum_values()
                .map(|r| r.map(|(n, v)| (n, to_data(v))).map_err(|e| format!("Couldn't read {key}: {e}")))
                .collect()
        }
        fn key_exists(&self, key: &str) -> Result<bool> {
            match self.open(key, false) {
                Ok(_) => Ok(true),
                Err(e) if not_found(&e) => Ok(false),
                Err(e) => Err(format!("Couldn't read {key}: {e}")),
            }
        }
        fn delete_key_if_empty(&mut self, key: &str) -> Result<()> {
            let k = match self.open(key, false) {
                Ok(k) => k,
                Err(e) if not_found(&e) => return Ok(()),
                Err(e) => return Err(format!("Couldn't read {key}: {e}")),
            };
            let info = k.query_info().map_err(|e| format!("Couldn't read {key}: {e}"))?;
            if info.sub_keys == 0 && info.values == 0 {
                drop(k);
                self.hklm
                    .delete_subkey_with_flags(key, KEY_WOW64_64KEY)
                    .or_else(|e| if not_found(&e) { Ok(()) } else { Err(e) })
                    .map_err(|e| format!("Couldn't delete {key}: {e}"))?;
            }
            Ok(())
        }
    }
}
