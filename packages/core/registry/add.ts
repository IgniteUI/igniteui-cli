import * as fs from "fs";
import * as path from "path";
import { BaseTemplateManager } from "../templates/BaseTemplateManager";
import { Config } from "../types/Config";
import { FS_TOKEN, IFileSystem } from "../types/FileSystem";
import { Template } from "../types/Template";
import { App } from "../util/App";
import { Util } from "../util/Util";
import { REGISTRY_TEMPLATE_FIELDS, REGISTRY_TEMPLATE_FILE, writeRegistryItemToCache } from "./cache";
import { resolveRegistry } from "./config";
import { checkRegistryRequires } from "./requires";
import { FetchLike, RegistryError } from "./types";
import {
	ANGULAR_COMPONENT_FILE, isHiddenPath, isRegistryFilePath, isSafeRelativePath, isUtf8Text, parseRegistryId
} from "./validate";

/** The framework of projects the CLI has no templates of its own for; the project type tells them apart */
export const REGISTRY_CUSTOM_FRAMEWORK = "custom";

/** Files of a project that registering a view, recording it and adding its packages rewrite */
const REWRITTEN_FILES = [
	"ignite-ui-cli.json", "package.json", "src/app/app.routes.ts", "src/app/app-routing-module.ts", "src/app/app-module.ts",
	"src/app/app-routes.tsx", "src/app/app-routing.ts"
];

/** The path, with its placeholders and without its extension, of the file a React or a Web Components route imports */
const ROUTED_COMPONENT_FILE = "src/app/__path__/__filePrefix__";

/** Frameworks a template from a registry can be added to */
export const REGISTRY_ADD_FRAMEWORKS = ["angular", "react", "webcomponents", REGISTRY_CUSTOM_FRAMEWORK];

export interface RegistryAddRequest {
	/** `@namespace/id` */
	template: string;
	/** Name for the new view, with an optional folder */
	name: string;
	framework: string;
	projectType: string;
	modulePath?: string;
	/** No route is written for the view */
	skipRoute?: boolean;
	templateManager: BaseTemplateManager;
	fetch?: FetchLike;
}

export interface RegistryAddFile {
	/** `/`-separated path in the project */
	target: string;
	content: Buffer;
	/** A dot file or a file of a dot folder */
	hidden?: boolean;
}

/** Everything adding a registry template will do, worked out before anything is written to the project */
export interface RegistryAddPlan {
	itemId: string;
	/** Name of the new view, without its folder */
	name: string;
	/** The folder given with the name, `/`-separated, when there is one */
	folder?: string;
	version: string;
	location: string;
	template: Template;
	files: RegistryAddFile[];
	/** Dot files of the item the project already has; they are left as they are */
	skipped: string[];
	/** Files of the project that adding the view rewrites: its routes, its module, the CLI's config and package.json */
	modifies?: string[];
	/** Text of the item for after the files are written */
	notes?: string;
	warnings: string[];
}

/**
 * Loads a template folder that `writeRegistryItemToCache` wrote. Its template.json is read as data, never
 * passed to `require()`, and only the known fields reach the template.
 */
export function loadRegistryTemplateFolder<T extends Template>(
	templateDir: string, create: (framework: string, projectType: string, rootPath: string) => T | null
): T | null {
	const settings = JSON.parse(fs.readFileSync(path.join(templateDir, REGISTRY_TEMPLATE_FILE), "utf8"));
	const template = create(settings.framework, settings.projectType, templateDir);
	if (template === null) {
		return null;
	}
	const target = template as unknown as { [key: string]: unknown };
	for (const field of REGISTRY_TEMPLATE_FIELDS) {
		if (settings[field] !== undefined) {
			target[field] = settings[field];
		}
	}
	return template;
}

/**
 * Fetches and validates a registry template and works out the files it adds to the project in the current
 * folder. Nothing is written to the project; the item goes to the cache folder only.
 * The file system of the `App` container is the project, so a schematic's tree works as well.
 * @throws RegistryError
 */
