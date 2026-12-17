import * as path from "path";
import { Separator } from "@inquirer/prompts";
import { BaseTemplateManager } from "../templates";
import {
	BaseTemplate, Component, Config, ControlExtraConfigType, ControlExtraConfiguration, Framework,
	FrameworkId, ProjectLibrary, ProjectTemplate, Template
} from "../types";
import { App, ChoiceItem, GoogleAnalytics, ProjectConfig, Util } from "../util";
import { TEMPLATE_MANAGER } from "../util/GlobalConstants";
import { Task, TaskRunner, WIZARD_BACK_OPTION } from "./TaskRunner";
import { InquirerWrapper } from "./InquirerWrapper";

export abstract class BasePromptSession {
	protected config!: Config;
	private _newProjectName: string | null = null;

	protected get templateManager(): BaseTemplateManager {
		return App.container.get<BaseTemplateManager>(TEMPLATE_MANAGER);
	}

	/**
	 * Start questions session for project creation
	 */
	public async start() {
		GoogleAnalytics.post({
			t: "screenview",
			cd: "Wizard"
		});

		let projLibrary: ProjectLibrary;
		let theme: string;
		this.config = ProjectConfig.getConfig();
		const defaultProjName = "IG Project";

		if (ProjectConfig.hasLocalConfig() && !this.config.project.isShowcase) {
			projLibrary = this.templateManager.getProjectLibrary(this.config.project.framework, this.config.project.projectType)!;
			theme = this.config.project.theme;
		} else {
			Util.log(""); /* new line */
			const registryChoice = this.registryProjectsChoice();
			const nameMessage = "Enter a name for your project:";
			// the name of a project from a registry is not sent to analytics, and whether it is one is not known yet
			const projectName = await this.getUserInput({
				type: "input",
				name: "projectName",
				message: nameMessage,
				default: Util.getAvailableName(defaultProjName, true),
				validate: this.nameIsValid
			}, false, !registryChoice);

			const frameRes: string = await this.getUserInput({
				type: "select",
				name: "framework",
				message: "Choose framework:",
				choices: registryChoice ? [...this.getFrameworkNames(), registryChoice] : this.getFrameworkNames(),
				pageSize: 10,
				default: "Angular"
			});
			if (registryChoice && frameRes === registryChoice) {
				await this.createProjectFromRegistry(projectName);
				return;
			}
			if (registryChoice) {
				GoogleAnalytics.post({ t: "event", ec: "$ig wizard", el: nameMessage, ea: `projectName: ${projectName}` });
			}

			const framework = this.templateManager.getFrameworkByName(frameRes)!;
			// app name validation???
			projLibrary = await this.getProjectLibrary(framework);

			const projTemplate = await this.getProjectTemplate(projLibrary);
			// project options:
			theme = await this.getTheme(projLibrary);

			if (projTemplate.hasExtraConfiguration) {
				await this.customizeTemplateTask(projTemplate);
			}

			if (typeof projTemplate.scaffold === "function") {
				Util.log("  Generating project structure.");
				const success = await projTemplate.scaffold({
					name: projectName,
					theme,
					skipInstall: false,
					skipGit: this.config.skipGit
				});
				if (!success) {
					process.exitCode = 1;
					return;
				}
				// move cwd to project folder
				process.chdir(projectName);
				await this.configureAI(framework.id);
				// the scaffold service never touches git; init after AI config so generated files are committed
				if (!this.config.skipGit) {
					process.chdir("..");
					Util.gitInit(process.cwd(), projectName);
					process.chdir(projectName);
				}
			} else {
				Util.log("  Generating project structure.");
				const config = projTemplate.generateConfig(projectName, theme);
				for (const templatePath of projTemplate.templatePaths) {
					if (!await Util.processTemplates(templatePath, path.join(process.cwd(), projectName),
					config, projTemplate.delimiters, false)) {
						return Util.error("Project generation failed!", "red");
					}
				}

				Util.log(Util.greenCheck() + " Project structure generated.");
				// move cwd to project folder
				process.chdir(projectName);
				await this.configureAI(framework.id);
				// init git after AI config so generated files are part of the initial commit
				if (!this.config.skipGit) {
					process.chdir("..");
					Util.gitInit(process.cwd(), projectName);
					process.chdir(projectName);
				}
			}
			this._newProjectName = projectName;
		}
		await this.chooseActionLoop(projLibrary);
		//TODO: restore cwd?
	}

