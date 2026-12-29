//! 日志仅使用应用私有目录，避免从外来工作区加载恢复指令。
use super::*;

pub(crate) struct Journal {
    path: PathBuf,
    _guard: File,
}

#[derive(Deserialize)]
struct Pending {
    source: PathBuf,
    target: PathBuf,
    entries: Vec<ImageReferenceChange>,
}

impl Journal {
    /// 跨进程串行化恢复与改名。进程退出后操作系统自动释放文件锁。
    pub(crate) fn open(folder: &Path) -> Result<Self, String> {
        fs::create_dir_all(folder).map_err(|e| e.to_string())?;
        let guard = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(folder.join("rename.lock"))
            .map_err(|e| e.to_string())?;
        guard
            .try_lock()
            .map_err(|_| "另一个窗口正在更新图片，请稍后重试。")?;
        Ok(Self {
            path: folder.join("rename.pending"),
            _guard: guard,
        })
    }

    /// 完整刷盘并排他发布日志后，才允许修改原件。
    pub(super) fn prepare(
        &self,
        source: &Path,
        target: &Path,
        entries: Vec<&ImageReferenceChange>,
    ) -> Result<(), String> {
        let mut file = tempfile::NamedTempFile::new_in(self.path.parent().unwrap())
            .map_err(|e| e.to_string())?;
        serde_json::to_writer(&mut file, &(source, target, entries)).map_err(|e| e.to_string())?;
        file.as_file().sync_all().map_err(|e| e.to_string())?;
        file.persist_noclobber(&self.path)
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub(super) fn finish(&self) -> Result<(), String> {
        fs::remove_file(&self.path).map_err(|e| format!("无法提交图片改名，保留恢复日志：{e}"))
    }

    /// 所有原件均可识别才恢复。遇到第三方修改时保留日志，禁止自行覆盖。
    pub(crate) fn recover(&self) -> Result<(), String> {
        if !self.path.try_exists().map_err(|e| e.to_string())? {
            return Ok(());
        }
        let file = File::open(&self.path).map_err(|e| e.to_string())?;
        let pending: Pending =
            serde_json::from_reader(std::io::BufReader::new(file)).map_err(|e| e.to_string())?;
        let Pending {
            source,
            target,
            entries,
        } = pending;
        let moved = target.try_exists().map_err(|e| e.to_string())?;
        if source.parent() != target.parent()
            || moved == source.try_exists().map_err(|e| e.to_string())?
        {
            return Err("图片位置冲突，保留恢复日志，请人工核对。".into());
        }
        let mut locked = Vec::new();
        for change in entries {
            let path = Path::new(&change.path);
            let meta = fs::symlink_metadata(path).map_err(|e| e.to_string())?;
            if !is_markdown(path) || !meta.is_file() || !workspace::is_ordinary(&meta) {
                return Err("恢复目标不再是普通 Markdown 文件。".into());
            }
            let mut options = OpenOptions::new();
            options.read(true).write(true);
            #[cfg(windows)]
            {
                use std::os::windows::fs::OpenOptionsExt;
                options.share_mode(0);
            }
            let mut file = options.open(path).map_err(|e| e.to_string())?;
            let mut bytes = Vec::new();
            file.read_to_end(&mut bytes).map_err(|e| e.to_string())?;
            if bytes != change.original.as_bytes() && bytes != change.content.as_bytes() {
                return Err(format!(
                    "{} 内容异常，原稿保存在 {}，请人工核对。",
                    change.path,
                    self.path.display()
                ));
            }
            if bytes != change.original.as_bytes() {
                locked.push(LockedDocument { file, change });
            }
        }
        for item in locked {
            drop(item.file);
            let change = item.change;
            workspace::write_text(change.path, change.original, Some(change.content))?;
        }
        if moved {
            fileops::rename_entry_blocking(
                target.to_str().ok_or("图片路径无效")?,
                source
                    .file_name()
                    .and_then(|n| n.to_str())
                    .ok_or("图片名称无效")?,
            )?;
        }
        self.finish()
    }
}