export async function planRegistryAdd(request: RegistryAddRequest): Promise<RegistryAddPlan> {
	const reference = parseRegistryId(request.template);
	if (!reference) {
		throw new RegistryError("invalid_id",
			`"${request.template}" is not a registry template. Use @namespace/template, e.g. @acme/orders-grid.`);
	}
	const { framework, projectType } = request;
	if (!REGISTRY_ADD_FRAMEWORKS.includes(framework)) {
		throw new RegistryError("framework_mismatch",
			"Templates from a registry can be added to Angular, React and Web Components projects, " +
			"and to projects of another framework that were created from a registry.");
	}
	const fileName = request.name.trim();
	// checked here: the template classes exit the process on a folder outside the project
	const namePath = fileName.replace(/\\/g, "/");
	const folderEnd = namePath.lastIndexOf("/");
	if (folderEnd !== -1 && !isSafeRelativePath(namePath.slice(0, folderEnd))) {
		throw new RegistryError("invalid_name",
			"The folder in the name is not valid. Use a folder inside the project, e.g. reports/orders.");
	}
	const name = Util.nameFromPath(fileName);
	if (!Util.isAlphanumericExt(name)) {
		throw new RegistryError("invalid_name", `Name '${name}' is not valid. `
			+ "Name should start with a letter and can also contain numbers, dashes and spaces.");
	}
	const project = App.container.get<IFileSystem>(FS_TOKEN);
	if (framework === "angular" && request.modulePath !== undefined
		&& (!isSafeRelativePath(request.modulePath) || !project.fileExists(`src/app/${request.modulePath}`))) {
		throw new RegistryError("invalid_name", "Wrong module path provided. No components were added!");
	}

	const itemId = `${reference.namespace}/${reference.id}`;
	const registry = resolveRegistry(reference.namespace, request.fetch);
	const item = await registry.getItem(reference.id);
	if (item.framework !== framework || item.projectType !== projectType) {
		throw new RegistryError("framework_mismatch",
			`${itemId} is a ${item.framework} (${item.projectType}) template; this is a ${framework} (${projectType}) project.`);
	}
	if (item.packages.length && !project.fileExists("package.json")) {
		throw new RegistryError("invalid_payload",
			`${itemId} adds packages, and this folder has no package.json to add them to. Nothing was written.`);
	}
	let cached: string;
	try {
		cached = writeRegistryItemToCache(reference.namespace, item);
	} catch (error) {
		// a RegistryError: its message, which has the template's name in a path, is printed and not sent to analytics
		throw new RegistryError("cache_failed", `${itemId} could not be kept in the cache folder: ${(error as Error).message}`);
	}
	const template = request.templateManager.loadRegistryTemplate(cached);
	if (!template) {
		throw new RegistryError("framework_mismatch", `${itemId} is for a framework this command can't add templates to.`);
	}

	// plain text replacement, the same `Util.processTemplates` does; template content is never evaluated
	const config = template.generateConfig(fileName, {});
	const pathConfig = Util.applyDelimiters(config, template.delimiters.path!);
	const contentConfig = Util.applyDelimiters(config, template.delimiters.content!);
	const files: RegistryAddFile[] = [];
	const skipped: string[] = [];
	const seen = new Set<string>();
	for (const file of item.files) {
		// checked again here: the name given on the command line is part of the path by now
		const target = replacePlaceholders(file.path, pathConfig).replace(/\\/g, "/");
		if (!isRegistryFilePath(target)) {
			throw new RegistryError("invalid_payload", `${itemId} would write outside the project or to a protected path: ${target}`);
		}
		if (seen.has(target.toLowerCase())) {
			throw new RegistryError("invalid_payload", `${itemId} would write ${target} more than once.`);
		}
		seen.add(target.toLowerCase());
		const hidden = isHiddenPath(target);
		// these belong to the project, not the view: a second template with the same one must still be addable
		if (hidden && project.fileExists(target)) {
			skipped.push(target);
			continue;
		}
		if (project.fileExists(target) || project.directoryExists(target)) {
			throw new RegistryError("invalid_payload", `${target} already exists!`);
		}
		files.push({
			target,
			...(hidden ? { hidden } : {}),
			content: Util.isImageFile(target) || !isUtf8Text(file.data)
				? file.data
				: Buffer.from(replacePlaceholders(file.data.toString(), contentConfig))
		});
	}

	// the route and the imports are written for this file; without it the project would be left half changed
	const componentFile = replacePlaceholders(ANGULAR_COMPONENT_FILE, pathConfig).replace(/\\/g, "/");
	if (framework === "angular" && !files.some(file => file.target === componentFile)) {
		throw new RegistryError("invalid_payload", `${itemId} has no component file (${ANGULAR_COMPONENT_FILE}), so it cannot be added.`);
	}
	// the route of a React or a Web Components view imports this file
	const routed = replacePlaceholders(ROUTED_COMPONENT_FILE, pathConfig).replace(/\\/g, "/");
	if ((framework === "react" || framework === "webcomponents") && !request.skipRoute
		&& !files.some(file => file.target.startsWith(`${routed}.`) && /^[cm]?[jt]sx?$/.test(file.target.slice(routed.length + 1)))) {
		throw new RegistryError("invalid_payload", `${itemId} has no component file (${ROUTED_COMPONENT_FILE}.tsx, .ts, .jsx or .js) ` +
			"for the route to import. Add it without a route: --skip-route");
	}

	const warnings = checkRegistryRequires(item.requires, item.packages.map(x => x.split(/@(?=[^\/]+$)/)[0]));
	if (files.some(file => file.target.startsWith(".github/")) && !project.fileExists(".git/HEAD") && !project.fileExists(".git")) {
		warnings.push("GitHub reads .github at the root of a repository only, and this folder is not one. Move the folder there.");
	}
	const modifies = [...REWRITTEN_FILES, ...(request.modulePath !== undefined ? [`src/app/${request.modulePath}`] : [])]
		.filter(file => project.fileExists(file));
	return {
		itemId, name, ...(folderEnd > 0 ? { folder: namePath.slice(0, folderEnd) } : {}), version: item.version, location: registry.location, template, files, skipped, modifies, warnings,
		...(item.notes ? { notes: item.notes } : {})
	};
}