	/**
	 * Starts a loop of 'Choose an action' questions
	 * @param projectLibrary The framework to use
	 * @param theme Theme to use
	 */
	public async chooseActionLoop(projectLibrary: ProjectLibrary) {
		const taskContext: PromptTaskContext = { projectLibrary };
		const runner = new TaskRunner(taskContext);

		runner.addTask(this.chooseActionTask);

		while (!runner.done) {
			await runner.run();
		}
	}

	/** The choice that creates the project from a template registry, when one is configured */
	protected registryProjectsChoice(): string | undefined {
		return undefined;
	}

	/** Creates the project from a project template of a registry the user picks */
	protected async createProjectFromRegistry(_projectName: string): Promise<void> { }

	/** Install packages */
	protected abstract complete(): Promise<void>;

	/** Upgrade packages to use private Infragistics feed */
	protected abstract upgradePackages(): Promise<void>;

	/** Configure Ignite UI AI tooling (MCP servers and AI coding skills) for the project */
	protected abstract configureAI(frameworkId: string): Promise<void>;

	/**
	 * Get user name and set template's extra configurations if any
	 * @param projectLibrary to add component to
	 * @param component to get template for
	 */
	protected abstract templateSelectedTask(type?: "component" | "view"): Task<PromptTaskContext>;

	/**
	 * Gets the user input according to provided `options`.Returns directly if single choice is provided.
	 * @param options to use for the user input
	 * @param withBackChoice Add a "Back" option to choices list
	 * @param track Send the answer to analytics
	 */
	protected async getUserInput(
		options: Exclude<UserInputOptions, { type: "checkbox" }>,
		withBackChoice: boolean = false,
		track: boolean = true,
	): Promise<string> {

		if ("choices" in options) {
			if (options.choices.length < 2) {
				// single choice to return:
				let choice = options.choices[0];
				choice = choice.value || choice;
				this.logAutoSelected(options, choice);
				return choice;
			}
			if (withBackChoice) {
				options.choices.push(WIZARD_BACK_OPTION);
			}
			options.choices = this.addSeparators(options.choices);
		}

		let result = "";
		if (options.type === "select") {
			result = await InquirerWrapper.select(options);
		} else {
			result = await InquirerWrapper.input(options);
		}

		if (!track) {
			return result;
		}
		// post to GA everything but 'Back' user choice
		if (!withBackChoice || result !== WIZARD_BACK_OPTION) {
			GoogleAnalytics.post({
				t: "event",
				ec: "$ig wizard",
				el: options.message,
				ea: `${options.name}: ${result}`
			});
		} else {
			GoogleAnalytics.post({
				t: "event",
				ec: "$ig wizard",
				el: result,
				ea: `Back from ${options.name}`
			});
		}

		return result;
	}

	/**
	 * Check if provided @param name is valid for project name
	 * @param name the name to check
	 * @param checkFolder check if folder with this name already exists
	 */
	protected nameIsValid(name: string, checkFolder = true): boolean {
		if (!Util.isAlphanumericExt(name)) {
			Util.log(""); /* new line */
			Util.error(`Name '${name}' is not valid. `
				+ "Name should start with a letter and can also contain numbers, dashes and spaces.",
				"red");
			return false;
		}

		if (checkFolder && Util.directoryExists(name)) {
			Util.log(""); /* new line */
			Util.error(`Folder "${name}" already exists!`, "red");
			return false;
		}

		return true;
	}

