fn main() {
    // Windows 发布包使用静态 WebView2 加载器，其他工具链可能生成依赖额外 DLL 的程序。
    let windows = std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows");
    let release = std::env::var("PROFILE").as_deref() == Ok("release");
    let msvc = std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc");
    if windows && release && !msvc {
        panic!("Windows Release 请使用 MSVC 工具链，通过 npm run bundle 构建安装包。");
    }
    tauri_build::build()
}
