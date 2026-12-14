# igniteui-doc-mcp

MCP server that serves pre-compressed Ignite UI component documentation via full-text search. Supports two modes: **remote** (proxies to a backend API) and **local** (bundled SQLite database via sql.js). Includes multi-step pipelines for processing raw documentation into optimized, LLM-friendly markdown for Angular, React, WebComponents, and Blazor.

## Setup

```bash
npm ci                                      # from the repository root: this package is an npm workspace
cd packages/igniteui-mcp/igniteui-doc-mcp
git submodule update --init blazor/api-docs
```

Create a `.env` file with your OpenAI API key (required for compress and validate steps):

```
OPENAI_API_KEY=sk-...
```

### Building the Database
The MCP server uses a SQLite database with FTS4 full-text search to serve documentation. The database is built from the compressed markdown files in `dist/docs_final/` using the `build-db.ts` script.

```bash
npm run build:db
```

### Building the API markdown
The `blazor/api-docs` submodule provides the Astro-based API build pipeline used by all four platforms. A fresh clone still needs `git submodule update --init blazor/api-docs` to materialize it locally.

Before using the MCP server from a source checkout, generate the local API markdowns:

```bash
npm run build:docs:all
```

This step generates API docs for all four platforms (Angular, React, Web Components, and Blazor). If you skip it, API lookups may be incomplete or unavailable even if the server itself builds successfully.

If you want to refresh submodules to newer upstream commits, run:

```bash
git submodule update --remote --merge
```

### Building the MCP Server
Compile the TypeScript source code for the MCP server:

```bash
npm run build
```

### Running the MCP Server

```bash
# Local mode (default) — uses bundled SQLite database
node dist/index.js

# Remote mode — proxies to a backend API
node dist/index.js --remote https://your-backend-url.com

# Remote mode via env var
IGNITEUI_MCP_DOCS_BACKEND_URL=https://your-backend-url.com node dist/index.js --remote

# Custom DB path for local mode
DB_PATH=/path/to/igniteui-docs.db node dist/index.js

# Enable debug logging
node dist/index.js --debug
```

Local mode requires `dist/igniteui-docs.db`. Run the pipeline and `npm run build:db` to generate it.

### Configuring MCP Clients

To use the server with an MCP client (VS Code, Claude Desktop, Cursor, etc.), add it to your MCP configuration file.

**VS Code** (`.mcp.json` in the workspace root):
```json
{
  "mcpServers": {
    "igniteui-cli": {
      "type": "stdio",
      "command": "node",
      "args": ["/absolute/path/to/igniteui-doc-mcp/dist/index.js"]
    }
  }
}
```

**Claude Desktop** (`claude_desktop_config.json`):
```json
{
  "mcpServers": {
    "igniteui-cli": {
      "command": "node",
      "args": ["/absolute/path/to/igniteui-doc-mcp/dist/index.js"]
    }
  }
}
```

**With custom DB path** (any client — add `env` block):
```json
{
  "command": "node",
  "args": ["/absolute/path/to/igniteui-doc-mcp/dist/index.js"],
  "env": {
    "DB_PATH": "/absolute/path/to/igniteui-docs.db"
  }
}
```

**With remote backend** (any client):
```json
{
  "command": "node",
  "args": ["/absolute/path/to/igniteui-doc-mcp/dist/index.js", "--remote", "https://your-backend-url.com"]
}
```

> **Note:** The server uses local mode by default — fully self-contained with no backend API or network access needed. The SQLite database (`db/igniteui-docs.db`) is checked into git, so after `npm run build` it is copied to `dist/` and ready to use.

## Pipeline Overview

Each platform (Angular, React, WebComponents, Blazor) has an **incremental pipeline** that only recompresses docs that actually changed, saving LLM API costs and time:

```
export → inject → rewrite-api-urls → diff → compress (changed only) → update baseline → build:db
```

