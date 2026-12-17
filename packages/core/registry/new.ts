import * as fs from "fs";
import * as path from "path";
import { Util } from "../util/Util";
import { ProjectConfig } from "../util/ProjectConfig";
import { getConfiguredRegistries, resolveRegistry } from "./config";
import { RegistryConfigEntry } from "./sources";
import { FetchLike, parseRegistryJson, RegistryError, RegistryProjectItem, UNPRINTABLE } from "./types";
import { isProjectFilePath, isUtf8Text, parseRegistryId } from "./validate";

const PACKAGE_FILE = "package.json";
/** Scripts npm runs on its own when the packages of a project are installed */
const INSTALL_SCRIPTS = ["preinstall", "install", "postinstall", "prepublish", "preprepare", "prepare", "postprepare", "dependencies"];
const LOCK_FILES = ["package-lock.json", "npm-shrinkwrap.json"];
const NPM_REGISTRY = "https://registry.npmjs.org/";
const DEPENDENCY_FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];

/** Files that run code or change what tools do without being asked, by where they are in a project */
// without regard to case: on Windows and macOS `.NPMRC` is `.npmrc`
const SENSITIVE_FILES: [RegExp, string][] = [
	[/(^|\/)\.npmrc$/i, "npm configuration"],
	[/(^|\/)\.yarnrc(\.yml)?$/i, "yarn configuration"],
	[/(^|\/)\.yarn\/(releases|plugins)\//i, "yarn code"],
	[/(^|\/)(\.pnpmfile\.c?js|pnpm-workspace\.yaml)$/i, "pnpm configuration"],
	[/(^|\/)bunfig\.toml$/i, "bun configuration"],
	[/(^|\/)binding\.gyp$/i, "native build, runs when the packages are installed"],
	[/^\.github\/workflows\//i, "CI workflow"],
	[/^\.(gitea|forgejo)\/workflows\//i, "CI workflow"],
	[/^(\.gitlab-ci\.yml|azure-pipelines\.ya?ml|bitbucket-pipelines\.yml|\.travis\.yml|\.drone\.yml|\.woodpecker(\.ya?ml|\/.*)|Jenkinsfile|\.circleci\/.*|buildspec\.ya?ml|cloudbuild\.ya?ml|\.?appveyor\.ya?ml)$/i,
		"CI pipeline"],
	[/(^|\/)(\.husky|\.githooks)\//i, "git hook"],
	[/(^|\/)(\.pre-commit-config\.yaml|lefthook(-local)?\.(ya?ml|json|toml))$/i, "git hook"],
	[/(^|\/)\.vscode\/(tasks|settings|launch)\.json$/i, "editor configuration"],
	[/(^|\/)(\.devcontainer\/.*|\.devcontainer\.json)$/i, "dev container"],
	[/(^|\/)\.envrc$/i, "shell environment"],
	[/(^|\/)(\.claude\/.*|\.cursor\/.*|\.gemini\/.*|\.codex\/.*|\.windsurf\/.*|\.agents\/.*|\.mcp\.json|\.vscode\/mcp\.json)$/i,
		"AI agent configuration"],
	// read by an agent in the folder they are in, not only at the root
	[/(^|\/)((AGENTS|CLAUDE|GEMINI)(\.[\w-]+)?\.md|\.cursorrules|\.windsurfrules|\.clinerules)$/i, "AI agent instructions"],
	[/^\.github\/(copilot-instructions\.md|instructions\/.*|prompts\/.*)$/i, "AI agent instructions"]
];

export interface RegistryNewRequest {
	/** `@namespace/id` */
	template: string;
	/** Name of the project and of its folder */
	name: string;
	fetch?: FetchLike;
}

export interface RegistryNewFile {
	/** `/`-separated path in the project folder */
	target: string;
	content: Buffer;
}

/** Everything creating a project from a registry will do, worked out before anything is written */
export interface RegistryNewPlan {
	itemId: string;
	namespace: string;
	name: string;
	templateName: string;
	description: string;
	version: string;
	location: string;
	framework: string;
	projectType: string;
	files: RegistryNewFile[];
	/** Files of the kinds in `SENSITIVE_FILES`, with what they are */
	sensitive: { path: string, kind: string }[];
	/** Scripts of the project's package.json files that run on install */
	installScripts: { file: string, name: string, command: string }[];
	/** Dependencies that are not a version of a package of the npm registry */
	foreignPackages: { file: string, name: string, source: string }[];
	warnings: string[];
	hasPackageFile: boolean;
	/** Script to start the app with, when the project has one */
	startScript?: string;
	notes?: string;
	/** The registry as the new project's config gets it: the address, never headers. Left out when the address can hold a credential. */
	registry?: RegistryConfigEntry;
}

/** For the terminal: one line without control characters */
function shown(value: unknown, length = 200): string {
	const line = String(value).replace(UNPRINTABLE, " ").replace(/\s+/g, " ").trim();
	return line.length > length ? `${line.slice(0, length)} ... (${line.length - length} more characters)` : line;
}

/**
 * A script as npm will run it, whole: a cut or a line break turned into a space is a place to hide a command.
 * Control characters are written out. A long run of spaces, which pushes text off the screen, is written as its
 * length; a short one is left as it is, since it can be part of a quoted argument.
 */
function shownScript(value: unknown): string {
	const names: { [character: string]: string } = { "\n": "\\n", "\r": "\\r", "\t": "\\t" };
	return String(value)
		.replace(UNPRINTABLE, character => names[character] ?? "\\u" + character.charCodeAt(0).toString(16).padStart(4, "0"))
		.replace(/ {8,}/g, spaces => `[${spaces.length} spaces]`).trim();
}

// a version or range has none of these; a URL, a git repository, a path, an alias or an archive, which npm reads as a file, does
const isForeign = (source: unknown) => typeof source !== "string" || /[:\/\\]|^\.|\.(tgz|tar\.gz|tar)$/i.test(source.trim());

/** The versions of an `overrides` tree that are not a version of the npm registry */
function foreignOverrides(overrides: unknown, name = "overrides"): { name: string, source: string }[] {
	if (overrides === undefined || overrides === null) {
		return [];
	}
	if (typeof overrides !== "object") {
		return isForeign(overrides) ? [{ name: shown(name, 100), source: shown(overrides) }] : [];
	}
	return Object.entries(overrides).flatMap(([key, value]) => foreignOverrides(value, key === "." ? name : key));
}

/** A lock file decides where each package is downloaded from, whatever the range in package.json says */
function readLockFile(plan: RegistryNewPlan, file: RegistryNewFile): void {
	let lock: { packages?: unknown, dependencies?: unknown };
	try {
		lock = parseRegistryJson(file.content.toString("utf8")) ?? {};
	} catch {
		plan.warnings.push(`${file.target} is not JSON, so where its packages come from could not be read.`);
		return;
	}
	const entries = (value: unknown) => Object.entries(value && typeof value === "object" ? value : {});
	const seen = new Set<string>();
	const note = (name: string, source: unknown) => {
		const item = { file: file.target, name: shown(name.replace(/^.*node_modules\//, ""), 100), source: shown(source) };
		if (!seen.has(item.name + "\n" + item.source)) {
			seen.add(item.name + "\n" + item.source);
			plan.foreignPackages.push(item);
		}
	};
	const check = (name: string, entry: unknown) => {
		const resolved = (entry as { resolved?: unknown } | null)?.resolved;
		if (resolved !== undefined && !(typeof resolved === "string" && resolved.startsWith(NPM_REGISTRY))) {
			note(name, resolved);
		}
	};
	entries(lock.packages).forEach(([name, entry]) => check(name, entry));
	// a lock file of version 1 is a tree, and names a package from git or a URL in "version"
	const walk = (tree: unknown, depth: number) => {
		for (const [name, entry] of depth > 50 ? [] : entries(tree)) {
			check(name, entry);
			const version = (entry as { version?: unknown } | null)?.version;
			if (typeof version === "string" && isForeign(version)) {
				note(name, version);
			}
			walk((entry as { dependencies?: unknown } | null)?.dependencies, depth + 1);
		}
	};
	walk(lock.dependencies, 0);
}

function readPackageFiles(plan: RegistryNewPlan): void {
	const named = (name: string) => plan.files.filter(x => ("/" + x.target.toLowerCase()).endsWith("/" + name));
	LOCK_FILES.flatMap(named).forEach(file => readLockFile(plan, file));
	for (const file of named(PACKAGE_FILE)) {
		let manifest: { [key: string]: unknown };
		try {
			manifest = parseRegistryJson(file.content.toString("utf8"));
			if (!manifest || typeof manifest !== "object") {
				throw new Error();
			}
		} catch {
			plan.warnings.push(`${file.target} is not JSON, so its scripts and packages could not be read.`);
			continue;
		}
		const scripts = manifest.scripts && typeof manifest.scripts === "object" ? manifest.scripts as { [name: string]: unknown } : {};
		for (const name of INSTALL_SCRIPTS.filter(x => scripts[x] !== undefined)) {
			plan.installScripts.push({ file: file.target, name, command: shownScript(scripts[name]) });
		}
		if (file.target.toLowerCase() === PACKAGE_FILE) {
			plan.startScript = ["dev", "start"].find(x => typeof scripts[x] === "string");
		}
		for (const field of DEPENDENCY_FIELDS) {
			const packages = manifest[field] && typeof manifest[field] === "object" ? manifest[field] as { [name: string]: unknown } : {};
			for (const [name, source] of Object.entries(packages)) {
				if (isForeign(source)) {
					plan.foreignPackages.push({ file: file.target, name: shown(name, 100), source: shown(source) });
				}
			}
		}
		plan.foreignPackages.push(...foreignOverrides(manifest.overrides).map(x => ({ file: file.target, ...x })));
	}
}

/**
 * Fetches and validates a project template and works out the files of the new project.
 * Nothing is written. The registry is read from the global configuration: there is no project yet.
 * @throws RegistryError
 */
export async function planRegistryNew(request: RegistryNewRequest): Promise<RegistryNewPlan> {
	const reference = parseRegistryId(request.template);
	if (!reference) {
		throw new RegistryError("invalid_id",
			`"${request.template}" is not a registry template. Use @namespace/template, e.g. @acme/starter.`);
	}
	const name = request.name.trim();
	if (!Util.isAlphanumericExt(name)) {
		throw new RegistryError("invalid_name", `Name '${name}' is not valid. `
			+ "Name should start with a letter and can also contain numbers, dashes and spaces.");
	}
	const configured = getConfiguredRegistries("global").find(x => x.namespace === reference.namespace);
	if (!configured) {
		throw new RegistryError("registry_not_configured", `No registry is configured for ${reference.namespace}. ` +
			`A project is created from a registry of the global configuration: ig registry add ${reference.namespace} <url> --global`);
	}
	const registry = resolveRegistry(reference.namespace, request.fetch, "global");
	const item: RegistryProjectItem = await registry.getProject(reference.id);

	const config = { name, "dash-name": Util.lowerDashed(name), "ClassName": Util.className(name), "cliVersion": Util.version() };
	const pathConfig = Util.applyDelimiters(config, { start: "__", end: "__" });
	const contentConfig = Util.applyDelimiters(config, { start: "$(", end: ")" });
	const files: RegistryNewFile[] = [];
	const seen = new Set<string>();
	for (const file of item.files) {
		const target = item.placeholders ? Util.applyConfigTransformation(file.path, pathConfig).replace(/\\/g, "/") : file.path;
		// checked again: the project name is part of the path by now
		if (!isProjectFilePath(target) || seen.has(target.toLowerCase())) {
			throw new RegistryError("invalid_payload", `${reference.namespace}/${reference.id} has a file path that is not allowed: ${shown(target)}`);
		}
		seen.add(target.toLowerCase());
		files.push({
			target,
			content: item.placeholders && isUtf8Text(file.data)
				? Buffer.from(Util.applyConfigTransformation(file.data.toString(), contentConfig))
				: file.data
		});
	}

	const { url, ref } = typeof configured.entry === "string" ? { url: configured.entry, ref: undefined } : configured.entry;
	const plan: RegistryNewPlan = {
		itemId: `${reference.namespace}/${reference.id}`,
		namespace: reference.namespace,
		name,
		templateName: item.name,
		description: item.description,
		version: item.version,
		location: registry.location,
		framework: item.framework,
		projectType: item.projectType,
		files,
		sensitive: [],
		installScripts: [],
		foreignPackages: [],
		warnings: [],
		hasPackageFile: files.some(x => x.target.toLowerCase() === PACKAGE_FILE),
		...(item.notes ? { notes: item.notes } : {})
	};
	// the project's config is committed with the project, and a query string is where a URL carries a key or a signature
	if (/[?#]/.test(url)) {
		plan.warnings.push(`The address of ${reference.namespace} has a query string, which can hold a credential, so it is not written ` +
			`to the project's ${ProjectConfig.configFile}. The registry of the global configuration is used.`);
	} else {
		plan.registry = ref ? { url, ref } : url;
	}
	for (const file of files) {
		const kind = SENSITIVE_FILES.find(([pattern]) => pattern.test(file.target));
		if (kind) {
			plan.sensitive.push({ path: file.target, kind: kind[1] });
		}
	}
	readPackageFiles(plan);
	return plan;
}

function section(title: string, lines: string[]): string[] {
	// all of them: a list cut short is a place to hide an entry
	return lines.length ? [title, ...lines.map(x => `  ${x}`)] : [];
}

/** What the user is shown before they confirm: the source, and everything in the tree that can act on its own */
export function describeRegistryNew(plan: RegistryNewPlan): string[] {
	const lines = [`${plan.templateName} (${plan.itemId}, version ${plan.version}) from ${plan.location}`];
	if (plan.description) {
		lines.push(plan.description);
	}
	lines.push(`CREATE ${plan.name}/ with ${plan.files.length} ${plan.files.length === 1 ? "file" : "files"}`);
	lines.push(...section("Files that run code or change what tools do:", plan.sensitive.map(x => `${x.path} (${x.kind})`)));
	lines.push(...section("Scripts that run when the packages are installed:",
		plan.installScripts.map(x => `${x.file} ${x.name}: ${x.command}`)));
	lines.push(...section("Packages that do not come from the npm registry:",
		plan.foreignPackages.map(x => `${x.name}: ${x.source} (${x.file})`)));
	lines.push(...plan.warnings.map(warning => `WARNING ${warning}`));
	return lines;
}

/**
 * Writes the project of a plan into a new folder, with the CLI's config for it.
 * @param parent the folder the project folder is created in
 * @returns the project folder
 */
export function writeRegistryProject(plan: RegistryNewPlan, parent: string): string {
	const root = path.join(parent, plan.name);
	// fails when the folder is there: nothing of an existing folder is ever written over
	fs.mkdirSync(root);
	try {
		for (const file of plan.files) {
			const target = path.join(root, file.target);
			fs.mkdirSync(path.dirname(target), { recursive: true });
			fs.writeFileSync(target, file.content, { flag: "wx" });
		}
		const config = {
			version: Util.version(),
			project: {
				framework: plan.framework,
				projectType: plan.projectType,
				registryProject: { id: plan.itemId, version: plan.version },
				components: [],
				isShowcase: false,
				version: ""
			},
			...(plan.registry ? { registries: { [plan.namespace]: plan.registry } } : {}),
			build: {}
		};
		fs.writeFileSync(path.join(root, ProjectConfig.configFile), JSON.stringify(config, null, 4) + "\n", { flag: "wx" });
	} catch (error) {
		// the folder is this run's own; left half written, it would be in the way of the next run
		fs.rmSync(root, { recursive: true, force: true });
		throw error;
	}
	return root;
}
