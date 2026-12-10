fn main() {
    // The Convex deployment to sign in with.
    bake("CLIPPER_CONVEX_URL");
    // The clipper-service to upload to.
    bake("CLIPPER_SERVICE_URL");
    // The clipper-web that share links point at.
    bake("CLIPPER_WEB_URL");
    // The sapphire-web that updates are checked with (src/updater.rs).
    bake("SAPPHIRE_WEB_BASE_URL");
    tauri_build::build()
}

/// Bakes an env var into the build: from the environment if it's set, else from the project's
/// .env.local, which `nx setup environment` writes for development.
fn bake(name: &str) {
    const ENV_FILE: &str = "../.env.local";
    println!("cargo:rerun-if-env-changed={name}");
    println!("cargo:rerun-if-changed={ENV_FILE}");
    if std::env::var_os(name).is_some() {
        return;
    }
    let Ok(contents) = std::fs::read_to_string(ENV_FILE) else {
        return;
    };
    let prefix = format!("{name}=");
    if let Some(value) = contents
        .lines()
        .find_map(|line| line.trim().strip_prefix(&prefix))
    {
        let value = value.trim().trim_matches('"');
        println!("cargo:rustc-env={name}={value}");
    }
}
