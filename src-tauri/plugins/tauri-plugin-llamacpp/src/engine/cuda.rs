//! Which of the CUDA backends in the installer this computer can use.
//!
//! No single CUDA covers every NVIDIA card and driver: 13 dropped the cards
//! before Turing, and each major needs a driver that is at least as new. So the
//! Windows installer has ggml's CUDA backend three times, as `ggml-cuda11.dll`,
//! `ggml-cuda12.dll` and `ggml-cuda13.dll` with the runtime of each, and the
//! worker loads one. ggml itself looks for `ggml-cuda.dll` and
//! `ggml-cuda-*.dll`, so it leaves these alone.
//!
//! `scripts/windows/cuda.json` is what the build makes them from.

use tauri_plugin_hardware::vendor::nvidia::CudaVersion;

/// One build of the backend. Cards are named like nvcc names them: 86 is
/// compute capability 8.6.
struct Build {
    toolkit: CudaVersion,
    /// The oldest card it has any code for.
    oldest_card: u32,
    /// The cards it has machine code for. The driver compiles the code for all
    /// others, which it only can when it is at least as new as the toolkit.
    native: &'static [u32],
}

/// Newest first. 52 runs the code for 50; the other cards need their own.
const BUILDS: [Build; 3] = [
    Build {
        toolkit: CudaVersion { major: 13, minor: 2 },
        oldest_card: 75,
        native: &[75, 86, 89, 120, 121],
    },
    Build {
        toolkit: CudaVersion { major: 12, minor: 9 },
        oldest_card: 50,
        native: &[75, 86, 89, 120, 121],
    },
    Build {
        toolkit: CudaVersion { major: 11, minor: 8 },
        oldest_card: 50,
        native: &[50, 52, 61, 70, 75, 86, 89],
    },
];

impl Build {
    fn runs_on(&self, driver: CudaVersion, card: u32) -> bool {
        driver.major >= self.toolkit.major
            && card >= self.oldest_card
            && (self.native.contains(&card) || driver >= self.toolkit)
    }
}

/// The build that runs on the most cards, and the newest of those. None when no
/// build runs on any of them. `only` leaves just the build of that CUDA major.
fn choose(driver: CudaVersion, cards: &[u32], only: Option<u32>) -> Option<CudaVersion> {
    let mut best = (0, None);
    for build in &BUILDS {
        if only.is_some_and(|major| major != build.toolkit.major) {
            continue;
        }
        let count = cards.iter().filter(|c| build.runs_on(driver, **c)).count();
        if count > best.0 {
            best = (count, Some(build.toolkit));
        }
    }
    best.1
}

#[cfg(all(windows, feature = "engine"))]
pub use windows::{load, loaded_toolkit};

#[cfg(all(windows, feature = "engine"))]
mod windows {
    use std::ffi::c_void;
    use std::path::Path;
    use std::sync::OnceLock;

    use tauri_plugin_hardware::vendor::nvidia::CudaVersion;
    use windows_sys::Win32::Foundation::{FreeLibrary, HMODULE};
    use windows_sys::Win32::System::LibraryLoader::{
        GetProcAddress, LoadLibraryExW, LOAD_LIBRARY_SEARCH_SYSTEM32,
    };

    /// Set to `11`, `12` or `13`, it allows only that build. The app sets it
    /// from the "CUDA version" setting.
    const ONLY_ENV: &str = "JAN_CUDA";

    static LOADED: OnceLock<CudaVersion> = OnceLock::new();

    /// The CUDA version of the backend [`load`] loaded.
    pub fn loaded_toolkit() -> Option<CudaVersion> {
        LOADED.get().copied()
    }

