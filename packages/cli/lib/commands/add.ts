import {
	AddTemplateArgs, App, BaseTemplateManager, Config, GoogleAnalytics, InquirerWrapper, isSafeRelativePath, PackageManager,
	parseRegistryId, ProjectConfig, ProjectLibrary, RegistryError, resolveRegistry, TEMPLATE_MANAGER, Template, Util,
	writeRegistryItemToCache
} from "@igniteui/cli-core";
import * as fs from "fs";
import * as path from "path";
import { PromptSession } from "./../PromptSession";
import { AddCommandType, PositionalArgs } from "./types";
import { ArgumentsCamelCase, Argv } from "yargs";

let yargsContext: Argv | undefined;

/** Frameworks whose `ig add` can take a template from a registry */
const REGISTRY_FRAMEWORKS = ["react", "webcomponents"];

/** Fails without `Util.error`, which sends its message, here with template and file names, to analytics */
function failRegistryAdd(message: string): void {
	process.stderr.write(Util.color(message, "red") + "\n");
	process.exitCode = 1;
}

/**
 * Adds a template from a configured registry (`@namespace/id`). The item is validated, written to a cache
 * folder outside the project and shown to the user, and only then goes through `addTemplate`.
 */
async function addFromRegistry(
	argv: ArgumentsCamelCase<PositionalArgs>, config: Config, templateManager: BaseTemplateManager
): Promise<void> {
	const reference = parseRegistryId(argv.template!);
	if (!reference) {
		return failRegistryAdd(`"${argv.template}" is not a registry template. Use @namespace/template, e.g. @acme/orders-grid.`);
	}
	const { framework, projectType } = config.project;
	if (!REGISTRY_FRAMEWORKS.includes(framework)) {
		return failRegistryAdd("Templates from a registry can be added to React and Web Components projects only.");
	}
	const fileName = argv.name!.trim();
	const name = Util.nameFromPath(fileName);
	if (!Util.isAlphanumericExt(name)) {
		return failRegistryAdd(`Name '${name}' is not valid. `
			+ "Name should start with a letter and can also contain numbers, dashes and spaces.");
	}

	// checked here: the template classes exit the process on a folder outside the project
	const namePath = fileName.replace(/\\/g, "/");
	const folderEnd = namePath.lastIndexOf("/");
	if (folderEnd !== -1 && !isSafeRelativePath(namePath.slice(0, folderEnd))) {
		return failRegistryAdd("The folder in the name is not valid. Use a folder inside the project, e.g. reports/orders.");
	}

	const options: AddTemplateArgs = { modulePath: argv.module, skipRoute: argv.skipRoute };
	const itemId = `${reference.namespace}/${reference.id}`;
	let template: Template | null;
	let version: string;
	let location: string;
	const targets: string[] = [];
	try {
		const registry = resolveRegistry(reference.namespace);
		location = registry.location;
		const item = await registry.getItem(reference.id);
		if (item.framework !== framework || item.projectType !== projectType) {
			throw new RegistryError("framework_mismatch",
				`${itemId} is a ${item.framework} (${item.projectType}) template; this is a ${framework} (${projectType}) project.`);
		}
		version = item.version;
		template = templateManager.loadRegistryTemplate(writeRegistryItemToCache(reference.namespace, item));
		if (!template) {
			throw new RegistryError("framework_mismatch", `${itemId} is for a framework this command can't add templates to.`);
		}

		const projectRoot = process.cwd();
		const templateConfig = template.generateConfig(fileName, options);
		for (const templatePath of template.templatePaths) {
			for (const target of Util.getTemplateTargetPaths(templatePath, projectRoot, templateConfig, template.delimiters)) {
				// checked again here: the name given on the command line is part of the path by now
				const relative = path.relative(projectRoot, path.resolve(target)).replace(/\\/g, "/");
				if (path.isAbsolute(relative) || !isSafeRelativePath(relative)) {
					throw new RegistryError("invalid_payload", `${itemId} would write outside the project or to a protected path: ${relative}`);
				}
				if (fs.existsSync(target)) {
					throw new RegistryError("invalid_payload", `${relative} already exists!`);
				}
				targets.push(relative);
			}
		}
	} catch (error) {
		if (error instanceof RegistryError) {
			return failRegistryAdd(error.message);
		}
		throw error;
	}

	Util.log(`${template.name} (${itemId}, version ${version}) from ${location}`);
	if (template.description) {
		Util.log(template.description);
	}
	targets.forEach(target => Util.log(`CREATE ${target}`));
	template.packages.forEach(packageName => Util.log(`INSTALL ${packageName}`));
	if (!argv.skipRoute) {
		Util.log("A route to the new view is added to the app.");
	}

	if (!argv.yes) {
		if (!Util.canPrompt()) {
			return failRegistryAdd("Nothing was written. Review the list above and run again with --yes to add the template.");
		}
		const confirmed = await InquirerWrapper.confirm({
			message: "Add these files" + (template.packages.length ? " and install these packages?" : "?"),
			default: false
		});
		if (!confirmed) {
			Util.log("Nothing was written.");
			return;
		}
	}

	// neither the template nor the file name is sent for registry templates
	GoogleAnalytics.post({
		t: "event",
		ec: "$ig add",
		ea: "registry template",
		cd1: framework,
		cd2: projectType
	});

	if (!await command.addTemplate(fileName, template, options)) {
		process.exitCode = 1;
		return;
	}
	const localConfig = ProjectConfig.localConfig();
	const added = (localConfig.project.registryItems ?? []).filter(x => !(x.id === itemId && x.name === name));
	localConfig.project.registryItems = [...added, { id: itemId, version, name }];
	ProjectConfig.setConfig(localConfig);

	await PackageManager.flushQueue(true);
	await PackageManager.ensureIgniteUISource(config.packagesInstalled, templateManager);
}