	/** Returns the framework names, potentially filtered by config */
	protected getFrameworkNames(): string[] {
		let frameworksNames: string[] = [];
		if (
			this.config.stepByStep &&
			this.config.stepByStep.frameworks &&
			this.config.stepByStep.frameworks.length
		) {
			this.config.stepByStep.frameworks.forEach(x => {
				const framework = this.templateManager.getFrameworkById(x);
				if (framework) {
					frameworksNames.push(framework.name);
				}
			});
		}
		if (!frameworksNames.length) {
			// no config or wrong projTypes array:
			frameworksNames = this.templateManager.getFrameworkNames();
		}
		return frameworksNames;
	}

	/**
	 * Gets the project library from the user input, or default if provided @param framework has single project library
	 * @param framework to get project library for
	 */
	protected async getProjectLibrary(framework: Framework): Promise<ProjectLibrary> {
		const projectLibraries = this.getProjectLibNames(framework);

		const projectRes = await this.getUserInput({
			type: "select",
			name: "projectType",
			message: "Choose the type of project:",
			choices: projectLibraries
		});
		return this.templateManager.getProjectLibraryByName(framework, projectRes)!;
	}

	/**
	 * Gets project template from user input, or default if provided `projectLibrary` has a single template
	 * @param projectLibrary to get theme for
	 */
	protected async getProjectTemplate(projectLibrary: ProjectLibrary): Promise<ProjectTemplate> {
		const visibleProjects = projectLibrary.projects.filter(p => !p.isHidden);
		const componentNameRes = await this.getUserInput({
			type: "select",
			name: "projTemplate",
			message: "Choose project template:",
			choices: Util.formatChoices(visibleProjects)
		});
		const selected = visibleProjects.find(x => x.name === componentNameRes);
		if (!selected) {
			throw new Error(`Project template '${componentNameRes}' not found.`);
		}

		// If the selected template has an auth variant (id: "<template-id>-auth"), offer it
		const authVariant = projectLibrary.getProject(`${selected.id}-auth`);
		if (authVariant) {
			const wantsAuth = await InquirerWrapper.confirm({
				message: "Would you like to add authentication (login, register, social login)?",
				default: false
			});
			GoogleAnalytics.post({
				t: "event",
				ec: "$ig wizard",
				el: "Include authentication?",
				ea: `projTemplate: ${selected.id}; auth: ${wantsAuth}`
			});
			if (wantsAuth) {
				return authVariant;
			}
		}

		return selected;
	}

	/**
	 * Gets the theme from the user input, or default if provided @param projectLibrary has a single theme
	 * @param projectLibrary to get theme for
	 */
	protected async getTheme(projectLibrary: ProjectLibrary): Promise<string> {
		const theme = await this.getUserInput({
			type: "select",
			name: "theme",
			message: "Choose the theme for the project:",
			choices: projectLibrary.themes,
			default: projectLibrary.themes[0]
		});
		return theme;
	}

	/**
	 * Prompt user for template name with appropriate default
	 * @param template template to get name for
	 * @param type type of the name question
	 */
	protected async chooseTemplateName(template: Template, type: "component" | "view" = "component") {
		const config = ProjectConfig.getConfig();
		const availableDefaultName = Util.getAvailableName(template.name, false,
			config.project.framework, config.project.projectType);

		const templateName = await this.getUserInput({
			type: "input",
			name: `${type === "component" ? type : "customView"}Name`,
			message: `Name your ${type}:`,
			default: availableDefaultName,
			validate: (input: string) => {
				// TODO: GA post?
				const name = Util.nameFromPath(input);
				return this.nameIsValid(name, false);
			}
		});

		return templateName;
	}

