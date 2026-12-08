---
name: igniteui-cli-smoke-test
description: "Validating template changes: build, the Jasmine template specs (running one spec file), and the smoke test (scripts/smoke-test.sh: scaffold with the local CLI, add templates, install, build); judging results, checking kept projects, triaging failures. WHEN TO USE: verifying template or version changes, running template specs, reading or triaging output/smoke results, editing scripts/smoke-test.sh. WHEN NOT TO USE: looking up template layout or where versions are pinned (igniteui-cli-template-anatomy)."
license: MIT
---

# Ignite UI CLI: Build, Template Specs, Smoke Test

`scripts/smoke-test.sh` is the **only** check that a generated project actually installs and builds. Jasmine stubs `PackageManager.installPackages` and the Angular CLI (`ng new` / `ng add`, which create every Angular project), so a green Jasmine run says nothing about real npm resolution, what the current Angular CLI generates, or TypeScript compilation of generated code. Run the build and the template specs first: they are fast and catch id and pin mistakes before a slow smoke run.

## Build and Template Specs

- Dependencies are installed with `npm ci` from `package-lock.json`; the repository does not use yarn. Run `npm install` or `npm install <pkg>` only when asked: either can rewrite `package-lock.json`, which agents leave untouched. A build that fails on dependencies is reported, not "fixed" by reinstalling.
- `npm run build` after any `.ts` change. Jasmine and the smoke test run the **compiled** `.js`, so without a build they test stale code.
- `npm run lint` skips `packages/cli/templates/**` and every `**/files/**` (ignored in `eslint.config.mjs`). React, Web Components and jQuery template code is therefore only linted inside a generated project (see "Checking a Kept Project").
- `npm run jasmine` ignores arguments and always runs every spec. To run one file, pass the compiled spec to the Jasmine CLI: `npx jasmine spec/templates/react-spec.js`. Leave `spec/jasmine-runner.ts` as it is.
- A run that reports **INCOMPLETE** only because some specs are pending (`xit`/`pending()`) still exits 0 and counts as a pass. Any failed spec is a failure.

### Specs That Guard Templates

| Spec | Guards |
|---|---|
| `spec/templates/angular-spec.ts` | Template ids exist; no file collisions between templates; every `igniteui-angular` pin in templates equals `IGNITEUI_ANGULAR_PACKAGE`; project templates carry none of the files the Angular CLI generates and the scaffold patches (`angular.json`, `package.json`, tsconfigs, `src/main.ts`) |
| `spec/templates/angular-scaffold-spec.ts` | The Angular project scaffold, against the stubbed Angular CLI: command sequence, every patch to the generated `angular.json`, `package.json` and tsconfigs, the projects' `extras`, cleanup on failure |
| `spec/templates/react-spec.ts` | Same, for all four `IGNITEUI_REACT_*` constants |
| `spec/templates/webcomponents-spec.ts` | Ids and collisions only. It does **not** check version pins against the constants |
| `spec/templates/template-contracts-spec.ts` | Every jQuery, React, Web Components and Blazor project and component template: matches its framework and project type, its template paths exist, it generates a config |
| `spec/unit/TemplateManager-spec.ts`, `spec/unit/list-spec.ts` | Template discovery and `ig list` output |
| `spec/acceptance/*` | `ig new`, `ig add`, `ig generate` end to end, with package install stubbed |
| `spec/acceptance/wizard-spec.ts` | The interactive `ig new` wizard for every answer combination of every framework (scenarios from `spec/helpers/wizard-matrix.ts`): the exact prompts asked, the generated config and template files, the `dotnet new` arguments for Blazor, and the AI config files. Answers are scripted through `inquirerWrapperTesting.promptDelegates`; install, git and `dotnet` are stubbed |

The template specs for a framework run in about 15 seconds, after `npm run build`:

```bash
npx jasmine spec/templates/angular-spec.js spec/templates/angular-scaffold-spec.js
npx jasmine spec/templates/react-spec.js spec/templates/template-contracts-spec.js
npx jasmine spec/templates/webcomponents-spec.js spec/templates/template-contracts-spec.js
```

A failing "no internal collisions" spec means two templates would write the same file path: give the new template a distinct `__path__`/file prefix layout and keep the spec as it is.

## Running the Smoke Test

Preconditions: `npm run build` has run (the script refuses otherwise); `node` and `npm` on PATH; network access to npm.

