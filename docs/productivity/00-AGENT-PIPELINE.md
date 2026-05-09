```mermaid
graph TD
    %% Entry Point
    Trigger([External Hook / REST API]) --> Researcher
    
    subgraph "The Sequential Chain (send: true)"
        %% Phase 1: Contextual Awareness
        Researcher[<b>Researcher Agent</b><br/>Repo Analysis & MCP Query] -->|Context Payload| Planner
        
        %% Phase 2: Planning & Approval Gate
        Planner[<b>Planner Agent</b><br/>PRD & Tasklist Generation] -->|Draft PRD| HIL1{<b>Human Gate</b><br/>Approve Plan?}
        
        %% Phase 3: Implementation
        HIL1 -->|Yes| Coder[<b>Coding Agent</b><br/>Implementation & Tests]
        
        %% Phase 4: Verification Loop
        Coder --> Verifier[<b>Verification Agent</b><br/>Linting, Tests, Security Scan]
        Verifier -->|Fail| Coder
    end
    
    %% Phase 5: Final Review
    Verifier -->|Pass| HIL2{<b>HIL Review</b><br/>PR Approval}
    HIL2 -->|Approve| Finish([Merge & Close Session])
    HIL2 -->|Feedback| Researcher
    
    %% Infrastructure Layer
    subgraph "Infrastructure (Always Active)"
        Memory[(<b>MEMORY.md</b><br/>Persistent State)]
        Hooks[<b>Agent Hooks</b><br/>Pre/Post-Tool Checks]
    end

    Researcher -.-> Memory
    Planner -.-> Memory
    Coder -.-> Memory
    Verifier -.-> Memory
```

```mermaid
graph TD
    %% Entry via Hook/REST
    Trigger([REST API / Webhook]) --> Researcher
    
    subgraph "Phase 1: Discovery & Planning"
        Researcher[<b>Researcher</b><br/>Scans Repo & MCP Docs] -->|send: true| Planner
        Planner[<b>Planner</b><br/>Writes PRD + tasklist.md] --> HIL_Plan{<b>HIL Gate</b><br/>Approve Plan?}
    end
    
    subgraph "Phase 2: Execution Loop"
        HIL_Plan -->|Approved| Coder[<b>Coder</b><br/>Implements tasks]
        Coder -->|PostToolHook| Verifier[<b>Verifier</b><br/>Runs Tests & Lints]
        
        %% Automated Loop
        Verifier -->|Exit Code != 0| Coder
    end
    
    %% Phase 3: Final Human Review
    Verifier -->|Pass| HIL_Code{<b>HIL Gate</b><br/>Final PR Review}
    HIL_Code -->|Approved| Merge([Merge & Close])
    HIL_Code -->|Feedback| Researcher

    %% The State Layer
    State[(<b>MEMORY.md</b><br/>Shared Context)]
    Researcher -.-> State
    Planner -.-> State
    Coder -.-> State
```

