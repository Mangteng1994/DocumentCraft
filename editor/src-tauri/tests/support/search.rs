use super::*;

#[test]
#[ignore = "手动运行。构造 5 万文件的内存索引和 100 篇本地文本"]
fn search_baseline() {
    let records: Vec<_> = (0..50000)
        .map(|i| FileRec {
            path: PathBuf::from(format!(r"C:\测试\路面施工记录-{i:05}.md")),
            size: 1,
            mtime: 0,
        })
        .collect();
    let index = crate::textindex::synthetic_index(&records);
    let tmp = tempfile::tempdir().unwrap();
    for i in 0..100 {
        fs::write(
            tmp.path().join(format!("{i:03}.md")),
            format!("{}EndTag\n", "桥梁abc123\n".repeat(1000)),
        )
        .unwrap();
    }
    for scenario in ["names", "indexed", "live"] {
        let mut samples = Vec::new();
        for _ in 0..9 {
            let now = Instant::now();
            let result = if scenario == "live" {
                search_root(
                    tmp.path(),
                    "endtag",
                    SearchMode::Text,
                    &HashMap::new(),
                    false,
                )
            } else {
                let (docs, indexing) = index.snapshot("synthetic");
                let ctx = SearchContext {
                    docs: &docs,
                    indexing,
                    deferred: false,
                    large: true,
                };
                let mode = if scenario == "names" {
                    SearchMode::Names
                } else {
                    SearchMode::All
                };
                search_files(&records, "49999", mode, &ctx)
            };
            samples.push(now.elapsed().as_micros());
            if scenario == "live" {
                assert_eq!(result.files.len(), 100);
                assert!(result.files.iter().all(|f| f.matches.len() == 1
                    && f.matches[0].hit == "EndTag"
                    && f.matches[0].line == 1001));
            } else {
                assert_eq!(result.files.len(), 1);
                assert_eq!(result.files[0].name, "路面施工记录-49999.md");
                assert_eq!(
                    result.files[0].matches.len(),
                    usize::from(scenario == "indexed")
                );
            }
        }
        samples.sort_unstable();
        println!(
            "BENCH {scenario} median_us {} samples {:?}",
            samples[4], samples
        );
    }
}

#[test]
fn every_unicode_scalar_preserves_index_offsets() {
    // 一次性穷举本工具链支持的所有 Unicode 标量，比较所有字符的起始字节。
    let original: String = (0..=0x10ffff).filter_map(char::from_u32).collect();
    let folded = fold_text(&original);
    assert_eq!(original.len(), folded.len());
    assert!(original
        .char_indices()
        .map(|(i, _)| i)
        .eq(folded.char_indices().map(|(i, _)| i)));
    assert!(fold_text(&folded) == folded);
}

#[test]
fn old_snapshot_survives_workspace_switch() {
    let files = [FileRec {
        path: PathBuf::from("旧.md"),
        size: 1,
        mtime: 0,
    }];
    let index = crate::textindex::synthetic_index(&files);
    let (old, _) = index.snapshot("synthetic");
    assert!(Arc::ptr_eq(&old, &index.snapshot("synthetic").0));
    assert!(index.begin("another"));
    assert!(index.snapshot("synthetic").0.is_empty());
    assert_eq!(old["旧.md"].text, "公路勘测 旧.md");
}

