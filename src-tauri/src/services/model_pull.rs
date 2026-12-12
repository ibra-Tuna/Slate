//! `POST /api/pull` NDJSON progress (Task 1.6) and `DELETE /api/delete`.

use futures_util::StreamExt;
use reqwest::StatusCode;
use serde_json::{Value, json};
use tokio_util::sync::CancellationToken;

use crate::error::AppError;
use crate::models::PullProgress;
use crate::services::ollama_bridge::LineSplitter;
use crate::services::ollama_meta::{OllamaMeta, map_error_status, validate_model_name};

/// Callback receiving each progress frame; an `Err` (webview gone) stops the pull.
pub type ProgressSink<'a> = &'a mut (dyn FnMut(PullProgress) -> Result<(), AppError> + Send);

/// Maps one NDJSON line to a frame. `None` for blank lines.
pub fn parse_progress(model: &str, line: &str) -> Option<PullProgress> {
    let line = line.trim();
    if line.is_empty() {
        return None;
    }
    let Ok(v) = serde_json::from_str::<Value>(line) else {
        return Some(PullProgress {
            model: model.into(),
            status: "error".into(),
            completed: None,
            total: None,
            digest: None,
            error: Some("unreadable progress line from Ollama".into()),
        });
    };
    let error = v.get("error").and_then(Value::as_str).map(str::to_string);
    Some(PullProgress {
        model: model.into(),
        status: if error.is_some() {
            "error".into()
        } else {
            v.get("status").and_then(Value::as_str).unwrap_or("").into()
        },
        completed: v.get("completed").and_then(Value::as_u64),
        total: v.get("total").and_then(Value::as_u64),
        digest: v.get("digest").and_then(Value::as_str).map(str::to_string),
        error,
    })
}

impl OllamaMeta {
    /// Pulls `model`, reporting progress. Resolves `Ok` after the `success` frame,
    /// `Err(StreamAborted)` on cancel and `Err(Http..)` for an Ollama error frame (which is
    /// also sent as a frame with `error` set).
    pub async fn pull_model(
        &self,
        model: &str,
        cancel: &CancellationToken,
        sink: ProgressSink<'_>,
    ) -> Result<(), AppError> {
        let model = validate_model_name(model)?.to_string();
        let aborted = || AppError::StreamAborted("pull cancelled".into());
        let egress = self.egress();
        let (client, url) = egress.ollama("api/pull")?;
        let send = client
            .post(url)
            .json(&json!({ "model": model, "stream": true }))
            .send();
        let resp = tokio::select! {
            biased;
            _ = cancel.cancelled() => return Err(aborted()),
            r = send => r?,
        };
        let status = resp.status();
        if status != StatusCode::OK {
            let body = resp.text().await.unwrap_or_default();
            return Err(map_error_status(status, &body, Some(&model)));
        }
        let mut stream = resp.bytes_stream();
        let mut splitter = LineSplitter::default();
        let mut succeeded = false;
        loop {
            let next = tokio::select! {
                biased;
                _ = cancel.cancelled() => return Err(aborted()),
                n = stream.next() => n,
            };
            let Some(bytes) = next else { break };
            let lines = splitter.push(&bytes?);
            for line in lines {
                if let Some(frame) = parse_progress(&model, &line) {
                    let err = frame.error.clone();
                    succeeded |= frame.status == "success";
                    sink(frame)?;
                    if let Some(e) = err {
                        return Err(AppError::Http(e));
                    }
                }
            }
        }
        if let Some(line) = splitter.finish()
            && let Some(frame) = parse_progress(&model, &line)
        {
            succeeded |= frame.status == "success";
            sink(frame)?;
        }
        if succeeded {
            Ok(())
        } else {
            Err(AppError::Http(
                "Ollama closed the download before it finished".into(),
            ))
        }
    }

    /// `DELETE /api/delete { model }`.
    pub async fn delete_model(&self, model: &str) -> Result<(), AppError> {
        let model = validate_model_name(model)?;
        let egress = self.egress();
        let (client, url) = egress.ollama("api/delete")?;
        let resp = client
            .delete(url)
            .timeout(std::time::Duration::from_secs(60))
            .json(&json!({ "model": model }))
            .send()
            .await?;
        let status = resp.status();
        if status.is_success() {
            return Ok(());
        }
        let body = resp.text().await.unwrap_or_default();
        Err(map_error_status(status, &body, Some(model)))
    }
}
