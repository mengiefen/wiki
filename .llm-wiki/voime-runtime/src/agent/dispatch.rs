use crate::tools::Tool;
use voime_llm::tool_types::ToolCall;

pub fn dispatch(
    tools: &[Box<dyn Tool>],
    call: &ToolCall,
    project_root: Option<&std::path::Path>,
) -> String {
    match tools.iter().find(|tool| tool.spec().name == call.name) {
        None => format!("Error: unknown tool '{}'", call.name),
        Some(tool) => tool
            .execute(&call.arguments, project_root)
            .unwrap_or_else(|error| format!("Error: {error}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use anyhow::Result;
    use voime_llm::tool_types::ToolSpec;

    struct EchoTool;

    impl Tool for EchoTool {
        fn spec(&self) -> ToolSpec {
            ToolSpec {
                name: "echo".into(),
                description: "Echo tool".into(),
                parameters: serde_json::json!({"type":"object"}),
            }
        }

        fn execute(
            &self,
            arguments: &str,
            _project_root: Option<&std::path::Path>,
        ) -> Result<String> {
            Ok(arguments.to_string())
        }
    }

    #[test]
    fn dispatches_matching_tool() {
        let tools: Vec<Box<dyn Tool>> = vec![Box::new(EchoTool)];
        let call = ToolCall {
            id: "1".into(),
            name: "echo".into(),
            arguments: "{\"value\":1}".into(),
        };

        let result = dispatch(&tools, &call, None);
        assert_eq!(result, "{\"value\":1}");
    }

    #[test]
    fn reports_unknown_tools() {
        let tools: Vec<Box<dyn Tool>> = vec![Box::new(EchoTool)];
        let call = ToolCall {
            id: "1".into(),
            name: "missing".into(),
            arguments: "{}".into(),
        };

        let result = dispatch(&tools, &call, None);
        assert_eq!(result, "Error: unknown tool 'missing'");
    }
}
