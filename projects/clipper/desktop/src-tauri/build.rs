fn main() {
    bake_convex_url();
    tauri_build::build()
}

/// Bakes `CLIPPER_CONVEX_URL` into the build (the deployment to sign in with): from the
/// environment if it's set, else from the project's .env.local, which `nx setup environment`
/// writes for development.
fn bake_convex_url() {
    const NAME: &str = "CLIPPER_CONVEX_URL";
    const ENV_FILE: &str = "../.env.local";
    println!("cargo:rerun-if-env-changed={NAME}");
    println!("cargo:rerun-if-changed={ENV_FILE}");
    if std::env::var_os(NAME).is_some() {
        return;
    }
    let Ok(contents) = std::fs::read_to_string(ENV_FILE) else {
        return;
    };
    let prefix = format!("{NAME}=");
    if let Some(value) = contents
        .lines()
        .find_map(|line| line.trim().strip_prefix(&prefix))
    {
        let value = value.trim().trim_matches('"');
        println!("cargo:rustc-env={NAME}={value}");
    }
}