const command: AddCommandType = {
	command: "add [template] [name]",
	describe: "Adds a component or view template to the current project",
	builder: (yargs) => {
		yargsContext = yargs;
		return yargs
			.positional("template", {
				describe: `Template ID (e.g. "grid", "combo"); same as --template/-t`,
				type: "string"
			})
			.positional("name", {
				describe: "File name (same as --name/-n)",
				type: "string"
			})
			.option("template", {
				alias: "t",
				describe: `Template ID (e.g. "grid", "combo")`,
				type: "string",
				global: true
			})
			.option("name", {
				alias: "n",
				describe: "File name",
				type: "string",
				global: true
			})
			.option("module", {
				alias: "m",
				describe: "Module to which the template is to be added",
				type: "string",
				global: true
			})
			.option("skip-route", {
				alias: "skr",
				describe: "Do not auto-generate an app navigation route for the new component",
				type: "boolean",
				global: true
			})
			.option("yes", {
				alias: "y",
				describe: "Add a template from a registry without asking for confirmation",
				type: "boolean"
			})
			.example("$0 add", "Launch guided component picker")
			.example("$0 add grid main-grid", "Add a Grid component named main-grid")
			.example("$0 add @acme/orders-grid orders", "Add a template from the registry configured as @acme");
	},
	check: (argv: ArgumentsCamelCase<PositionalArgs>) => {
		if ((!argv.name && argv.template) || (argv.name && !argv.template)) {
			return false;
		}
		return true;
	},
	async handler(argv: ArgumentsCamelCase<PositionalArgs>) {
		if (!command.check(argv)) {
			yargsContext?.showHelp();
			return;
		}

		GoogleAnalytics.post({
			t: "screenview",
			cd: "Add"
		});

		if (!ProjectConfig.hasLocalConfig()) {
			Util.error("Add command is supported only on existing project created with igniteui-cli", "red");
			return;
		}
		const config = ProjectConfig.getConfig();
		if (config.project.isShowcase) {
			Util.error("Showcases projects don't support the add command", "red");
			return;
		}
		const templateManager = App.container.get<BaseTemplateManager>(TEMPLATE_MANAGER);
		const framework = templateManager.getFrameworkById(config.project.framework);
		if (!framework) {
			Util.error("Framework not supported", "red");
			return;
		}
		const frameworkLibrary = templateManager.getProjectLibrary(
			config.project.framework,
			config.project.projectType
		) as ProjectLibrary;

		if (!argv.template && !argv.name) {
			const prompts = new PromptSession();
			await prompts.chooseActionLoop(frameworkLibrary);
			return;
		}

		if (argv.template!.startsWith("@")) {
			return addFromRegistry(argv, config, templateManager);
		}

		if (!frameworkLibrary.hasTemplate(argv.template!)) {
			Util.error("Template doesn't exist in the current library", "red");
			return;
		}

		if (framework.id === "angular" && frameworkLibrary.projectType === "igx-ts") {
			Util.warn("Psst! Did you know you can use our schematics package with Angular CLI to create and modify your projects?", "yellow");
			Util.warn("Read more at: https://www.infragistics.com/products/ignite-ui-angular/angular/components/general/cli-overview", "yellow");
		}

		const selectedTemplate = frameworkLibrary.getTemplateById(argv.template!);
		if (selectedTemplate) {

			GoogleAnalytics.post({
				t: "event",
				ec: "$ig add",
				ea: `template id: ${argv.template}; file name: ${argv.name}`,
				cd1: selectedTemplate.framework,
				cd2: selectedTemplate.projectType,
				cd5: selectedTemplate.controlGroup,
				cd7: selectedTemplate.id,
				cd8: selectedTemplate.name,
				cd11: !!config.skipGit,
				cd14: config.project.theme
			});

			await command.addTemplate(argv.name!, selectedTemplate, {
				modulePath: argv.module,
				skipRoute: argv.skipRoute
			});
			await PackageManager.flushQueue(true);
			await PackageManager.ensureIgniteUISource(config.packagesInstalled, templateManager);
		}
	},
	async addTemplate(fileName: string, template: Template, options?: AddTemplateArgs): Promise<boolean> {
		if (!options) {
			if (template.framework === "react") {
				options = {
					parentName: "app",
					className: Util.className(fileName),
					modulePath: `src/app/${Util.lowerDashed(fileName)}`
				};

				options["parentRoutingModulePath"] = template.projectType === "igr-ts"
					? "src/app/app-routes.tsx"
					: "./src/routes.json";
			} else {
				options = {
					parentName: "app",
					parentRoutingModulePath: "src/app/app-routing.ts",
					selector: "app-" + template.id
				};
			}
		}

		fileName = fileName.trim();
		const name = Util.nameFromPath(fileName);

		// letter+alphanumeric check
		if (!Util.isAlphanumericExt(name)) {
			Util.error(`Name '${name}' is not valid. `
				+ "Name should start with a letter and can also contain numbers, dashes and spaces.",
				"red");
			return false;
		}
		const config = template.generateConfig(fileName, options || {});
		let fail = false;
		const templatePaths = template.templatePaths;
		for (const templatePath of templatePaths) {
			fail = fail || !await Util.processTemplates(templatePath, process.cwd(), config, template.delimiters);
		}
		if (!fail && templatePaths.length) {
			template.registerInProject(process.cwd(), fileName, options || {});
			App.container.get<BaseTemplateManager>(TEMPLATE_MANAGER).updateProjectConfiguration(template);
			template.packages.forEach(x => PackageManager.queuePackage(x));
			Util.log(`${Util.greenCheck()} View '${name}' added.`);
			return true;
		} else {
			/* Log error? */
			return false;
		}
	}
};
// hint transpiler it's an ES6 module, exports without import won't do
export default command;
