import {
	AIAgentTarget, type AiCodingAssistantOption, describeRegistryNew, getConfiguredRegistries, GoogleAnalytics, InquirerWrapper, PackageManager,
	planRegistryNew, ProjectConfig, REGISTRY_CUSTOM_FRAMEWORK, RegistryError, RegistryNewPlan, resolveRegistry, Util, writeRegistryProject
} from "@igniteui/cli-core";
import { configure, configureSkills } from "./ai-config";

export interface RegistryProjectOptions {
	/** `@namespace/id` */
	template: string;
	name: string;
	/** Create the project and install its packages without asking */
	yes?: boolean;
	skipInstall?: boolean;
	skipGit?: boolean;
	agents?: (AIAgentTarget | "none")[];
	assistants?: AiCodingAssistantOption[];
}

/** Fails without `Util.error`, which sends its message, here with template and registry names, to analytics */
function fail(message: string): false {
	process.stderr.write(Util.color(message, "red") + "\n");
	process.exitCode = 1;
	return false;
}

/** Runs npm in the new project. Asked for on its own: this is the step that runs the template's scripts. */
async function shouldInstall(plan: RegistryNewPlan, options: RegistryProjectOptions): Promise<boolean> {
	if (!plan.hasPackageFile || options.skipInstall) {
		return false;
	}
	if (options.yes) {
		return true;
	}
	return InquirerWrapper.confirm({
		message: "Install the packages now?" + (plan.installScripts.length ? " The scripts listed above will run." : ""),
		default: !plan.installScripts.length
	});
}

/**
 * Creates a project from a project template of a registry (`@namespace/id`) in a new folder of the
 * current one. The template is shown and confirmed first; none of its content is run by the CLI.
 * @returns whether the project was created
 */
export async function createRegistryProject(options: RegistryProjectOptions): Promise<boolean> {
	const name = options.name.trim();
	if (Util.directoryExists(name)) {
		return fail(`Folder "${name}" already exists!`);
	}
	let plan: RegistryNewPlan;
	try {
		plan = await planRegistryNew({ template: options.template, name });
	} catch (error) {
		if (error instanceof RegistryError) {
			return fail(error.message);
		}
		throw error;
	}
	describeRegistryNew(plan).forEach(line => Util.log(line));

	if (!options.yes) {
		if (!Util.canPrompt()) {
			return fail("Nothing was written. Review the list above and run again with --yes to create the project.");
		}
		if (!await InquirerWrapper.confirm({ message: "Create the project?", default: false })) {
			Util.log("Nothing was written.");
			return false;
		}
	}

	// neither the template nor the project name is sent for registry templates
	GoogleAnalytics.post({
		t: "event",
		ec: "$ig new",
		ea: "registry project",
		cd1: plan.framework
	});

	try {
		writeRegistryProject(plan, process.cwd());
	} catch (error) {
		return fail(`The project was not created: ${(error as Error).message}`);
	}
	Util.log(Util.greenCheck() + " Project Created");

	const install = await shouldInstall(plan, options);
	let installed = false;
	const builtIn = plan.framework !== REGISTRY_CUSTOM_FRAMEWORK;
	process.chdir(name);
	try {
		// the bundled AI skills are for the Ignite UI frameworks; they come from the installed package when there is one
		const agents = builtIn
			? (await configure(plan.framework, { agents: options.agents, assistants: options.assistants, skills: !install })).agents
			: [];
		if (install) {
			installed = await PackageManager.installPackages();
			if (!installed) {
				fail("The project was created, but its packages were not installed. Run npm install in its folder.");
			}
			// left for after the install; without the packages the bundled skills are used
			if (agents.length) {
				configureSkills(agents, plan.framework);
			}
		}
	} finally {
		process.chdir("..");
	}

	if (!options.skipGit && !ProjectConfig.getConfig().skipGit) {
		Util.gitInit(process.cwd(), name);
	}

	Util.log("");
	Util.log("Next Steps:");
	Util.log(`  cd ${Util.quoteIfNeeded(name)}`);
	if (plan.hasPackageFile && !installed) {
		Util.log("  npm install");
	}
	if (plan.startScript) {
		Util.log(`  npm run ${plan.startScript}`);
	}
	Util.log(`  ig list --registry ${plan.namespace}    lists the templates of the registry for this project`);
	if (plan.notes) {
		Util.log("");
		Util.log(plan.notes);
	}
	return true;
}

/** The project templates of the registries in the global configuration; a registry that does not answer is skipped */
export async function listRegistryProjects(): Promise<{ id: string, name: string, description: string }[]> {
	const projects: { id: string, name: string, description: string }[] = [];
	for (const { namespace } of getConfiguredRegistries("global")) {
		try {
			const { items } = await resolveRegistry(namespace, undefined, "global").getIndex();
			projects.push(...items.filter(x => x.type === "project")
				.map(x => ({ id: `${namespace}/${x.id}`, name: x.name, description: x.description })));
		} catch (error) {
			if (!(error instanceof RegistryError)) {
				throw error;
			}
			Util.warn(`${namespace} was skipped: ${error.message}`, "yellow");
		}
	}
	return projects;
}
