import { IgniteUIForAngularTemplate } from "@igniteui/angular-templates";
import {
	BaseProjectLibrary, BaseTemplateManager, loadRegistryTemplateFolder, ProjectLibrary, REGISTRY_TOKEN_PATTERN, Template, Util
} from "@igniteui/cli-core";
import * as path from "path";
import { IgniteUIForWebComponentsTemplate } from "./templates/IgniteUIForWebComponentsTemplate";
import { CUSTOM_FRAMEWORK, CustomTemplate } from "./templates/CustomTemplate";
import { jQueryTemplate } from "./templates/jQueryTemplate";
import { IgniteUIForReactTemplate } from "./templates/IgniteUIForReactTemplate";

const TEMPLATES_PATH = "../templates";

export class TemplateManager extends BaseTemplateManager {
	// no initializer: the base constructor already loads templates into it
	private customLibraries?: Map<string, ProjectLibrary>;

	constructor(templatesPath?: string) {
		super(path.join(__dirname, templatesPath || TEMPLATES_PATH));
	}

	protected loadFrameworks() {
		super.loadFrameworks();
		this.frameworks.push({ id: CUSTOM_FRAMEWORK, name: "Custom", projectLibraries: [], hidden: true });
	}

	/** The custom framework has a library for any project type, the label a registry gives its projects */
	public getProjectLibrary(frameworkId: string, projectType?: string): ProjectLibrary | null | undefined {
		if (frameworkId !== CUSTOM_FRAMEWORK) {
			return super.getProjectLibrary(frameworkId, projectType);
		}
		if (typeof projectType !== "string" || !REGISTRY_TOKEN_PATTERN.test(projectType)) {
			return null;
		}
		this.customLibraries ??= new Map();
		let library = this.customLibraries.get(projectType);
		if (!library) {
			// a folder that does not exist: the library has no templates of its own
			const custom = new BaseProjectLibrary(path.join(__dirname, TEMPLATES_PATH, CUSTOM_FRAMEWORK));
			custom.framework = CUSTOM_FRAMEWORK;
			custom.projectType = projectType;
			custom.name = projectType;
			custom.themes = [];
			library = custom;
			this.customLibraries.set(projectType, library);
		}
		return library;
	}

	public loadRegistryTemplate(templateDir: string): Template | null {
		return loadRegistryTemplateFolder(templateDir, (framework, projectType, rootPath) =>
			this.createTemplate(framework, projectType, rootPath));
	}

	/**
	 * Loads properties from a JSON file and initializes a base Template implementation
	 * @param filePath Path to a json config file representing a template
	 * @returns null if no proper file is found
	 */
	protected loadFromConfig(filePath: string): Template | null {
		let template: Template | null = null;
		if (Util.fileExists(filePath)) {
			const rootPath = path.dirname(filePath);
			const settings = require(filePath) as Template;
			template = this.createTemplate(settings.framework, settings.projectType, rootPath);
			if (template !== null) {
				Object.assign(template, settings);
			} else {
				Util.error(`The framework/project type for template with id "${settings.id}" is not supported.`);
				Util.error(`File path: ${filePath}`);
			}
		}
		return template;
	}

	private createTemplate(framework: string, projectType: string, rootPath: string): Template | null {
		if (framework === CUSTOM_FRAMEWORK) {
			return this.getProjectLibrary(framework, projectType) ? new CustomTemplate(rootPath) : null;
		}
		switch (`${framework}|${projectType}`) {
			case "jquery|js":
				return new jQueryTemplate(rootPath);
			case "react|igr-ts":
				return new IgniteUIForReactTemplate(rootPath);
			case "angular|igx-ts":
				return new IgniteUIForAngularTemplate(rootPath);
			case "webcomponents|igc-ts":
				return new IgniteUIForWebComponentsTemplate(rootPath);
			default:
				return null;
		}
	}
}