| Goal | Command | Typical time |
|---|---|---|
| A few templates, one framework | `scripts/smoke-test.sh -f react --templates rating,grid` | ~1 min |
| All component templates, one framework | `scripts/smoke-test.sh -f webcomponents` | a few min |
| Every project template, one framework | `scripts/smoke-test.sh -f angular --all-projects` | ~2 min for Web Components; Angular is slowest |
| Bisect which template breaks a build | `scripts/smoke-test.sh -f angular --isolate --templates a,b,c` | slow |
| Create projects through the interactive wizard | `scripts/smoke-test.sh -f blazor --wizard pairs` | ~10 s per Blazor project; npm frameworks ~1-3 min each |
| Add a template from a template registry | `scripts/smoke-test.sh --registry` (with `--templates` the fixture is added after those) | ~1-3 min per framework |
| Create a project from a registry's project template | `scripts/smoke-test.sh --registry -f custom` | ~30 s |
| Keep generated projects for inspection | add `--keep` | |

Defaults: angular, react, webcomponents; default project template; all component templates. jQuery and Blazor are opt-in (`-f jquery`, `-f blazor`): jQuery needs ProGet credentials for 13 templates and has no build; Blazor needs the .NET SDK and has no component templates.

`--wizard each|pairs|all` creates each project through the interactive `ig new` wizard instead of `ig new <name>`: `scripts/smoke-wizard.mjs` sends arrow keys and Enter over a pipe and fails on any unexpected prompt, an answer the prompt does not offer, or a prompt sequence that differs from `spec/helpers/wizard-matrix.ts`. The scenarios come from the registered templates; `each` covers every answer at least once, `pairs` every pair of answers, `all` every combination. Without a TTY the CLI skips the AI config prompts and Blazor's "Run the app now", so those are covered only by `wizard-spec.ts`. The wizard runs `npm install` itself (its "Complete and Install packages" step), then the usual `install`/`build` steps run. Results rows use the step `wizard` and the scenario id; logs are `<fw-short>-w-<scenario>-wizard.log`.

`--registry` starts `scripts/smoke-registry.mjs`, a fixture registry with one item per framework, over HTTPS on `127.0.0.1` with a self-signed certificate made by `openssl` for the run and trusted through `NODE_EXTRA_CA_CERTS`. Each project gets `ig registry add @smoke <url>` and `ig add @smoke/<fw-short>-view registry-view --yes`. Every item also carries a `.env.example`, one of the dot files an item can add, and the step fails when it is not written to the project. It supports Angular, React and Web Components and cannot be combined with `--wizard`, `--all-projects` or `--isolate`. Results rows use the step `registry`; logs are `<dir>-add-registry.log`, `registry-server.log` and `registry-certificate.log`. The item is cached under `~/.igniteui-cli/registry-cache/@smoke`.

`--registry -f custom` covers project templates and the `custom` framework, which the CLI has no templates of its own for; `custom` is not in the default framework list. The fixture has a Vue project (`@smoke/vue-starter`, Vite) and a view for it (`@smoke/vue-view`). The run does `ig registry add @smoke <url> --global`, `ig new cu-default --template @smoke/vue-starter --yes --skip-install --skip-git` and `ig add @smoke/vue-view registry-view --yes`, then the usual install, `ig doctor` and `npm run build`. `ig new` reads registries from the global configuration only, so these CLI calls run with `HOME` and `USERPROFILE` set to `<out>/home`; the user's own configuration and registry cache are not touched. The `registry` step fails when the view, its `.env.example`, the project's `.gitignore` or the project name in `package.json` is missing. `src/App.vue` of the fixture imports every file in `src/views/`, so the build compiles the added view. `--templates` and `-p` do nothing for `custom`.