| Step | Input | Output | Requires API |
|------|-------|--------|:---:|
| Export | `common/igniteui-documentation` | `dist/docs_processing/<platform>/` | No |
| Inject | `dist/docs_processing/<platform>/` | `dist/docs_prepeared/<platform>/` | No |
| Rewrite API Links | `dist/docs_prepeared/<platform>/` (in place) | `dist/docs_prepeared/<platform>/` + `_rewrite_log.csv` | No |
| Diff | `dist/docs_prepeared/<platform>/` vs `docs_baseline/<platform>/` | `dist/diff-manifest.json` | No |
| Compress | `dist/docs_prepeared/<platform>/` (changed only) | `dist/docs_final/<platform>/` | Yes |
| Update Baseline | `dist/docs_prepeared/<platform>/` | `docs_baseline/<platform>/` | No |
| Validate | `dist/docs_prepeared/` + `dist/docs_final/` | `dist/validation_report_<platform>.json` | Yes |
| Build DB | `dist/docs_final/` + `dist/docs_prepeared/` | `dist/igniteui-docs.db` | No |

The **diff** step compares the fresh inject output against a tracked baseline (`docs_baseline/`) using SHA-256 content hashes (with line-ending normalization for cross-platform consistency). Only files classified as `changed` or `added` are sent to the compress step. Deleted files are removed from the output directory. Unchanged files are skipped entirely.

**Export** — Runs the docs repo's own generate scripts (platform blocks, TOC excludes, shared grid topics; Angular also syncs the pages it shares with xplat), then reads the framework's `toc.json` to get the definitive list of published docs. Each `.mdx` page is converted to plain markdown by `scripts/lib/mdx-convert.ts`: `{Platform}`-style tokens are resolved the way the docs site does, `<Sample>` becomes the `<code-view>` tag the inject step parses, `<ApiLink>`/`<ApiRef>` become `mcp:get_api_reference` links, `<DocsAside>` becomes a bold label, and images, badges and MDX imports are dropped. Flattens hierarchical paths into single-level filenames (e.g. `grids/grid/editing.mdx` → `grid-editing.md`) and injects toc metadata (`_tocName`, `_premium`) into each file's frontmatter. Reports how many API links resolved against the bundled API data.

**Inject** — Replaces `<code-view>` HTML tags with actual component source code from the platform's examples repository. Resolves samples via the `github-src` attribute. Includes a post-inject data trimming step that keeps only 3 representative items from large data arrays and replaces the rest with `// ... N more items`, preventing individual files from exceeding 300KB.

**Rewrite API Links** — Deterministically replaces `https://www.infragistics.com/.../classes/...html` URLs with `mcp:get_api_reference?platform=<p>&component=<C>[&member=<m>]` references that the MCP server resolves at call time. Handles all four URL shapes per platform (bare `/docs/` and `/api/docs/` with package prefixes, Blazor FQN `.html`, Web Components `dock-manager` subpath) and decodes docfx synthetic anchors (e.g. `#IgniteUI_Blazor_Controls_IgbGrid_Sort` → `member=Sort`). Recovers PascalCase canonical names from lowercased URL segments via the `ApiDocLoader` index. Sass/theming mixin URLs, MDN, and other non-API links pass through untouched. Writes `_rewrite_log.csv` listing any unknown-component skips. See `docs/url_rewrite_plan.md`.

**Compress** — Sends each doc through an LLM with a platform-specific system prompt to reduce size by ~50% while preserving structure, code examples, and API references. Each platform's prompt specifies the correct component prefix (`Igx`/`Igr`/`Igc`/`Igb`), naming conventions, code block languages, and comment syntax. The prompt also requires `mcp:get_api_reference?…` URIs to be preserved verbatim so the rewritten refs survive compression. Counts tokens per file via `js-tiktoken` and writes `_compression_log.csv` and `_compression_stats.json` alongside output. When run with `--manifest`, only processes files listed as changed or added.

**Update Baseline** — Copies successfully compressed prepared docs to `docs_baseline/<platform>/` and removes deleted files. This tracked baseline enables the diff step on subsequent runs. On the first run (or with `--full`), all prepared files are copied.

**Validate** — LLM-as-Judge evaluation that samples compressed docs and scores them against the originals on 4 dimensions: completeness, accuracy, hallucination, and structure. Uses OpenAI structured output for guaranteed valid JSON responses.

### Run Full Pipeline

The default pipeline is **incremental** — it only compresses docs that changed since the last run:

```bash
npm run pipeline:angular
npm run pipeline:react
npm run pipeline:webcomponents
npm run pipeline:blazor
```

To force a **full rebuild** (e.g. after prompt changes or model upgrades), use the `:full` variant which skips the diff step and reprocesses everything:

```bash
npm run pipeline:angular:full
npm run pipeline:react:full
npm run pipeline:webcomponents:full
npm run pipeline:blazor:full
```

### Run Individual Steps

```bash
# Angular
npm run export:angular           # generate + convert .mdx, filter by toc.json, inject metadata
npm run inject:angular           # replace <code-view> tags with TS/HTML/SCSS source code
npm run rewrite-api-urls:angular      # replace infragistics.com API URLs with mcp:get_api_reference refs
npm run diff:angular             # compare against baseline, output diff-manifest.json
npm run compress:angular         # LLM-compress docs (~50% reduction, Igx prefix)
npm run update-baseline:angular  # sync baseline with freshly processed docs
npm run validate:angular         # LLM-as-Judge quality scoring

# Blazor
npm run export:blazor            # generate + convert .mdx, filter by toc.json, inject metadata
npm run inject:blazor            # replace <code-view> tags with Razor/C#/CSS source code
npm run rewrite-api-urls:blazor       # replace infragistics.com API URLs with mcp:get_api_reference refs
npm run diff:blazor              # compare against baseline, output diff-manifest.json
npm run compress:blazor          # LLM-compress docs (~50% reduction, Igb prefix)
npm run update-baseline:blazor   # sync baseline with freshly processed docs
npm run validate:blazor          # LLM-as-Judge quality scoring

# React
npm run export:react             # generate + convert .mdx, filter by toc.json, inject metadata
npm run inject:react             # replace <code-view> tags with TSX/CSS source code
npm run rewrite-api-urls:react        # replace infragistics.com API URLs with mcp:get_api_reference refs
npm run diff:react               # compare against baseline, output diff-manifest.json
npm run compress:react           # LLM-compress docs (~50% reduction, Igr prefix)
npm run update-baseline:react    # sync baseline with freshly processed docs
npm run validate:react           # LLM-as-Judge quality scoring

# WebComponents
npm run export:webcomponents     # generate + convert .mdx, filter by toc.json, inject metadata
npm run inject:webcomponents     # replace <code-view> tags with HTML/TS/CSS source code
npm run rewrite-api-urls:webcomponents # replace infragistics.com API URLs with mcp:get_api_reference refs
npm run diff:webcomponents       # compare against baseline, output diff-manifest.json
npm run compress:webcomponents   # LLM-compress docs (~50% reduction, Igc prefix)
npm run update-baseline:webcomponents  # sync baseline with freshly processed docs
npm run validate:webcomponents   # LLM-as-Judge quality scoring
```

## Scripts Reference

### export-docs.ts

Exports one framework from the `common/igniteui-documentation` submodule: runs its generate scripts, converts each TOC-listed `.mdx` page to markdown and writes flat files with TOC metadata to the processing directory. The docs repo's `generate.mjs` needs its snippet emitter built first (`npm install && npm run build` in `common/igniteui-documentation/docs/xplat/scripts/snippet-emitter`). Angular pages shared with xplat are read in place from `docs/xplat/generated/Angular`, the same overlay the Angular site uses. The Angular generate step writes grid topics into the submodule's source tree; the script restores those files afterwards so the submodule can still be pulled.

```bash
npm run export:angular
# or directly:
npx tsx scripts/export-docs.ts --framework angular [--lang en] [--skip-generate]
```

| Parameter | Description | Default |
|-----------|-------------|---------|
| `--framework` | `angular`, `react`, `webcomponents` or `blazor` | required |
| `--lang` | Language code | `en` |
| `--skip-generate` | Reuse the docs repo's existing generated output | off |

Angular pages under `inputs/` and `layouts/` keep their bare file name (`layouts/accordion.mdx` → `accordion.md`), because the docs team keeps moving top-level pages there; `ANGULAR_DOCFX_PREFIXED` lists the pages that already had a prefixed name in igniteui-docfx. This keeps `get_doc` names and baselines stable across moves.

### inject-angular-docs.ts

