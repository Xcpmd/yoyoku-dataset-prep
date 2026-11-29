use crate::db;
use crate::error::{AppError, AppResult};
use crate::project::jobs::{self, JobContext, JobOutcome, JobRun};
use crate::project::Project;
use crate::util;
use crate::worker::{ImageColorInfo, ImageHistogram, WorkerPool};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::SystemTime;
use tauri::{AppHandle, Manager};

const JOB_KIND: &str = "metrics";
const COLOR_CACHE_VERSION: u32 = 1;

#[derive(Deserialize, Serialize, PartialEq)]
struct ColorCacheSource {
    version: u32,
    path: PathBuf,
    bytes: u64,
    modified: SystemTime,
}

impl ColorCacheSource {
    fn read(path: &Path) -> AppResult<Self> {
        let metadata = path.metadata().map_err(|error| AppError::io("无法读取源文件", error))?;
        Ok(Self {
            version: COLOR_CACHE_VERSION,
            path: path.to_path_buf(),
            bytes: metadata.len(),
            modified: metadata.modified().map_err(|error| AppError::io("无法读取源文件修改时间", error))?,
        })
    }
}

#[derive(Deserialize, Serialize)]
struct CachedColorInfo {
    source: ColorCacheSource,
    info: ImageColorInfo,
}

fn cached_color_info(
    cache_path: &Path,
    source_path: &Path,
    analyze: impl FnOnce() -> AppResult<ImageColorInfo>,
) -> AppResult<ImageColorInfo> {
    let source = ColorCacheSource::read(source_path)?;
    if let Some(cache) = std::fs::read(cache_path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<CachedColorInfo>(&bytes).ok())
        .filter(|cache| cache.source == source)
    {
        return Ok(cache.info);
    }

    let info = analyze()?;
    if ColorCacheSource::read(source_path)? != source {
        return Err(AppError::new("SOURCE_CHANGED", "颜色分析期间源文件发生变化，请重试。"));
    }
    let cache = CachedColorInfo { source, info };
    if let Ok(bytes) = serde_json::to_vec(&cache) {
        let _ = util::write_atomic(cache_path, &bytes);
    }
    Ok(cache.info)
}

