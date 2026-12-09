import * as path from "path";
import { Framework, ProjectLibrary, Template } from "../types";
import { ProjectConfig, Util } from "../util";

export abstract class BaseTemplateManager {
	protected frameworks: Framework[] = [];

	constructor(private templatesAbsPath: string) {
		this.loadFrameworks();
		this.loadExternalTemplates();
	}

	/** Populate `frameworks` prop with frameworks from templates */
	protected loadFrameworks() {
		// read dirs and push dir names into frameworks
		const frameworks = Util.getDirectoryNames(this.templatesAbsPath);
		// load and initialize templates
		for (const framework of frameworks) {
			this.frameworks.push(require(path.join(this.templatesAbsPath, framework)) as Framework);
		}
	}

	public getFrameworkIds(includeHidden = false): string[] {
		return this.frameworks.filter(f => includeHidden || !f.hidden).map(f => f.id);
	}
	public getFrameworkNames(includeHidden = false): string[] {
		// hidden frameworks are excluded from the Step-By-Step wizard unless includeHidden is set
		return this.frameworks.filter(f => includeHidden || !f.hidden).map(f => f.name);
	}
	/**  Returns framework found by its name or undefined. */
	public getFrameworkByName(name: string): Framework | undefined {
		return this.frameworks.find(s => s.name === name);
	}
	/**  Returns framework found by its ID or undefined. */
	public getFrameworkById(id: string): Framework | undefined {
		return this.frameworks.find(f => f.id === id);
	}

	/**
	 * Get ProjectLibrary Names list
	 * @param frameworkId
	 * @returns Returns projectLibrary names array
	 */
	public getProjectLibraryNames(frameworkId: string): string[] {
		let projects: string[] = [];
		const framework = this.frameworks.find(f => f.id === frameworkId);
		if (framework) {
			projects = framework.projectLibraries.map(x => x.name);
		}
		return projects;
	}

	/**
	 * Get ProjectLibrary by name
	 * @param framework
	 * @param name
	 * @returns Returns matching projectLibrary or undefined
	 */
	public getProjectLibraryByName(framework: Framework, name: string): ProjectLibrary | undefined {
		let projectLib: ProjectLibrary | undefined;
		if (name) {
			projectLib = framework.projectLibraries.find(x => x.name === name);
		}
		return projectLib;
	}

	/**
	 * Get a specific project library
	 * @param frameworkId
	 * @param projectType
	 * @returns Returns projectLibrary, undefined for an unknown project type, or null for an unknown framework.
	 */
	public getProjectLibrary(frameworkId: string, projectType?: string): ProjectLibrary | null | undefined {
		const framework = this.frameworks.find(f => f.id === frameworkId);
		if (framework) {
			if (projectType) {
				return framework.projectLibraries.find(x => x.projectType === projectType);
			} else {
				return framework.projectLibraries.length > 0 ? framework.projectLibraries[0] : null;
			}
		}
		return null;
	}

	public updateProjectConfiguration(template: Template) {
		// the project's own file: the merged config would copy global values into it, a registry's headers among them
		const config = ProjectConfig.localConfig();
		if (!config.project) {
			return;
		}
		config.project.components ??= [];

		// add each separately to avoid duplicates:
		for (const element of template.dependencies) {
			if (typeof element === "string" && config.project.components.indexOf(element) === -1) {
				config.project.components.push(element);
			}
		}
		ProjectConfig.setConfig(config);
	}

	//#region plugin templates

	/**
	 * Loads properties from a JSON file and initializes a base Template implementation
	 * @param filePath Path to a json config file representing a template
	 * @returns null if no proper file is found
	 */
	protected abstract loadFromConfig(filePath: string): Template | null;

	/**
	 * Loads a template that `writeRegistryItemToCache` wrote. It is not added to a project library.
	 * @param templateDir Folder with the item's template.json and files
	 * @returns null when the manager can't load registry templates or the item's framework is not supported
	 */
	public loadRegistryTemplate(_templateDir: string): Template | null {
		return null;
	}

	/** Read config and load custom templates based on type */
	private loadExternalTemplates() {
		let entries: string[];
		try {
			entries = ProjectConfig.getConfig().customTemplates;
		} catch {
			// a config that doesn't parse fails the command that reads it; `ig doctor` reports it
			return;
		}
		const customTemplates: Template[] = [];
		for (const entry of entries) {
			const [protocol, value] = entry.split(/(^[^:]+):/).filter(x => x);

			let templateDir = protocol === "file" || protocol === "path"
				? value
				: entry;
			templateDir = templateDir.replace(/template\.json$/, "");

			if (!Util.directoryExists(templateDir)) {
				// TODO: Util.log(`Ignored: Incorrect custom template path for "${entry}".`);
				continue;
			}

			// try single template
			let template = this.loadFromConfig(path.join(templateDir, "template.json"));
			if (template !== null) {
				customTemplates.push(template);
				continue;
			}

			// try folder of templates:
			for (const folder of Util.getDirectoryNames(templateDir)) {
				template = this.loadFromConfig(path.join(templateDir, folder, "template.json"));
				if (template !== null) {
					customTemplates.push(template);
				}
			}
		}
		this.addTemplates(customTemplates);
	}

	private addTemplates(templates: Template[]) {
		for (const template of templates) {
			const projectLib = this.getProjectLibrary(template.framework, template.projectType);
			if (!projectLib) {
				Util.error(`The framework/project type for template with id "${template.id}" is not supported.`);
				continue;
			}
			if (projectLib.hasTemplate(template.id)) {
				Util.error(`Template with id "${template.id}" already exists.`);
				continue;
			}
			if (projectLib.getComponentGroupNames().indexOf(template.controlGroup) === -1 && !template.listInCustomTemplates) {
				Util.error(`No supported group for template with id "${template.id}".`);
				continue;
			}
			projectLib.registerTemplate(template);
		}
	}

	//#endregion
}