Replaces `<code-view>` tags in exported docs with actual Angular component source code (TypeScript, HTML, SCSS).

```bash
npm run inject:angular
# or directly:
npx tsx scripts/inject-angular-docs.ts
```

No CLI parameters.

### rewrite-api-links.ts

Deterministically rewrites `infragistics.com` API documentation URLs in the prepared docs into `mcp:get_api_reference?...` references resolvable by the MCP server's `get_api_reference` tool. One shared script handles all four platforms; only the URL regex differs per platform. Loads the platform's `ApiDocLoader` once to build a `lowercase → canonical` component-name index, so lowercased URL segments like `igxgridcomponent` come back as `IgxGridComponent`. Fragments are passed through as `&member=<name>` (Blazor docfx synthetic anchors are decoded to bare member names — `#IgniteUI_Blazor_Controls_IgbGrid_Sort` → `member=Sort`). Sass/theming mixin URLs, MDN, and other non-API links pass through untouched. Doc-page URLs under `/components/...` are also skipped — only `/classes/`, `/interfaces/`, and `/enums/` paths are matched.

```bash
npm run rewrite-api-urls:angular
npm run rewrite-api-urls:react
npm run rewrite-api-urls:webcomponents
npm run rewrite-api-urls:blazor
# or directly:
npx tsx scripts/rewrite-api-links.ts --platform <platform> [options]
```

| Parameter | Description | Default |
|-----------|-------------|---------|
| `--platform <name>` | **(Required)** Platform to rewrite (`angular`, `react`, `webcomponents`, `blazor`) | none |
| `--input <dir>` | Override input directory | `dist/docs_prepeared/<platform>/` |
| `--dry-run` | Count and print rewrites without writing files | off |

**Output:** rewrites files in place. Writes `_rewrite_log.csv` listing any URLs that were skipped because their component segment could not be resolved against the API index (columns: `file,url,reason`). Prints a summary line: `rewrote <N> links across <K> files; <M> skipped (unknown component)`.

**Example output rewrite:**

```
- [IgcCheckbox](https://www.infragistics.com/products/ignite-ui-web-components/docs/typescript/latest/classes/igccheckboxcomponent.html#checked)
```

becomes

```
- [IgcCheckbox](mcp:get_api_reference?platform=webcomponents&component=IgcCheckboxComponent&member=checked)
```

See `docs/url_rewrite_plan.md` for the full design — URL patterns per platform, fragment-handling rules, and the matching `member` extension to `get_api_reference` (Part 1) that consumes these refs.

### compress-angular-docs.ts / compress-react-docs.ts / compress-wc-docs.ts / compress-blazor-docs.ts

Uses an LLM to compress prepared docs into concise, structured markdown. Each script has a platform-specific system prompt (Angular uses `Igx` prefix, React uses `Igr`, WebComponents uses `Igc` + `Component` suffix, Blazor uses `Igb`). All compress scripts count tokens per file using `js-tiktoken` (o200k_base encoding). Requires `OPENAI_API_KEY` in `.env`.

```bash
npm run compress:angular
npm run compress:react
npm run compress:webcomponents
npm run compress:blazor
```

| Parameter | Description | Default |
|-----------|-------------|---------|
| `--model <name>` | OpenAI model to use | `gpt-6-luna` |
| `--api-base <url>` | Custom OpenAI API base URL | OpenAI default |
| `--min-size <kb>` | Skip files smaller than this (KB) | `0` |
| `--delay <seconds>` | Delay between API calls | `0.5` |
| `--dry-run` | Show what would be processed without calling the API | off |
| `--resume-from <file>` | Continue processing from a specific file (e.g. `grid.md`) | none |
| `--only <file>` | Process a single file only (e.g. `button.md`) | none |
| `--batch submit\|poll\|retry` | Use OpenAI Batch API (50% cheaper, async) | off (sequential) |
| `--manifest <path>` | Diff manifest JSON — only compress changed/added files | none (process all) |

**Output files** (written to `dist/docs_final/<platform>/`):
- Compressed `.md` files
- `_compression_stats.json` — aggregate stats including `total_tokens`
- `_compression_log.csv` — per-file log with columns: `file,original_kb,compressed_kb,reduction_pct,tokens`
- `_batch_state.json` — batch mode state (batch ID, status, failed/invalid files)
- `_batch_input.jsonl` — batch mode JSONL input file