pub fn color_info(project: &Project, worker: &WorkerPool, id: &str) -> AppResult<ImageColorInfo> {
    let asset = db::get_asset(&project.conn(), id)?;
    let source = project.source_path(&asset)?;
    let cache_path = project.color_cache_dir().join(format!("{}.json", util::sha256_text(id)));
    cached_color_info(&cache_path, &source, || worker.color_info(&source))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MetricsBackfillResult {
    pub job_id: String,
    pub total: i64,
}

pub(super) fn store_histogram(conn: &Connection, id: &str, histogram: &ImageHistogram) -> AppResult<()> {
    let samples = histogram.luminance.last().copied().unwrap_or(0);
    let valid = [&histogram.luminance, &histogram.red, &histogram.green, &histogram.blue]
        .into_iter()
        .all(|bins| bins.len() == 257 && bins[0] == 0 && bins[256] == samples
            && bins.windows(2).all(|pair| pair[0] <= pair[1]));
    if samples == 0 || !valid {
        return Err(AppError::new("WORKER_PROTOCOL", "图像工作进程返回无效的色阶数据"));
    }
    conn.execute(
        "INSERT INTO asset_histograms(asset_id, sample_count, bins) VALUES(?1, ?2, jsonb(?3))
         ON CONFLICT(asset_id) DO UPDATE SET sample_count = excluded.sample_count, bins = excluded.bins",
        params![id, samples, serde_json::to_string(histogram)?],
    )?;
    Ok(())
}

/// 为旧项目补齐颜色指标与直方图；新导入素材在导入事务中写入。
pub fn start_backfill(app: AppHandle, project: Arc<Project>) -> AppResult<MetricsBackfillResult> {
    let (job_id, ids) = {
        let conn = project.conn();
        let running: Option<(String, i64)> = conn
            .query_row(
                "SELECT id, total FROM jobs WHERE kind = ?1 AND status IN ('running','queued','paused') LIMIT 1",
                params![JOB_KIND],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        if let Some((job_id, total)) = running {
            return Ok(MetricsBackfillResult { job_id, total });
        }
        let mut statement = conn.prepare(
            "SELECT a.id FROM assets a LEFT JOIN asset_histograms h ON h.asset_id = a.id
             WHERE a.missing = 0 AND (h.asset_id IS NULL OR json_extract(a.analysis_json, '$.colorfulness') IS NULL)
             ORDER BY a.sort_index ASC",
        )?;
        let ids: Vec<String> = statement.query_map([], |row| row.get(0))?.collect::<Result<_, _>>()?;
        if ids.is_empty() {
            return Ok(MetricsBackfillResult { job_id: String::new(), total: 0 });
        }
        let job_id = jobs::insert_job_row(&conn, JOB_KIND, "分析图片色阶与颜色指标", &json!({}), ids.len() as i64)?;
        (job_id, ids)
    };
    let total = ids.len() as i64;
    jobs::run(app, project, job_id.clone(), move |ctx| run_backfill(ctx, ids, total));
    Ok(MetricsBackfillResult { job_id, total })
}

fn run_backfill(mut ctx: JobContext, ids: Vec<String>, total: i64) -> AppResult<JobOutcome> {
    let project = ctx.project.clone();
    let worker_slots = {
        let state = ctx.app.state::<crate::state::AppState>();
        state.worker.worker_count()
    };
    let parallelism = worker_slots.clamp(1, 8).min(ids.len().max(1));
    let chunk_size = (parallelism * 4).max(8);
    let mut done = 0i64;
    let mut updated = 0i64;
    let mut failed = 0i64;
    let mut index = 0usize;

    while index < ids.len() {
        let end = (index + chunk_size).min(ids.len());
        let chunk = &ids[index..end];
        let cursor = std::sync::atomic::AtomicUsize::new(0);
        let outcomes: std::sync::Mutex<Vec<(usize, AppResult<()>)>> = std::sync::Mutex::new(Vec::new());
        std::thread::scope(|scope| {
            for _ in 0..parallelism {
                scope.spawn(|| loop {
                    let offset = cursor.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                    if offset >= chunk.len() {
                        break;
                    }
                    let result = backfill_one(&project, &ctx.app, &chunk[offset]);
                    outcomes
                        .lock()
                        .unwrap_or_else(|poisoned| poisoned.into_inner())
                        .push((offset, result));
                });
            }
        });
        let mut results = outcomes
            .into_inner()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        results.sort_by_key(|(offset, _)| *offset);
        for (_, result) in results {
            done += 1;
            match result {
                Ok(()) => updated += 1,
                Err(_) => failed += 1,
            }
        }
        if let JobRun::Cancelled = ctx.checkpoint(done, failed, total, "分析图片指标", false)? {
            return Ok(JobOutcome {
                status: "cancelled".into(),
                result: json!({ "updated": updated, "failed": failed, "cancelled": true }),
            });
        }
        index = end;
    }
    ctx.checkpoint(done, failed, total, "收尾", true)?;
    Ok(JobOutcome {
        status: if failed > 0 { "completed_with_errors" } else { "completed" }.into(),
        result: json!({ "updated": updated, "failed": failed }),
    })
}

fn backfill_one(project: &Project, app: &AppHandle, id: &str) -> AppResult<()> {
    let asset = {
        let conn = project.conn();
        db::get_asset(&conn, id)?
    };
    let source = project.source_path(&asset)?;
    if !source.exists() {
        return Err(AppError::new("SOURCE_MISSING", "源文件失联"));
    }
    let analysis = {
        let state = app.state::<crate::state::AppState>();
        state.worker.analyze(&source, None)?
    };
    let histogram = analysis.histogram.as_ref().ok_or_else(|| AppError::new("WORKER_PROTOCOL", "图像工作进程未返回色阶数据"))?;
    let values = json!({
        "exposure": analysis.exposure,
        "contrast": analysis.contrast,
        "saturation": analysis.saturation,
        "colorfulness": analysis.colorfulness,
    });
    let mut conn = project.conn();
    let tx = conn.transaction()?;
    let changed = tx.execute(
        "UPDATE assets SET analysis_json = json_patch(analysis_json, ?1)
         WHERE id = ?2 AND content_hash = ?3",
        params![values.to_string(), id, asset.content_hash],
    )?;
    if changed != 0 {
        store_histogram(&tx, id, histogram)?;
    }
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inspector_color_cache_reuses_results_and_invalidates_on_source_change() {
        let directory = tempfile::tempdir().unwrap();
        let source = directory.path().join("original.png");
        let cache = directory.path().join("cache").join("color.json");
        std::fs::write(&source, b"first").unwrap();

        let analyze = || Ok(ImageColorInfo {
            source_mode: "RGB".into(),
            color_space: Some("sRGB".into()),
            icc: false,
            icc_description: None,
            has_alpha: false,
            luminance: vec![1; 256],
            red: vec![2; 256],
            green: vec![3; 256],
            blue: vec![4; 256],
            dark_ratio: 0.0,
            bright_ratio: 0.0,
            exposure: 0.5,
            contrast: 0.0,
            saturation: 0.0,
            colorfulness: 0.0,
        });
        cached_color_info(&cache, &source, analyze).unwrap();
        let hit = cached_color_info(&cache, &source, || panic!("缓存命中时不应再次解码")).unwrap();
        assert_eq!(hit.red, vec![2; 256]);

        std::fs::write(&source, b"changed original").unwrap();
        cached_color_info(&cache, &source, || {
            let mut refreshed = analyze()?;
            refreshed.red = vec![5; 256];
            Ok(refreshed)
        }).unwrap();
        let hit = cached_color_info(&cache, &source, || panic!("应复用更新后的缓存")).unwrap();
        assert_eq!(hit.red, vec![5; 256]);

        std::fs::write(&cache, b"broken").unwrap();
        assert_eq!(cached_color_info(&cache, &source, analyze).unwrap().red, vec![2; 256]);
    }
}
