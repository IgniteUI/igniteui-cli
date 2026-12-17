import { App, BaseTemplateManager, detectFrameworkFromPackageJson, GoogleAnalytics, ProjectConfig, resolveUpgradeableProject, TEMPLATE_MANAGER,
	Util } from "@igniteui/cli-core";
import { PositionalArgs, UpgradeCommandType } from "./types";
import { ArgumentsCamelCase } from "yargs";

const FRAMEWORK_PROJECT_TYPE_MAP: Record<string, string> = {
	angular: "igx-ts",
	react: "igr-ts",
	webcomponents: "igc-ts"
};

const command: UpgradeCommandType = {
	command: "upgrade-packages",
	aliases: ["upgrade"],
	describe: "Upgrades Ignite UI packages",
	builder: (yargs) => {
		return yargs
			.option("skip-install", {
				alias: "si",
				default: false,
				describe: "Run upgrade without installing packages",
				type: "boolean"
			});
	},
	async handler(argv: ArgumentsCamelCase<PositionalArgs>) {
		GoogleAnalytics.post({
			t: "screenview",
			cd: "Upgrade packages"
		});

		return command.upgrade(argv);
	},
	async upgrade(argv: ArgumentsCamelCase<PositionalArgs>) {
		const config = ProjectConfig.getConfig();
		let framework = config.project?.framework;
		let projectType = config.project?.projectType;

		if (!framework) {
			const detected = detectFrameworkFromPackageJson();
			if (!detected) {
				Util.warn("Unable to determine the project framework. " +
					"Please ensure you are running this command in a project directory with a package.json file, " +
					"or create an ignite-ui-cli.json configuration file.", "yellow");
				return;
			}
			framework = detected;
		}

		if (!projectType) {
			projectType = FRAMEWORK_PROJECT_TYPE_MAP[framework.toLowerCase()] || "";
		}

		switch (framework.toLowerCase()) {
			case "jquery":
				Util.log("Upgrading packages for jQuery projects is currently not supported!");
				return;
			case "custom":
				Util.log("This command moves a project to the licensed Ignite UI packages. " +
					"It does not apply to a project created from a template registry for another framework.");
				return;
			case "angular":
			case "react":
			case "webcomponents":
				if (projectType === "igx-ts" || projectType === "igr-ts" || projectType === "igc-ts") {
					const templateManager = App.container.get<BaseTemplateManager>(TEMPLATE_MANAGER);
					const projectLibrary = templateManager.getProjectLibrary(framework, projectType);
					// a framework and project type that don't match each other resolve to no library
					const project = projectLibrary
						? resolveUpgradeableProject(projectLibrary, config.project?.projectTemplate)
						: null;
					if (!project) {
						Util.error("No valid Ignite UI project template found to upgrade packages.", "red");
						return;
					}
					const success = await project.upgradeIgniteUIPackages(process.cwd(), "");
					if (success && !argv.skipInstall) {
						Util.log("Installing npm packages.");
						try {
							Util.execSync("npm install --quiet");
							Util.log("npm packages installed.");
						} catch (error) {
							Util.error(`Error installing npm packages.`);
							Util.log((error as Error).message);
						}
					}
				} else if (framework.toLowerCase() === "angular") {
					Util.log("Upgrading packages for Angular Wrappers projects is currently not supported!");
					return;
				}
				break;
			default:
				break;
		}

		GoogleAnalytics.post({
			t: "event",
			ec: "$ig upgrade-packages",
			cd1: framework,
			cd2: projectType
		});
	}
};
export default command;