	/** Create prompts from template extra configuration and assign user answers to the template */
	protected async customizeTemplateTask(template: BaseTemplate) {
		const extraPrompt = this.createQuestions(template.getExtraConfiguration());
		const extraConfigAnswers = [];
		for (const question of extraPrompt) {
			switch (question.type) {
				case "input":
					extraConfigAnswers.push(await InquirerWrapper.input(question));
					break;
				case "select":
					extraConfigAnswers.push(await InquirerWrapper.select(question));
					break;
				case "checkbox":
					extraConfigAnswers.push(await InquirerWrapper.checkbox(question));
					break;
			}
		}

		const extraConfig = this.parseAnswers(extraConfigAnswers);
		GoogleAnalytics.post({
			t: "event",
			ec: "$ig wizard",
			el: "Extra configuration:",
			ea: `extra configuration: ${JSON.stringify(extraConfig)}`
		});

		template.setExtraConfiguration(extraConfig);
	}

	/**
	 * Returns a new array with inquirer.Separator() added between items
	 * @param array The original array to add separator to
	 */
	private addSeparators(array: any[]): any[] {
		const newArray = [];
		for (let i = 0; i < array.length; i++) {
			newArray.push(array[i]);
			if (i + 1 < array.length) {
				newArray.push(new Separator());
			}
		}
		if (array.length > 4) {
			// additional separator after last item for lists that wrap around
			newArray.push(new Separator(new Array(15).join("=")));
		}
		return newArray;
	}

	/**
	 * Generate questions from extra configuration array
	 * @param extraConfig
	 */
	private createQuestions(extraConfig: ControlExtraConfiguration[]): UserInputOptions[] {
		const result: UserInputOptions[] = [];
		for (const element of extraConfig) {
			const base = {
				default: element.default,
				message: element.message,
				name: element.key,
			};
			switch (element.type) {
				case ControlExtraConfigType.Choice:
					result.push({ ...base, type: "select", choices: element.choices ?? [] });
					break;
				case ControlExtraConfigType.MultiChoice:
					result.push({ ...base, type: "checkbox", choices: element.choices ?? [] });
					break;
				case ControlExtraConfigType.Value:
				default:
					result.push({ ...base, type: "input" });
					break;
			}
		}
		return result;
	}
	/**
	 * Conversion placeholder
	 * @param answers
	 */
	private parseAnswers(answers: {}): {} {
		return answers;
	}

	/**
	 * Task to pick action and load consecutive tasks
	 * @param projectLibrary to add component to
	 */
	private chooseActionTask: Task<PromptTaskContext> = async (runner, context) => {
		Util.log(""); /* new line */
		const action: string = await this.getUserInput({
			type: "select",
			name: "action",
			message: "Choose an action:",
			choices: this.generateActionChoices(context.projectLibrary),
			default: "Complete and Install packages"
		});

		runner.clearPending();
		switch (action) {
		/* istanbul ignore next */
		case "Add all":
			// internal testing only
			runner.addTask(async (_runner, _context) => {
				const templateTask = this.templateSelectedTask();
				for (const template of _context.projectLibrary.templates) {
					_context.template = template;
					await templateTask(_runner, _context);
				}
				return true;
			});
			runner.addTask(run => Promise.resolve(run.resetTasks()));
			break;
		case "Add component":
			runner.addTask(this.getComponentGroupTask);
			runner.addTask(this.getComponentTask);
			runner.addTask(this.getTemplateTask);
			runner.addTask(this.templateSelectedTask());
			runner.addTask(run => Promise.resolve(run.resetTasks()));
			break;
		case "Add scenario":
			runner.addTask(this.getCustomViewTask);
			runner.addTask(this.templateSelectedTask("view"));
			runner.addTask(run => Promise.resolve(run.resetTasks()));
			break;
		case "Complete and Install packages":
			const config = ProjectConfig.localConfig();

			if (!config.project || config.project.framework === "blazor") {
				// Blazor (scaffolded via dotnet) has no cli-config — print next-steps instead of
				// routing through completeAndRun (npm + start.start, which requires a cli-config).
				const projectName = path.basename(process.cwd());
				if (Util.canPrompt() && await InquirerWrapper.confirm({
					message: "Run the app now (dotnet run)?",
					default: false
				})) {
					const result = Util.spawnSync("dotnet", ["run", "--project", projectName], { stdio: "inherit" });
					if (result.error || result.status !== 0) {
						Util.error("dotnet run failed (see dotnet output above).", "red");
					}
				} else {
					Util.log("");
					Util.log("Next Steps:");
					Util.log(`  cd ${Util.quoteIfNeeded(projectName)}`);
					Util.log(`  dotnet run --project ${Util.quoteIfNeeded(projectName)}`);
				}
				break;
			}

			if (config.project.framework === "angular" &&
				config.project.projectType === "igx-ts" &&
				!config.packagesInstalled) {
				// TODO: should we add check if there are paid components at all
				Util.log("The project will be created using a Trial version of Ignite UI for Angular.");
				Util.log("You can always run the upgrade-packages command once it's created.");
				const shouldUpgrade = await this.getUserInput({
					type: "select",
					name: "shouldUpgrade",
					message: "Would you like to upgrade to the licensed feed now?",
					choices: [
						{ value: "yes", name: "Yes (requires active subscription)", short: "Yes" },
						{ value: "no", name: "Skip for now", short: "Skip" }
					],
					default: "yes"
				});

				if (shouldUpgrade === "yes") {
					await this.upgradePackages();
				}
			}

			await this.complete();
			this.showNextSteps();
			break;
		}
		return true;
	}

