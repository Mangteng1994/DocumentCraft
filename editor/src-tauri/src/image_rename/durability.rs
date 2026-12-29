use super::*;

#[test]
#[ignore = "仅由独立故障注入脚本启动"]
fn process_probe() {
    let Ok(root) = std::env::var("DC_PROBE_DIR") else {
        return;
    };
    let dir = PathBuf::from(root);
    let path = |name: &str| dir.join(name).to_str().unwrap().to_string();
    let count: usize = std::env::var("DC_COUNT").unwrap().parse().unwrap();
    if std::env::var("DC_STOP").as_deref() == Ok("recover") {
        Journal::open(&dir).unwrap().recover().unwrap();
        return;
    }
    if count == 0 {
        workspace::write_text(path("0.md"), "mine".into(), Some("base".into())).unwrap();
        return;
    }
    let changes = (0..count)
        .map(|i| ImageReferenceChange {
            path: path(&format!("{i}.md")),
            original: format!("{i} ![](assets/a.png)"),
            content: format!("{i} ![](assets/b.png)"),
        })
        .collect();
    commit_rename(
        &dir,
        path("0.md"),
        path("assets/a.png"),
        "b".into(),
        changes,
    )
    .unwrap();
}

/// 子进程退出会释放 Windows 文件句柄，不会运行 Rust 的析构逻辑。
fn child(dir: &Path, count: usize, stop: &str) -> std::process::Child {
    std::process::Command::new(std::env::current_exe().unwrap())
        .args(["durability::process_probe", "--ignored"])
        .env("DC_PROBE_DIR", dir)
        .env("DC_COUNT", count.to_string())
        .env("DC_STOP", stop)
        .stdout(std::process::Stdio::null())
        .spawn()
        .unwrap()
}

#[test]
fn only_one_writer_can_commit_the_same_version() {
    let folder = tempfile::tempdir().unwrap();
    let dir = folder.path();
    let file = dir.join("0.md");
    fs::write(&file, "base").unwrap();
    let mut first = child(dir, 0, "save");
    let mut second = child(dir, 0, "save");
    assert_ne!(
        first.wait().unwrap().success(),
        second.wait().unwrap().success()
    );
    assert_eq!(fs::read(&file).unwrap(), b"mine");
    assert!(workspace::save_copy(file.to_string_lossy().into_owned(), "other".into()).is_err());
    assert_eq!(fs::read(file).unwrap(), b"mine");
}

#[test]
fn restart_recovers_only_known_versions() {
    for count in [3, 100] {
        for stop in ["-2", "0", &(count / 2).to_string(), "conflict", "success"] {
            let folder = tempfile::tempdir().unwrap();
            let dir = folder.path();
            fs::create_dir(dir.join("assets")).unwrap();
            fs::write(dir.join("assets/a.png"), b"image").unwrap();
            for i in 0..count {
                fs::write(
                    dir.join(format!("{i}.md")),
                    format!("{i} ![](assets/a.png)"),
                )
                .unwrap();
            }
            let stage = if stop == "conflict" { "1" } else { stop };
            let result = child(dir, count, stage).wait().unwrap();
            let success = stop == "success";
            assert_eq!(result.code(), Some(if success { 0 } else { 77 }));
            if stop == "conflict" {
                fs::write(dir.join("0.md"), "external").unwrap();
                assert!(!child(dir, count, "recover").wait().unwrap().success());
                assert_eq!(fs::read(dir.join("0.md")).unwrap(), b"external");
                assert!(dir.join("rename.pending").exists());
                continue;
            }
            assert!(child(dir, count, "recover").wait().unwrap().success());
            let image = if success { "b" } else { "a" };
            assert_eq!(
                fs::read(dir.join(format!("assets/{image}.png"))).unwrap(),
                b"image"
            );
            assert!(!dir.join("rename.pending").exists());
            for i in 0..count {
                let text = fs::read_to_string(dir.join(format!("{i}.md"))).unwrap();
                assert_eq!(text, format!("{i} ![](assets/{image}.png)"));
            }
        }
    }
}

#[test]
fn failed_writes_preserve_both_original_and_unrelated_files() {
    for mode in ["modified", "deleted", "collision", "busy", "full"] {
        let folder = tempfile::tempdir().unwrap();
        let dir = folder.path();
        let file = dir.join("0.md");
        let unrelated = dir.join(".0.md.documentcraft-save");
        fs::write(&unrelated, "other").unwrap();
        let initial = if mode == "modified" {
            "external"
        } else {
            "base"
        };
        if mode != "deleted" {
            fs::write(&file, initial).unwrap();
        }
        #[cfg(windows)]
        let lock = if mode == "busy" {
            use std::os::windows::fs::OpenOptionsExt;
            Some(
                OpenOptions::new()
                    .read(true)
                    .share_mode(0)
                    .open(&file)
                    .unwrap(),
            )
        } else {
            None
        };
        #[cfg(not(windows))]
        if mode == "busy" {
            continue;
        }
        let result = child(dir, 0, mode).wait().unwrap();
        #[cfg(windows)]
        drop(lock);
        assert_eq!(result.success(), mode == "collision");
        assert_eq!(fs::read(&unrelated).unwrap(), b"other");
        if mode == "deleted" {
            assert!(!file.exists());
        } else {
            let expected = if result.success() { "mine" } else { initial };
            assert_eq!(fs::read_to_string(&file).unwrap(), expected);
        }
    }
}
