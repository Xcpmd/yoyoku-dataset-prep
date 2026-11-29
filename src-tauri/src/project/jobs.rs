use crate::error::{AppError, AppResult};
use crate::model::JobInfo;
use crate::project::Project;
use crate::state::JobControl;
use crate::util;
use rusqlite::{params, OptionalExtension};
use serde_json::Value;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

pub struct JobContext {
    pub app: AppHandle,
    pub project: Arc<Project>,
    pub job_id: String,
    pub control: Arc<JobControl>,
    last_emit: Instant,
}

pub struct JobOutcome {
    pub status: String,
    pub result: Value,
}

#[derive(Debug, PartialEq)]
pub enum JobRun {
    Continue,
    Cancelled,
}

pub fn insert_job(
    project: &Project,
    kind: &str,
    title: &str,
    input: &Value,
    total: i64,
) -> AppResult<String> {
    insert_job_row(&project.conn(), kind, title, input, total)
}

pub(super) fn insert_job_row(
    conn: &rusqlite::Connection,
    kind: &str,
    title: &str,
    input: &Value,
    total: i64,
) -> AppResult<String> {
    let id = util::new_id();
    let now = util::now_iso();
    conn.execute(
        "INSERT INTO jobs(id, kind, title, status, input_json, total, done, failed, progress, checkpoint_json, created_at, updated_at)
         VALUES(?1, ?2, ?3, 'queued', ?4, ?5, 0, 0, 0, '{}', ?6, ?6)",
        params![id, kind, title, serde_json::to_string(input)?, total, now],
    )?;
    Ok(id)
}

pub fn run<F>(app: AppHandle, project: Arc<Project>, job_id: String, body: F)
where
    F: FnOnce(JobContext) -> AppResult<JobOutcome> + Send + 'static,
{
    let control = Arc::new(JobControl::default());
    {
        let state = app.state::<crate::state::AppState>();
        state
            .job_controls
            .lock()
            .insert(job_id.clone(), control.clone());
    }
    let thread_app = app.clone();
    let thread_project = project.clone();
    let thread_job = job_id.clone();
    std::thread::spawn(move || {
        set_status(&thread_project, &thread_job, "running", None, None);
        emit(&thread_app, &thread_project, &thread_job);
        let ctx = JobContext {
            app: thread_app.clone(),
            project: thread_project.clone(),
            job_id: thread_job.clone(),
            control,
            last_emit: Instant::now() - Duration::from_secs(10),
        };
        let outcome = body(ctx);
        match outcome {
            Ok(outcome) => {
                set_status(
                    &thread_project,
                    &thread_job,
                    &outcome.status,
                    None,
                    Some(outcome.result),
                );
            }
            Err(error) => {
                set_status(
                    &thread_project,
                    &thread_job,
                    "failed",
                    Some(error.to_json()),
                    None,
                );
            }
        }
        emit(&thread_app, &thread_project, &thread_job);
        let _ = thread_app.emit("assets:changed", serde_json::json!({
            "jobId": thread_job, "projectId": thread_project.id
        }));
        let state = thread_app.state::<crate::state::AppState>();
        state.job_controls.lock().remove(&thread_job);
    });
}

impl JobContext {
    pub fn new(
        app: AppHandle,
        project: Arc<Project>,
        job_id: String,
        control: Arc<JobControl>,
    ) -> Self {
        Self {
            app,
            project,
            job_id,
            control,
            last_emit: Instant::now() - Duration::from_secs(10),
        }
    }

    pub fn checkpoint(
        &mut self,
        done: i64,
        failed: i64,
        total: i64,
        phase: &str,
        force: bool,
    ) -> AppResult<JobRun> {
        if self.control.cancel.load(Ordering::SeqCst) {
            self.set_cancelled(done, failed, total, phase);
            return Ok(JobRun::Cancelled);
        }
        if self.control.pause.load(Ordering::SeqCst) {
            update_progress(
                &self.project,
                &self.job_id,
                done,
                failed,
                total,
                phase,
                "paused",
            )?;
            self.emit();
            while self.control.pause.load(Ordering::SeqCst)
                && !self.control.cancel.load(Ordering::SeqCst)
            {
                std::thread::sleep(Duration::from_millis(120));
            }
            if self.control.cancel.load(Ordering::SeqCst) {
                self.set_cancelled(done, failed, total, phase);
                return Ok(JobRun::Cancelled);
            }
            set_status(&self.project, &self.job_id, "running", None, None);
            self.emit();
        }
        if force || self.last_emit.elapsed() >= Duration::from_millis(250) {
            update_progress(
                &self.project,
                &self.job_id,
                done,
                failed,
                total,
                phase,
                "running",
            )?;
            self.emit();
        }
        Ok(JobRun::Continue)
    }