	private showNextSteps() {
		Util.log("");
		Util.log("Next Steps:");
		if (this._newProjectName) {
			Util.log(`  cd "${this._newProjectName}"`);
		}
		Util.log("  ig add      start guided mode for adding views to the app");
		Util.log("  ig start    starts a web server and opens the app in the default browser");
	}

	/**
	 * Get component group from user input
	 * @param projectLibrary to add component to
	 */
	private getComponentGroupTask: Task<PromptTaskContext> = async (_runner, context) => {
		const groups = context.projectLibrary.getComponentGroupNames();
		const groupRes: string = await this.getUserInput({
			type: "select",
			name: "componentGroup",
			message: "Choose a group:",
			choices: Util.formatChoices(context.projectLibrary.getComponentGroups()),
			default: groups.find(x => x.includes("Grids")) || groups[0]
		}, true);

		if (groupRes === WIZARD_BACK_OPTION) {
			return WIZARD_BACK_OPTION;
		}
		context.group = groupRes;
		return true;
	}

	/**
	 * Get component in the selected components group
	 * @param projectLibrary to add component to
	 * @param groupName to chose components from
	 */
	private getComponentTask: Task<PromptTaskContext> = async (_runner, context) => {
		const componentNameRes = await this.getUserInput({
			type: "select",
			name: "component",
			message: "Choose a component:",
			choices: Util.formatChoices(context.projectLibrary.getComponentsByGroup(context.group!))
		}, true);

		if (componentNameRes === WIZARD_BACK_OPTION) {
			return WIZARD_BACK_OPTION;
		}

		context.component = context.projectLibrary.getComponentByName(componentNameRes);
		return true;
	}

	/**
	 * Get template for selected component
	 * @param projectLibrary to add component to
	 * @param component to get template for
	 */
	private getTemplateTask: Task<PromptTaskContext> = async (_runner, context) => {
		const templates: Template[] = context.component!.templates;

		const templateRes = await this.getUserInput({
			type: "select",
			name: "template",
			message: "Choose one:",
			choices: Util.formatChoices(templates)
		}, true);

		if (templateRes === WIZARD_BACK_OPTION) {
			return WIZARD_BACK_OPTION;
		}

		const selectedTemplate = templates.find((value, i, obj) => {
			return value.name === templateRes;
		});

		if (selectedTemplate) {
			context.template = selectedTemplate;
			return true;
		}

		return false;
	}

