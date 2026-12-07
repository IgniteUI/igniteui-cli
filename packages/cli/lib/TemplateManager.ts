import { IgniteUIForAngularTemplate } from "@igniteui/angular-templates";
import { BaseTemplateManager, loadRegistryTemplateFolder, Template, Util } from "@igniteui/cli-core";
import * as path from "path";
import { IgniteUIForWebComponentsTemplate } from "./templates/IgniteUIForWebComponentsTemplate";
import { jQueryTemplate } from "./templates/jQueryTemplate";
import { IgniteUIForReactTemplate } from "./templates/IgniteUIForReactTemplate";

const TEMPLATES_PATH = "../templates";

export class TemplateManager extends BaseTemplateManager {

	constructor(templatesPath?: string) {
		super(path.join(__dirname, templatesPath || TEMPLATES_PATH));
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
