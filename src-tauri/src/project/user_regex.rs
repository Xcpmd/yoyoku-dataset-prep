use super::regex_tags::{replace_matches, Template};
use crate::error::{AppError, AppResult};
use fancy_regex::{Error, Regex, RegexBuilder, RuntimeError};
use serde::{Deserialize, Serialize};

const MAX_TARGETS: usize = 16;
const MAX_TARGET_BYTES: usize = 8192;
const MAX_OUTPUT_BYTES: usize = 16384;
const MAX_MATCHES: usize = 20;
const MAX_GROUPS: usize = 12;
const MAX_PREVIEW_CHARS: usize = 160;

pub(super) fn compile_regex(pattern: &str, ignore_case: bool) -> AppResult<Regex> {
    if pattern.is_empty() || pattern.len() > 4096 {
        return Err(AppError::new(
            "INVALID_REGEX",
            "请输入 1 至 4096 字节的正则表达式",
        ));
    }
    RegexBuilder::new(pattern)
        .case_insensitive(ignore_case)
        .delegate_size_limit(512 * 1024)
        .delegate_dfa_size_limit(128 * 1024)
        .max_prog_size(4096)
        .backtrack_limit(100_000)
        .build()
        .map_err(|error| AppError::new("INVALID_REGEX", format!("正则表达式有误\n{error}")))
}