**Examples:**

```bash
# Process only button.md
npm run compress:angular -- --only button.md

# Resume from grid.md after a failure
npm run compress:angular -- --resume-from grid.md

# Dry run with a different model
npm run compress:angular -- --model gpt-5.1 --dry-run

# Skip small files
npm run compress:angular -- --min-size 2

# Batch mode (50% cost reduction via OpenAI Batch API)
npm run compress:react -- --batch submit           # Step 1: upload & create batch
npm run compress:react -- --batch poll             # Step 2: poll, download & validate results
npm run compress:react -- --batch retry            # Step 3: retry failed/invalid files (optional)

# Batch with filters
npm run compress:react -- --batch submit --only grid.md --model gpt-6-luna

# Incremental mode (only compress changed files from diff manifest)
npm run compress:angular -- --manifest dist/diff-manifest.json
```

### diff-docs.ts

Compares freshly prepared docs (`dist/docs_prepeared/<platform>/`) against the tracked baseline (`docs_baseline/<platform>/`) using SHA-256 content hashes. Normalizes line endings to `\n` before hashing for cross-platform consistency (Windows CRLF vs Linux LF). Outputs a JSON manifest classifying each file as changed, added, deleted, or unchanged.

```bash
npm run diff:angular
# or directly:
npx tsx scripts/diff-docs.ts --framework angular
```

| Parameter | Description | Default |
|-----------|-------------|---------|
| `--framework <name>` | **(Required)** Platform to diff (`angular`, `react`, `blazor`, `webcomponents`) | none |

**Output:** `dist/diff-manifest.json`

```json
{
  "framework": "angular",
  "changed": ["grid.md", "button.md"],
  "added": ["new-component.md"],
  "deleted": ["deprecated-component.md"],
  "unchanged": ["accordion.md", "action-strip.md", "..."]
}
```

When `docs_baseline/<platform>/` doesn't exist (first run), all files are classified as `added`.

### update-baseline.ts

After successful compression, updates the tracked baseline by copying changed/added files from `dist/docs_prepeared/<platform>/` to `docs_baseline/<platform>/` and removing deleted files.

```bash
npm run update-baseline:angular
# or directly:
npx tsx scripts/update-baseline.ts --framework angular --manifest dist/diff-manifest.json
```

| Parameter | Description | Default |
|-----------|-------------|---------|
| `--framework <name>` | **(Required)** Platform to update | none |
| `--manifest <path>` | Path to diff manifest JSON | none |
| `--full` | Copy ALL prepared files (ignores manifest, for bootstrap/force rebuild) | off |

Either `--manifest` or `--full` is required.

### validate-docs.ts

LLM-as-Judge validation that scores compressed docs against their originals on completeness, accuracy, hallucination, and structure quality. Platform-independent — pass the input directory as a parameter. Requires `OPENAI_API_KEY` in `.env`.

```bash
npm run validate:angular
# or directly:
npx tsx --env-file=.env scripts/validate-docs.ts --input ./dist/docs_final/angular [options]
```

| Parameter | Description | Default |
|-----------|-------------|---------|
| `--input <dir>` | **(Required)** Path to compressed docs directory | none |
| `--original <dir>` | Path to original (pre-compress) docs directory | Inferred by replacing `docs_final` with `docs_prepeared` in `--input` |
| `--output <path>` | Path for the JSON report file | `dist/validation_report_<platform>.json` |
| `--model <name>` | OpenAI model for judging | `gpt-5.4` |
| `--api-base <url>` | Custom OpenAI API base URL | OpenAI default |
| `--sample <count>` | Number of files to validate (stratified by size) | `10` |
| `--delay <seconds>` | Delay between API calls | `1` |
| `--only <file>` | Validate a single file only (e.g. `button.md`) | none |

**Examples:**

```bash
# Validate 20 random files
npm run validate:angular -- --sample 20

# Validate a specific file
npm run validate:angular -- --only button.md

# Validate all files
npm run validate:angular -- --sample 9999
```

Output is saved to `dist/validation_report_angular.json` (platform derived from `--input` path).