	/**
	 * Get template for custom view from user input
	 * @param projectLibrary to add component to
	 * @param theme to use to style the project
	 */
	private getCustomViewTask: Task<PromptTaskContext> = async (_runner, context) => {
		const customTemplates: Template[] = context.projectLibrary.getCustomTemplates();

		const customTemplateNameRes = await this.getUserInput({
			type: "select",
			name: "customTemplate",
			message: "Choose custom view:",
			choices: Util.formatChoices(customTemplates)
		}, true);

		if (customTemplateNameRes === WIZARD_BACK_OPTION) {
			return WIZARD_BACK_OPTION;
		}
		const selectedTemplate = customTemplates.find((value, i, obj) => {
			return customTemplateNameRes === value.name;
		});

		if (selectedTemplate) {
			context.template = selectedTemplate;
			return true;
		}
		return false;
	}

	private logAutoSelected(options: UserInputOptions, choice: any) {
		let text;
		switch (options.name) {
			case "framework":
				text = `  Framework`;
				break;
			case "projectType":
				text = `  Project type`;
				break;
			case "projTemplate":
				text = `  Proj Template`;
				break;
			case "theme":
				text = `  Theme`;
				break;
			default:
				return;
				//TODO: text = `  ${options.name}`;
		}
		GoogleAnalytics.post({
			t: "event",
			ec: "$ig wizard",
			el: options.message,
			ea: `${options.name}: ${choice}`
		});
		Util.log(`${text}: ${choice}`);
	}

	/** Returns the projectLibraries names, potentially filtered by config */
	private getProjectLibNames(framework: Framework): string[] {
		let projectLibraries: string[] = [];
		const frameworkConfig = this.config.stepByStep && this.config.stepByStep[framework.id as FrameworkId];

		if (frameworkConfig && frameworkConfig.projTypes && frameworkConfig.projTypes.length) {
			frameworkConfig.projTypes.forEach(x => {
				const projLib = framework.projectLibraries.find(p => p.projectType === x);
				if (projLib) {
					projectLibraries.push(projLib.name);
				}
			});
		}

		if (!projectLibraries.length) {
			// no config or wrong projTypes array:
			projectLibraries = this.templateManager.getProjectLibraryNames(framework.id);
		}
		return projectLibraries;
	}

	/**
	 * Generates a list of options for chooseActionLoop
	 * @param projectLibrary to generate options for
	 */
	private generateActionChoices(projectLibrary: ProjectLibrary): Array<{}> {
		const actionChoices: ChoiceItem[] = [
			{ name: "Complete and Install packages", description: "install packages and show next steps" }
		];

		/* istanbul ignore next */
		if (App.testMode) {
			// internal testing only
			actionChoices.push({ name: "Add all", description: "add all components/views" });
		}

		if (projectLibrary.components.length > 0) {
			actionChoices.push({ name: "Add component", description: "add a specific component view (e.g a grid)" });
		}

		if (projectLibrary.getCustomTemplateNames().length > 0) {
			actionChoices.push({ name: "Add scenario", description: "add a predefined scenario view (e.g grid or dashboard)" });
		}
		return Util.formatChoices(actionChoices, 10);
	}
}

type InputOptions = {
	type: "input";
	name: string;
	message: string;
	default?: any;
	validate?: (input: string) => string | boolean;
}

type SelectOptions = Omit<InputOptions, "type"> & {
	type: "select";
	// TODO: Expand type:
	choices: any[];
	pageSize?: number;
}

type CheckboxOptions = Omit<SelectOptions, "type"> & {
	type: "checkbox";
	required?: boolean;
}

/** Options for User Input */
export type UserInputOptions = InputOptions | SelectOptions | CheckboxOptions;

/** Context type for prompt tasks */
export interface PromptTaskContext {
	projectLibrary: ProjectLibrary;
	group?: string;
	component?: Component;
	template?: Template;
	name?: string;
}
