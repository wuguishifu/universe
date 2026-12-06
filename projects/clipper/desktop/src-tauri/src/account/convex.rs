//! Calls Convex functions over its HTTP API (`POST /api/query`, `/api/action`), which is all
//! signing in needs.

use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

pub struct ConvexHttp {
    url: String,
    http: reqwest::Client,
}

#[derive(Debug)]
pub enum CallError {
    /// The function threw. `code` is a ConvexError's `data.code`, if it had one. Production Convex
    /// replaces other errors' messages with "[Request ID: …] Server Error".
    Function {
        message: String,
        code: Option<String>,
    },
    /// Convex couldn't be reached, or didn't answer with a function's result.
    Unreachable(String),
}

#[derive(Deserialize)]
#[serde(
    tag = "status",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
enum Response {
    Success {
        value: Value,
    },
    Error {
        error_message: String,
        #[serde(default)]
        error_data: Option<Value>,
    },
}

impl ConvexHttp {
    pub fn new(url: &str) -> Self {
        Self {
            url: url.trim_end_matches('/').to_owned(),
            http: reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(30))
                .build()
                .expect("couldn't build an HTTP client"),
        }
    }

    pub async fn query<T: DeserializeOwned>(
        &self,
        path: &str,
        args: Value,
        token: Option<&str>,
    ) -> Result<T, CallError> {
        self.call("query", path, args, token).await
    }

    pub async fn action<T: DeserializeOwned>(
        &self,
        path: &str,
        args: Value,
        token: Option<&str>,
    ) -> Result<T, CallError> {
        self.call("action", path, args, token).await
    }

    async fn call<T: DeserializeOwned>(
        &self,
        kind: &str,
        path: &str,
        args: Value,
        token: Option<&str>,
    ) -> Result<T, CallError> {
        let mut request = self
            .http
            .post(format!("{}/api/{kind}", self.url))
            .json(&json!({ "path": path, "args": args, "format": "json" }));
        if let Some(token) = token {
            request = request.bearer_auth(token);
        }
        let response = request
            .send()
            .await
            .map_err(|e| CallError::Unreachable(e.to_string()))?;
        let status = response.status();
        let body = response
            .text()
            .await
            .map_err(|e| CallError::Unreachable(e.to_string()))?;
        parse(status.as_u16(), &body)
    }
}

/// A function's result from the HTTP API's answer, which says "error" in the body (with a 4xx or
/// 5xx status) when the function threw.
fn parse<T: DeserializeOwned>(status: u16, body: &str) -> Result<T, CallError> {
    let response: Response = serde_json::from_str(body).map_err(|_| {
        let start: String = body.chars().take(200).collect();
        CallError::Unreachable(format!("Convex answered {status}: {start}"))
    })?;
    match response {
        Response::Success { value } => serde_json::from_value(value)
            .map_err(|e| CallError::Unreachable(format!("unexpected result: {e}"))),
        Response::Error {
            error_message,
            error_data,
        } => Err(CallError::Function {
            message: error_message,
            code: error_data
                .as_ref()
                .and_then(|data| data.get("code"))
                .and_then(Value::as_str)
                .map(str::to_owned),
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_result() {
        let value: Value = parse(
            200,
            r#"{"status":"success","value":{"started":true},"logLines":[]}"#,
        )
        .unwrap();
        assert_eq!(value, json!({ "started": true }));
    }

    #[test]
    fn reads_a_convex_errors_code() {
        let error = parse::<Value>(
            400,
            r#"{"status":"error","errorMessage":"Uncaught ConvexError","errorData":{"code":"not_invited"}}"#,
        )
        .unwrap_err();
        assert!(
            matches!(error, CallError::Function { code: Some(code), .. } if code == "not_invited")
        );
    }

    #[test]
    fn says_what_came_back_when_its_not_a_result() {
        let error = parse::<Value>(502, "Bad Gateway").unwrap_err();
        assert!(matches!(error, CallError::Unreachable(message) if message.contains("502")));
    }
}