    /// Loads the CUDA backend for this computer's NVIDIA cards from `dir`.
    ///
    /// Call it before the other backends are loaded: llama.cpp uses a card
    /// through the first backend that offers it, and Vulkan offers them too.
    pub fn load(dir: &Path) {
        let Some((driver, cards)) = nvidia_cards() else {
            return;
        };
        let only = std::env::var(ONLY_ENV).ok().and_then(|v| v.trim().parse().ok());
        let Some(toolkit) = super::choose(driver, &cards, only) else {
            eprintln!(
                "jan-llama-worker: no CUDA backend for a driver with CUDA {driver} and cards {cards:?}{}",
                only.map_or(String::new(), |v| format!(", with only CUDA {v} allowed"))
            );
            return;
        };
        let file = dir.join(format!("ggml-cuda{}.dll", toolkit.major));
        if file.is_file() && crate::engine::Engine::load_backend(&file) {
            eprintln!("jan-llama-worker: CUDA {toolkit} for a driver with CUDA {driver}");
            let _ = LOADED.set(toolkit);
        } else {
            eprintln!("jan-llama-worker: could not load {}", file.display());
        }
    }

    /// Asks the NVIDIA driver which CUDA it supports and which cards there are.
    /// None without a driver or a card.
    fn nvidia_cards() -> Option<(CudaVersion, Vec<u32>)> {
        const MAJOR: i32 = 75; // CU_DEVICE_ATTRIBUTE_COMPUTE_CAPABILITY_MAJOR
        const MINOR: i32 = 76;
        type Out = unsafe extern "system" fn(*mut i32) -> i32;
        type Init = unsafe extern "system" fn(u32) -> i32;
        type Get = unsafe extern "system" fn(*mut i32, i32) -> i32;
        type Attribute = unsafe extern "system" fn(*mut i32, i32, i32) -> i32;

        let name: Vec<u16> = "nvcuda.dll\0".encode_utf16().collect();
        // SAFETY: a NUL-terminated name. The driver puts the file in System32.
        let driver = unsafe {
            LoadLibraryExW(name.as_ptr(), std::ptr::null_mut(), LOAD_LIBRARY_SEARCH_SYSTEM32)
        };
        if driver.is_null() {
            return None;
        }
        let symbol = |name: &'static [u8]| -> Option<*const c_void> {
            // SAFETY: a loaded module and a NUL-terminated name.
            unsafe { GetProcAddress(driver as HMODULE, name.as_ptr()) }.map(|f| f as *const c_void)
        };
        let read = || {
            // SAFETY: these are the signatures in NVIDIA's cuda.h, unchanged
            // since CUDA 2. Every pointer is to a local that outlives the call.
            unsafe {
                let version: Out = std::mem::transmute(symbol(b"cuDriverGetVersion\0")?);
                let init: Init = std::mem::transmute(symbol(b"cuInit\0")?);
                let count: Out = std::mem::transmute(symbol(b"cuDeviceGetCount\0")?);
                let get: Get = std::mem::transmute(symbol(b"cuDeviceGet\0")?);
                let attribute: Attribute = std::mem::transmute(symbol(b"cuDeviceGetAttribute\0")?);

                let (mut supported, mut devices) = (0, 0);
                if version(&mut supported) != 0 || init(0) != 0 || count(&mut devices) != 0 {
                    return None;
                }
                let mut cards = Vec::new();
                for index in 0..devices {
                    let (mut device, mut major, mut minor) = (0, 0, 0);
                    if get(&mut device, index) == 0
                        && attribute(&mut major, MAJOR, device) == 0
                        && attribute(&mut minor, MINOR, device) == 0
                    {
                        cards.push((major * 10 + minor) as u32);
                    }
                }
                Some((CudaVersion::from_driver_int(supported)?, cards))
            }
        };
        let found = read().filter(|(_, cards)| !cards.is_empty());
        if found.is_none() {
            // SAFETY: loaded above, and nothing of it is in use.
            unsafe { FreeLibrary(driver) };
        }
        found
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pick(driver: &str, cards: &[u32]) -> Option<u32> {
        choose(CudaVersion::parse(driver).unwrap(), cards, None).map(|v| v.major)
    }