#[test]
fn plain_matches_scalar_reference() {
    // 参考算法穷举每个字符位置，独立于生产代码的字节搜索和游标换算。
    let lower = |c: char| c.to_lowercase().next().unwrap();
    for token in ["İ", "K", "中🙂", "Aa", "e\u{301}", " ", "Σ"] {
        for repeats in [0, 1, 2, 30, 31, 60, 61, 101] {
            let line = format!("  {}İK{}🌍  ", token.repeat(repeats), token.repeat(repeats));
            let text = format!("{line}\r\n\n{line}");
            for query in [token, "k", "i", "aa", "🙂", "不命中"] {
                let needle: Vec<_> = query.chars().map(lower).collect();
                let mut expected = Vec::new();
                for (row, s) in text.lines().enumerate() {
                    let chars: Vec<_> = s.chars().collect();
                    let mut i = 0;
                    while i + needle.len() <= chars.len() {
                        let end = i + needle.len();
                        if !chars[i..end]
                            .iter()
                            .copied()
                            .map(lower)
                            .eq(needle.iter().copied())
                        {
                            i += 1;
                            continue;
                        }
                        let mut left: String = chars[i.saturating_sub(30)..i].iter().collect();
                        let mut right: String =
                            chars[end..(end + 60).min(chars.len())].iter().collect();
                        if i > 30 {
                            left.insert(0, '…');
                        }
                        if end + 60 < chars.len() {
                            right.push('…');
                        }
                        let hit: String = chars[i..end].iter().collect();
                        expected.push((
                            row + 1,
                            left.trim_start().to_owned(),
                            hit,
                            right.trim_end().to_owned(),
                        ));
                        i = end;
                    }
                }
                for budget in [0, 1, 5, usize::MAX] {
                    let (hits, more) = search_plain_text(&text, &lower_text(query), budget);
                    assert_eq!(
                        hits.len(),
                        expected.len().min(budget).min(MAX_MATCHES_PER_FILE)
                    );
                    assert_eq!(more, expected.len() > hits.len());
                    for (i, h) in hits.into_iter().enumerate() {
                        assert_eq!(h.occurrence, i);
                        assert_eq!(h.locator, h.line.to_string());
                        assert_eq!((h.line, h.before, h.hit, h.after), expected[i]);
                    }
                }
            }
        }
    }
}

#[test]
fn coverage_is_independent_of_match_budget() {
    for count in [9, 10, 11, 17] {
        let files: Vec<_> = (0..count)
            .map(|i| FileRec {
                path: PathBuf::from(format!("{}-{i}.md", "甲".repeat(60))),
                size: 1,
                mtime: 0,
            })
            .collect();
        let index = crate::textindex::synthetic_index(&files);
        let (docs, indexing) = index.snapshot("synthetic");
        let context = SearchContext {
            docs: &docs,
            indexing,
            deferred: false,
            large: true,
        };
        let result = search_files(&files, "甲", SearchMode::Text, &context);
        assert_eq!(result.docs.total, count);
        assert_eq!(result.docs.indexed, count);
        assert_eq!(result.truncated, count > 10);
        assert_eq!(result.files.len(), count.min(10));
        assert!(result.files.iter().all(|f| f.more && f.matches.len() == 50));
    }
}

#[test]
fn tree_budget_accepts_exactly_the_advertised_count() {
    for n in 0..=64 {
        let mut budget = Budget::new(n, 60);
        for i in 0..=n + 1 {
            assert_eq!(budget.spend(), i < n, "n={n}, i={i}");
            assert_eq!(budget.exceeded, i >= n);
        }
    }
    assert!(!Budget::new(100, 0).spend());
}

#[test]
fn eager_and_lazy_trees_agree_on_visible_files() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    for name in ["a.md", "B.MARKDOWN", ".dot.md", "a.css", "😀.txt"] {
        fs::write(root.join(name), "x").unwrap();
    }
    for n in 0..=8 {
        let folder = root.join(format!("目录{n}"));
        fs::create_dir(&folder).unwrap();
        fs::write(folder.join("a.md"), "x").unwrap();
        for all in [false, true] {
            let top = read_level(root, all).unwrap();
            let tree = read_dir_node(root, 0, all, &mut Budget::new(1000, 60)).unwrap();
            assert_eq!(top.children.len(), n + 1 + if all { 4 } else { 2 });
            for (a, b) in top.children.iter().zip(&tree.children) {
                assert_eq!(a.path, b.path);
                assert!(!a.name.starts_with('.'));
                if a.name.starts_with("目录") {
                    assert!(!a.loaded && b.loaded);
                    assert_eq!(
                        b.children[0].path,
                        read_level(Path::new(&a.path), all).unwrap().children[0].path
                    );
                }
            }
        }
    }
}

#[test]
fn indexed_and_live_snippets_agree_at_scalar_boundaries() {
    for c in ["a", "文", "😀"] {
        for size in [29, 30, 31, 59, 60, 61, 2000] {
            let text = format!("other\n{}X{}\nother", c.repeat(size), c.repeat(size));
            let entry = DocEntry {
                size: text.len() as u64,
                mtime: 0,
                kind: crate::extract::DocKind::Text,
                lower: fold_text(&text),
                text,
                error: None,
            };
            let (indexed, _) = search_document(&entry, "x", 1);
            let (live, _) = search_plain_text(&entry.text, "x", 1);
            assert_eq!(indexed[0].before, live[0].before, "left {c} {size}");
            assert_eq!(indexed[0].after, live[0].after, "right {c} {size}");
        }
    }
}
