
## Ignite UI CLI

<!-- Badges section here. -->
![Node.js CI](https://github.com/IgniteUI/igniteui-cli/workflows/Node.js%20CI/badge.svg)
[![Coverage Status](https://coveralls.io/repos/github/IgniteUI/igniteui-cli/badge.svg)](https://coveralls.io/github/IgniteUI/igniteui-cli)
[![npm version](https://badge.fury.io/js/igniteui-cli.svg)](https://badge.fury.io/js/igniteui-cli)
[![Discord](https://img.shields.io/discord/836634487483269200?logo=discord&logoColor=ffffff)](https://discord.gg/39MjrTRqds)

Quickly create projects, including [Ignite UI for Angular](https://www.infragistics.com/products/ignite-ui-angular) and [Ignite UI for Web Components](https://www.infragistics.com/products/ignite-ui-web-components), for a variety of frameworks.

## Overview
### Features:
- Create project structure
- Add views with Ignite UI components (e.g. Combo, Grid or Chart)
- Add scenario based templates with multiple components (e.g. a dashboard)
- Build and install npm packages
- Select a theme, support for custom themes coming soon
- Step by step guide

### Supported frameworks
 * Angular
 * React
 * Web Components
 * Blazor
 * jQuery

### Prerequisites
The repository houses multiple packages and orchestrates building and publishing them with [lerna](https://github.com/lerna/lerna) and [npm workspaces](https://docs.npmjs.com/cli/using-npm/workspaces).

To build the repository locally you only need Node.js (CI uses 24.x and 26.x) and the npm that ships with it. Install the dependencies from the repository root with `npm ci`, which installs exactly what `package-lock.json` records. Use `npm install` only when you are changing dependencies, since it can rewrite the lockfile.

### Packages
This monorepo contains several packages that combine into the `igniteui-cli`:

| Package | Description | Location |
|-----|-----|-----|
| [@igniteui/cli-core](https://www.npmjs.com/package/@igniteui/cli-core) | Contains the core functionality of the cli tool | [packages/core](./packages/core) |
| [@igniteui/angular-templates](https://www.npmjs.com/package/@igniteui/angular-templates) | Contains the template definitions for Angular components | [packages/igx-templates](./packages/igx-templates) |
| [@igniteui/angular-schematics](https://www.npmjs.com/package/@igniteui/angular-schematics) | IgniteUI CLI implementation to be used with Angular CLI's schematics engine | [packages/ng-schematics](./packages/ng-schematics) |
| [igniteui-cli](https://www.npmjs.com/package/igniteui-cli) | Standalone IgniteUI CLI tool for React, Blazor, Angular, jQuery and Web Components | [packages/cli](./packages/cli) |
| [@igniteui/mcp-server](https://www.npmjs.com/package/@igniteui/mcp-server) | MCP server providing AI assistants with Ignite UI documentation and API reference | [packages/igniteui-mcp/igniteui-doc-mcp](./packages/igniteui-mcp/igniteui-doc-mcp) |

## Table of Contents

* [Installation](#installation)
* [Usage](#usage)
  * [Step by step](#step-by-step)
  * [List available commands](#list-the-available-commands)
  * [Generating Projects and adding components](#generating-projects-and-adding-components)
  	* [Generate Ignite UI for Angular project](#generate-ignite-ui-for-angular-project)
	* [Generate Ignite UI for React project](#generate-ignite-ui-for-react-project)
	* [Adding components](#adding-components)
  * [Build and run](#build-and-run)
  * [Search the docs](#search-the-docs)
  * [Check your setup](#check-your-setup)
* [Configure AI Tooling](#configure-ai-tooling)
* [MCP Server](#mcp-server)
  * [Using with AI Assistants](#using-with-ai-assistants)
  * [Testing with MCP Inspector](#testing-with-mcp-inspector)
* [Schematics](#schematics)
  * [Schematic Definitions](#schematic-definitions)
* [Contribution](#contribution)

## Installation

Install the npm package as a global module:

```bash
npm install -g igniteui-cli
```

## Usage
The main entry point is `igniteui` and is also aliased as `ig`. Both can be used interchangeably to call available commands. Check out our [Wiki documentation](https://github.com/IgniteUI/igniteui-cli/wiki) for more details.

### Step by step
To get a guided experience through the available options, simply run:

```bash
ig
```
![](assets/igniteui-cli.gif)


Upon creation, project will be automatically loaded in the default browser.
**NOTE**: If that doesn't happen the port may be already in use. Ports vary for different project types, see the description for the [`ig start`](https://github.com/IgniteUI/igniteui-cli/wiki/Start) command for details on default ports.


### List the available commands.

```bash
ig help
```
### Generating projects and adding components

Create a new project passing name, framework and style theme.
```bash
ig new <project name> --framework=<framework> --type=<proj-type> --theme=<theme>
```
This will create the project and will install the needed dependencies.

Parameters besides name are optional. Framework defaults to "angular", project type defaults to the first available in the framework and theme to the first available for the project. For more information visit [ig new](https://github.com/IgniteUI/igniteui-cli/wiki/New) Wiki page.

#### Generate Ignite UI for Angular project

To create a new project with Ignite UI for Angular use [ig new](https://github.com/IgniteUI/igniteui-cli/wiki/New#creating-ignite-ui-for-angular-applications) by specifying `angular` as framework, and optionally `igx-ts` as project type and selecting one of the [project templates](https://github.com/IgniteUI/igniteui-cli/wiki/New#arguments):
```bash
ig new "IG Project" --framework=angular --type=igx-ts --template=side-nav
```
The project is created with the Angular CLI (`ng new`, then `ng add igniteui-angular`), so this needs network access and always installs the project's packages: `--skip-install` has no effect for Angular projects.

#### Generate Ignite UI for React project

To create a new project with Ignite UI for React use [ig new](https://github.com/IgniteUI/igniteui-cli/wiki/New#creating-ignite-ui-for-react-applications-v400) by specifying `react` as framework and `igr-ts` as project type:
```bash
ig new "IG Project" --framework=react --type=igr-ts
```
#### Generate Ignite UI for Web Components project

To create a new project with Ignite UI for Web Components use [ig new](https://github.com/IgniteUI/igniteui-cli/wiki/New#creating-ignite-ui-for-web-components-applications) by specifying `webcomponents` as framework:
```bash
ig new "IG Project" --framework=webcomponents
```

#### Adding components
Once you have created a project, at any point you can add additional component templates using [ig add](https://github.com/IgniteUI/igniteui-cli/wiki/Add). Running the command without parameters will guide you through the available templates:

```bash
ig add
```
Add a new component or template to the project passing component ID and choosing a name.

```bash
ig add <component/template> <component_name>
```

The ID matches either a component ("grid", "combo", "text-editor", etc) or a predefined template. Predefined templates are framework/project specific and can provide predefined views with either multiple components or fulfilling a specific use case like "form-validation", "master-detail" and so on.

For full list of supported templates in the current project you can simply run [ig list](https://github.com/IgniteUI/igniteui-cli/wiki/List) command:
```bash
ig list
```

#### Adding templates from a registry
A team can keep its own view templates in a registry and add them like the built-in ones. A registry is either a GitHub repository or any HTTPS host. Give it a namespace once:
```bash
ig registry add @acme "https://templates.acme.com/r/{name}.json"
ig registry add @team github:acme/ig-templates --ref v2
```
The quotes keep PowerShell from taking `{name}` out of the address. PowerShell also drops an argument that starts with `@`, so there write the namespace without it (`ig registry add acme "https://..."`, `ig list --registry acme`) or in quotes (`"@acme"`); `@acme/orders-grid` needs neither.

Then list its templates and add one by `@namespace/template`:
```bash
ig list --registry @acme
ig add @acme/orders-grid orders
```
`ig add` shows where the template comes from, the files it creates and the packages it installs, and asks before writing anything. Pass `--yes` to skip the question, which is required where the CLI cannot ask (CI, scripts, AI agents). A template can only create new files inside the project; `node_modules` and dot files and folders are refused. The exceptions are `.env.example`, `.env.sample`, `.env.template` and `.gitkeep` in any folder, and the issue and pull request templates of GitHub (`.github/ISSUE_TEMPLATE/*.md` and `*.yml`, `.github/PULL_REQUEST_TEMPLATE.md`, `.github/PULL_REQUEST_TEMPLATE/*.md`). They are marked `(hidden)` in the list, and one the project already has is kept and listed as `SKIP`. Workflows and every other file of `.github` are refused. So are files with an ordinary name that a tool reads on its own: `package.json`, lock files, `tsconfig.json` and `jsconfig.json` (also as `tsconfig.app.json`), `binding.gyp`, `AGENTS.md`, `CLAUDE.md` and `GEMINI.md` (also as `AGENTS.override.md` or `CLAUDE.local.md`) and the configuration of formatters and linters (`prettier.config.js`, `eslint.config.js`, `stylelint.config.js`, `postcss.config.js`, `lint-staged.config.js`) in any folder, and other tool configuration (`*.config.js`, `.ts` or `.json`, `*.conf.js`, `gulpfile.js`) and CI pipeline files outside `src/`. `nodemon.json`, `lefthook.yml` and `ignite-ui-cli.json` are refused in any folder. When the packages of the project are not installed yet, the packages of a template are only added to `package.json`, and the list says so. A link in the project is no way around these rules: a file is checked at the place it would end up, and nothing is written when a file the command rewrites (the routes, a module, `package.json`, `ignite-ui-cli.json`) is a link out of the project. A package is a name with an optional version from the npm registry; an archive such as `ui@payload.tgz` or a folder such as `ui@.` is refused. A React or Web Components view needs the file its route imports, `src/app/__path__/__filePrefix__.tsx` (or `.ts`, `.jsx`, `.js`), unless it is added with `--skip-route`.

Registries are stored under `registries` in `ignite-ui-cli.json`; `ig registry add --global` keeps them for every project, and `ig registry list` and `ig registry remove <namespace>` manage them. Templates from a registry are supported in Angular, React and Web Components projects. In an Angular project the schematic takes them too: `ng g @igniteui/angular-schematics:component @acme/orders-grid orders`.

Behind a proxy, registry requests follow the `HTTPS_PROXY` and `NO_PROXY` environment variables (Node 24.14 or newer; on an older version also set `NODE_USE_ENV_PROXY=1`). The `proxy` and `https-proxy` settings of npm are not read.

A private registry needs headers or, on GitHub, a token:
```bash
ig registry add @acme "https://templates.acme.com/r/{name}.json" --global --header 'Authorization: Bearer ${ACME_TEMPLATES_TOKEN}'
```
`${NAME}` in a header value is read from the environment on each request, so the secret stays out of the file; the single quotes keep the shell from filling it in. In cmd.exe use double quotes for the header instead. An address with a query string, which can hold a key or a signature, is also saved with `--global` only, and the query is not printed. Headers are saved in the global configuration and read from there only: `headers` in a project's `ignite-ui-cli.json` are refused, since that file comes with the repository. They are sent to the host they were saved for and not after a redirect to another one. For a private GitHub repository set `GH_TOKEN` or `GITHUB_TOKEN`, or save an `Authorization` header with the registry; the token is sent to `api.github.com` only.

A GitHub registry has a `registry.json` at its root and one template folder per item (`template.json` and `files/`, the layout `ig generate template` creates). An HTTPS registry serves `registry.json` and one JSON file per item, each at the URL with `{name}` replaced:
```json
{ "items": [{ "id": "orders-grid", "name": "Orders grid", "description": "Orders with filtering", "framework": "react", "projectType": "igr-ts", "version": "1.2.0" }] }
```
```json
{
  "id": "orders-grid", "name": "Orders grid", "framework": "react", "projectType": "igr-ts", "version": "1.2.0",
  "packages": ["igniteui-react-grids"],
  "files": [{ "path": "src/app/__path__/__filePrefix__.tsx", "content": "..." }]
}
```
Binary files set `"encoding": "base64"`. In a GitHub `registry.json` an item may name its folder with `path`; the folder is the `id` otherwise. An entry or item may set `"type"`; without it, or with `"template"`, it is a template, and entries of any other type are skipped.

An item may name the package versions it was written for with `"requires": { "igniteui-react": "^19.0.0" }`. `ig add` warns when the project has another version and still adds the template.

Angular items list what the new component imports under `dependencies`, the way the built-in templates do. Each entry holds class names and the package they come from; `<%=igxPackage%>` stands for the Ignite UI for Angular package the project uses:
```json
"dependencies": [{ "import": ["IgxGridComponent"], "from": "<%=igxPackage%>", "standalone": true }]
```
Placeholders such as `<%=ClassName%>` in a file are replaced as text; template code (`<% %>`) in a registry item is never run.

A registry can also hold templates for a framework or component library the CLI has no templates for, such as Vue. Such an item sets `"framework": "custom"` and a `projectType` label the registry chooses (`vue-ts`, for example), and is added only to a project whose `ignite-ui-cli.json` has the same `framework` and `projectType`. Its files are written with the placeholders replaced (`__path__`, `__filePrefix__`, `__ClassName__` in paths; `$(name)`, `$(ClassName)`, `$(filePrefix)`, `$(path)`, `$(camelCaseName)` in content) and nothing else in the project is changed: no route is registered. An item can say what is left to do in `"notes"`, a short text `ig add` prints after adding it.

#### Creating a project from a registry
A registry can hold project templates as well, for Ignite UI projects or for any other framework. Add the registry to the global configuration, since there is no project yet, and name the template:
```bash
ig registry add @acme github:acme/ig-templates --global
ig list --registry @acme
ig new my-app --template @acme/vue-starter
```
`ig new` shows where the template comes from and asks before it creates the folder. A project template is a whole project, so the list also names what can act on its own in it: the scripts that run when packages are installed, package manager configuration such as `.npmrc`, CI workflows, git hooks, editor configuration, AI agent configuration and instructions (`AGENTS.md`, `CLAUDE.md`, `.cursorrules`, `.github/copilot-instructions.md`), native builds (`binding.gyp`), and packages that do not come from the npm registry, in `package.json`, its `overrides` or a `package-lock.json`. A project template is for `angular`, `react`, `webcomponents` or `custom`. A script is shown whole, with its line breaks written as `\n`. Nothing of a template is run by the CLI itself. The registry's address is saved in the new project's `ignite-ui-cli.json`, unless it has a query string, which can hold a credential. Installing the packages is asked separately, because that is the step that runs the template's scripts. `--yes` answers both questions and is required where the CLI cannot ask; add `--skip-install` to leave the install out.

The new project's `ignite-ui-cli.json` records the template and the registry's address (never its headers), so `ig add @acme/<template> <name>` works in it for everyone who clones it. With a registry in the global configuration, the `ig new` wizard offers "From a template registry" next to the frameworks.

In a project of another framework the other commands use the project's own npm scripts: `ig start` runs `dev`, or `start` when there is no `dev` (`--port` is passed on only when given), `ig build` installs the packages and runs `build`, `ig test` runs `test`. `ig list` and `ig add` without arguments list the templates the configured registries have for the project. `ig upgrade-packages` and `ig ai-config` do not apply to such a project and say so.

#### Publishing a registry
A registry is built from a folder with one folder per template, each with a `template.json` and a `files/` folder. `ig generate template` creates such a folder:
```bash
ig generate template "Orders grid" --framework react --skip-config
ig registry validate .
```
`ig registry validate` runs the checks `ig add` applies and lists every problem; it exits with code 1 when there is one, so it can run in CI. With a namespace (`ig registry validate @acme`) it fetches and checks every template of a configured registry.

- **On GitHub:** run `ig registry build --index-only` in the folder and commit the `registry.json` it writes next to the template folders. The repository is the registry: `ig registry add @team github:acme/ig-templates`.
- **On any HTTPS host:** run `ig registry build --out public/r` and upload the folder to static storage. It holds `registry.json` and one JSON file per template, and a build into the same folder removes the file of a template that is gone; the registry address is the folder's URL followed by `/{name}.json`.

A registry can also hold project templates. A project template is a folder of the same shape whose `template.json` sets `"type": "project"` and whose `files/` folder is the whole project. It may contain dot files and dot folders, but not `.git`, `node_modules` or an `ignite-ui-cli.json` at its root, and it may be larger than a view template (1000 files, 20 MB). `"placeholders": false` marks a tree that is used as it is. `ig registry build` and `validate` handle project templates, and `ig list --registry` lists them in their own group; `ig add` refuses them. In a tree with placeholders, `$(name)`, `$(dash-name)` and `$(ClassName)` in text files, and `__name__` and `__dash-name__` in paths, are replaced with the project name.

`build` writes nothing when a template has a problem. Text files are published as text and have their placeholders replaced. `.png`, `.jpg`, `.jpeg`, `.gif`, `.bmp` and `.ico` files, and any file that is not UTF-8 text (a font, for example), are copied as they are. A template's `id` is lowercase letters, numbers and dashes, and it needs a `version`.

### Build and run
```bash
ig build
ig start
```

### Search the docs
`ig doc` searches the documentation bundled with the CLI and prints the results in the terminal. The framework is detected from the current project; pass `-f` outside a project.
```bash
ig doc "row editing"                 # ranked results with the name of each doc
ig doc --read grid-row-editing       # print one doc by the name from the results
ig doc "row editing" -f react --limit 5
ig doc grid --open                   # search infragistics.com in the browser instead
```
The bundled docs cover Angular, React, Web Components and Blazor. For jQuery use `--open`.

### Check your setup
`ig doctor` checks the environment (Node.js, npm, git, CLI version), the current project (CLI config, installed Ignite UI packages and their versions against the latest on npm, trial and licensed packages mixed together, Angular version match), the licensed `@infragistics` feed, the configured template registries, and the AI setup written by `ig ai-config`. For a registry it reads the index without sending the registry's headers or a token, so a private one is reported as reachable, not as checked. It changes nothing, prints a fix hint next to each warning or failure, and exits with code 1 when a check fails.
```bash
ig doctor
ig doctor --offline    # skip the checks that need the network
ig doctor --json       # machine-readable results
```

## Configure AI Tooling

Ignite UI provides rich [AI assisted development toolchain](https://www.infragistics.com/ai-assisted-app-development). To configure Ignite UI AI tooling — MCP servers and AI coding skills — run:

```bash
ig ai-config
```

You will be prompted with two selections:
- **AI agents** — which skills folder and instruction file to write (Generic and Claude are selected by default):
  - **Generic**: `.agents/skills` and `AGENTS.md`, read by Codex, Cursor, JetBrains Junie, Devin (formerly Windsurf), GitHub Copilot and others
  - **Claude**: `.claude/skills` and `.claude/CLAUDE.md`, for Claude Code, which reads `.claude/skills` and not `.agents/skills`
  - **Copilot**: `.github/skills` and `.github/copilot-instructions.md`, GitHub Copilot's own folder
  - **Antigravity** (formerly Gemini): `.agents/skills` and `GEMINI.md` in the project root, which the Antigravity CLI and IDE read, and so does Gemini CLI, which reads `AGENTS.md` only when its `context.fileName` setting lists it. Antigravity reads a root `AGENTS.md` as well, so with Generic it loads the Ignite UI instructions twice
- **Coding assistants** — which assistants to configure MCP servers for (the workspace-root `.mcp.json` is selected by default; VS Code, Claude Code, GitHub Copilot and others read it)

Some agents read more than one of these folders: GitHub Copilot reads `.agents/skills`, `.claude/skills` and `.github/skills`, and Cursor reads `.agents/skills` and `.claude/skills`. With the default Generic and Claude, they find each Ignite UI skill in two folders.

`--agents` also accepts `cursor`, `codex`, `windsurf` and `junie`, kept for compatibility. They write `.agents/skills` and `AGENTS.md`, like `generic`. `--agents gemini` is still accepted too and writes what `antigravity` writes.

An instruction file that already exists with other content, such as an `AGENTS.md` or `GEMINI.md` you wrote or an agent's init command generated, is left as it is, and `ig ai-config` prints a note. To get the Ignite UI instructions, rename the file, run `ig ai-config` again and move what you want to keep into the new file. This also applies to a file an earlier version wrote, once the bundled instructions change.

Earlier versions wrote the skills to `.cursor/skills`, `.codex/skills`, `.windsurf/skills`, `.gemini/skills` or `.junie/skills`, and the instructions to `.cursor/rules/cursor.mdc`, `.codex/instructions.md`, `.windsurf/rules/guidelines.md`, `.gemini/GEMINI.md` or `.junie/guidelines.md`. `ig ai-config` leaves those as they are and, while they hold Ignite UI skills or instructions next to their replacement, prints a note on each run so you can delete the old copies. `ig doctor` warns when an agent has them only in the old location.

You can also pass options directly:

```bash
ig ai-config --agents generic claude --assistants generic cursor
```

This creates or updates the assistant-specific MCP config file (`.mcp.json`, `.cursor/mcp.json`, `.agents/mcp_config.json`, `.gemini/settings.json` or `.junie/mcp/mcp.json`) with entries for the [Ignite UI MCP](#mcp-server) and `igniteui-theming` MCP servers (existing servers are preserved), copies AI coding skill files from installed Ignite UI packages, and generates agent-specific instruction files (e.g. `CLAUDE.md`, `AGENTS.md`). Entries in `.mcp.json` are written under `mcpServers` with `"type": "stdio"`, as the [VS Code MCP configuration reference](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) shows them.

VS Code reads the workspace-root `.mcp.json`, so `ig ai-config` no longer writes `.vscode/mcp.json`, which VS Code reads only in its deprecated Local harness. `--assistants vscode` is still accepted and writes `.mcp.json`. An existing `.vscode/mcp.json` is left as it is. When it lists the Ignite UI servers, `ig ai-config` prints a note and `ig doctor` warns: once `.mcp.json` lists them too, you can remove them from `.vscode/mcp.json`; until then, `ig ai-config --assistants generic` adds them to `.mcp.json`.

Google is moving Gemini CLI users to Antigravity, whose CLI and IDE read workspace MCP servers from `.agents/mcp_config.json` and not from `.gemini/settings.json`. The Gemini choice is now Antigravity: it writes `.agents/mcp_config.json`, and `.gemini/settings.json` as well, as Gemini CLI stays available through Gemini Code Assist Standard/Enterprise licences and paid API keys. `--assistants gemini` is still accepted and writes the same files. When `.gemini/settings.json` lists the Ignite UI servers and `.agents/mcp_config.json` doesn't list them all, as in a project configured by an earlier version, `ig ai-config` prints a note and `ig doctor` warns; `ig ai-config --assistants antigravity` adds them to `.agents/mcp_config.json`.

The skills carry the metadata that [`gh skill`](https://cli.github.com/manual/gh_skill) (GitHub CLI) tracks installed skills by, so `gh skill list` shows the Ignite UI repository each one comes from:

- **Skills from an installed Ignite UI package** (Angular, React, Web Components) are tracked and pinned to your installed Ignite UI version, because they describe that version. `gh skill update` skips them. To move them, update the package and run `ig ai-config` again, or run `gh skill update --unpin`. `ig ai-config` always writes the installed package's skills, also over ones updated through `gh`, and lists the skill folders it replaced that way.
- **Skills bundled with the CLI** (Blazor, or a project where no installed package ships skills) are tracked and not pinned: `gh skill update` moves them to the framework repository's latest release. `ig ai-config` leaves a skill folder that `gh` installed or updated as it is and lists it in its output. To get the CLI's copy back, delete the skill folder and run `ig ai-config` again.

In a project, `gh skill` looks in `.agents/skills`, `.claude/skills` and `.junie/skills`. For `.github/skills` pass the folder: `gh skill update --dir .github/skills`; `ig ai-config` prints the command when it writes there. Skills from other packages, or without a `SKILL.md` frontmatter, are copied without this metadata.

The `ig new` command also prompts for AI tool configuration as part of project creation. React and Web Components projects get their skills after the packages are installed, so they come from the installed package; with `--skip-install` the bundled skills are used.

## MCP Server

The CLI includes a bundled [MCP (Model Context Protocol)](https://modelcontextprotocol.io/) server that provides AI assistants with Ignite UI documentation search, API reference lookup, and scaffolding guidance for Angular, React, Blazor, and Web Components.

Start the MCP server:
```bash
ig mcp
```

The server runs over stdio and supports the following options:
```bash
ig mcp --remote <url>   # Use a remote backend instead of the local SQLite database
ig mcp --debug          # Enable debug logging to mcp-server.log
```

### Using with AI Assistants

For VS Code, the `ig ai-config` command handles configuration automatically (see above). For other MCP clients (e.g., Claude Desktop, Cursor), configure them manually:

```json
{
  "mcpServers": {
    "igniteui-cli": {
      "command": "npx",
      "args": ["-y", "@igniteui/mcp-server"]
    },
    "igniteui-theming": {
      "command": "npx",
      "args": ["-y", "igniteui-theming", "igniteui-theming-mcp"]
    }
  }
}
```

In a project that lists `igniteui-cli` as a dependency, `ig ai-config` writes `"args": ["-y", "igniteui-cli", "mcp"]` instead, which starts the server bundled with the project's CLI. Use that form there too when configuring manually: with pnpm, `npx -y @igniteui/mcp-server` cannot start inside such a project.

The first start downloads the server into the npx cache, which can take 10 seconds or more, and npx downloads it again after each new release. If your MCP client has a short connection timeout, install the server globally (`npm install -g @igniteui/mcp-server`) and use `"command": "igniteui-mcp"` with no arguments, or pin a version (`"args": ["-y", "@igniteui/mcp-server@<version>"]`). Pinned and global installs don't update on their own, so the bundled documentation stays at that version until you change it.

The MCP server exposes the following tools to AI assistants:

| Tool | Description |
|------|-------------|
| `list_components` | List available Ignite UI component docs. Filter by framework and optional keyword match against filename, component name, keywords, or summary. |
| `get_doc` | Return the full markdown content of a specific component doc by name (e.g., `grid-editing`, `accordion`). |
| `search_docs` | Full-text search across Ignite UI docs for a specific framework. Supports prefix matching (e.g., `grid*`). |
| `search_api` | Search Ignite UI API entries by keyword, feature name, or partial component name. |
| `get_api_reference` | Return the full API reference for a specific Ignite UI component or class by exact name. |
| `get_project_setup_guide` | Returns setup guides for creating a new Ignite UI project. For Angular/React/Web Components: CLI scaffolding instructions. For Blazor: `dotnet new` + NuGet setup guide. |

### Testing with MCP Inspector

To interactively test and debug the MCP server tools:
```bash
npx @modelcontextprotocol/inspector ig mcp
```

## Schematics
You can also add `Ignite UI for Angular` components to your projects by using the `igniteui/angular-schematics` package. It included schematic definitions for most of the logic present in the [`igniteui-cli`](/packages/cli). These can be called in any existing Angular project or even when creating one. You can learn more about the schematics package on from its [readme](/package/ng-schematics).

## Contribution

See the [Contribution guide](https://github.com/IgniteUI/igniteui-cli/blob/master/.github/CONTRIBUTING.md) to get started.

### Run locally
1. Clone the repository
2. Install dependencies from the repository root with `npm ci` (installs exactly what `package-lock.json` records, for every workspace package, the MCP server included)
3. Build everything from the repository root: `npm run build` (compiles the monorepo packages, then builds the MCP server via `build:mcp`)
4. Open in Visual Studio Code
    
    There is a predefined launch.config file for VS Code in the root folder, so you can use VS Code View/Debug window and choose one of the predefined actions. These include launching the step by step guide, create new project for a particular framework or add components.

5. Hit Start Debugging/F5

#### Template smoke test

`scripts/smoke-test.sh` drives the locally built CLI end to end: it scaffolds a project, adds
every component template into it, installs, runs `ig doctor`, and builds. The Jasmine specs under `spec/` stub out
`PackageManager.installPackages`, so they verify that files land on disk but never that the result
installs or compiles — this script covers that gap.

```bash
npm run build                 # required: the script runs your local build, not the published CLI
scripts/smoke-test.sh         # angular, react and webcomponents (~20-30 min)
```

Options:

| Option | Meaning |
|---|---|
| `-f, --frameworks LIST` | comma separated; default `angular,react,webcomponents` |
| `-p, --project ID` | project template to scaffold (default: the framework's own default) |
| `--all-projects` | scaffold and build every project template, skip component adds |
| `--templates LIST` | only these component template ids — the fast path when iterating |
| `--isolate` | one project per component template; slow, use to bisect a failure |
| `--wizard each\|pairs\|all` | create the projects through the interactive `ig new` wizard instead: every answer (`each`), every pair of answers (`pairs`) or every combination (`all`) |
| `--skip-build` | scaffold and add only |
| `--keep` | keep the generated projects even when everything passes |
| `-o, --out DIR` | work directory (default `output/smoke`, which is gitignored) — **wiped on each run**, see below |
| `-j, --jobs N` | frameworks to run in parallel (default 1) |

```bash
scripts/smoke-test.sh -f angular --templates grid,combo    # quick check, ~2 min
scripts/smoke-test.sh -f angular --all-projects            # every Angular project template
scripts/smoke-test.sh -f webcomponents --isolate           # bisect which template broke
```

Per-step logs land in `<out>/logs/`, and `<out>/results.tsv` is a machine-readable
`framework / step / template / status / seconds` table. The script exits non-zero if any step
failed and prints a summary of the failures.

The work directory is deleted and recreated on every run, so the script refuses to touch anything
it cannot show is its own: the filesystem root, your home directory, the repository or any directory
containing it, and any non-empty directory that lacks either the `.smoke-test-workdir` sentinel it
drops or the `results.tsv` of an earlier run. Point `--out` elsewhere, or remove the directory
yourself, if you hit that.

Two things to know if you modify it:

* **Call the CLI through `cli`, never `packages/cli/bin/execute.js`.** The wrapper delegates to
  `node_modules/igniteui-cli` whenever one resolves inside the current directory, and every project
  template lists `igniteui-cli` as a devDependency. Angular projects install theirs during `ig new`
  (`ng add` needs the packages), so through the wrapper `ig add` would silently switch to the
  *published* CLI and its bundled templates. `cli` loads this checkout's `packages/cli/lib/cli.js`
  instead. For the other frameworks, scaffolding with `--skip-install` still keeps
  `PackageManager.queuePackage` from spawning installs, so dependencies are written to
  `package.json` and installed once at the end.
* **Exit codes are not sufficient.** `Util.error` logs and returns without setting one, so
  `ig add does-not-exist x` exits 0. Each step is judged on its exit code *and* an error scan of its
  log *and* an artifact check.

jQuery and Blazor are opt-in via `-f`. jQuery has no build script and 13 of its templates pull
`ignite-ui-full` from the Infragistics ProGet feed, which needs credentials; Blazor needs the .NET
SDK and has no component templates, so only `dotnet build` runs.

#### MCP Server development

The MCP server at `packages/igniteui-mcp/igniteui-doc-mcp` has its own build pipeline, separate from the monorepo. It uses ESM (ES2022, Node16 modules) while the rest of the monorepo uses CommonJS. See [DEVELOPMENT.md](./packages/igniteui-mcp/igniteui-doc-mcp/DEVELOPMENT.md) for the full MCP server development guide.

**Build the MCP server** (from the repo root, after `npm ci`):
```bash
npm run build:mcp    # Compiles the MCP server and copies the SQLite DB into its dist/ (also part of npm run build)
```

**Regenerate API reference data** (maintainers only):

The API reference data the server ships (`docs/*-api/`) is committed, so a normal build needs no submodules. To regenerate it after upstream API changes:

```bash
cd packages/igniteui-mcp/igniteui-doc-mcp
npm run build:docs:all   # build:docs:angular-api, :wc-api, :react-api and :blazor-api in turn
```

**Test the MCP server locally:**
```bash
npm run build                                               # includes build:mcp
node packages/cli/lib/cli.js mcp                            # Start via CLI
# or directly:
node packages/igniteui-mcp/igniteui-doc-mcp/dist/index.js  # Start the server
```

#### Building the CLI packages for publishing

The CLI does not bundle the MCP server: `igniteui-cli` depends on `@igniteui/mcp-server`, which is published from `packages/igniteui-mcp/igniteui-doc-mcp` alongside the other workspace packages. To build them the way the release workflow does:

```bash
npm ci
npm run build-pack   # production build of every package, MCP server included; also refreshes the ai-config skills from each framework repo's latest release (checked out in the doc submodules)
```

`npm pack` in `packages/cli/` and in `packages/igniteui-mcp/igniteui-doc-mcp/` then produces the two tarballs; the MCP one contains the documentation database and the API reference data.

## Data Collection

The Ignite UI CLI tool uses Google Analytics to anonymously report feature usage statistics and basic crash reports. This data is used to help improve the Ignite UI CLI tools over time. You can opt out of analytics before any data is sent by using

```bach
ig config set disableAnalytics true -g
```

when using the CLI. You can read Infragistics privacy policy at https://www.infragistics.com/legal/privacy.