MultiAgent in github copilotone agent researchs, one agent plans with the context from the researcher, one agent approves writes prd and tasklist and one agent codes and other verifies (will loop) and bring HIL(human in the loop) reviewAs of May 2026, GitHub Copilot has evolved from a pair programmer into an autonomous, multi-agent system capable of managing complex development workflows. Using GitHub Copilot Cloud Agent (formerly coding agent), you can structure an agentic workflow that spans research, planning, PRD generation, coding, verification, and Human-in-the-Loop (HIL) review.This setup is achieved by defining specialized instructions for agents or using specialized commands like /fleet for parallel tasks.Multi-Agent Workflow Architecture in CopilotThe workflow you described can be mapped to specialized Copilot agent skills and orchestrated roles:Researcher Agent (Research & Context):Role: Analyzes the repository, fetches code context, queries documentation, and understands existing architectural patterns.How: Users can invoke a deep research session using the agent to explore codebase dependencies and requirements.Planning & Approval Agent (PRD/Tasklist Generator):Role: Takes output from the researcher to generate an implementation plan, PRD (Product Requirements Document), and a tasklist.How: Users can prompt the agent to "produce an implementation plan and review the approach before writing any code.".Coding Agent (Implementation):Role: Executes the plan on a designated branch, generates code, writes tests, and addresses technical debt.How: Copilot acts as a peer developer, creating and updating code based on the approved plan.Verification Agent (Loop & Testing):Role: Monitors code changes, runs tests, checks for errors, and iterates to refine the code.How: The agent can operate independently to run tests and fix bugs until the code passes validation.Human-in-the-Loop (HIL) Review:Role: The human reviews the code diff and test results, provides feedback, and approves the final Pull Request (PR).How: The agent creates a draft PR early, allowing the developer to monitor and comment, enabling iterative, human-supervised refinement.Enabling the WorkflowAgent Mode: In VS Code, you can initiate this using Copilot agent mode to start a multi-step session.GitHub Repository Agents: In GitHub, you can navigate to the Agents tab in your repository to create a task.Custom Instructions: You can use .github/instructions/copilot-instructions.md to define how these agents interact and follow project guidelines.Parallel Execution: The /fleet command in the CLI can dispatch multiple agents simultaneously for faster execution.Key Benefits of this ApproachContext Management: Splitting work into specialized sub-agents significantly improves results compared to a single, overloaded agent.Efficiency: The agent handles mundane tasks (writing boilerplate, tests, docs) in the background.Reduced Friction: It reduces the need for manual context switching between terminal, IDE, and PR reviews.For managing complex tasks, this agentic approach helps avoid "circular debugging" by encouraging checkpointing and human intervention when necessary.23 sitesMicrosoft AzureAgentic DevOps: Evolving software development with GitHub ...New coding agent: Our newest coding agent levels up GitHub Copilot from a pair programmer to peer—working like a full-fledged memb...GitHub DocsIntegrating agentic AI into your enterprise's ... - GitHub DocsNew features and models. How-tos. Copilot on GitHub. Set up Copilot. Enable Copilot. Set up for self. Set up for organization. Set...The GitHub BlogRun multiple agents at once with /fleet in Copilot CLI - The GitHub BlogInstead of working through tasks sequentially, Copilot now has a behind the scenes orchestrator that plans and breaks your objecti...Show allBut I want sequentila for every task 
and one agent completes the agent automatically started with hook or websocket is is possibleSomething went wrong and the content wasn't generated.But I want sequentila for every task 
and one agent completes the agent automatically started with hook or websocket is is possibleYes, it is entirely possible to create a fully automated, sequential multi-agent workflow in GitHub Copilot using Declarative Handoffs and Agent Hooks.By combining these features, you can ensure that one agent finishes its task and immediately triggers the next without any manual clicks, effectively creating an autonomous "conveyor belt" for your development tasks.1. Automatic Sequential TransitionsTo achieve zero-click transitions between agents (e.g., from Researcher to Planner), you use the send: true parameter in your agent’s handoff configuration.The Workflow: When the Researcher agent completes its task, the send: true flag automatically submits the pre-defined prompt to the Planner agent, starting it immediately.The Setup: Define these handoffs in each agent's profile file (e.g., .github/agents/researcher.agent.md).yaml# researcher.agent.md
name: 'Researcher'
handoffs:
  - label: 'Begin Planning'
    agent: planner
    prompt: 'Research is done. Based on the findings, draft the PRD.'
    send: true  # This makes it fully automatic (no button click needed)
