use base64::{engine::general_purpose::STANDARD, Engine};
use minisign_verify::{PublicKey, Signature};
use std::{fs, path::PathBuf};

/// 使用发布配置中的公钥复验指定安装包，绝不读取签名私钥。
#[test]
#[ignore = "需要显式提供 DC_INSTALLER 安装包路径"]
fn verify_release() {
    let installer = PathBuf::from(std::env::var_os("DC_INSTALLER").unwrap());
    let config: serde_json::Value =
        serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    let decode = |s: &str| String::from_utf8(STANDARD.decode(s.trim()).unwrap()).unwrap();
    let key = PublicKey::decode(&decode(
        config["plugins"]["updater"]["pubkey"].as_str().unwrap(),
    ))
    .unwrap();
    let sig = fs::read_to_string(installer.with_extension("exe.sig")).expect("缺少更新签名");
    let signature = Signature::decode(&decode(&sig)).unwrap();
    let mut bytes = fs::read(installer).unwrap();
    key.verify(&bytes, &signature, true).unwrap();
    bytes[0] ^= 1;
    assert!(key.verify(&bytes, &signature, true).is_err());
}