### build-db.ts

Builds a SQLite database with FTS4 full-text search from compressed docs. Reads `dist/docs_final/<framework>/` for doc content and `dist/docs_prepeared/<framework>/` for `_tocName` metadata. Produces `dist/igniteui-docs.db` (~20MB for ~1,200 docs).

```bash
npm run build:db
# or directly:
npx tsx scripts/build-db.ts [options]
```

| Parameter | Description | Default |
|-----------|-------------|---------|
| `--framework <name>` | Rebuild only one framework (`angular`, `react`, `blazor`, `webcomponents`) | all frameworks |

Full rebuild drops and recreates all tables. Per-framework rebuild deletes only that framework's rows and reinserts them.

**Examples:**

```bash
# Full rebuild for all frameworks
npm run build:db

# Rebuild only react rows (preserves other frameworks)
npm run build:db -- --framework react
```

## Cleanup Scripts

```bash
npm run clear                # Delete entire dist/ directory
npm run clear:build          # Delete only working dirs (docs_processing/ + docs_prepeared/), preserves docs_final/ and DB
npm run clear:angular        # Delete all Angular build artifacts (docs_processing, docs_prepeared, docs_final)
npm run clear:react          # Delete only React build artifacts
npm run clear:blazor         # Delete only Blazor build artifacts
npm run clear:webcomponents  # Delete only WebComponents build artifacts
```

`clear:build` is used by the incremental pipeline — it clears the working directories while preserving `dist/docs_final/` (needed for unchanged files) and `dist/igniteui-docs.db`.

Per-platform clear removes the platform subdirectory from `docs_processing/`, `docs_prepeared/`, and `docs_final/`. Use these for a full rebuild of a single platform.

## API Reference Documentation

The MCP server provides API reference lookup via the `get_api_reference` and `search_api` tools. API docs are generated from the `blazor/api-docs` submodule using its Astro build pipeline and stored as `llms-full.txt` files in `docs/{platform}-api/`.

All four platforms use the same source strategy:

| Platform | Build script | Output |
|----------|-------------|--------|
| Angular | `build:docs:angular-api` | `docs/angular-api/{package}/{version}/llms-full.txt` |
| React | `build:docs:react-api` | `docs/react-api/{package}/{version}/llms-full.txt` |
| Web Components | `build:docs:wc-api` | `docs/webcomponents-api/{package}/{version}/llms-full.txt` |
| Blazor | `build:docs:blazor-api` | `docs/blazor-api/{package}/{version}/llms-full.txt` |

### Building API Docs

```bash
npm run build:docs:angular-api     # Angular: Astro build → llms-full.txt files
npm run build:docs:wc-api          # Web Components: Astro build → llms-full.txt files
npm run build:docs:react-api       # React: Astro build → llms-full.txt files
npm run build:docs:blazor-api      # Blazor: docfx + Astro build → llms-full.txt files
npm run build:docs:all             # Build all four platforms
```

Each `build:docs:{platform}-api` script:
1. Initializes the `blazor/api-docs` git submodule
2. Runs `npm install` in the submodule
3. Runs the Astro static build for the platform (`npm run build:{platform}:en`)
4. Copies the generated `llms-full.txt` files from `dist/en/api/{platform}/` to `docs/{platform}-api/`

The Blazor script additionally runs `dotnet tool restore` and `npm run fetch:tools:blazor` + the five docfx package build scripts before the Astro step. Angular's TypeDoc JSON data is pre-bundled in `blazor/api-docs/src/data/angular/` so no fetch step is needed.

### Rebuilding After Upstream Changes

When a new version of `blazor/api-docs` is available:

1. Update the submodule:
   ```bash
   cd blazor/api-docs
   git fetch && git checkout <new-branch-or-tag>
   cd ../..
   ```

2. Rebuild the affected platform's API docs:
   ```bash
   npm run build:docs:angular-api   # or wc-api / react-api / blazor-api
   ```

3. Commit the updated `docs/{platform}-api/` output and submodule reference.

## MCP Server

Build the database, compile TypeScript, and start:

```bash
npm run build:db   # build SQLite database from compressed docs
npm run build      # compile TypeScript
npm run start      # start MCP server
```

