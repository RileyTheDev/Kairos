fn main() {
    // Rebuild when the policy data changes (it is read with include_str!).
    println!("cargo:rerun-if-changed=../../../packages/lockin/lockin.json");
    #[cfg(feature = "gui")]
    tauri_build::build();
}
