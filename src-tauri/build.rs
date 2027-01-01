fn main() {
    for key in [
        "BLACKCRAB_EMBEDDED_DESKTOP_MANIFEST_SHA256",
        "BLACKCRAB_EMBEDDED_HOST_MANIFEST_SHA256",
        "BLACKCRAB_EMBEDDED_DESKTOP_ARCHIVE_SHA256",
        "BLACKCRAB_EMBEDDED_HOST_ARCHIVE_SHA256",
        "BLACKCRAB_EMBEDDED_HOST_SERVICE_PROFILE",
        "BLACKCRAB_SERVICE_ISSUER_PATH",
    ] {
        println!("cargo:rerun-if-env-changed={key}");
    }
    println!("cargo:rustc-check-cfg=cfg(blackcrab_bundled_service_issuer)");
    if let Some(path) = std::env::var_os("BLACKCRAB_SERVICE_ISSUER_PATH") {
        let path = std::path::PathBuf::from(path);
        assert!(path.is_absolute() && path.is_file(), "Service issuer input must be an absolute file");
        println!("cargo:rerun-if-changed={}", path.display());
        println!("cargo:rustc-cfg=blackcrab_bundled_service_issuer");
    }
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        build_live();
    }
    tauri_build::build()
}

fn build_live() {
    use std::{env, path::PathBuf, process::Command};
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let arch = match env::var("CARGO_CFG_TARGET_ARCH").unwrap().as_str() {
        "aarch64" => "arm64",
        "x86_64" => "x86_64",
        other => panic!("Unsupported Mac architecture {other}"),
    };
    let wire = "../packages/live/ios/LiveWire.swift";
    println!("cargo:rerun-if-changed=live");
    println!("cargo:rerun-if-changed={wire}");
    let mut sources: Vec<_> = std::fs::read_dir("live")
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| path.extension().is_some_and(|ext| ext == "swift"))
        .collect();
    sources.sort();
    let target = format!("{arch}-apple-macos13.0");
    let status = Command::new("xcrun")
        .args(["--sdk", "macosx", "swiftc", "-parse-as-library", "-emit-library", "-static",
               "-module-name", "BlackcrabLive", "-target", &target, "-O"])
        .args(sources)
        .arg(wire)
        .arg("-o")
        .arg(out.join("libBlackcrabLive.a"))
        .status()
        .expect("Xcode Swift compiler required");
    assert!(status.success(), "Blackcrab Live compilation failed");
    let info = Command::new("xcrun")
        .args(["swiftc", "-target", &target, "-print-target-info"])
        .output()
        .unwrap();
    let info: serde_json::Value = serde_json::from_slice(&info.stdout).unwrap();
    for path in info["paths"]["runtimeLibraryPaths"].as_array().unwrap() {
        println!("cargo:rustc-link-search=native={}", path.as_str().unwrap());
    }
    // rustc drives the final link, so swiftc's runtime search path is not
    // inherited. dyld needs it for @rpath/libswift_Concurrency.dylib on
    // launches outside Xcode or Cargo. Never embed an SDK or build path.
    println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
    println!("cargo:rustc-link-search=native={}", out.display());
    println!("cargo:rustc-link-lib=static=BlackcrabLive");
}