### MCP Client Configuration

```json
{
  "mcpServers": {
    "igniteui-docs": {
      "command": "node",
      "args": ["path/to/igniteui-doc-mcp/dist/index.js"]
    }
  }
}
```

The server uses local mode by default, loading `dist/igniteui-docs.db` (SQLite with FTS4) into memory via `sql.js` to serve ~1,200 docs across all 4 frameworks. Use `--remote <url>` to proxy to a backend API instead. Use `--debug` to enable request logging.

### Testing with MCP Inspector

```bash
npm run inspector                                    # standalone MCP server
npx @modelcontextprotocol/inspector ig mcp           # via CLI (after build:mcp-bundle + build)
```

### Tools

| Tool | Parameters | Description |
|------|-----------|-------------|
| `list_components` | `framework` (required), `filter?` | List docs for a framework, optionally filtered by keyword (LIKE match against filename, component, toc_name, keywords, summary) |
| `get_doc` | `framework` (required), `name` (required) | Return full markdown content of a specific doc. `name` is without `.md` extension. The frontmatter has a `package` line with the package and version of the doc's components in the bundled API reference (local mode only: the remote backend returns no frontmatter) |
| `search_docs` | `query` (required), `framework` (required) | FTS4 full-text search with Porter stemming. Returns top 20 results with snippet excerpts |
| `get_project_setup_guide` | `framework` (required) | Return setup guides for creating a new Ignite UI project. For Angular/React/WC: CLI docs. For Blazor: dotnet + NuGet guides |
| `get_api_reference` | `platform` (required), `component` (required), `section?`, `member?` | Retrieve API reference for a component or class. With no optional args, returns the full entry. Pass `section="properties\|methods\|events"` for one section, or `member="<name>"` to return just one property/method/event line. `member` takes precedence over `section` and also finds inherited members through the entry's `Extends:` chain. Also tolerates `component="Name#member"` and `component="Name.member"` shorthand. Every response starts with a `Package: <name>@<version>` line. |
| `search_api` | `framework` (required), `query` (required) | Search API entries by keyword, feature, or partial component name. Returns up to 10 results ranked by match count, each tagged with the package and version it describes (e.g. `igniteui-react-grids@19.9`) |

#### get_project_setup_guide

Returns framework-specific setup guides for creating a new Ignite UI project.

**For Angular, React, Web Components:** Returns Ignite UI CLI documentation with step-by-step instructions for project scaffolding.
**For Blazor:** Returns a guide for creating a Blazor app using `dotnet new` and adding Ignite UI Blazor dependencies via NuGet.

**Supported frameworks:** `angular`, `react`, `webcomponents`, `blazor`

**Parameters:**

| Parameter | Required | Description |
|-----------|----------|-------------|
| `framework` | Yes | `angular`, `react`, `webcomponents`, or `blazor` |

**Example:**
```json
{
  "framework": "angular"
}
```

#### get_api_reference — member-targeted lookup

`get_api_reference` accepts an optional `member` parameter that returns just one property, method, or event line from the API entry instead of the full document. This is what the `rewrite-api-urls` step generates refs for — `mcp:get_api_reference?platform=webcomponents&component=IgcCheckboxComponent&member=checked` resolves to a ~130-character response instead of the ~1.2 KB full entry.

| Parameter | Required | Description |
|-----------|----------|-------------|
| `platform` | Yes | `angular`, `react`, `webcomponents`, or `blazor` |
| `component` | Yes | Exact component or class name (case-insensitive). Also accepts `Name#member` and `Name.member` shorthand — the suffix is split off into the `member` field when `member` is not already supplied. |
| `section` | No | `properties`, `methods`, `events`, or `all` (default). Ignored when `member` is set. |
| `member` | No | Property/method/event name (e.g. `checked`, `click`, `igcChange`). Returns one line. An owner prefix (`IgxGridComponent.data`) or call parentheses (`groupBy()`) are dropped. Returns `isError` if the member is not found on the component or its base types. |

