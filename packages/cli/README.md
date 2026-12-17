# igniteui-cli

The `igniteui-cli` allows you to easily generate projects using `Ignite UI` components in a variety of frameworks - Angular, jQuery, React.

## Overview
### Features:
- Create project structure
- Add views with Ignite UI components (e.g. Combo, Grid or Chart)
- Add scenario based templates with multiple components (e.g. a dashboard)
- Build and install npm packages
- Select a theme, support for custom themes coming soon
- Step by step guide

### Supported frameworks
 * jQuery
 * Angular
 * React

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
![](../assets/igniteui-cli.gif)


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

The `igniteui-cli` makes full use of the component definitions provided by [`igniteui/angular-templates`](../ng-schematics) package. You can find all of the available component templates in the [official documentation](https://www.infragistics.com/products/ignite-ui-angular/angular/components/general/cli/component-templates).

#### Generate Ignite UI for React project

To create a new project with Ignite UI for React use [ig new](https://github.com/IgniteUI/igniteui-cli/wiki/New#creating-ignite-ui-for-react-applications-v400) by specifying `react` as framework and `igr-ts` as project type:
```bash
ig new "IG Project" --framework=react --type=igr-ts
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

When run outside of a generated project and without a `--framework` argument, `ig list` prints every supported framework along with its project types and available project templates — a handy overview before running `ig new`:
```bash
ig list
```
Pass `-f <framework> [-t <projectType>]` to list component templates for a specific framework/project type instead.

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

## Contribution

See the [Contribution guide](https://github.com/IgniteUI/igniteui-cli/blob/master/.github/CONTRIBUTING.md) to get started.

### Run locally
1. Clone the repository
2. Install dependencies with `npm install`
3. Open in Visual Studio Code
    
    There is a predefined launch.config file for VS Code in the root folder, so you can use VS Code View/Debug window and choose one of the predefined actions. These include launching the step by step guide, create new project for a particular framework or add components.

4. Hit Start Debugging/F5

## Data Collection

The Ignite UI CLI tool uses Google Analytics to anonymously report feature usage statistics and basic crash reports. This data is used to help improve the Ignite UI CLI tools over time. You can opt out of analytics before any data is sent by using

```bach
ig config set disableAnalytics true -g
```

when using the CLI. You can read Infragistics privacy policy at https://www.infragistics.com/legal/privacy.