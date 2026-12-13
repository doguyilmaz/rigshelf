# Assistant and AI editing

AI is optional. You can scan, import, update and set up projects without choosing a model.

## Choose a Provider

Open **Settings → AI providers**. Under **Which model does what**, choose a Provider and model for **Assistant chat**, **Fix with AI** and **Creating assets**. For example, use a small local model for quick edits and a different model to write Skills.

- **Agent CLIs** use your existing login. Rigshelf lists Claude Code, Codex, OpenCode, Antigravity (`agy`), Grok CLI, Kiro and Gemini CLI. Check **Providers on this machine** for availability and limitations.
- **Anthropic, OpenAI, Gemini and OpenRouter** use API keys. Save a key in the system keychain under **API keys** or supply it through the environment.
- **Ollama** uses your running service and installed models. Check where the service routes requests before sending private content.

A Provider answers requests. The [agent you select in setup](COMPATIBILITY.md) determines where project files go. You can use different tools for each.

## Ask about your Library

Open **Assistant**, choose a project if relevant and attach a file or Skill with the paperclip. When there are multiple copies, choose the one you mean. Try asking which parts of a Skill overlap with the project's instructions.

The selected Provider receives your message, relevant Library context, attachments and selected project details. Rigshelf saves Assistant conversations locally. You can delete them from the conversation list. Your Provider's usage limits, billing and data policies still apply.

## Create something in chat

Describe what you need and refine it in the conversation. Review the proposal before saving.

- **Skill** — check the instructions and category. Save to the Library or also install it for selected agents.
- **MCP server** — check the command or URL and use environment references for credentials.
- **Plugin** — choose **Review and create**, check the included Skills and select the destination project. Rigshelf writes a folder under `plugins` with Claude and Codex manifests. Install it through your agent.

## Edit existing text

In Assistant, open **Review** on a proposed edit. Compare the text and select **Apply edit** if you want to keep it.

In the file editor, **Improve with AI** uses the **Fix with AI** model. Give a specific instruction such as “Keep the build commands and shorten the introduction.” Read the result before saving.

## Use a connected agent

Some editors also offer **Start with AI**. In these panels, **Use draft** fills the form. Saving is a separate step.

Choose **Current Agent · MCP** to answer a waiting draft from a [connected session](MCP.md). Ask that agent to check pending drafts and propose a response. Return to the editor to review it. A default read/plan connection is enough.
