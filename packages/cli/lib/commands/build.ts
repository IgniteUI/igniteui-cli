import { App, BaseTemplateManager, GoogleAnalytics, PackageManager, ProjectConfig, TEMPLATE_MANAGER, Util } from "@igniteui/cli-core";
import * as fs from "fs";
import * as path from "path";
import { BuildCommandType, PositionalArgs } from "./types";
import { CUSTOM_FRAMEWORK, projectScripts } from "../templates/CustomTemplate";
import { ArgumentsCamelCase } from "yargs";

const command: BuildCommandType = {
	command: "build",
	describe: "Builds the project",
	builder: (yargs) => yargs,
	async handler(argv: ArgumentsCamelCase<PositionalArgs>) {

		GoogleAnalytics.post({
			t: "screenview",
			cd: "Build"
		});
		if (await command.build() === false) {
			return;
		}
		const { framework } = ProjectConfig.hasLocalConfig() ? ProjectConfig.getConfig().project : { framework: "" };
		if (framework === CUSTOM_FRAMEWORK) {
			if (typeof projectScripts().build !== "string") {
				process.exitCode = 1;
				return Util.error(`The project's package.json has no "build" script to run.`, "red");
			}
			Util.execSync("npm run build", { stdio: "inherit" });
		}
	},
	async build() {
		Util.log("Build started.");
		const templateManager = App.container.get<BaseTemplateManager>(TEMPLATE_MANAGER);
		await PackageManager.ensureIgniteUISource(true, templateManager);

		if (!ProjectConfig.hasLocalConfig()) {
			Util.error("Build command is supported only on existing project created with igniteui-cli", "red");
			return;
		}

		const config = ProjectConfig.getConfig();

		GoogleAnalytics.post({
			t: "event",
			ec: "$ig build",
			cd1: config.project.framework,
			cd2: config.project.framework === CUSTOM_FRAMEWORK ? undefined : config.project.projectType,
			cd11: !!config.skipGit,
			cd14: config.project.theme
		});

		if (await PackageManager.installPackages() === false) {
			process.exitCode = 1;
			Util.error("The packages could not be installed, so the project was not built. Run npm install to see why.", "red");
			return false;
		}
		const theme = config.project.theme ?? "";
		if (theme.includes(".less") || theme.includes(".sass")) {
			const source = path.join(config.project.igniteuiSource, "css", "themes", config.project.theme.split(".")[0]);
			const destination = path.join(config.project.sourceRoot, "themes");

			Util.ensureDirectoryExists(destination);
			if (Util.isDirectory(source)) {
				fs.cpSync(source, destination, { recursive: true, force: true });
			} else {
				fs.copyFileSync(source, path.join(destination, path.basename(source)));
			}
		}
	}
};
export default command;
