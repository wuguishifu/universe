// import_types! reads the schema at compile time, but cargo doesn't know to watch it.
fn main() {
    println!("cargo:rerun-if-changed=../../../contracts/schemas/desktop.schema.json");
}