    fn pick_only(only: u32, driver: &str, cards: &[u32]) -> Option<u32> {
        choose(CudaVersion::parse(driver).unwrap(), cards, Some(only)).map(|v| v.major)
    }

    const MAXWELL: u32 = 52;
    const PASCAL: u32 = 61;
    const TURING: u32 = 75;
    const ADA: u32 = 89;
    const BLACKWELL: u32 = 120;

    #[test]
    fn the_driver_decides_for_a_current_card() {
        assert_eq!(pick("13.4", &[ADA]), Some(13));
        assert_eq!(pick("13.0", &[ADA]), Some(13));
        assert_eq!(pick("12.9", &[ADA]), Some(12));
        assert_eq!(pick("12.0", &[TURING]), Some(12));
        assert_eq!(pick("11.8", &[TURING]), Some(11));
        assert_eq!(pick("11.0", &[TURING]), Some(11));
        assert_eq!(pick("10.2", &[TURING]), None);
        assert_eq!(pick("12.8", &[BLACKWELL]), Some(12));
    }

    #[test]
    fn a_card_before_turing_never_gets_cuda_13() {
        for card in [MAXWELL, PASCAL] {
            assert_eq!(pick("13.2", &[card]), Some(12));
            assert_eq!(pick("12.9", &[card]), Some(12));
            // 12.9 has no machine code for it, and this driver cannot compile it.
            assert_eq!(pick("12.4", &[card]), Some(11));
            assert_eq!(pick("11.4", &[card]), Some(11));
        }
    }

    #[test]
    fn a_card_without_any_code_is_left_to_vulkan() {
        const KEPLER: u32 = 35;
        assert_eq!(pick("11.4", &[KEPLER]), None);
        assert_eq!(pick("13.2", &[]), None);
    }

    #[test]
    fn two_cards_get_the_build_that_runs_on_both() {
        assert_eq!(pick("13.2", &[ADA, PASCAL]), Some(12));
        assert_eq!(pick("12.4", &[ADA, PASCAL]), Some(11));
        assert_eq!(pick("13.2", &[ADA, TURING]), Some(13));
    }

    #[test]
    fn a_chosen_version_is_used_or_none_is() {
        for only in [11, 12, 13] {
            assert_eq!(pick_only(only, "13.2", &[ADA]), Some(only));
        }
        assert_eq!(pick_only(13, "12.9", &[ADA]), None);
        assert_eq!(pick_only(13, "13.2", &[PASCAL]), None);
        assert_eq!(pick_only(10, "13.2", &[ADA]), None);
    }

    /// The table above describes files that a script builds from its own list.
    #[test]
    fn the_table_matches_what_the_installer_is_built_with() {
        let json = include_str!("../../../../../scripts/windows/cuda.json");
        let built: serde_json::Map<String, serde_json::Value> = serde_json::from_str(json).unwrap();
        assert_eq!(built.len(), BUILDS.len());
        for build in &BUILDS {
            let entry = &built[&build.toolkit.major.to_string()];
            let release = entry["release"].as_str().unwrap();
            assert!(release.starts_with(&format!("{}.", build.toolkit)), "{release}");

            // "50" is both machine code and code for the driver to compile.
            let archs: Vec<&str> = entry["archs"].as_str().unwrap().split(';').collect();
            let number = |a: &str| -> u32 {
                a.trim_end_matches(|c: char| !c.is_ascii_digit()).parse().unwrap()
            };
            let mut native: Vec<u32> = archs
                .iter()
                .filter(|a| !a.ends_with("-virtual"))
                .map(|a| number(a.trim_end_matches("-real")))
                .collect();
            if native.contains(&50) {
                native.insert(1, 52);
            }
            assert_eq!(native, build.native, "{release}");
            let oldest = archs
                .iter()
                .map(|a| number(a.split('-').next().unwrap()))
                .min();
            assert_eq!(oldest, Some(build.oldest_card), "{release}");
        }
    }
}
