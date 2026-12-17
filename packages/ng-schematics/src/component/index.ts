import { normalize } from "@angular-devkit/core";
import {
	apply, chain, MergeStrategy, mergeWith,
	Rule, SchematicContext, SchematicsException, template, Tree, url
} from "@angular-devkit/schematics";
import { NodePackageInstallTask, RunSchematicTask } from "@angular-devkit/schematics/tasks";
import { IgniteUIForAngularTemplate } from "@igniteui/angular-templates";
import {
	App, checkRegistryTargets, describeRegistryAdd, FS_TYPE_TOKEN, FsTypes, GoogleAnalytics, InquirerWrapper, planRegistryAdd, ProjectConfig,
	recordRegistryItem, RegistryAddPlan, RegistryError, TEMPLATE_MANAGER, Util
} from "@igniteui/cli-core";
import { SchematicsPromptSession } from "../prompt/SchematicsPromptSession";
import { SchematicsTemplateManager } from "../SchematicsTemplateManager";
import { setVirtual } from "../utils/NgFileSystem";
import { ComponentOptions, TemplateOptions } from "./schema";
import * as fs from "fs";
import * as path from "path";

/** The folder the schematic's tree is written to, when the schematic runs in a workspace on disk */
function workspaceFolder(): string | undefined {
	for (let folder = process.cwd(); ; folder = path.dirname(folder)) {
		if (fs.existsSync(path.join(folder, "angular.json"))) {
			return folder;
		}
		if (path.dirname(folder) === folder) {
			return undefined;
		}
	}
}

function registerInProject(templateOpts: TemplateOptions, skipRoute: boolean, modulePath?: string): Rule {
	return (_host: Tree, _context: SchematicContext) => {
		templateOpts.templateInst.registerInProject("", templateOpts.name, { skipRoute, modulePath });
	};
}

function getMissingPackages(templateOpts: TemplateOptions, packages: Map<string, string>): Rule {
	return (_host: Tree, _context: SchematicContext) => {
		for (const packageName of templateOpts.templateInst.packages) {
			const packageMatch = packageName.split(/@(?=[^\/]+$)/);
			packages.set(packageMatch[0], packageMatch[1] || "*");
		}
	};
}

function updatePackageJSON(installContext: { packages: Map<string, string>, shouldInstall?: boolean }): Rule {
	return (host: Tree, _context: SchematicContext) => {
		if (installContext.packages.size) {
			const packageJSON = JSON.parse((host.read("package.json") || "").toString());
			installContext.packages.forEach((version, name) => {
				if (!packageJSON.dependencies[name]) {
					packageJSON.dependencies[name] = version;
					installContext.shouldInstall = true;
				}
			});
			if (installContext.shouldInstall) {
				host.overwrite("package.json", JSON.stringify(packageJSON, null, 2));
			}
		}
	};
}

function addComponent(options: TemplateOptions, skipRoute = false, modulePath?: string): Rule {
	return async (tree: Tree, _context: SchematicContext) => {
		setVirtual(tree);
		const config = options.templateInst.generateConfig(options.name, {});
		return chain([...options.templateInst.templatePaths.map(templatePath =>
			mergeWith(
				apply(url(Util.relativePath(__filename, templatePath, true)), [
					template(config)
				]
				), MergeStrategy.Overwrite)
		), registerInProject(options, skipRoute, modulePath)]);
	};
}
/** Creates the files of a registry template from their validated content; they are never run through `template()` */
function addRegistryFiles(plan: RegistryAddPlan): Rule {
	return (tree: Tree, _context: SchematicContext) => {
		for (const file of plan.files) {
			if (tree.exists(file.target)) {
				throw new SchematicsException(`${file.target} already exists!`);
			}
			tree.create(file.target, file.content);
		}
	};
}

function recordRegistryAdd(plan: RegistryAddPlan): Rule {
	return (tree: Tree, context: SchematicContext) => {
		let config;
		try {
			config = JSON.parse((tree.read(ProjectConfig.configFile) || "").toString());
		} catch {
			// projects made with the Angular CLI alone have no CLI config
		}
		if (!config || typeof config.project !== "object" || config.project === null) {
			context.logger.info(`The template is not recorded: the project has no ${ProjectConfig.configFile}.`);
			return;
		}
		recordRegistryItem(config, plan);
		tree.overwrite(ProjectConfig.configFile, JSON.stringify(config, null, 4) + "\n");
	};
}