**Inherited members.** An entry in `llms-full.txt` lists the members the type declares, plus inherited ones whose declaring type has no entry of its own (mixins, non-exported base classes). The rest stay in the base type's entry, which the line after the heading names: `Extends: IgxGridBaseDirective`. A `member` lookup that misses on the entry walks that chain (`ApiDocLoader.getBases`) and answers `IgxGridComponent.allowFiltering (property, inherited from IgxGridBaseDirective)`. A full entry or section ends with a note listing the base types. The `Extends:` line is written by `src/data/llms-utils.ts` in the api-docs repo; API docs generated before that change have no such line and inherited members are not found.

**Examples:**

```json
// Full entry
{ "platform": "webcomponents", "component": "IgcCheckboxComponent" }

// One section only
{ "platform": "angular", "component": "IgxGridComponent", "section": "events" }

// One member only
{ "platform": "webcomponents", "component": "IgcCheckboxComponent", "member": "checked" }

// Shorthand — same effect as the previous example
{ "platform": "webcomponents", "component": "IgcCheckboxComponent#checked" }
```

## Directory Structure

```
igniteui-doc-mcp/
  angular/                          # Angular git submodules
    igniteui-angular-samples/       # Angular sample apps (component source code)
    igniteui-angular-examples/      # Additional examples (charts, maps, etc.)
  react/                            # React git submodules
    igniteui-react-examples/        # React example projects
  webcomponents/                    # WebComponents git submodules
    igniteui-wc-examples/           # WebComponents example projects
  blazor/                           # Blazor git submodules
    igniteui-blazor-examples/       # Blazor example projects
  common/                           # Cross-platform git submodules
    igniteui-documentation/         # Documentation source for all four frameworks (Astro + .mdx)
  docs_baseline/                    # Tracked in git: post-inject snapshots for incremental diff
    angular/                        # Last-processed prepared docs (per platform)
    react/
    blazor/
    webcomponents/
  scripts/                          # Pipeline scripts
    build-db.ts                     # Build SQLite DB from compressed docs
    diff-docs.ts                    # Compare prepared docs against baseline (SHA-256)
    rewrite-api-links.ts            # Rewrite infragistics.com API URLs → mcp:get_api_reference refs
    update-baseline.ts              # Sync baseline after successful compression
  src/                              # MCP server source
    index.ts                        # MCP server (sql.js + FTS4 queries)
    sql.js.d.ts                     # Type declarations for sql.js
  dist/                             # Build artifacts (gitignored)
    docs_processing/<platform>/     # Export output
    docs_prepeared/<platform>/      # Inject output (code samples embedded)
    docs_final/<platform>/          # Compress output (LLM-compressed)
      _compression_stats.json       # Aggregate compression stats (includes total_tokens)
      _compression_log.csv          # Per-file log (file, sizes, tokens)
    diff-manifest.json              # Diff output (changed/added/deleted/unchanged lists)
    igniteui-docs.db                # SQLite DB with FTS4 (built by build-db.ts)
    validation_report_<platform>.json  # Validation results (per platform)
  docs/                             # Plans and documentation
  .gitattributes                    # Enforces LF line endings for docs_baseline/
```

## Docs

| File | Description |
|------|-------------|
| `docs/progress.md` | Implementation progress tracker |
| `docs/knowledgebase.md` | Cross-platform lessons learned (36 entries) |
| `docs/xplat-docs-architecture.md` | Historical: the gulp build of the archived igniteui-xplat-docs repo |
| `docs/react-pipeline.md` | React pipeline implementation plan |
| `docs/wc-pipeline-plan.md` | WebComponents pipeline implementation plan |
| `docs/blazor-pipeline-plan.md` | Blazor pipeline implementation plan |
| `docs/db.md` | SQLite + FTS4 database integration (implemented) |
| `docs/batch-compression.md` | OpenAI Batch API for compression — 50% cost reduction (implemented) |
| `docs/incremental-processing.md` | Incremental processing design — diff-based compression to skip unchanged docs (implemented) |
| `docs/url_rewrite_plan.md` | URL → MCP-ref rewriter — `member`-aware `get_api_reference` + deterministic link rewrite step (implemented) |
| `docs/impl_plan.md` | Code-view injection plan |
| `docs/toc_based_processing.md` | TOC-based file selection plan |
| `docs/prefix_fix.md` | Angular prefix fix plan |
