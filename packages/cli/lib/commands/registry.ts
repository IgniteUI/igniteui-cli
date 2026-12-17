import {
	buildRegistry, Config, createRegistrySource, getConfiguredRegistries, GoogleAnalytics, isRegistryNamespace, isRegistryProject, maskRegistryUrl, ProjectConfig,
	readRegistrySource, REGISTRY_CUSTOM_FRAMEWORK, RegistryConfigEntry, RegistryError, RegistryProblem, resolveRegistry, UNPRINTABLE, Util, validateRegistry
} from "@igniteui/cli-core";
import * as path from "path";
import { ArgumentsCamelCase } from "yargs";
import { CommandType, PositionalArgs } from "./types";

function fail(message: string): void {
	// not Util.error: it sends the message, here with namespaces and addresses, to analytics
	process.stderr.write(Util.color(message, "red") + "\n");
	process.exitCode = 1;
}

/** The config file a subcommand changes, or null after reporting why there is none */
function editableConfig(global: boolean): Config | null {
	if (global) {
		return ProjectConfig.globalConfig();
	}
	if (!ProjectConfig.hasLocalConfig()) {
		fail("No configuration file found in this folder! Use --global to change the registries of every project.");
		return null;
	}
	return ProjectConfig.localConfig();
}

function describe(entry: RegistryConfigEntry): string {
	try {
		return createRegistrySource(entry).location;
	} catch {
		// the address only: other fields of an entry are not for the terminal
		const url = typeof entry === "string" ? entry : entry?.url;
		return typeof url === "string" ? `${maskRegistryUrl(url).replace(UNPRINTABLE, " ")} (not valid)` : "(not valid)";
	}
}

/** PowerShell drops an argument that starts with @, so a namespace is taken without it as well */
export const asNamespace = (value: string) => value.startsWith("@") ? value : `@${value}`;

function screenview() {
	GoogleAnalytics.post({
		t: "screenview",
		cd: "Registry"
	});
}

