fn main() {
    // The Convex deployment to sign in with.
    bake("CLIPPER_CONVEX_URL");
    // The clipper-service to upload to.
    bake("CLIPPER_SERVICE_URL");
    // The clipper-web that share links point at.
    bake("CLIPPER_WEB_URL");
    // The apps-directory-web that updates are checked with (src/updater.rs).
    bake("APPS_DIRECTORY_WEB_BASE_URL");
    bundle_games_list();
    tauri_build::build()
}

/// Builds in the games list (src/game_list.rs) that `nx fetch clipper-games` downloaded, which
/// `tauri build` and `tauri dev` fetch first (tauri.conf.json). Without it, Clipper is built with
/// an empty list and gets one from clipper-service once it runs.
fn bundle_games_list() {
    const LIST: &str = "../../games/games.json";
    println!("cargo:rerun-if-changed={LIST}");
    let out = std::path::Path::new(&std::env::var("OUT_DIR").unwrap()).join("games.json");
    let bytes = std::fs::read(LIST).unwrap_or_else(|_| {
        println!("cargo:warning=no games list at {LIST}: building with an empty one");
        Vec::new()
    });
    std::fs::write(out, bytes).unwrap();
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
