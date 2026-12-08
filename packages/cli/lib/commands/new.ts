import { AI_AGENT_CHOICES, AI_ASSISTANT_CHOICES, AIAgentTarget, type AiCodingAssistant, App, type BaseTemplateManager, GoogleAnalytics, PackageManager, ProjectConfig, ProjectLibrary, TEMPLATE_MANAGER, Util } from "@igniteui/cli-core";
import * as path from "path";
import { PromptSession } from "./../PromptSession";
import { NewCommandType, PositionalArgs } from "./types";
import { ArgumentsCamelCase, Choices } from "yargs";
import { configure, configureSkills } from "./ai-config";
import { createRegistryProject } from "./new-registry";

// explicit typing because `type: "string"` will be inferred as `type: string` which yargs will not like
const _framework: {
    alias: string;
    default: string;
    describe: string;
    type: "string";
    choices: Choices;
} = {
	alias: "f",
	default: "angular",
	describe: "Framework to scaffold the project for.",
	type: "string",
	choices: []
};

const IG_NEXT_STEPS = [
	"ig add      start guided mode for adding views to the app",
	"ig start    starts a web server and opens the app in the default browser"
];

function logNextSteps(name: string, steps: string[]) {
	Util.log("");
	Util.log("Next Steps:");
	Util.log(`  cd ${Util.quoteIfNeeded(name)}`);
	steps.forEach(step => Util.log(`  ${step}`));
}