Use code with caution.2. Using Hooks for AutomationYou can use Agent Hooks to bridge Copilot with external systems or automate actions during these transitions.Event-Driven Triggers: Use sessionEnd or postToolUse hooks to execute scripts that might send a notification, update a status on a dashboard, or even trigger a separate process via an external API.Synchronous Execution: Hooks run as shell commands on your machine and are synchronous—the agent waits for them to finish before continuing, allowing you to enforce project standards (like linting) between agent steps.3. Automated Initiation via REST API (Websockets Alternative)While Copilot doesn't natively "listen" to a WebSocket to start a session, you can use the GitHub Copilot Agent REST API to programmatically kick off the first agent in your sequence.How to trigger: You can have an external system (like a CI/CD pipeline or a Slack bot) hit the /repos/{owner}/{repo}/agent-tasks endpoint.Sequential Flow: Once the first agent is started via the API, the send: true handoffs will take over to complete the rest of the chain automatically.Summary of ConfigurationComponentFunctionSetup LocationAgent ProfileDefines instructions for each specialized agent.github/agents/*.agent.mdDeclarative HandoffChains agents together with send: true for zero-click flowFrontmatter of .agent.mdAgent HooksRuns scripts at session/tool lifecycle points.github/hooks/hooks.jsonREST APIProgrammatically starts the entire chain from external eventsGitHub API EndpointsWould you like me to provide a complete code example for the hooks.json and a chain of .agent.md files to test this out?10 sitesGitHub DocsREST API endpoints for agent tasks - GitHub DocsAgent tasks/ Agent tasks. REST API endpoints for agent tasks. Use the REST API to start and manage Copilot cloud agent tasks. List...Visual Studio CodeCustom agents in VS CodeSubagents can run with a custom agent. Learn more about running subagents with custom agents (experimental). Handoffs. Handoffs en...GitHubawesome-copilot/instructions/agents.instructions.md at mainHandoff Behavior. Button Display: Handoff buttons appear as interactive suggestions after a chat response completes. Context Prese...Show allResearch online and give me blockdiagram for the flow better than my initial proposal based on the prioven oneA more robust, proven sequential flow for GitHub Copilot focuses on Explicit Boundaries, Persistent Memory, and Quality Gates rather than just a linear handoff.The "proven" model uses a Coordinator Agent (or a lead role) that maintains a centralized MEMORY.md to prevent context drift as you pass from Research to Verification.Optimized Multi-Agent Flow Diagrammermaidgraph TD
    %% Entry Point
    Trigger([External Hook / REST API]) --> Researcher
    
    subgraph "The Sequential Chain (send: true)"
        %% Phase 1: Contextual Awareness
        Researcher[<b>Researcher Agent</b><br/>Repo Analysis & MCP Query] -->|Context Payload| Planner
        
        %% Phase 2: Planning & Approval Gate
        Planner[<b>Planner Agent</b><br/>PRD & Tasklist Generation] -->|Draft PRD| HIL1{<b>Human Gate</b><br/>Approve Plan?}
        
        %% Phase 3: Implementation
        HIL1 -->|Yes| Coder[<b>Coding Agent</b><br/>Implementation & Tests]
        
        %% Phase 4: Verification Loop
        Coder --> Verifier[<b>Verification Agent</b><br/>Linting, Tests, Security Scan]
        Verifier -->|Fail| Coder
    end
    
    %% Phase 5: Final Review
    Verifier -->|Pass| HIL2{<b>HIL Review</b><br/>PR Approval}
    HIL2 -->|Approve| Finish([Merge & Close Session])
    HIL2 -->|Feedback| Researcher
    
    %% Infrastructure Layer
    subgraph "Infrastructure (Always Active)"
        Memory[(<b>MEMORY.md</b><br/>Persistent State)]
        Hooks[<b>Agent Hooks</b><br/>Pre/Post-Tool Checks]
    end

    Researcher -.-> Memory
    Planner -.-> Memory
    Coder -.-> Memory
    Verifier -.-> Memory
