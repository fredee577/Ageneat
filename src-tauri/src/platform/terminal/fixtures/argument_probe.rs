fn main() {
    let mut args = std::env::args().skip(1);
    let report = args.next().expect("report path");
    let values = std::iter::once(std::env::current_dir().unwrap().to_string_lossy().into_owned())
        .chain(std::iter::once(std::env::var("AGENEAT_PROBE_ENV").unwrap_or_default()))
        .chain(args);
    let body = values.map(|value| value.as_bytes().iter().map(|byte| format!("{byte:02x}")).collect::<String>())
        .collect::<Vec<_>>().join("\n");
    std::fs::write(report, body).unwrap();
}