const command: NewCommandType = {
	command: "new [name]",
	describe: "Creates a project",
	builder: (yargs) => {
		return yargs
			.positional("name", {
				describe: "Project name (same as --name/-n)",
				type: "string"
			})
			.option("name", {
				alias: "n",
				describe: "Project name",
				type: "string"
			})
			.option("framework", _framework)
			.option("type", {
				alias: "t",
				describe: "Project type (depends on framework)",
				type: "string"
			})
			.option("theme", {
				alias: "th",
				describe: "Project theme (depends on project type)",
				type: "string"
			})
			.option("hosting", {
				describe: "Blazor hosting model (Blazor projects only)",
				type: "string",
				choices: ["Server", "Wasm", "Auto"]
			})
			.option("variant", {
				describe: "Theme variant (Blazor projects only)",
				type: "string",
				choices: ["light", "dark"]
			})
			.option("skip-git", {
				alias: "sg",
				describe: "Do not initialize a git repository for the project",
				type: "boolean"
			})
			.option("skip-install", {
				alias: "si",
				describe: "Do not install packages after scaffolding (Angular projects install them anyway: `ng add` needs them)",
				type: "boolean"
			})
			.option("template", {
				describe: "Project template, or one of a template registry as @namespace/template",
				type: "string"
			})
			.option("yes", {
				alias: "y",
				describe: "Create a project from a registry, and install its packages, without asking for confirmation",
				type: "boolean"
			})
			.option("agents", {
				describe: "AI agents/tools to generate configuration files for",
				choices: [...AI_AGENT_CHOICES, "none"] as string[],
				type: "array"
			})
			.option("assistants", {
				describe: "Coding assistant(s) to configure MCP servers for",
				choices: [...AI_ASSISTANT_CHOICES, "none"] as string[],
				type: "array"
			})
			.example("$0 new my-app", "Scaffold a new project interactively")
			.example("$0 new my-app -f angular -t igx-ts", "Scaffold an Ignite UI for Angular project")
			.example("$0 new my-app --template @acme/starter", "Create a project from a template registry of the global configuration");
	},
	async handler(argv: ArgumentsCamelCase<PositionalArgs>) {
		GoogleAnalytics.post({
			t: "screenview",
			cd: "New"
		});

		if (ProjectConfig.hasLocalConfig()) {
			return Util.error("There is already an existing project.", "red");
		}
		const templateManager = App.container.get<BaseTemplateManager>(TEMPLATE_MANAGER);
		if (argv.template?.startsWith("@")) {
			if (!argv.name) {
				return Util.error("A project name is needed: ig new <name> --template @namespace/template", "red");
			}
			await createRegistryProject({
				template: argv.template,
				name: argv.name,
				yes: argv.yes,
				skipInstall: !!argv.skipInstall,
				skipGit: !!argv.skipGit,
				agents: argv.agents as (AIAgentTarget | "none")[],
				assistants: argv.assistants as (AiCodingAssistant | "none")[]
			});
			return;
		}
		if (!argv.name) {
			const prompts = new PromptSession();
			await prompts.start();
			return;
		}

		// trim
		argv.name = argv.name.trim();

		// letter+alphanumeric check
		if (!Util.isAlphanumericExt(argv.name)) {
			Util.error(`Name '${argv.name}' is not valid. `
				+ "Name should start with a letter and can also contain numbers, dashes and spaces.",
				"red");
			return;
		}

		if (Util.directoryExists(argv.name)) {
			Util.error(`Folder "${argv.name}" already exists!`, "red");
			return;
		}
		if (templateManager?.getFrameworkById(argv.framework!) === undefined) {
			return Util.error("Framework not supported", "red");
		}
		let projectLib: ProjectLibrary;
		if (argv.type) {
			projectLib = templateManager?.getProjectLibrary(argv.framework!, argv.type) as ProjectLibrary;
			if (!projectLib) {
				return Util.error(`Project type "${argv.type}" not found in framework '${argv.framework}'`);
			}
		} else {
			projectLib = templateManager?.getProjectLibrary(argv.framework!) as ProjectLibrary;
			if (!projectLib) {
				return Util.error("Framework not supported", "red");
			}
		}

		if (templateManager?.getFrameworkById(argv.framework!)!.id === "angular" && projectLib.projectType === "igx-ts") {
			Util.warn("Psst! Did you know you can use our schematics package with Angular CLI to create and modify your projects?", "yellow");
			Util.warn("Read more at: https://www.infragistics.com/products/ignite-ui-angular/angular/components/general/cli-overview", "yellow");
		}

		let themeIndex = 0;
		if (argv.theme) {
			themeIndex = projectLib.themes.findIndex(item => argv.theme!.toLowerCase() === item.toLowerCase());
			if (themeIndex === -1) {
				return Util.error("Theme not supported");
			}
		}

		const theme = projectLib.themes[themeIndex];

		const indexOfEmptyOrFirst = projectLib.projectIds.indexOf("empty") !== -1
			? projectLib.projectIds.indexOf("empty")
			: 0;

		const projectTemplate = argv.template || projectLib.projectIds[indexOfEmptyOrFirst];
		Util.log(`Project Name: ${argv.name}, framework ${argv.framework}, type ${projectLib.projectType}, theme ${theme}`);
		const projTemplate = projectLib.getProject(projectTemplate);
		if (projTemplate == null) {
			return Util.error("Project template not found");
		}
		// TODO: update output path based on where the CLI is called

		GoogleAnalytics.post({
			t: "event",
			ec: "$ig new",
			ea: `project name: ${argv.name}; framework: ${projTemplate.framework}; ` +
				`project type: ${projTemplate.projectType}; theme: ${theme}; skip-git: ${!!argv.skipGit}`,
			cd1: projTemplate.framework,
			cd2: projTemplate.projectType,
			cd3: argv.name,
			cd11: !!argv.skipGit,
			cd14: theme
		});

		if (typeof projTemplate.scaffold === "function") {
			const isBlazor = projTemplate.framework === "blazor";
			if (isBlazor && !/^[a-zA-Z][a-zA-Z0-9-]*$/.test(argv.name)) {
				Util.warn(`The project namespace will be derived from the name '${argv.name}'. ` +
					"Use only letters, digits and dashes for a clean identifier.", "yellow");
			}

			const extraConfig: { [key: string]: any } = {};
			if (argv.hosting) {
				extraConfig.Hosting = argv.hosting;
			}
			if (argv.variant) {
				extraConfig.Variant = argv.variant;
			}

			const success = await projTemplate.scaffold({
				name: argv.name,
				theme,
				skipInstall: !!argv.skipInstall,
				skipGit: !!argv.skipGit,
				extraConfig
			});
			if (!success) {
				process.exitCode = 1;
				return;
			}

			process.chdir(argv.name);
			if (!isBlazor) {
				// the scaffold installed the packages, so `ig add` installs the ones it adds right away
				const config = ProjectConfig.localConfig();
				config.packagesInstalled = true;
				ProjectConfig.setConfig(config);
			}
			await configure(argv.framework!, {
				agents: argv.agents as (AIAgentTarget | "none")[],
				assistants: argv.assistants as (AiCodingAssistant | "none")[]
			});
			process.chdir("..");

			if (!argv["skip-git"] && !ProjectConfig.getConfig().skipGit) {
				Util.gitInit(process.cwd(), argv.name);
			}

			logNextSteps(argv.name, isBlazor ? [`dotnet run --project ${Util.quoteIfNeeded(argv.name)}`] : IG_NEXT_STEPS);
			return;
		}

		const config = projTemplate.generateConfig(argv.name, theme);
		for (const templatePath of projTemplate.templatePaths) {
			if (!await Util.processTemplates(templatePath, path.join(process.cwd(), argv.name),
				config, projTemplate.delimiters, false)) {
				return Util.error("Project generation failed!", "red");
			}
		}

		// the installed package ships the skills that match its version, so they are copied after the install
		const skillsAfterInstall = !argv.skipInstall;
		process.chdir(argv.name);
		const { agents } = await configure(argv.framework!, {
			agents: argv.agents as (AIAgentTarget | "none")[],
			assistants: argv.assistants as (AiCodingAssistant | "none")[],
			skills: !skillsAfterInstall
		});
		process.chdir("..");

		Util.log(Util.greenCheck() + " Project Created");

		if (!argv.skipInstall) {
			process.chdir(argv.name);
			await PackageManager.installPackages();
			if (agents.length) {
				configureSkills(agents, argv.framework!);
			}
			process.chdir("..");
		}

		if (!argv["skip-git"] && !ProjectConfig.getConfig().skipGit) {
			Util.gitInit(process.cwd(), argv.name);
		}

		logNextSteps(argv.name, IG_NEXT_STEPS);
	},
	addChoices(choices: string[]): void {
		_framework.choices = choices;
	}
};

export default command;