    pub fn set_phase(&mut self, phase: &str) -> AppResult<()> {
        self.project.conn().execute(
            "UPDATE jobs SET phase = ?1, updated_at = ?2 WHERE id = ?3",
            params![phase, util::now_iso(), self.job_id],
        )?;
        Ok(())
    }

    fn set_cancelled(&mut self, done: i64, failed: i64, total: i64, phase: &str) {
        let _ = update_progress(
            &self.project,
            &self.job_id,
            done,
            failed,
            total,
            phase,
            "cancelled",
        );
        self.emit();
    }

    fn emit(&mut self) {
        emit(&self.app, &self.project, &self.job_id);
        self.last_emit = Instant::now();
    }
}

fn update_progress(
    project: &Project,
    job_id: &str,
    done: i64,
    failed: i64,
    total: i64,
    phase: &str,
    status: &str,
) -> AppResult<()> {
    let progress = if total > 0 {
        (done as f64 / total as f64).clamp(0.0, 1.0)
    } else {
        0.0
    };
    project.conn().execute(
        "UPDATE jobs SET done = ?1, failed = ?2, total = CASE WHEN ?3 > 0 THEN ?3 ELSE total END,
         progress = ?4, phase = ?5, status = ?6, updated_at = ?7 WHERE id = ?8",
        params![done, failed, total, progress, phase, status, util::now_iso(), job_id],
    )?;
    Ok(())
}

/// 同步执行任务体（用于示例项目等短任务）。
pub fn run_sync<F>(
    app: &AppHandle,
    project: Arc<Project>,
    job_id: String,
    body: F,
) -> AppResult<JobOutcome>
where
    F: FnOnce(JobContext) -> AppResult<JobOutcome>,
{
    set_status(&project, &job_id, "running", None, None);
    emit(app, &project, &job_id);
    let control = Arc::new(JobControl::default());
    let ctx = JobContext::new(app.clone(), project.clone(), job_id.clone(), control);
    let outcome = body(ctx);
    match &outcome {
        Ok(outcome) => set_status(
            &project,
            &job_id,
            &outcome.status,
            None,
            Some(outcome.result.clone()),
        ),
        Err(error) => set_status(&project, &job_id, "failed", Some(error.to_json()), None),
    }
    emit(app, &project, &job_id);
    let _ = app.emit("assets:changed", serde_json::json!({
        "jobId": job_id, "projectId": project.id
    }));
    outcome
}

pub fn set_status(
    project: &Project,
    job_id: &str,
    status: &str,
    error: Option<Value>,
    result: Option<Value>,
) {
    let conn = project.conn();
    let error_text = error.as_ref().map(|v| v.to_string());
    let result_text = result.as_ref().map(|v| v.to_string());
    let _ = conn.execute(
        "UPDATE jobs SET status = ?1, error_json = COALESCE(?2, error_json),
         result_json = COALESCE(?3, result_json), updated_at = ?4,
         progress = CASE WHEN ?1 = 'completed' OR ?1 = 'completed_with_errors' THEN 1.0 ELSE progress END
         WHERE id = ?5",
        params![status, error_text, result_text, util::now_iso(), job_id],
    );
}

pub fn emit(app: &AppHandle, project: &Project, job_id: &str) {
    if let Ok(info) = get_job(project, job_id) {
        let _ = app.emit("job:update", &info);
    }
}

const JOB_COLUMNS: &str =
    "id, kind, title, status, total, done, failed, progress, phase, error_json, result_json,
     created_at, updated_at, input_json";

