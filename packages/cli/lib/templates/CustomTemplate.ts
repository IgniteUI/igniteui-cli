import {
	AddTemplateArgs, ControlExtraConfiguration, defaultDelimiters, parseRegistryJson, Template, Util
} from "@igniteui/cli-core";
import * as fs from "fs";
import * as path from "path";

/** The framework of projects the CLI has no templates of its own for; its templates come from a registry */
export const CUSTOM_FRAMEWORK = "custom";

/** The scripts of the project's package.json; none when it has no package.json or it does not parse */
export function projectScripts(): { [name: string]: unknown } {
	try {
		const scripts = parseRegistryJson(fs.readFileSync("package.json", "utf8")).scripts;
		return scripts && typeof scripts === "object" ? scripts : {};
	} catch {
		return {};
	}
}

/**
 * A template for a project of any framework: its files are written with the placeholders replaced.
 * Nothing in the project is changed, so no route is registered.
 */
export class CustomTemplate implements Template {
	public components: string[] = [];
	public controlGroup = "";
	public listInComponentTemplates = false;
	public listInCustomTemplates = true;
	public id!: string;
	public name!: string;
	public description!: string;
	public dependencies: string[] = [];
	public framework = CUSTOM_FRAMEWORK;
	public projectType!: string;
	public hasExtraConfiguration = false;
	public isHidden = false;
	public packages: string[] = [];
	public delimiters = defaultDelimiters;

	constructor(private rootPath: string) { }

	public get templatePaths(): string[] {
		return [path.join(this.rootPath, "files")];
	}

	public generateConfig(name: string, options: { [key: string]: any } = {}): { [key: string]: any } {
		const viewName = Util.nameFromPath(name);
		return {
			...options["extraConfig"],
			name: viewName,
			ClassName: Util.className(viewName),
			camelCaseName: Util.camelCase(viewName),
			filePrefix: Util.lowerDashed(viewName),
			path: Util.lowerDashed(name.replace(/\\/g, "/").replace(/\/\s+/g, "/")),
			description: this.description ?? "",
			cliVersion: Util.version()
		};
	}

	public registerInProject(_projectPath: string, _name: string, _options?: AddTemplateArgs): void { }

	public getExtraConfiguration(): ControlExtraConfiguration[] {
		return [];
	}

	public setExtraConfiguration(_extraConfigKeys: { [key: string]: unknown }): void { }
}
