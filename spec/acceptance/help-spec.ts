import { GoogleAnalytics, Util } from "@igniteui/cli-core";
import * as cli from "../../packages/cli/lib/cli";

const execLocation = "packages/cli/bin/execute.js";
describe("Help command", () => {
	it("should list all available commands", async () => {
		spyOn(GoogleAnalytics, "post");
		const consoleSpy = spyOn(console, "log");

		try {
			await cli.run(["--help"]);
		} catch (e) {
			fail(e);
		}

		const originalHelpText: string = `Usage: ig [command] [options]

		Run without a command to start the interactive step-by-step project setup.

		Commands:
		ig new [name]             Creates a project
		ig add [template] [name]  Adds a component or view template to the current project
		ig build                  Builds the project
		ig start                  Starts the project
		ig generate               Generates custom templates (see subcommands) [aliases: g]
		ig config                 Gets, sets or adds a configuration property (see subcommands)
		ig doc [term]             Searches the Ignite UI docs for the given term
		ig test                   Executes project tests
		ig list                   Lists frameworks, project templates and component templates [aliases: l]
		ig upgrade-packages       Switches trial Ignite UI packages to their licensed equivalents [aliases: upgrade]
		ig update [packages..]    Updates packages and runs their migrations
		ig mcp                    Starts the Ignite UI MCP server for AI assistant integration
		ig ai-config              Configures Ignite UI AI tooling (MCP servers, AI coding skills and instructions)
		ig doctor                 Checks the environment and the current project for common problems

	    Options:
		-v, --version  Show current Ignite UI CLI version                    [boolean]
		-h, --help     Show help                                             [boolean]
		
		Examples:
		ig                                 Launch the interactive step-by-step project setup
		ig new my-app --framework angular  Scaffold a new Ignite UI for Angular	project
		ig add grid main-grid              Add a Grid component to the current project
		ig list                            Show all frameworks and their project templates`.replace(/\s/g, "");

		expect(GoogleAnalytics.post).toHaveBeenCalledWith({ t: "screenview", cd: "$ig help" });
		expect(consoleSpy).toHaveBeenCalledTimes(1);
		const actualText: string = (consoleSpy.calls.mostRecent().args[0] + "").replace(/\s/g, "");
		expect(actualText).toContain(originalHelpText);
	});

	it("should show help for the new command", async () => {
		const child = Util.spawnSync("node", [execLocation, "new", "--help"], {
			encoding: "utf-8"
		});
		const originalNewHelpText: string = `ig new [name]

			Creates a project

			Positionals:
			name, n  Project name                                                 [string]

			Options:
			-v, --version             Show current Ignite UI CLI version         [boolean]
			-h, --help                Show help                                  [boolean]
			-f, --framework           Framework to scaffold the project for.
				[string] [choices: "angular", "blazor", "jquery", "react", "webcomponents"]
																		[default: "angular"]
			-t, --type                Project type (depends on framework)         [string]
				--theme, --th         Project theme (depends on project type)     [string]
				--hosting             Blazor hosting model (Blazor projects only)
											[string] [choices: "Server", "Wasm", "Auto"]
				--variant             Theme variant (Blazor projects only)
													[string] [choices: "light", "dark"]
				--skip-git, --sg      Do not initialize a git repository for the project
																				[boolean]
				--skip-install, --si  Do not install packages after scaffolding (Angular
											projects install them anyway: \`ng add\` needs them)  [boolean]
				--template            Project template                            [string]
				--agents              AI agents/tools to generate configuration files for
					[array] [choices: "generic", "claude", "copilot", "cursor", "codex",
											"windsurf", "gemini", "junie", "none"]
				--assistants          Coding assistant(s) to configure MCP servers for
					[array] [choices: "generic", "vscode", "cursor", "gemini", "junie",
																			"none"]

			Examples:
			ig new my-app                       Scaffold a new project interactively
			ig new my-app -f angular -t igx-ts  Scaffold an Ignite UI for Angular project`;

		const replacedNewHelpText: string = originalNewHelpText.replace(/\s/g, "");
		const actualNewText: string = (child.stdout.toString()).replace(/\s/g, "");

		expect(actualNewText).toContain(replacedNewHelpText);
	});

	it("should show help for the config sub-commands", async () => {
		const child = Util.spawnSync("node", [execLocation, "config", "--help"], {
			encoding: "utf-8"
		});
		const originalNewHelpText: string = `Commands:
		ig config get <property>          Gets a configuration property
		ig config set <property> <value>  Sets a configuration property
		ig config add <property> <value>  Adds a value to an existing configuration array

		Options:
		-v, --version  Show current Ignite UI CLI version                    [boolean]
		-h, --help     Show help                                             [boolean]
		-g, --global   Use the global configuration                          [boolean]`;

		const replacedNewHelpText: string = originalNewHelpText.replace(/\s/g, "");
		const actualNewText: string = (child.stdout.toString()).replace(/\s/g, "");

		expect(actualNewText).toContain(replacedNewHelpText);
	});

	it("should show help for the generate sub-commands", async () => {
		const child = Util.spawnSync("node", [execLocation, "generate", "--help"], {
			encoding: "utf-8"
		});
		const originalNewHelpText: string = `Commands:
		ig generate template [name]  Generates a custom template scaffold [aliases: t]

		Options:
		-v, --version  Show current Ignite UI CLI version                    [boolean]
		-h, --help     Show help                                             [boolean]`;

		const replacedNewHelpText: string = originalNewHelpText.replace(/\s/g, "");
		const actualNewText: string = (child.stdout.toString()).replace(/\s/g, "");

		expect(actualNewText).toContain(replacedNewHelpText);
	});

	it("should show help for the generate template sub-commands", async () => {
		const child = Util.spawnSync("node", [execLocation, "g", "t", "-h"], {
			encoding: "utf-8"
		});
		const originalNewHelpText: string = `
		Options:
		-v, --version      Show current Ignite UI CLI version                [boolean]
		-h, --help         Show help                                         [boolean]
		-f, --framework    Framework to generate the template for [string] [default: "jquery"]
		-n, --name         Template name         [string] [default: "custom-template"]
		-s, --skip-config  Run without updating the CLI config [boolean] [default: false]
		-t, --type         Project type (depends on framework)                [string]
		`;

		const replacedNewHelpText: string = originalNewHelpText.replace(/\s/g, "");
		const actualNewText: string = (child.stdout.toString()).replace(/\s/g, "");

		expect(actualNewText).toContain(replacedNewHelpText);
	});

	it("should show help for the list command", async () => {
		const child = Util.spawnSync("node", [execLocation, "list", "-h"], {
			encoding: "utf-8"
		});
		const originalNewHelpText: string = `
		Options:
		-v, --version    Show current Ignite UI CLI version                  [boolean]
		-h, --help       Show help                                           [boolean]
		-f, --framework  Framework to list templates for                      [string]
		-t, --type       Project type (depends on framework)                  [string]
		`;

		const replacedNewHelpText: string = originalNewHelpText.replace(/\s/g, "");
		const actualNewText: string = (child.stdout.toString()).replace(/\s/g, "");

		expect(actualNewText).toContain(replacedNewHelpText);
	});

	it("should show help for the test command", async () => {
		const child = Util.spawnSync("node", [execLocation, "test", "-h"], {
			encoding: "utf-8"
		});

		const originalNewHelpText: string = `
		Options:
		-v, --version  Show current Ignite UI CLI version                    [boolean]
		-h, --help     Show help                                             [boolean]
		    --e2e      Execute end-to-end tests                              [boolean]
		`;

		const replacedNewHelpText: string = originalNewHelpText.replace(/\s/g, "");
		const actualNewText: string = (child.stdout.toString()).replace(/\s/g, "");

		expect(actualNewText).toContain(replacedNewHelpText);
	});

	it("should show help for the doc command", async () => {
		const child = Util.spawnSync("node", [execLocation, "doc", "-h"], {
			encoding: "utf-8"
		});

		const originalNewHelpText: string = `
		Positionals:
		term  Term to search for                                              [string]

		Options:
		-v, --version    Show current Ignite UI CLI version                  [boolean]
		-h, --help       Show help                                           [boolean]
		-o, --open       Open the Infragistics website search in the browser [boolean]
			--read       Print a doc by the name listed in the search results [string]
		-f, --framework  Framework docs to search (detected from the project by default)
			[string] [choices: "angular", "react", "webcomponents", "blazor"]
			--limit      Number of results to print, up to 20   [number] [default: 10]
		`;

		const replacedNewHelpText: string = originalNewHelpText.replace(/\s/g, "");
		const actualNewText: string = (child.stdout.toString()).replace(/\s/g, "");

		expect(actualNewText).toContain(replacedNewHelpText);
	});

	it("should show help for the build command", async () => {
		const child = Util.spawnSync("node", [execLocation, "build", "-h"], {
			encoding: "utf-8"
		});

		// ig build does not expose any options so just expect to see the general help text
		const originalNewHelpText: string = `
		Options:
		-v, --version  Show current Ignite UI CLI version                    [boolean]
		-h, --help     Show help                                             [boolean]
		`;

		const replacedNewHelpText: string = originalNewHelpText.replace(/\s/g, "");
		const actualNewText: string = (child.stdout.toString()).replace(/\s/g, "");

		expect(actualNewText).toContain(replacedNewHelpText);
	});

	it("should show help for the start command", async () => {
		const child = Util.spawnSync("node", [execLocation, "start", "-h"], {
			encoding: "utf-8"
		});

		const originalNewHelpText: string = `
		Options:
		-v, --version  Show current Ignite UI CLI version                    [boolean]
		-h, --help     Show help                                             [boolean]
		-p, --port     Port to serve the app on                               [number]
		`;

		const replacedNewHelpText: string = originalNewHelpText.replace(/\s/g, "");
		const actualNewText: string = (child.stdout.toString()).replace(/\s/g, "");

		expect(actualNewText).toContain(replacedNewHelpText);
	});

	it("should show help for the upgrade command", async () => {
		const child = Util.spawnSync("node", [execLocation, "upgrade-packages", "-h"], {
			encoding: "utf-8"
		});

		const originalNewHelpText: string = `
		Switches trial Ignite UI packages to their licensed equivalents
		Options:
		-v, --version             Show current Ignite UI CLI version         [boolean]
		-h, --help                Show help                                  [boolean]
		--skip-install, --si  Switch the packages without running npm install [boolean] [default: false]
		Version ranges are kept. To update package versions, use ig update.
		`;

		const replacedNewHelpText: string = originalNewHelpText.replace(/\s/g, "");
		const actualNewText: string = (child.stdout.toString()).replace(/\s/g, "");

		expect(actualNewText).toContain(replacedNewHelpText);
	});

	it("should show help for the update command", async () => {
		const child = Util.spawnSync("node", [execLocation, "update", "-h"], {
			encoding: "utf-8"
		});

		const originalHelpText: string = `
		Updates packages and runs their migrations
		Positionals:
		packages  Packages to update: name, name@version, name@range or name@tag  [array] [default: []]
		Options:
		-v, --version             Show current Ignite UI CLI version         [boolean]
		-h, --help                Show help                                  [boolean]
		--dry-run                 Preview the update without changing any files [boolean] [default: false]
		--skip-install, --si      Update package.json without installing (not supported for Angular) [boolean] [default: false]
		--force                   Apply updates despite peer dependency conflicts [boolean] [default: false]
		--allow-dirty             Proceed even if the project has uncommitted changes [boolean] [default: false]
		--verbose                 Show version resolution and install details [boolean] [default: false]
		--migrate-only            Only run the migrations of an installed package, without changing versions [boolean]
		--from                    Version to run migrations from (requires --migrate-only) [string]
		--to                      Version to run migrations up to (requires --from); defaults to the installed version [string]
		--name                    Run a single migration by name (implies --migrate-only) [string]
		React and Web Components:
		  Without packages, lists the available updates of the packages that support ig update, changing nothing.
		  With packages, updates them with their package group and the peer dependencies they need, installs,
		  then runs the migrations they declare in "ig-update".
		  Ignite UI packages are updated one major version at a time, like Angular's packages with ng update.
		  With --migrate-only or --name, runs the migrations an installed package declares in "ig-update".
		Angular:
		  Runs the project's ng update. Without packages, it lists the available updates; with packages,
		  it installs their latest versions, including new majors, and applies migrations.
		To switch trial Ignite UI packages to their licensed equivalents, use ig upgrade-packages.
		`;

		const replacedHelpText: string = originalHelpText.replace(/\s/g, "");
		const actualText: string = (child.stdout.toString()).replace(/\s/g, "");

		expect(actualText).toContain(replacedHelpText);
	});

	it("should show help once for multiple update validation errors", async () => {
		const child = Util.spawnSync("node", [execLocation, "update", "pkg", "--name", "first", "--from", "0.9.0"], {
			encoding: "utf-8"
		});

		expect(child.status).toBe(1);
		expect(child.stderr.toString()).toContain("from -> migrate-only");
		expect(child.stderr.toString().match(/mutually exclusive/g)).toEqual(["mutually exclusive"]);
		expect(child.stdout.toString().match(/ig update \[packages\.\.\]/g)).toEqual(["ig update [packages..]"]);
	});

	it("should show help for the mcp command", async () => {
		const child = Util.spawnSync("node", [execLocation, "mcp", "-h"], {
			encoding: "utf-8"
		});

		const originalHelpText: string = `
		Options:
		-v, --version  Show current Ignite UI CLI version                                [boolean]
		-h, --help     Show help                                                         [boolean]
			--remote   Backend URL for remote mode (uses HTTP instead of local SQLite)   [string]
			--debug    Enable debug logging to mcp-server.log                 [boolean] [default: false]`;

		const replacedHelpText: string = originalHelpText.replace(/\s/g, "");
		const actualNewText: string = (child.stdout.toString()).replace(/\s/g, "");

		expect(actualNewText).toContain(replacedHelpText);
	});

	it("should show help for the ai-config command", async () => {
		const child = Util.spawnSync("node", [execLocation, "ai-config", "-h"], {
			encoding: "utf-8"
		});

		const originalHelpText: string = `
		Options:
		-v, --version     Show current Ignite UI CLI version                           [boolean]
		-h, --help        Show help                                                    [boolean]
			--agents      AI agents/tools to generate configuration files for          [array]
				[choices: "generic", "claude", "copilot", "cursor", "codex", "windsurf", "gemini", "junie", "none"]
			--assistants  Coding assistant(s) to configure MCP servers for             [array]
				[choices: "generic", "vscode", "cursor", "gemini", "junie", "none"]
		-f, --framework   Manually set project framework to configure AI for.          [string]
			[choices: "angular", "blazor", "react", "webcomponents"]`;

		const replacedHelpText: string = originalHelpText.replace(/\s/g, "");
		const actualNewText: string = (child.stdout.toString()).replace(/\s/g, "");

		expect(actualNewText).toContain(replacedHelpText);
	});
});