fn read_job(project_id: &str, row: &rusqlite::Row<'_>) -> rusqlite::Result<JobInfo> {
    let error: Option<String> = row.get(9)?;
    let result: Option<String> = row.get(10)?;
    let input: Option<String> = row.get(13)?;
    Ok(JobInfo {
        id: row.get(0)?,
        project_id: project_id.to_owned(),
        kind: row.get(1)?,
        title: row.get(2)?,
        status: row.get(3)?,
        total: row.get(4)?,
        done: row.get(5)?,
        failed: row.get(6)?,
        progress: row.get(7)?,
        phase: row.get(8)?,
        error: error.and_then(|t| serde_json::from_str(&t).ok()),
        result: result.and_then(|t| serde_json::from_str(&t).ok()),
        created_at: row.get(11)?,
        updated_at: row.get(12)?,
        input: input
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or(Value::Null),
    })
}

pub fn get_job(project: &Project, job_id: &str) -> AppResult<JobInfo> {
    project.conn().query_row(
        &format!("SELECT {JOB_COLUMNS} FROM jobs WHERE id = ?1"),
        params![job_id],
        |row| read_job(&project.id, row),
    )
    .optional()?
    .ok_or_else(|| AppError::not_found("任务"))
}

pub fn list_jobs(project: &Project) -> AppResult<Vec<JobInfo>> {
    read_jobs(&project.conn(), &project.id)
}

pub fn read_jobs(conn: &rusqlite::Connection, project_id: &str) -> AppResult<Vec<JobInfo>> {
    let mut stmt = conn.prepare(&format!("SELECT {JOB_COLUMNS} FROM jobs ORDER BY created_at DESC"))?;
    let rows = stmt.query_map([], |row| read_job(project_id, row))?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub fn interrupt(job: &mut JobInfo) {
    job.status = if job.kind == "import" { "paused" } else { "failed" }.into();
    job.phase = Some("已中断".into());
    job.error = Some(serde_json::json!({
        "code": "WORKER_INTERRUPTED",
        "message": "应用退出前，任务未能完成。"
    }));
}

pub fn mark_interrupted(project: &Project, state: &crate::state::AppState) -> AppResult<()> {
    let controls = state.job_controls.lock();
    let conn = project.conn();
    let mut stmt = conn.prepare(&format!("SELECT {JOB_COLUMNS} FROM jobs
        WHERE status IN ('running', 'queued', 'paused')"))?;
    let rows = stmt
        .query_map([], |row| read_job(&project.id, row))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for row in rows {
        let mut job = row;
        if controls.contains_key(&job.id) || job.phase.as_deref() == Some("已中断") && job.kind == "import" {
            continue;
        }
        interrupt(&mut job);
        conn.execute(
            "UPDATE jobs SET status = ?1, error_json = ?2, phase = ?3 WHERE id = ?4",
            params![job.status, job.error.map(|err| err.to_string()), job.phase, job.id],
        )?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn history_includes_finished_metrics_and_older_records() {
        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::migrate(&mut conn, Path::new(".")).unwrap();
        for index in 0..102 {
            let stamp = format!("2026-11-29T10:{:02}:{:02}.000Z", index / 60, index % 60);
            conn.execute(
                "INSERT INTO jobs (id, kind, title, status, created_at, updated_at)
                 VALUES (?1, 'metrics', '分析图片指标', 'completed', ?2, ?2)",
                params![index.to_string(), stamp],
            ).unwrap();
        }
        let records = read_jobs(&conn, "project-a").unwrap();
        assert_eq!(records.len(), 102);
        assert_eq!(records.first().unwrap().id, "101");
        assert_eq!(records.last().unwrap().id, "0");
        assert!(records.iter().all(|job| job.project_id == "project-a"));
    }
}

/// 清除已结束的任务记录，保留运行中、排队和待恢复的任务。
pub fn clear_finished(project: &Project) -> AppResult<i64> {
    let conn = project.conn();
    let removed = conn.execute(
        "DELETE FROM jobs WHERE status NOT IN ('running','queued','paused')",
        [],
    )?;
    Ok(removed as i64)
}
