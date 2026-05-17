use crate::tools::Tool;
use tokio::time::{timeout, Duration};
use voime_llm::tool_types::ToolCall;

const TOOL_TIMEOUT: Duration = Duration::from_secs(5);

#[tracing::instrument(skip_all, fields(tool = %call.name))]
pub async fn dispatch(
    tools: &[Box<dyn Tool>],
    call: &ToolCall,
    project_root: Option<&std::path::Path>,
) -> String {
    match tools.iter().find(|tool| tool.spec().name == call.name) {
        None => format!("{{\"error\":\"unknown tool '{}'\"}}", call.name),
        Some(tool) => {
            match timeout(TOOL_TIMEOUT, tool.execute(&call.arguments, project_root)).await {
                Ok(Ok(result)) => result,
                Ok(Err(error)) => {
                    format!("{{\"error\":{}}}", serde_json::json!(error.to_string()))
                }
                Err(_) => "{\"error\":\"tool timeout\"}".to_string(),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use anyhow::Result;
    use async_trait::async_trait;
    use voime_llm::tool_types::ToolSpec;

    struct EchoTool;

    #[async_trait]
    impl Tool for EchoTool {
        fn spec(&self) -> ToolSpec {
            ToolSpec {
                name: "echo".into(),
                description: "Echo tool".into(),
                parameters: serde_json::json!({"type":"object"}),
            }
        }

        async fn execute(
            &self,
            arguments: &str,
            _project_root: Option<&std::path::Path>,
        ) -> Result<String> {
            Ok(arguments.to_string())
        }
    }

    #[tokio::test]
    async fn dispatches_matching_tool() {
        let tools: Vec<Box<dyn Tool>> = vec![Box::new(EchoTool)];
        let call = ToolCall {
            id: "1".into(),
            name: "echo".into(),
            arguments: "{\"value\":1}".into(),
        };
        let result = dispatch(&tools, &call, None).await;
        assert_eq!(result, "{\"value\":1}");
    }

    #[tokio::test]
    async fn reports_unknown_tools() {
        let tools: Vec<Box<dyn Tool>> = vec![Box::new(EchoTool)];
        let call = ToolCall {
            id: "1".into(),
            name: "missing".into(),
            arguments: "{}".into(),
        };
        let result = dispatch(&tools, &call, None).await;
        assert_eq!(result, "{\"error\":\"unknown tool 'missing'\"}");
    }

    #[tokio::test]
    async fn wraps_tool_errors_as_json() {
        struct FailTool;

        #[async_trait]
        impl Tool for FailTool {
            fn spec(&self) -> ToolSpec {
                ToolSpec {
                    name: "fail".into(),
                    description: "Always fails".into(),
                    parameters: serde_json::json!({"type":"object"}),
                }
            }

            async fn execute(&self, _: &str, _: Option<&std::path::Path>) -> Result<String> {
                anyhow::bail!("something went wrong")
            }
        }

        let tools: Vec<Box<dyn Tool>> = vec![Box::new(FailTool)];
        let call = ToolCall {
            id: "1".into(),
            name: "fail".into(),
            arguments: "{}".into(),
        };
        let result = dispatch(&tools, &call, None).await;
        let v: serde_json::Value = serde_json::from_str(&result).expect("must be valid JSON");
        assert_eq!(v["error"], "something went wrong");
    }

    #[test]
    fn timeout_json_is_valid() {
        let v: serde_json::Value = serde_json::from_str("{\"error\":\"tool timeout\"}").unwrap();
        assert_eq!(v["error"], "tool timeout");
    }
}
