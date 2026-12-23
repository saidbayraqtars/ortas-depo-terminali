fn main() {
    // Simge, sürüm bilgisi ve manifest (asInvoker, PerMonitorV2, Common Controls v6).
    embed_resource::compile("kurulum.rc", embed_resource::NONE)
        .manifest_optional()
        .unwrap();
    println!("cargo:rerun-if-changed=kurulum.rc");
    println!("cargo:rerun-if-changed=kurulum.manifest");
    println!("cargo:rerun-if-changed=ui");
}