function addHandler(argv: ArgumentsCamelCase<PositionalArgs>): void {
	screenview();
	const namespace = asNamespace(argv.namespace!);
	if (!isRegistryNamespace(namespace)) {
		return fail(`"${namespace}" is not a registry namespace. Use @ and lowercase letters, numbers or dashes, e.g. @acme.`);
	}
	const headers: { [name: string]: string } = {};
	for (const header of [argv.header ?? []].flat()) {
		const separator = header.indexOf(":");
		const name = header.slice(0, separator).trim();
		const value = header.slice(separator + 1).trim();
		if (separator < 1 || !value) {
			return fail(`A header is written as "Name: value". In cmd.exe, put it in double quotes.`);
		}
		headers[name] = value;
	}
	const names = Object.keys(headers);
	if (names.length && !argv.global) {
		return fail("Headers are saved in the global configuration only, so they never end up in a repository. Add --global.");
	}
	if (!argv.global && /^https:\/\/.*[?#]/i.test(argv.url!)) {
		return fail("An address with a query string can hold a credential, so it is saved in the global configuration only " +
			"and never ends up in a repository. Add --global.");
	}
	const entry: RegistryConfigEntry = argv.ref || names.length
		? { url: argv.url!, ...(argv.ref ? { ref: argv.ref } : {}), ...(names.length ? { headers } : {}) }
		: argv.url!;
	let location: string;
	try {
		location = createRegistrySource(entry).location;
	} catch (error) {
		if (error instanceof RegistryError) {
			// PowerShell reads an unquoted {name} as a script block and leaves it out
			return fail(error.message + (/^https:\/\//.test(argv.url!) && !argv.url!.includes("{name}")
				? ` If the shell took {name} out, put the address in quotes: "https://.../{name}.json"` : ""));
		}
		throw error;
	}

	const config = editableConfig(!!argv.global);
	if (!config) {
		return;
	}
	config.registries = { ...config.registries, [namespace]: entry };
	ProjectConfig.setConfig(config, !!argv.global);
	Util.log(`Registry ${namespace} set to ${location}.`);
	for (const name of names.filter(x => !/\$\{\w+\}/.test(headers[x]))) {
		Util.warn(`The value of ${name} is saved as written in ${ProjectConfig.configFile} in your home folder. To keep a secret ` +
			`out of the file, name an environment variable instead: --header '${name}: Bearer \${ACME_TOKEN}'`, "yellow");
	}
	Util.log(`List its templates with: ig list --registry ${namespace}`);
}

function removeHandler(argv: ArgumentsCamelCase<PositionalArgs>): void {
	screenview();
	const namespace = asNamespace(argv.namespace!);
	const config = editableConfig(!!argv.global);
	if (!config) {
		return;
	}
	if (!config.registries || !(namespace in config.registries)) {
		return fail(`No registry ${namespace} in the ${argv.global ? "global" : "project"} configuration.`);
	}
	delete config.registries[namespace];
	ProjectConfig.setConfig(config, !!argv.global);
	Util.log(`Registry ${namespace} removed.`);
}

function listHandler(argv: ArgumentsCamelCase<PositionalArgs>): void {
	screenview();
	const registries = getConfiguredRegistries(argv.global ? "global" : undefined);
	if (!registries.length) {
		return Util.log("No template registries are configured. Add one with: ig registry add <namespace> <url>");
	}
	const length = Math.max(...registries.map(x => x.namespace.length));
	for (const registry of registries) {
		const headers = typeof registry.entry === "object" && registry.entry?.headers;
		const names = headers && typeof headers === "object" ? Object.keys(headers).filter(x => /^[\w-]+$/.test(x)) : [];
		const note = !headers ? ""
			: registry.scope === "local" ? "  headers: not read from a project's configuration"
			: `  headers: ${names.join(", ")}`;
		Util.log(`${registry.namespace.padEnd(length + 3)}${describe(registry.entry)}  (${registry.scope})${note}`);
	}
}

function reportProblems(problems: RegistryProblem[]): void {
	for (const problem of problems) {
		fail(problem.item ? `${problem.item}: ${problem.message}` : problem.message);
	}
}

function buildHandler(argv: ArgumentsCamelCase<PositionalArgs>): void {
	screenview();
	if (!argv.out === !argv.indexOnly) {
		return fail("Choose one output: --out <folder> for a registry served over HTTPS, or --index-only for a GitHub repository.");
	}
	const source = path.resolve(argv.source ?? ".");
	const { written, problems, removed } = buildRegistry(source, argv.indexOnly ? { indexOnly: true } : { out: path.resolve(argv.out!) });
	if (problems.length) {
		reportProblems(problems);
		return fail("Nothing was written.");
	}
	for (const file of written) {
		Util.log(`  CREATE ${path.relative(process.cwd(), file) || file}`);
	}
	for (const file of removed ?? []) {
		Util.log(`  REMOVE ${path.relative(process.cwd(), file) || file} (its template is gone)`);
	}
	Util.log(argv.indexOnly
		? "Commit registry.json with the template folders. Then add the repository: ig registry add <namespace> github:<owner>/<repository>"
		: "Serve the folder over HTTPS. The registry address is its URL followed by /{name}.json");
}

async function validateHandler(argv: ArgumentsCamelCase<PositionalArgs>): Promise<void> {
	screenview();
	let target = argv.source ?? ".";
	const scope = argv.global ? "global" : undefined;
	// a namespace written without @, when it is not a folder
	if (!target.startsWith("@") && !Util.directoryExists(path.resolve(target))
		&& getConfiguredRegistries(scope).some(x => x.namespace === `@${target}`)) {
		target = `@${target}`;
	}
	let count: number;
	let problems: RegistryProblem[];
	if (target.startsWith("@")) {
		try {
			({ items: count, problems } = await validateRegistry(resolveRegistry(target, undefined, scope)));
		} catch (error) {
			if (error instanceof RegistryError) {
				return fail(error.message);
			}
			throw error;
		}
	} else {
		const source = readRegistrySource(path.resolve(target));
		count = source.items.length + source.problems.filter(x => x.item).length;
		problems = source.problems;
		for (const { item } of source.items) {
			Util.log(`  ${item.id}  ${item.framework} (${item.projectType})` +
				(isRegistryProject(item) ? ", project template"
					: item.framework === REGISTRY_CUSTOM_FRAMEWORK ? ", files only: ig add registers no route" : ""));
		}
	}
	reportProblems(problems);
	if (problems.length) {
		const failed = new Set(problems.map(x => x.item)).size;
		return fail(`${failed} of ${Math.max(count, failed)} ${count === 1 ? "template has" : "templates have"} problems.`);
	}
	Util.log(`${count} ${count === 1 ? "template is" : "templates are"} valid.`);
}

const command: CommandType = {
	command: "registry",
	describe: "Manages the template registries used by ig add (see subcommands)",
	builder: (yargs) => {
		return yargs
			.command({
				command: "add <namespace> <url>",
				describe: "Adds or replaces a template registry",
				builder: (yargs) => {
					return yargs
						.positional("namespace", {
							describe: "Name to use the registry by, e.g. @acme; the @ can be left out, as PowerShell needs",
							type: "string"
						})
						.positional("url", {
							describe: "HTTPS URL with a {name} placeholder, or github:owner/repository",
							type: "string"
						})
						.option("ref", {
							describe: "Branch or tag to read a GitHub registry at",
							type: "string",
							requiresArg: true
						})
						.option("header", {
							// eslint-disable-next-line no-template-curly-in-string
							describe: "Header for a private registry, as \"Name: value\"; ${NAME} in the value is read from the " +
								"environment on each request. Saved with --global only",
							type: "string",
							array: true,
							requiresArg: true
						})
						.example("$0 registry add @acme \"https://templates.acme.com/r/{name}.json\"", "Add a registry served over HTTPS")
						// eslint-disable-next-line no-template-curly-in-string
						.example("$0 registry add @acme \"https://templates.acme.com/r/{name}.json\" --global --header 'Authorization: Bearer ${ACME_TOKEN}'",
							"Add a private registry; the token stays in the environment")
						.example("$0 registry add @team github:acme/ig-templates --ref v2", "Add a public GitHub repository at a tag");
				},
				handler: addHandler
			})
			.command({
				command: "list",
				describe: "Lists the configured template registries",
				handler: listHandler
			})
			.command({
				command: "remove <namespace>",
				describe: "Removes a template registry",
				builder: (yargs) => {
					return yargs.positional("namespace", {
						describe: "Namespace of the registry to remove",
						type: "string"
					});
				},
				handler: removeHandler
			})
			.command({
				command: "build [source]",
				describe: "Builds a registry from a folder of template folders",
				builder: (yargs) => {
					return yargs
						.positional("source", {
							describe: "Folder with one folder per template (template.json and files/), the current one by default",
							type: "string"
						})
						.option("out", {
							describe: "Folder to write registry.json and one JSON file per template to, for serving over HTTPS",
							type: "string",
							requiresArg: true
						})
						.option("index-only", {
							describe: "Write only registry.json into the source folder, which is what a GitHub registry needs",
							type: "boolean"
						})
						.example("$0 registry build templates --out public/r", "Build the files of an HTTPS registry")
						.example("$0 registry build --index-only", "Write the registry.json of a GitHub registry");
				},
				handler: buildHandler
			})
			.command({
				command: "validate [source]",
				describe: "Checks the templates of a folder or of a configured registry",
				builder: (yargs) => {
					return yargs
						.positional("source", {
							describe: "Folder of template folders, or the namespace of a registry, e.g. @acme",
							type: "string"
						})
						.example("$0 registry validate templates", "Check template folders before publishing them")
						.example("$0 registry validate @acme", "Fetch and check every template of a registry");
				},
				handler: validateHandler
			})
			.option("global", {
				alias: "g",
				type: "boolean",
				global: true,
				describe: "Use the global configuration"
			})
			.demandCommand(1, "Please select command");
	},
	handler() {} // part of the CommandModule interface
};

export default command;
