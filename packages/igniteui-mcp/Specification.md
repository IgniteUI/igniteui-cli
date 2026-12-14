# IgniteUI-CLI MCP Server Specification

## Version: 1.4.0
## Date: March 19, 2026

## Overview
The IgniteUI-CLI MCP (Model Context Protocol) Server provides programmatic access to Ignite UI documentation and API references, enabling AI assistants, development tools, and automation systems to interact with Ignite UI projects through a standardized protocol.

The IgniteUI-CLI MCP Server solves the "Context Gap" encountered by AI models when working with custom or rapidly evolving UI libraries. By leveraging either a bundled SQLite documentation database or a structured backend exposed via `/api/docs/...`, the server transforms curated docs and metadata into actionable knowledge, allowing an AI to understand not just what APIs and components exist, but how to implement them according to specific framework standards.

## Target Users
- AI coding assistants (GitHub Copilot, Claude, etc.)

## Use Cases
- ### Automatic Component Discovery
An engineer asks, "How do I add a multi-select filter to the Grid?" The AI uses the server to search IgniteUI docs repositories, identifies the specific "Filtering" component in the relevant framework, and retrieves its latest usage patterns.

- ### Cross-Framework Migration
A developer needs to port a feature from an existing Angular project to a new React project. The AI uses the server to compare the Interface definitions and Input properties of the Angular component against the React equivalent, ensuring a feature-parity migration.

- ### Modifying Existing App
A developer wants to update or extend a large-scale sample application (for example, one of the more complex sample apps generated locally from AppBuilder). The AI can analyze the app structure, suggest component upgrades, and automate refactoring tasks.

- ### Starting New App from Scratch
A user needs to create a brand new application. The AI guides the user through project setup, component selection, and best practices, leveraging Ignite UI CLI and design system recommendations.

- ### Migrating from Old Ignite UI Libraries
A team is migrating an application built with legacy Ignite UI component libraries to the latest versions. The AI identifies deprecated APIs, maps old components to new equivalents, and generates migration steps.

- ### Migrating from Other Vendor Components
A company is converting an app built with a different vendor's UI components to Ignite UI. The AI analyzes the existing codebase, suggests Ignite UI replacements, and automates as much of the migration as possible.

- ### Building App from Figma Design
A designer provides a Figma file. The AI interprets the design, recommends matching Ignite UI components, and scaffolds the initial app layout to accelerate development.

- ### Converting App from One Framework to Another
A developer needs to port an application from one framework (e.g., Angular) to another (e.g., React or Blazor). The AI assists by mapping components, translating patterns, and ensuring feature parity across frameworks.

# Technical Description of Tools
The server exposes six core tools built using the `@modelcontextprotocol/sdk` and validated via Zod schemas.

## Tool Summary

```
1. list_components         → Browse available component docs by framework
2. get_doc                 → Retrieve full markdown doc for a specific component
3. search_docs             → Full-text search across docs for a framework
4. get_project_setup_guide → Return official setup guidance for a framework
5. search_api              → Search API entries by keyword or partial name
6. get_api_reference       → Retrieve full API reference for a known component
```

## Tool Definitions

### **list_components**
**Purpose**: Lists available Ignite UI component docs, optionally filtered by keyword.

**Logic**:
- In remote mode, calls `GET /api/docs?framework=<framework>[&filter=<keyword>]` on the docs backend
- In local mode, queries the bundled docs database
- Filter matches against filename, component name, `toc_name`, keywords, and summary fields

**Schema**:
- `framework`: Enum (angular|react|blazor|webcomponents) — required
- `filter`: String (optional keyword to narrow results)

**Return**: Formatted text. Each result includes the display name, the doc name to pass to `get_doc`, the summary when available, and a premium marker when applicable.

### **get_doc**
**Purpose**: Returns the full Markdown content of a specific Ignite UI component doc.

**Logic**:
- In remote mode, calls `GET /api/docs/<framework>/<name>` on the docs backend
- In local mode, retrieves the doc from the bundled docs database
- On HTTP 200: returns the raw Markdown body as a text content item
- On HTTP 404: does **not** throw or propagate an exception — returns a structured MCP tool-level error response (see Error Response Contract below)
- On any other HTTP error status: throws, which the MCP transport surfaces as an unhandled tool error
- In local mode, successful responses reconstruct YAML frontmatter including `component`, `toc_name`, `keywords`, `summary`, and `premium` when present
- In local mode, adds a `package` line after `component` with the package and version of the doc's components in the bundled API reference (e.g. `package: igniteui-react-grids@19.9`); omitted when none of them is in the API reference. Remote-mode responses carry no `package` line, because the backend returns the doc body without frontmatter

**Schema**:
- `framework`: Enum (angular|react|blazor|webcomponents) — required
- `name`: String — doc name without `.md` extension, e.g. `"grid-editing"` or `"accordion"` — required

**Return**: Full Markdown content of the requested doc.

#### Error Response Contract

A missing doc produces a **tool-level error** — The MCP response envelope has `isError: true` and a single `text` content item:

```
Transport layer:  HTTP 200 OK  (the MCP call itself succeeded)
MCP envelope:     { isError: true, content: [{ type: "text", text: "..." }] }
```

The `text` field follows this exact template:

```
Doc "<name>" not found for framework "<framework>". Use list_components to see available docs.
```

**Example** — calling `get_doc("angular", "grid-virtual-scrolling")` when the doc does not exist:

```json
{
  "isError": true,
  "content": [
    {
      "type": "text",
      "text": "Doc \"grid-virtual-scrolling\" not found for framework \"angular\". Use list_components to see available docs."
    }
  ]
}
```
### **search_docs**
**Purpose**: Full-text search across Ignite UI docs for a specific framework. Returns the top 20 results with excerpt snippets.