async function registryComponent(
	options: ComponentOptions, tree: Tree, context: SchematicContext, templateManager: SchematicsTemplateManager
): Promise<Rule> {
	if (!options.name) {
		throw new SchematicsException("A name is needed to add a template from a registry.");
	}
	setVirtual(tree);
	let plan: RegistryAddPlan;
	try {
		plan = await planRegistryAdd({
			template: options.template!, name: options.name, framework: "angular", projectType: "igx-ts",
			modulePath: options.module, templateManager
		});
		const folder = workspaceFolder();
		if (folder) {
			checkRegistryTargets(plan, folder);
		}
	} catch (error) {
		if (error instanceof RegistryError) {
			throw new SchematicsException(error.message);
		}
		throw error;
	}
	describeRegistryAdd(plan, options.skipRoute).forEach(line => context.logger.info(line));

	if (!options.yes) {
		if (!Util.canPrompt()) {
			throw new SchematicsException("Nothing was written. Review the list above and run again with --yes to add the template.");
		}
		const confirmed = await InquirerWrapper.confirm({
			message: "Add these files" + (plan.template.packages.length ? " and install these packages?" : "?"),
			default: false
		});
		if (!confirmed) {
			context.logger.info("Nothing was written.");
			return () => {};
		}
	}

	// neither the template nor the file name is sent for registry templates
	GoogleAnalytics.post({
		t: "event",
		ec: "$ng add",
		ea: "registry template",
		cd1: "angular",
		cd2: "igx-ts"
	});

	const templateOpts: TemplateOptions = {
		templateInst: plan.template as IgniteUIForAngularTemplate,
		name: options.name.trim()
	};
	const installContext = { packages: new Map<string, string>(), shouldInstall: false };
	return chain([
		addRegistryFiles(plan),
		registerInProject(templateOpts, options.skipRoute || false, options.module),
		getMissingPackages(templateOpts, installContext.packages),
		updatePackageJSON(installContext),
		recordRegistryAdd(plan),
		(_host: Tree, context: SchematicContext) => plan.notes ? context.logger.info(plan.notes) : undefined,
		(_host: Tree, _context: SchematicContext) => {
			if (installContext.shouldInstall) {
				_context.addTask(new NodePackageInstallTask());
			}
		}
	]);
}

export function singleComponent(templateOptions: TemplateOptions, skipRoute: boolean) {
	return async (_tree: Tree, _context: SchematicContext) => {
		const packages = new Map<string, string>();
		return chain([
			addComponent(templateOptions, skipRoute),
			getMissingPackages(templateOptions, packages),
			updatePackageJSON({ packages })
		]);
	};
}
export function component(options: ComponentOptions): Rule {
	return async (tree: Tree, context: SchematicContext) => {
		App.initialize("angular-cli");
		GoogleAnalytics.post({
			t: "screenview",
			cd: "Add"
		});
		const addedComponents: TemplateOptions[] = [];
		const templateManager = new SchematicsTemplateManager();
		App.container.set(TEMPLATE_MANAGER, templateManager);
		if (options.template?.startsWith("@")) {
			return registryComponent(options, tree, context, templateManager);
		}
		const projLib = templateManager.getProjectLibrary("angular", "igx-ts")!;
		/**
		 * MDNT
		 * Once inside the chooseActionLoop, the projLibrary cannot properly get
		 * its templates, as it seems it cannot read outside of the current context
		 * Since the projLib caches its templates, we make the initial call here so we have
		 * access to the in the following steps.
		 */
		const properties = {
			component: projLib.components,
			custom: projLib.getCustomTemplates()
		};
		void properties; // cache templates for use inside chooseActionLoop
		let prompt: SchematicsPromptSession;
		if (!options.template || !options.name) {
			prompt = new SchematicsPromptSession();
			prompt.setContext(context, tree, options.name as string);
			setVirtual(tree);
			await prompt.chooseActionLoop(projLib);
		} else {
			if (!projLib.hasTemplate(options.template)) {
				throw new SchematicsException(`template with id '${options.template}' not found`);
			}
			options.templateInst = projLib.getTemplateById(options.template) as IgniteUIForAngularTemplate;
			addedComponents.push(options as TemplateOptions);

			const config =  ProjectConfig.getConfig();
			const selectedTemplate = options.templateInst;
			GoogleAnalytics.post({
				t: "event",
				ec: "$ng add",
				ea: `template id: ${options.template}; file name: ${options.name}`,
				cd1: selectedTemplate.framework,
				cd2: selectedTemplate.projectType,
				cd5: selectedTemplate.controlGroup,
				cd7: selectedTemplate.id,
				cd8: selectedTemplate.name,
				cd11: !!config.skipGit,
				cd14: config.project.theme
			});
		}

		const installContext = {
			packages: new Map(),
			shouldInstall: false
		};
		return chain([
			...addedComponents.map(templateOpts => {
				context.logger.info(`Generating ${templateOpts.templateInst.name} with name: ${templateOpts.name}`);
				return chain([
					(_tree: Tree, _context: SchematicContext) => {
						return App.container.get(FS_TYPE_TOKEN) === FsTypes.virtual ?
							_tree :
							addComponent(templateOpts, options.skipRoute || false, options.module);
					},
					getMissingPackages(templateOpts, installContext.packages)]);
			}),
			updatePackageJSON(installContext),
			(_host: Tree, _context: SchematicContext) => {
				// if called w/ command line arguments, check if dependencies are added and add install task.
				if (!prompt) {
					if (installContext.shouldInstall) {
						_context.addTask(new NodePackageInstallTask());
						return;
					}
					return;
				} else if (_host.actions.find(x => x.path === normalize("/package.json") && x.kind === "o")) {
					// prompt added components with extra packages
					installContext.shouldInstall = true;
				}
				_context.addTask(
					new RunSchematicTask("start", {}),
					installContext.shouldInstall ? [_context.addTask(new NodePackageInstallTask())] : []
				);
			}
		]);
	};
}