`--all-projects` takes its list from `ig list`, so **hidden project templates** (`isHidden = true` in the project's `index.ts`, e.g. `base`, `side-nav-auth`, `ai-config`) are not scaffolded. Most reuse the `_base` / `_base_with_home` files; a hidden project with its own packages (a `files/package.json`, or Angular `extras` as in `side-nav-auth`) is covered only by `scripts/smoke-test.sh -f <fw> -p <project-id>`. Hidden projects can also reuse another project's `files/` through `templatePaths` (Angular `side-nav-mini-auth` includes `side-nav-auth/files` and its packages), so a change there needs a `-p` run for each project that pulls it in.

Runs longer than a few minutes: use a long command timeout, or run it in the background with output redirected to a file and wait for the process to exit. The `Results:` line is not the end: when nothing failed and `--keep` is not set, the script deletes the generated projects after printing it. The script **wipes its `--out` directory at start**, so give each run its own directory (e.g. `--out output/smoke-react`, `--out output/smoke-react-projects`) when you need more than one run's results, and never run two at once into the same directory.

In a cloud agent session (time-limited, see `AGENTS.md`), the build is already done by the setup workflow unless you changed `.ts` sources. Scope each run with `-f <fw>` and `--templates` / `-p`; a full run of all three frameworks can take most of the session.

## Results

- `output/smoke/results.tsv`: one row per step, columns `framework  step  template  status  seconds`. Steps: `new`, `wizard`, `add`, `install`, `doctor`, `build`. Status: `PASS`, `FAIL`, `SKIP`.
- `output/smoke/logs/<dir>-<step>[-<id>].log`, where `<dir>` is `<fw-short>-<project>` (or `<fw-short>-<id>` with `--isolate`) and `<fw-short>` is `ng`, `rc`, `wc`, `jq`, `bz`. Examples: `rc-default-add-rating.log`, `wc-default-install.log`, `ng-default-doctor.log`, `ng-default-build.log`.
- Generated projects are deleted on full success unless `--keep`; on any failure they are kept under `output/smoke/<dir>/`.

## What a PASS Proves, Per Framework

| Framework | Generated `build` script | Type-checks template code? |
|---|---|---|
| Angular | `ng build` | Yes, for code reachable from the app |
| React | `tsc -b && vite build` | Yes |
| Web Components | `vite build` | **No.** Vite strips types without checking, and an added view that no route imports is not even bundled |

So for **Web Components**, a smoke PASS proves the template is added and its packages install, not that its code compiles. For **Angular**, `ng build` compiles from `tsconfig.app.json`, which excludes `*.spec.ts`, so the template's spec is neither type-checked nor run. No build runs the template's test file. A **kept project** closes these gaps.

`ig add` from the command line does not register a route for Web Components templates, so a missing entry in the generated `app-routing.ts` is expected, not a template defect.

## Checking a Kept Project

Run the smoke test with `--keep`, then in the kept project (`<out>/<dir>/`) check the template `<id>`:

| Framework | Type-check | Lint | Test file |
|---|---|---|---|
| Angular | covered by `ng build` | `npx eslint src/app/<id>` | `npx ng test --include src/app/<id> --browsers=chromium --watch=false` (the `@angular/build:unit-test` builder, which uses Vitest) |
| React | covered by `tsc -b` | `npx eslint src/app/<id>` | `npx vitest run src/app/<id>` |
| Web Components | `npx tsc --noEmit` | `npx eslint src/app/<id>` | `npx vitest run src/app/<id>` |

The test runners use browser mode with Playwright Chromium. If one fails because the browser is missing, run `npx playwright install chromium` once and retry; that is environment setup, not a template defect. In a cloud agent session the firewall blocks that download: report the test step as an environment failure instead.

## Judging a Step

**Exit codes alone are not trustworthy**: `Util.error` logs and returns without setting a code. The script already judges each step on exit code **plus** a log scan (`doesn't exist|is not valid|not supported|not found|^Error: |Error installing|npm error`) **plus** an artifact check (`ignite-ui-cli.json` after `new` and `wizard`, or the project folder for Blazor, which has no `ignite-ui-cli.json`; more files under `src/` after `add`). Trust `results.tsv`, then read the log for the reason.

## Classifying Failures

| Symptom in log | Class | Usually caused by |
|---|---|---|
| `add` FAIL, "Template doesn't exist in the current library", and no folder with that id exists | Invalid input | The id passed to `--templates` is wrong; nothing to fix in code |
| `add` FAIL, "Template doesn't exist", but the folder exists | Template defect | `id` field differs from what was passed, template not discovered, missing `index.ts`, or stale build |
| `install` FAIL with `ETARGET` / `No matching version` / `404` | Version pin | A pin names a version that is not published |
| `install` FAIL with `ERESOLVE` / peer dependency conflict | Version pin | A pin is outside a peer range of another installed package. `peerOptional` conflicts **also** fail install once both packages are present |
| `doctor` FAIL | Version pin or CLI defect | `ig doctor` reported a `fail` row on the installed project (the log names the check): an Ignite UI package missing or outside its declared range, or a config the CLI wrote and cannot resolve. `warn` rows do not fail the step |
| `build` FAIL with `TS2305` / `TS2724` "has no exported member" | Template defect or version pin | Template imports a symbol that does not exist in the pinned version |
| `build` FAIL with `TS2322` / `TS2339` on a component prop | Template defect or version pin | Prop renamed/removed, or invented |
| `build` FAIL pointing into a project file (`main.ts`, `app.config.ts`, `App.tsx`) | Project-template defect | Not caused by a component template |
| `ETIMEDOUT`, `ECONNRESET`, `EAI_AGAIN`, registry 5xx | Environment | Network; re-run before blaming code |
| jQuery `401`/`403` from ProGet | Environment | Missing credentials, expected without them |
| `dotnet: command not found` | Environment | .NET SDK missing |

### Notes on Reading Results

- `install` and `build` rows are recorded against the **project directory** (e.g. `ng-default`), not a template. To find the template behind an `ERESOLVE`/`ETARGET`, match the package named in the error against the `packages` of the templates added in that run.
- A failed `install` writes **no `build` row** at all (not `SKIP`). Report the build as not run because of the install failure.
- npm reports **only the first** `ERESOLVE`. After finding one conflict, check the other pins too: `npm view <main-pkg>@<version> peerDependencies` against each added template's `packages`.
- A smoke run tests the **compiled** templates (`index.js`). If any template `.ts` changed since the last `npm run build`, the run tests stale pins and ids. When unsure, rebuild first.

## Mapping an Install Error Back to Source

A pin in an install error comes from one of: the template's variant `index.ts` (`this.packages`), the framework's `constants.ts`, or a project template's `files/package.json`. An Angular project's own packages follow `IGNITEUI_ANGULAR_PACKAGE`: `igniteui-angular` at that range, the rest at whatever `ng add` and the project's `extras` resolve, so an install error there is an upstream peer conflict (template-anatomy skill, "Angular Projects").

## Mapping a Build Error Back to Template Source

A generated file `output/smoke/<dir>/src/app/<id>/<id>.<ext>` comes from the template's `files/src/app/__path__/__filePrefix__.<ext>`:

| Framework | Template root |
|---|---|
| angular (`ng`) | `packages/igx-templates/igx-ts/<component>/<variant>/files/` |
| react (`rc`) | `packages/cli/templates/react/igr-ts/<component>/<variant>/files/` |
| webcomponents (`wc`) | `packages/cli/templates/webcomponents/igc-ts/<component>/<variant>/files/` |

When one combined project fails to build and the error does not name the file clearly, re-run with `--isolate --templates <suspects>`.

## Triaging a Run

Use this when a run failed, or when asked to make sense of an existing `output/smoke/` (or another `--out` directory). Triage changes no files. If there is no `results.tsv`, say so and stop.

1. Read `results.tsv` and list every `FAIL` row.
2. For each, open the matching log and find the **first** meaningful error line. Quote it; do not guess a cause the log does not support.
3. Classify it with the table above.
4. Map it to source: build errors through the generated path to the template's `files/`; install errors through the package named in the error to its pin, naming the template that added it.
5. For every `ERESOLVE`, check the remaining pins against the main package's peers (npm reports only the first conflict) and report latent conflicts as advisories.
6. Report the root of a cascade (failed `install`, no `build` row), not the cascade.
7. Re-run only for an environment failure, once, and say that you did.

Report one row per failure:

| Framework | Step | Project / culprit template | Class | Evidence (log:line, error) | Source at fault |
|---|---|---|---|---|---|

End with the PASS/FAIL/SKIP totals, whether the run as a whole is trustworthy (not when most failures are network), and the exact re-run command if one is warranted (e.g. `--isolate --templates <suspects>`).

## Constraints When Editing the Script

- Call the CLI through `cli` (which loads `packages/cli/lib/cli.js`), never `bin/execute.js`. The wrapper hands off to a project-local `igniteui-cli` whenever one is installed, and Angular projects install one during `ig new`, so calls through it would test the published CLI, not this checkout.
- Keep the three-way step judgement (exit code, log scan, artifact) intact.

## Related Skills

- [`igniteui-cli-template-anatomy`](../igniteui-cli-template-anatomy/SKILL.md)