pub(super) fn match_error(error: Error) -> String {
    match error {
        Error::RuntimeError(RuntimeError::BacktrackLimitExceeded) => {
            "匹配超过回溯上限，请缩小匹配范围或简化表达式".into()
        }
        _ => format!("无法完成正则匹配：{error}"),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegexTestRequest {
    pattern: String,
    ignore_case: bool,
    targets: Vec<String>,
    replacement: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum RegexTestResult {
    Match {
        matches: Vec<Vec<CapturePreview>>,
        more_matches: bool,
        more_groups: bool,
    },
    Replace {
        output: String,
        count: usize,
    },
    Error {
        message: String,
    },
}

#[derive(Debug, Serialize)]
pub struct CapturePreview {
    pub name: Option<String>,
    pub text: Option<String>,
    pub truncated: bool,
}

pub fn test(request: RegexTestRequest) -> AppResult<Vec<RegexTestResult>> {
    if request.targets.is_empty() || request.targets.len() > MAX_TARGETS {
        return Err(AppError::new("INVALID_REGEX_TARGETS", "请添加 1 至 16 条目标文本"));
    }
    let regex = compile_regex(&request.pattern, request.ignore_case)?;
    let replacement = request
        .replacement
        .map(|text| Template::parse(&text, &regex))
        .transpose()?;
    let names: Vec<_> = regex.capture_names().take(MAX_GROUPS + 1).collect();
    Ok(request
        .targets
        .into_iter()
        .map(|text| {
            if text.len() > MAX_TARGET_BYTES {
                return RegexTestResult::Error {
                    message: format!("目标文本超过 {MAX_TARGET_BYTES} 字节"),
                };
            }
            let result = if let Some(template) = &replacement {
                replace_matches(&regex, template, &text, MAX_OUTPUT_BYTES).map(|value| match value {
                    Some(value) => RegexTestResult::Replace {
                        output: value.output,
                        count: value.count,
                    },
                    None => RegexTestResult::Replace {
                        output: text,
                        count: 0,
                    },
                })
            } else {
                match_previews(&regex, &names, &text).map_err(match_error)
            };
            result.unwrap_or_else(|message| RegexTestResult::Error { message })
        })
        .collect())
}

fn match_previews(
    regex: &Regex,
    names: &[Option<&str>],
    text: &str,
) -> Result<RegexTestResult, Error> {
    let mut matches = Vec::new();
    let mut more_matches = false;
    for captures in regex.captures_iter(text) {
        let captures = captures?;
        if matches.len() == MAX_MATCHES {
            more_matches = true;
            break;
        }
        matches.push(
            names
                .iter()
                .enumerate()
                .map(|(index, name)| {
                    let mut truncated = false;
                    let text = captures.get(index).map(|value| {
                        let text = value.as_str();
                        if let Some((end, _)) = text.char_indices().nth(MAX_PREVIEW_CHARS) {
                            truncated = true;
                            text[..end].to_owned()
                        } else {
                            text.to_owned()
                        }
                    });
                    CapturePreview {
                        name: name.map(str::to_owned),
                        text,
                        truncated,
                    }
                })
                .collect(),
        );
    }
    Ok(RegexTestResult::Match {
        matches,
        more_matches,
        more_groups: regex.captures_len() > names.len(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn try_regex(
        pattern: &str,
        targets: &[&str],
        replacement: Option<&str>,
    ) -> AppResult<Vec<RegexTestResult>> {
        test(RegexTestRequest {
            pattern: pattern.into(),
            ignore_case: false,
            targets: targets.iter().map(|text| (*text).into()).collect(),
            replacement: replacement.map(str::to_owned),
        })
    }

    #[test]
    fn python_style_patterns_match_without_changing_existing_anchors() {
        for (pattern, target, expected) in [
            (r"\d+(?=\.png)", "42.png", true),
            (r"\bcat\b(?!\s+girl)", "cat girl", false),
            (r"(?<=id: )\d+", "id: 42", true),
            (r"(?<!not )\bcat\b", "not cat", false),
            (r"\b(\w+)\s+\1\b", "cat cat", true),
            (r"\b(?P<word>\w+)-(?P=word)\b", "blue-blue", true),
            (r"^(?>ab|a)b$", "ab", false),
            (r"^a{2,3}+a$", "aaa", false),
            (r"^(<)?dog(?(1)>|!)$", "<dog>", true),
            ("(?x)^cat # comment\n[0-9]+$", "cat42", true),
            (r"cat(?# separator)-dog", "cat-dog", true),
            (r"(?i:cat)\.(?-i:png)", "CAT.PNG", false),
            (r"cat$", "cat\n", false),
            (r"(?m)cat$", "cat\n", true),
            (r"\d+", "４２", true),
        ] {
            let regex = compile_regex(pattern, false).unwrap();
            assert_eq!(regex.is_match(target).unwrap(), expected, "{pattern}");
        }
        assert!(compile_regex(r"(?<=a+)b", false).is_err());
        assert!(compile_regex(r"(?=", false).is_err());
    }

    #[test]
    fn matches_keep_target_order_and_distinguish_missing_and_empty_captures() {
        let results = try_regex(r"^(?P<word>cat)?()$", &["cat", "dog", ""], None).unwrap();
        let RegexTestResult::Match { matches, .. } = &results[0] else { panic!() };
        assert_eq!(matches[0][0].text.as_deref(), Some("cat"));
        assert_eq!(matches[0][1].name.as_deref(), Some("word"));
        assert_eq!(matches[0][1].text.as_deref(), Some("cat"));
        let RegexTestResult::Match { matches, .. } = &results[1] else { panic!() };
        assert!(matches.is_empty());
        let RegexTestResult::Match { matches, .. } = &results[2] else { panic!() };
        assert_eq!(matches[0][1].text, None);
        assert_eq!(matches[0][2].text.as_deref(), Some(""));
    }

    #[test]
    fn replacement_handles_all_matches_and_reports_errors_per_target() {
        let results = try_regex(
            r"(?<=id: )(?P<code>\d+)",
            &["id: 0042, id: 7", "photo.png"],
            Some("[{{code}}]"),
        )
        .unwrap();
        assert!(matches!(&results[0], RegexTestResult::Replace { count: 2, output } if output == "id: [0042], id: [7]"));
        assert!(matches!(&results[1], RegexTestResult::Replace { count: 0, output } if output == "photo.png"));
        let results = try_regex(r"\d+", &["cat42", "42"], Some("")).unwrap();
        assert!(matches!(&results[0], RegexTestResult::Replace { count: 1, output } if output == "cat"));
        assert!(matches!(&results[1], RegexTestResult::Replace { count: 1, output } if output.is_empty()));
        let results = try_regex(r"(a)?b", &["b", "ab"], Some("{{1}}")).unwrap();
        assert!(matches!(&results[0], RegexTestResult::Error { message } if message.contains("未匹配")));
        assert!(matches!(&results[1], RegexTestResult::Replace { count: 1, output } if output == "a"));
        assert_eq!(
            try_regex("a", &["a"], Some("{{unknown}}")).unwrap_err().code,
            "INVALID_TAG_TEMPLATE"
        );
    }

    #[test]
    fn preview_is_bounded() {
        let long = "猫".repeat(180);
        let many = "a".repeat(32);
        let too_long = "a".repeat(MAX_TARGET_BYTES + 1);
        let results = try_regex(r"猫+|a", &[&long, &many, &too_long], None).unwrap();
        assert!(matches!(&results[0], RegexTestResult::Match { matches, .. } if matches[0][0].truncated && matches[0][0].text.as_ref().unwrap().chars().count() == MAX_PREVIEW_CHARS));
        assert!(matches!(&results[1], RegexTestResult::Match { matches, more_matches: true, .. } if matches.len() == MAX_MATCHES));
        assert!(matches!(&results[2], RegexTestResult::Error { .. }));
        assert!(try_regex("a", &["a"; MAX_TARGETS + 1], None).is_err());
        let replacement = "a".repeat(1024);
        let results = try_regex("a", &[&many, "a"], Some(&replacement)).unwrap();
        assert!(matches!(&results[0], RegexTestResult::Error { .. }));
        assert!(matches!(&results[1], RegexTestResult::Replace { count: 1, .. }));
    }
}
