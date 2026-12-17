import {
	App, BaseTemplateManager, Config, Framework, getConfiguredRegistries, GoogleAnalytics, ProjectConfig, ProjectLibrary, RegistryError, resolveRegistry,
	TEMPLATE_MANAGER, Util
} from "@igniteui/cli-core";
import { asNamespace } from "./registry";
import { CommandType, PositionalArgs } from "./types";
import { ArgumentsCamelCase } from "yargs";


const command: CommandType = {
	command: "list",
	// use aliases here, instead of alias. With single alias yargs does not build correctly argv
	aliases: ["l"],
	describe: "Lists frameworks, project templates and component templates",
	builder: (yargs) => {
		return yargs
			.option("framework", {
				alias: "f",
				describe: "Framework to list templates for",
				type: "string"
			})
			.option("type", {
				alias: "t",
				describe: "Project type (depends on framework)",
				type: "string"
			})
			.option("registry", {
				describe: "Namespace of a configured template registry to list (e.g. @acme)",
				type: "string",
				requiresArg: true
			})
			.example("$0 list", "Show all frameworks and their project templates")
			.example("$0 list --registry @acme", "List the templates of the registry configured as @acme")
			.example("$0 list -f angular", "List component templates for Angular");
	},
	handler(argv: ArgumentsCamelCase<PositionalArgs>) {
		GoogleAnalytics.post({
			t: "screenview",
			cd: "List"
		});

		let inProject = false;
		const viewsGroupName = "Views";
		if (ProjectConfig.hasLocalConfig()) {
			const config: Config = ProjectConfig.getConfig();
			argv.framework = config.project.framework;
			argv.type = config.project.projectType;
			inProject = true;
		}

		if (argv.registry) {
			if (argv.type && !argv.framework) {
				return Util.error("'--type' requires '--framework'", "red");
			}
			return listRegistry(asNamespace(argv.registry), argv.framework, argv.type, !inProject);
		}

		if (!inProject && !argv.framework) {
			if (argv.type) {
				return Util.error("'--type' requires '--framework'", "red");
			}
			return listAllFrameworks();
		}

		if (argv.framework === "custom") {
			return listProjectRegistries(argv.type).then(() => undefined);
		}

		const templatesByGroup: { [group: string]: { id: string, description: string }[] } = {};
		const controlGroups: string[] = [];

		const templateManager = App.container.get<BaseTemplateManager>(TEMPLATE_MANAGER);
		const framework: Framework | undefined = templateManager.getFrameworkById(argv.framework!);
		if (!framework) {
			return Util.error("Wrong framework provided", "red");
		}

		let projectLib: ProjectLibrary;
		if (argv.type) {
			projectLib = templateManager.getProjectLibrary(argv.framework!, argv.type) as ProjectLibrary;
			if (!projectLib) {
				return Util.error(`Project type '${argv.type}' not found in framework '${argv.framework}'`, "red");
			}
		} else {
			projectLib = templateManager.getProjectLibrary(argv.framework!) as ProjectLibrary;
		}

		let maxIdLength = 0;
		projectLib.templates
			.map(t => {
				if (!t.listInCustomTemplates) {
					if (controlGroups.indexOf(t.controlGroup) === -1) {
						controlGroups.push(t.controlGroup);
						templatesByGroup[t.controlGroup] = [];
					}

					templatesByGroup[t.controlGroup].push({ id: t.id, description: t.description });
				} else {
					if (controlGroups.indexOf(viewsGroupName) === -1) {
						controlGroups.push(viewsGroupName);
						templatesByGroup[viewsGroupName] = [];
					}

					templatesByGroup[viewsGroupName].push({ id: t.id, description: t.description });
				}

				if (t.id.length > maxIdLength) {
					maxIdLength = t.id.length;
				}
			});

		GoogleAnalytics.post({
			t: "event",
			ec: "$ig list",
			ea: `framework: ${argv.framework}; project type: ${argv.type}`,
			cd1: framework.id,
			cd2: projectLib.projectType
		});

		Util.log(`Available templates for '${framework.name}' framework '${projectLib.projectType}' type`);
		const addSpacesCount = 5;
		const spaceChar = " ";
		for (const group of Object.keys(templatesByGroup)) {
			Util.log(`'${group}' group:`);
			for (const template of templatesByGroup[group]) {
				const spacesCount = maxIdLength - template.id.length + addSpacesCount;
				const output = "\t" + template.id + spaceChar.repeat(spacesCount) + template.description;
				Util.log(output);
			}
		}

		if (inProject) {
			Util.log("To list available templates for other framework and project type run outside of a project folder");
		}
	}
};

