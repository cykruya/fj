//! Whether this computer can use the CUDA backend in the Windows installer.
//!
//! A driver runs a backend of its own CUDA major, but only the cards that have
//! machine code in it: for the others the driver has to compile the code, which
//! it only can when it is at least as new as the toolkit. ggml would load the
//! backend anyway and fail at the first model. So the file is `ggml-cuda12.dll`,
//! a name ggml does not look for, and the worker loads it only where it runs.
//! Everywhere else Vulkan is left to use the card.
//!
//! `scripts/windows/cuda.json` is what the build makes it from.

use tauri_plugin_hardware::vendor::nvidia::CudaVersion;

const TOOLKIT: CudaVersion = CudaVersion {
    major: 12,
    minor: 9,
};
/// The oldest card it has any code for. Cards are named like nvcc names them: 86
/// is compute capability 8.6.
const OLDEST_CARD: u32 = 50;
/// The cards it has machine code for. 52 runs the code for 50; the other cards
/// need their own.
const NATIVE: [u32; 9] = [50, 52, 61, 70, 75, 86, 89, 120, 121];

fn runs_on(driver: CudaVersion, card: u32) -> bool {
    driver.major >= TOOLKIT.major
        && card >= OLDEST_CARD
        && (NATIVE.contains(&card) || driver >= TOOLKIT)
}

#[cfg(all(windows, feature = "engine"))]
pub use windows::{load, loaded};

#[cfg(all(windows, feature = "engine"))]
mod windows {
    use std::ffi::c_void;
    use std::path::Path;
    use std::sync::atomic::{AtomicBool, Ordering};

    use tauri_plugin_hardware::vendor::nvidia::CudaVersion;
    use windows_sys::Win32::Foundation::{FreeLibrary, HMODULE};
    use windows_sys::Win32::System::LibraryLoader::{
        GetProcAddress, LoadLibraryExW, LOAD_LIBRARY_SEARCH_SYSTEM32,
    };

    static LOADED: AtomicBool = AtomicBool::new(false);

    /// The CUDA version of the backend, if [`load`] loaded it.
    pub fn loaded() -> Option<CudaVersion> {
        LOADED.load(Ordering::Relaxed).then_some(super::TOOLKIT)
    }

    /// Loads the CUDA backend from `dir` if it runs on an NVIDIA card of this
    /// computer.
    ///
    /// Call it before the other backends are loaded: llama.cpp uses a card
    /// through the first backend that offers it, and Vulkan offers them too.
    pub fn load(dir: &Path) {
        let Some((driver, cards)) = nvidia_cards() else {
            return;
        };
        if !cards.iter().any(|card| super::runs_on(driver, *card)) {
            eprintln!(
                "jan-llama-worker: CUDA {} does not run with a driver for CUDA {driver} and cards {cards:?}",
                super::TOOLKIT
            );
            return;
        }
        let file = dir.join(format!("ggml-cuda{}.dll", super::TOOLKIT.major));
        if file.is_file() && crate::engine::Engine::load_backend(&file) {
            LOADED.store(true, Ordering::Relaxed);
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
            LoadLibraryExW(
                name.as_ptr(),
                std::ptr::null_mut(),
                LOAD_LIBRARY_SEARCH_SYSTEM32,
            )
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

    fn runs(driver: &str, card: u32) -> bool {
        runs_on(CudaVersion::parse(driver).unwrap(), card)
    }

    #[test]
    fn every_card_since_maxwell_runs_with_any_driver_of_cuda_12() {
        const GTX_750: u32 = 50;
        const GTX_900: u32 = 52;
        const GTX_10: u32 = 61;
        const RTX_20: u32 = 75;
        const RTX_30: u32 = 86;
        const RTX_40: u32 = 89;
        const RTX_50: u32 = 120;
        for card in [GTX_750, GTX_900, GTX_10, RTX_20, RTX_30, RTX_40, RTX_50] {
            assert!(runs("12.0", card), "{card}");
            assert!(runs("13.4", card), "{card}");
            assert!(!runs("11.8", card), "{card}");
        }
    }

    #[test]
    fn a_card_without_machine_code_needs_a_driver_that_compiles_it() {
        const A100: u32 = 80;
        assert!(!runs("12.8", A100));
        assert!(runs("12.9", A100));
        assert!(runs("13.0", A100));
    }

    #[test]
    fn a_card_without_any_code_is_left_to_vulkan() {
        const KEPLER: u32 = 35;
        assert!(!runs("12.9", KEPLER));
    }

    /// The constants above describe a file that a script builds from its own list.
    #[test]
    fn the_constants_match_what_the_installer_is_built_with() {
        let json = include_str!("../../../../../scripts/windows/cuda.json");
        let built: serde_json::Value = serde_json::from_str(json).unwrap();
        let release = built["release"].as_str().unwrap();
        assert!(release.starts_with(&format!("{TOOLKIT}.")), "{release}");

        // "50" is both machine code and code for the driver to compile.
        let archs: Vec<&str> = built["archs"].as_str().unwrap().split(';').collect();
        let number = |arch: &str| -> u32 {
            let digits = arch.split('-').next().unwrap();
            digits.trim_end_matches('a').parse().unwrap()
        };
        let mut native: Vec<u32> = archs
            .iter()
            .filter(|a| !a.ends_with("-virtual"))
            .map(|a| number(a))
            .collect();
        native.insert(1, 52);
        assert_eq!(native, NATIVE);
        assert_eq!(archs.iter().map(|a| number(a)).min(), Some(OLDEST_CARD));
    }
}