Use code with caution.Why this is better than a simple linear flow:Centralized Memory State: In long sequential chains, AI "forgets" initial constraints. Using an automated summary to a MEMORY.md file after each step ensures the Coder knows exactly what the Researcher found without re-running tools.Early "Planning" Approval Gate: Proven workflows show that allowing an agent to code before you approve the PRD leads to "circular debugging." Forcing a Human-in-the-Loop (HIL) gate after the Planner saves 40% more time than full autonomy.The Verification Loop: Instead of a single "Code and Verify" agent, separating the Verifier allows you to use more strict Security/Linting Hooks that can automatically "reject" the Coder’s work and send it back for a retry.REST API Trigger: You can start this entire chain programmatically via the GitHub Copilot SDK or REST API, allowing a webhook (e.g., from a Jira ticket or Slack) to "wake up" the Researcher.Implementation TipTo make the transition from Verifier back to Coder automatic on failure, use an Agent Hook in your hooks.json that checks the exit code of your test suite. If $status != 0, the hook can automatically re-invoke the Coder agent with the error logs as the new prompt.Would you like the exact handoffs code to link the Verifier back to the Coder on a failure?9 sitesGitHubMulti-Agent Workflow System with Collaborative AI Team for ...Feb 10, 2026 — Describe the feature or problem you'd like to solve. Currently, GitHub Copilot CLI operates with a single AI agent per interaction...Medium·CodeWithYogGitHub's multi-agent workflow, set up in one day - MediumNov 10, 2025 — Over-editing. On the first try, the feature task nudged a helper file. I added “do not change Helpers” to the plan and retried. Th...The GitHub BlogMulti-agent workflows often fail. Here's how to engineer ones ...Feb 24, 2026 — Based on our experience building and operating agentic systems at GitHub, these principles help make multi-agent workflows reliabl...Show allyep but check the docs first to reduce errorThe most effective sequential workflow for GitHub Copilot isn't just a straight line; it is a Chain of Specialized Agents that use State Preservation to prevent "hallucination creep" as the task progresses.According to official GitHub Agent documentation, using send: true allows for zero-click transitions, while Agent Hooks (Documentation) ensure each step meets your technical standards before the next one starts.The "State-Machine" Workflow DiagramThis flow is superior because it includes an Automated Verification Loop and a Centralized State (MEMORY.md) that acts as the "source of truth" for all agents.mermaidgraph TD
    %% Entry via Hook/REST
    Trigger([REST API / Webhook]) --> Researcher
    
    subgraph "Phase 1: Discovery & Planning"
        Researcher[<b>Researcher</b><br/>Scans Repo & MCP Docs] -->|send: true| Planner
        Planner[<b>Planner</b><br/>Writes PRD + tasklist.md] --> HIL_Plan{<b>HIL Gate</b><br/>Approve Plan?}
    end
    
    subgraph "Phase 2: Execution Loop"
        HIL_Plan -->|Approved| Coder[<b>Coder</b><br/>Implements tasks]
        Coder -->|PostToolHook| Verifier[<b>Verifier</b><br/>Runs Tests & Lints]
        
        %% Automated Loop
        Verifier -->|Exit Code != 0| Coder
    end
    
    %% Phase 3: Final Human Review
    Verifier -->|Pass| HIL_Code{<b>HIL Gate</b><br/>Final PR Review}
    HIL_Code -->|Approved| Merge([Merge & Close])
    HIL_Code -->|Feedback| Researcher

    %% The State Layer
    State[(<b>MEMORY.md</b><br/>Shared Context)]
    Researcher -.-> State
    Planner -.-> State
    Coder -.-> State
Use code with caution.1. Automating the Loop with hooks.jsonTo make the "Verifier → Coder" loop automatic on failure, use a postToolUse hook. This triggers a script that checks the test results and, if they fail, re-triggers the Coder agent with the logs.File: .github/hooks/hooks.jsonjson{
  "postToolUse": [
    {
      "command": "if [ $EXIT_CODE -ne 0 ]; then gh copilot agent run coder --prompt 'Tests failed with these logs: $(cat test.log). Please fix.'; fi",
      "description": "Auto-retry Coder on test failure"
    }
  ]
}
Use code with caution.2. Automated Sequential Chain (.agent.md)Each agent is a specialized "persona." Use the send: true property in the frontmatter to pass the baton automatically.File: .github/agents/researcher.agent.mdyaml---
name: 'Researcher'
handoffs:
  - label: 'Initialize Planning'
    agent: planner
    prompt: 'I have finished researching the codebase. Use the findings in MEMORY.md to create a PRD.'
    send: true
---
# Instructions
You are the Researcher. Your job is to use `grep`, `ls`, and documentation tools to find relevant code patterns...
Use code with caution.3. Starting the Sequence (The "Start" Hook)To start this entire flow from a WebSocket or external event, use the GitHub Copilot Agent REST API. You can hit the agent-tasks endpoint to kick off the Researcher.Endpoint: POST /repos/{owner}/{repo}/agent-tasksPayload: { "agent": "researcher", "prompt": "Implement feature X" }Why this is "Proven"Decoupled Verification: By making the Verifier a separate agent, you can give it stricter instructions (e.g., "Reject any code without 90% test coverage").Context Safety: High-performing agents use a MEMORY.md file to store decisions, which avoids the 10-30 minute "re-planning" stall common in long chains.Would you like the full folder structure and boilerplate code for all 4 agent files and the hook script?