/**
 * Lists what the configured registries have for a project of the custom framework, which has no
 * templates in the CLI itself.
 * @returns whether a registry is configured
 */
export async function listProjectRegistries(projectType?: string): Promise<boolean> {
	let registries;
	try {
		registries = getConfiguredRegistries();
	} catch {
		registries = [] as ReturnType<typeof getConfiguredRegistries>;
	}
	if (!registries.length) {
		Util.log("This project takes its templates from a template registry, and none is configured. " +
			"Add one with: ig registry add <namespace> <url>");
		return false;
	}
	for (const { namespace } of registries) {
		await listRegistry(namespace, "custom", projectType, false);
	}
	return true;
}

/**
 * Lists a registry's templates, only those for the framework and project type when they are known.
 * @param projects false inside a project, where a project template is of no use
 */
async function listRegistry(namespace: string, framework?: string, projectType?: string, projects = true): Promise<void> {
	GoogleAnalytics.post({
		t: "event",
		ec: "$ig list",
		ea: "registry"
	});

	let location: string;
	let items;
	try {
		const registry = resolveRegistry(namespace);
		location = registry.location;
		items = (await registry.getIndex()).items;
	} catch (error) {
		if (error instanceof RegistryError) {
			// not Util.error: it sends the message, here with the registry's address, to analytics
			process.stderr.write(Util.color(error.message, "red") + "\n");
			process.exitCode = 1;
			return;
		}
		throw error;
	}

	items = items.filter(x => (!framework || x.framework === framework) && (!projectType || x.projectType === projectType)
		&& (projects || x.type !== "project"));
	const scope = framework ? ` for ${framework}${projectType ? ` (${projectType})` : ""}` : "";
	if (!items.length) {
		return Util.log(`${namespace} (${location}) has no templates${scope}.`);
	}

	const idLength = Math.max(...items.map(x => x.id.length)) + namespace.length + 1;
	const print = (title: string, group: typeof items) => {
		if (!group.length) {
			return;
		}
		Util.log(`${title} in ${namespace} (${location})${scope}:`);
		for (const item of group) {
			const details = [
				item.version,
				framework ? "" : `${item.framework} (${item.projectType})`,
				item.description
			].filter(x => x).join("  ");
			Util.log("\t" + `${namespace}/${item.id}`.padEnd(idLength + 5) + details);
		}
	};
	const templates = items.filter(x => x.type !== "project");
	print("Templates", templates);
	if (templates.length) {
		Util.log(`Add one with: ig add ${namespace}/<template> <name>`);
	}
	print("Project templates", items.filter(x => x.type === "project"));
}

function listAllFrameworks() {
	const templateManager = App.container.get<BaseTemplateManager>(TEMPLATE_MANAGER);
	const frameworkIds: string[] = templateManager.getFrameworkIds();
	const frameworks: Framework[] = frameworkIds
		.map(id => templateManager.getFrameworkById(id))
		.filter(f => !!f);

	GoogleAnalytics.post({
		t: "event",
		ec: "$ig list",
		ea: "all frameworks"
	});

	Util.log("Available frameworks and project templates:");
	for (const framework of frameworks) {
		Util.log("");
		Util.log(`${framework.name} (${framework.id})`);
		for (const lib of framework.projectLibraries) {
			Util.log(`\t${lib.name} (${lib.projectType})`);
			const visibleProjects = lib.projects.filter(p => !p.isHidden);
			if (visibleProjects.length === 0) {
				Util.log("\t\t(no project templates)");
				continue;
			}
			const formattedItems = Util.formatChoices(
				visibleProjects.map(p => ({ name: p.id, description: p.description }))
			);
			for (const item of formattedItems) {
				Util.log("\t\t" + item.name);
			}
		}
	}

	Util.log("");
	Util.log("Run 'ig new <name> --framework <framework> --type <projectType>' to scaffold a project.");
	Util.log("Run 'ig list -f <framework> [-t <projectType>]' to list component templates.");
}

export default command;