// the values come from a registry: `$'` and the like in one must not be read as a replacement pattern
function replacePlaceholders(data: string, configuration: { [key: string]: string }): string {
	for (const key of Object.keys(configuration)) {
		data = data.split(key).join(configuration[key]);
	}
	return data;
}

/** What the user is shown before they confirm */
/** @param installs whether the packages are installed by the command, or only added to package.json */
export function describeRegistryAdd(plan: RegistryAddPlan, skipRoute = false, installs = true): string[] {
	const lines = [`${plan.template.name} (${plan.itemId}, version ${plan.version}) from ${plan.location}`];
	if (plan.template.description) {
		lines.push(plan.template.description);
	}
	lines.push(...plan.files.map(file => `CREATE ${file.target}${file.hidden ? " (hidden)" : ""}`));
	lines.push(...plan.skipped.map(target => `SKIP ${target} (already exists)`));
	lines.push(...plan.template.packages.map(packageName => installs ? `INSTALL ${packageName}` : `ADD ${packageName} to package.json`));
	if (!installs && plan.template.packages.length) {
		lines.push("The packages of this project are not installed yet, so these are not either: run npm install afterwards.");
	}
	if (!skipRoute && plan.template.framework !== REGISTRY_CUSTOM_FRAMEWORK) {
		lines.push("A route to the new view is added to the app.");
	}
	lines.push(...plan.warnings.map(warning => `WARNING ${warning}`));
	return lines;
}

/**
 * Writes the files of a plan, the ones the user was shown, into the project.
 * @param root the project folder
 */
export function writeRegistryFiles(plan: RegistryAddPlan, root: string): void {
	checkRegistryTargets(plan, root);
	const created: string[] = [];
	try {
		for (const file of plan.files) {
			const target = path.join(root, file.target);
			// the first folder that was not there, if any
			const folder = fs.mkdirSync(path.dirname(target), { recursive: true });
			if (folder) {
				created.push(folder);
			}
			// never over a file that appeared since the plan was made
			const descriptor = fs.openSync(target, "wx");
			created.push(target);
			try {
				fs.writeFileSync(descriptor, file.content);
			} finally {
				fs.closeSync(descriptor);
			}
		}
	} catch (error) {
		// all or nothing: only what this run created is removed
		for (const entry of created.reverse()) {
			fs.rmSync(entry, { recursive: true, force: true });
		}
		throw error;
	}
}

/** Refuses a plan with a file that a link or junction in the project would take out of it or to a protected path */
export function checkRegistryTargets(plan: RegistryAddPlan, root: string): void {
	const base = fs.realpathSync(root);
	for (const file of plan.modifies ?? []) {
		const target = path.join(root, file);
		if (fs.existsSync(target)) {
			const real = fs.realpathSync(target);
			if (real !== base && !real.startsWith(base + path.sep)) {
				throw new RegistryError("invalid_payload",
					`${file} is a link to a file outside the project, and adding the view would change that file. Nothing was written.`);
			}
		}
	}
	for (const file of plan.files) {
		const target = path.join(root, file.target);
		// a link in the place of the file, also one that leads nowhere, which a check that it exists does not see
		if (fs.lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) {
			throw new RegistryError("invalid_payload", `${file.target} is a link in the project. Nothing was written.`);
		}
		let folder = path.dirname(target);
		while (!fs.existsSync(folder)) {
			folder = path.dirname(folder);
		}
		const real = fs.realpathSync(folder);
		if (real !== base && !real.startsWith(base + path.sep)) {
			throw new RegistryError("invalid_payload", `${file.target} would be written outside the project, through a link. Nothing was written.`);
		}
		// where the file ends up: a link to .github/workflows or node_modules is no way around the path rules
		const resolved = path.relative(base, path.join(real, path.relative(folder, target))).replace(/\\/g, "/");
		if (!isRegistryFilePath(resolved)) {
			throw new RegistryError("invalid_payload",
				`${file.target} would be written to a protected path (${resolved}), through a link. Nothing was written.`);
		}
	}
}

/** Notes the added item in a local config, replacing an earlier record of the same view */
export function recordRegistryItem(config: Config, plan: RegistryAddPlan): void {
	// the same view in another folder is another view
	const earlier = (config.project.registryItems ?? [])
		.filter(x => !(x.id === plan.itemId && x.name === plan.name && (x.folder ?? "") === (plan.folder ?? "")));
	config.project.registryItems = [...earlier,
		{ id: plan.itemId, version: plan.version, name: plan.name, ...(plan.folder ? { folder: plan.folder } : {}) }];
}