**Logic**:
- Sanitizes the query by removing special FTS characters (`"`, `(`, `)`, `{`, `}`, `[`, `]`, `:`, `@`)
- Preserves hyphenated terms and trailing `*` for prefix search
- Wraps non-prefix terms in quotes joined with `OR`
- In remote mode, calls `GET /api/docs/search?framework=<framework>&query=<sanitized>` on the docs backend
- In local mode, executes an FTS query against the bundled docs database
- Returns an empty-query message immediately if the input is blank

**Schema**:
- `query`: String — supports prefix matching (e.g. `"grid*"`) — required
- `framework`: Enum (angular|react|blazor|webcomponents) — required

**Return**: Formatted text with up to 20 ranked results. Each result includes the display name, the doc name to pass to `get_doc`, the summary when available, and an excerpt with matches highlighted.

### **get_project_setup_guide**
**Purpose**: Returns the official Ignite UI project setup guidance for a framework.

**Logic**:
- For Angular, React, and Web Components, returns the bundled CLI setup and template guidance
- For Blazor, returns a composed response that starts with a `dotnet new` / run guide and appends the relevant documentation sections when available
- This tool is read-only: it does not create files, run commands, or modify the workspace

**Schema**:
- `framework`: Enum (angular|react|blazor|webcomponents) 

**Return**: Markdown setup guidance only. The response contains installation, scaffolding, and next-step instructions for the selected framework.

### **search_api**
**Purpose**: Search Ignite UI API entries by keyword, feature, or partial component name across all four platforms. Returns up to 10 results ranked by match count.

**Logic**:
- Searches against component names, keywords, API type, and document content
- Omitting `platform` searches all four supported platforms simultaneously
- Results are ranked by match count; each result includes the exact component name, platform tag, API type (class/interface/directive/enum), match count, keyword list, and a content excerpt

**Schema**:
- `query`: String — keyword, partial name, or feature description; max 256 characters — required
- `platform`: Enum (angular|react|webcomponents|blazor) — optional; omit to search all platforms

**Constraints**:
- Output is text, not structured JSON
- Returns an empty-query message immediately if the input is blank

**Return**: Up to 10 ranked text results, each tagged with the package and version it describes (e.g. `igniteui-react-grids@19.9`). Use the exact `component` name and `platform` from a result to call `get_api_reference`.

### **get_api_reference**
**Purpose**: Retrieve the full API reference for one Ignite UI component or class. Supports Angular, React, Web Components, and Blazor. Component name matching is case-insensitive.

**Logic**:
- Requires the exact component name (obtained from user code or an `search_api` result)
- Accepts an optional `section` parameter to retrieve a subset of the API and reduce response size
- Accepts an optional `member` parameter to return a single property, method or event line; the lookup also covers the component's base types, so inherited members are found, and it takes precedence over `section`
- A full entry lists the members the type declares itself; when it inherits more, the entry has an `Extends:` line and ends with a note naming the base types that hold the rest
- Returns `isError: true` with a prompt to use `search_api` if the component is not found, or if `member` is not found on the component or its base types
- If an exact case-sensitive match is not found, performs a case-insensitive lookup within the selected platform before returning an error

**Schema**:
- `component`: String — exact component or class name; max 128 characters — required
- `platform`: Enum (angular|react|webcomponents|blazor) — required
- `section`: Enum (all|properties|methods|events) — optional; defaults to `all`
- `member`: String — property, method or event name; max 128 characters — optional

**Return**: A `Package: <name>@<version>` line naming the release the entry was read from, an `Also in:` line when other packages ship the same name (their definition can differ), then formatted Markdown for the requested API entry. The full entry (`section="all"`) includes the class/interface summary, properties with types and descriptions, methods with signatures, and events.

#### Error Response Contract

A not-found component produces a **tool-level error** — not an exception propagated to the transport. The MCP response envelope has `isError: true` and a single `text` content item:

```
Transport layer:  HTTP 200 OK  (the MCP call itself succeeded)
MCP envelope:     { isError: true, content: [{ type: "text", text: "..." }] }
```

The `text` field follows this exact template:

```
API reference for "<component>" not found in <Platform Display Name>. Use search_api to find available components.
```

#### Typical Workflow

```
search_api(query, platform?)                → discover exact component name and platform
get_api_reference(component, platform)      → retrieve full API reference
```

## Architecture

### Communication Layer
The server communicates via Standard Input/Output (stdio), allowing it to run as a local process.

### Operating Modes
- **Local mode (default)**: uses a bundled SQLite database with full-text search for docs and locally loaded API models
- **Remote mode**: proxies documentation requests to a backend API when started with `--remote <url>`

## Deployment Guide
To deploy this server:

Build: Compile the TypeScript source into the `dist/` directory.

**VS Code** → `.mcp.json` in the workspace root

```json
{
  "mcpServers": {
    "igniteui-cli": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@igniteui/mcp-server"]
    }
  }
}
```

**Cursor** → `.cursor/mcp.json`

```json
{
  "mcpServers": {
    "igniteui-cli": {
      "command": "npx",
      "args": ["-y", "@igniteui/mcp-server"]
    }
  }
}
```

**Claude Desktop** → `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS)
or `%APPDATA%\Claude\claude_desktop_config.json` (Windows)

```json
{
  "mcpServers": {
    "igniteui-cli": {
      "command": "npx",
      "args": ["-y", "@igniteui/mcp-server"]
    }
  }
}
```
