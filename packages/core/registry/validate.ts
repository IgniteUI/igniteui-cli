import { TemplateDependency } from "../types/TemplateDependency";
import {
	RegistryError, RegistryIndex, RegistryIndexItem, RegistryItem, RegistryItemFile, RegistryProjectItem, UNPRINTABLE
} from "./types";

export const REGISTRY_LIMITS = {
	files: 200,
	fileBytes: 1024 * 1024,
	itemBytes: 5 * 1024 * 1024,
	/** Largest response read from a registry, an item JSON with base64 content included */
	responseBytes: 8 * 1024 * 1024,
	indexItems: 1000,
	text: 500,
	/** A project template is a whole project, lockfile included */
	project: {
		files: 1000,
		fileBytes: 4 * 1024 * 1024,
		itemBytes: 20 * 1024 * 1024,
		responseBytes: 32 * 1024 * 1024
	}
};

export type RegistryFileLimits = Pick<typeof REGISTRY_LIMITS, "files" | "fileBytes" | "itemBytes">;

const NAMESPACE_PATTERN = /^@[a-z0-9][a-z0-9-]{0,63}$/;
const ITEM_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,99}$/;
const VERSION_PATTERN = /^[A-Za-z0-9][\w.+-]{0,63}$/;
export const REGISTRY_TOKEN_PATTERN = /^[\w.@\/ -]{1,100}$/;
// npm reads a name or a version that ends like an archive as a file of the project, not as a package of its registry
const PACKAGE_ARCHIVE_PATTERN = /\.(tgz|tar\.gz|tar)$/i;
// a name with an optional version or range of the characters `Util.sanitizeShellArg` keeps; a version does not
// start with a dot, which npm reads as a folder
const PACKAGE_PATTERN = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(@[\w^~][\w.^~-]*)?$/;
const PACKAGE_NAME_PATTERN = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const RANGE_PATTERN = /^[\w.^~<>=|*+ -]{1,100}$/;
const IDENTIFIER_PATTERN = /^[A-Za-z_$][\w$]{0,99}$/;
// a package with an optional subpath; the placeholders are the ones the Angular templates resolve to a package name
const IMPORT_SOURCE_PATTERN =
	/^(<%=igxPackage%>|<%=dockManagerPackage%>|(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*)(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

/** `registry` is the name of the index, in the address of an HTTPS registry and in the folder `ig registry build` writes */
export const REGISTRY_INDEX_NAME = "registry";

export function isRegistryItemId(value: unknown): value is string {
	return typeof value === "string" && ITEM_ID_PATTERN.test(value) && value !== REGISTRY_INDEX_NAME;
}

export function isRegistryNamespace(value: unknown): value is string {
	return typeof value === "string" && NAMESPACE_PATTERN.test(value);
}

/** Splits `@namespace/item`; null for anything else */
export function parseRegistryId(value: string): { namespace: string, id: string } | null {
	const [namespace, id, ...rest] = value.split("/");
	if (rest.length || !isRegistryNamespace(namespace) || !isRegistryItemId(id)) {
		return null;
	}
	return { namespace, id };
}

/**
 * Whether a `/`-separated path stays where it is put: relative, without `.` or `..` segments.
 * Dot folders and files, `node_modules` and names Windows reserves are refused as well.
 */
export function isSafeRelativePath(filePath: unknown): filePath is string {
	return isContainedPath(filePath) && !isHiddenPath(filePath);
}

function isContainedPath(filePath: unknown): filePath is string {
	if (typeof filePath !== "string" || !filePath || filePath.length > 260
		|| /[\\:*?"<>|]/.test(filePath) || filePath.replace(UNPRINTABLE, "") !== filePath) {
		return false;
	}
	// `~1`: a short name of Windows, which opens another folder (GIT~1 is .git)
	return filePath.split("/").every(segment =>
		segment !== "" && segment !== "." && segment !== ".." && !/[ .]$/.test(segment) && !/~\d/.test(segment)
		&& segment.toLowerCase() !== "node_modules" && !WINDOWS_RESERVED.test(segment));
}

/** Whether a path has a dot file or a dot folder in it */
export function isHiddenPath(filePath: string): boolean {
	return filePath.split("/").some(segment => segment.startsWith("."));
}

/**
 * The only dot files an item can add, in any folder. No tool reads them on its own.
 * The list is fixed here: a registry, an item or a configuration file cannot add to it.
 */
export const REGISTRY_DOT_FILES: readonly string[] = [".env.example", ".env.sample", ".env.template", ".gitkeep"];

// issue and pull request templates, which GitHub only shows to a person; never workflows or other files of .github
const GITHUB_TEMPLATE_PATTERNS = [
	/^\.github\/(PULL_REQUEST_TEMPLATE|pull_request_template)\.md$/,
	/^\.github\/PULL_REQUEST_TEMPLATE\/[A-Za-z0-9][\w-]*\.md$/,
	/^\.github\/ISSUE_TEMPLATE\/[A-Za-z0-9][\w-]*\.(md|yml|yaml)$/
];
// links to other sites in the issue chooser
const GITHUB_CHOOSER_CONFIG = /\/config\.[^/]+$/i;

// read in any folder: by a package manager, a native build, an AI agent or this CLI, or by a formatter or a linter,
// which look for their configuration from the file they are run on
const TOOL_FILES = /(^|\/)(package\.json|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|ignite-ui-cli\.json|binding\.gyp|bunfig\.toml|pnpm-workspace\.yaml|nodemon\.json|(AGENTS|CLAUDE|GEMINI)(\.[\w-]+)?\.md|(prettier|stylelint|eslint|postcss|lint-staged)\.config\.[cm]?[jt]s|[jt]sconfig(\.[\w-]+)*\.json|lefthook(-local)?\.(ya?ml|json|toml))$/i;
// looked up from the folder a tool runs in: the configuration of a bundler, a test runner or a linter, and CI pipelines.
// JSON too: such a file names the code to run (a Babel plugin, a Jest setup file)
const TOOL_FILES_OUTSIDE_SOURCES = new RegExp("(^|/)(" + [
	"[^/]+\\.(config|conf|workspace)(\\.[\\w-]+)?\\.([cm]?[jt]s|json)",
	"(gulpfile|gruntfile)(\\.[\\w-]+)?\\.[cm]?[jt]s",
	"Jenkinsfile", "azure-pipelines\\.ya?ml", "bitbucket-pipelines\\.yml", "buildspec\\.ya?ml", "cloudbuild\\.ya?ml", "appveyor\\.ya?ml"
].join("|") + ")$", "i");

/**
 * Whether a file with an ordinary name is one a tool reads on its own, as code that runs in Node on the
 * developer's machine or as instructions of an AI agent. A view template cannot add these, by the rule of
 * the dot files. The lists are fixed here, and a change of them is a security decision.
 */
export function isRegistryToolFile(filePath: string): boolean {
	return TOOL_FILES.test(filePath) || (!/^src\//i.test(filePath) && TOOL_FILES_OUTSIDE_SOURCES.test(filePath));
}

/** Whether an item can add a file at this path: a safe path, one of the allowed dot files or a GitHub template */
export function isRegistryFilePath(filePath: unknown): filePath is string {
	if (!isContainedPath(filePath) || isRegistryToolFile(filePath)) {
		return false;
	}
	if (!isHiddenPath(filePath)) {
		return true;
	}
	const segments = filePath.split("/");
	const name = segments.pop() as string;
	return (GITHUB_TEMPLATE_PATTERNS.some(pattern => pattern.test(filePath)) && !GITHUB_CHOOSER_CONFIG.test(filePath))
		|| (REGISTRY_DOT_FILES.includes(name) && !isHiddenPath(segments.join("/")));
}

/**
 * Whether a project template can hold a file at this path. A project is a whole tree, so dot files and
 * dot folders are part of it. The repository data and the CLI's own config are not.
 */
export function isProjectFilePath(filePath: unknown): filePath is string {
	return isContainedPath(filePath)
		&& !filePath.split("/").some(segment => segment.toLowerCase() === ".git")
		&& filePath.toLowerCase() !== "ignite-ui-cli.json";
}

const BUILT_IN_PROJECT_TYPES: { [framework: string]: string } = { angular: "igx-ts", react: "igr-ts", webcomponents: "igc-ts" };

/** The path, with its placeholders, of the file an Angular item's route and imports are written for */
export const ANGULAR_COMPONENT_FILE = "src/app/__path__/__filePrefix__.ts";

/** What `ig add` could not do with an item that is valid as data; undefined when there is nothing */
export function registryItemProblem(item: { framework: string, type?: string, files: RegistryItemFile[] }): string | undefined {
	return item.framework === "angular" && item.type !== PROJECT_TYPE && !item.files.some(file => file.path === ANGULAR_COMPONENT_FILE)
		? `An Angular template needs the component file ${ANGULAR_COMPONENT_FILE}; the route and the imports are written for it.`
		: undefined;
}

export const REGISTRY_PROJECT_FRAMEWORKS: readonly string[] = ["angular", "react", "webcomponents", "custom"];

export const REGISTRY_FILE_PATH_HINT = "Dot files and folders are refused, except " +
	`${REGISTRY_DOT_FILES.join(", ")} and the issue and pull request templates of .github. So are files a tool reads on its own: ` +
	"package.json, tsconfig.json, binding.gyp, AGENTS.md, prettier.config.js and the like in any folder, and other *.config.js, .ts or .json files " +
	"and CI pipelines outside src.";

/** Whether a file is text that placeholders can be replaced in; anything else is copied as it is */
export function isUtf8Text(data: Buffer): boolean {
	try {
		new TextDecoder("utf-8", { fatal: true }).decode(data);
		return !data.includes(0);
	} catch {
		return false;
	}
}

function invalid(message: string): never {
	throw new RegistryError("invalid_payload", message);
}

/** Text shown in the terminal: a string without control characters, cut to a sane length */
function text(value: unknown, field: string, required = false): string {
	if (value === undefined || value === null) {
		if (required) {
			invalid(`"${field}" is missing.`);
		}
		return "";
	}
	if (typeof value !== "string") {
		invalid(`"${field}" must be a string.`);
	}
	return value.replace(UNPRINTABLE, " ").trim().slice(0, REGISTRY_LIMITS.text);
}

function token(value: unknown, field: string): string {
	if (typeof value !== "string" || !REGISTRY_TOKEN_PATTERN.test(value)) {
		invalid(`"${field}" has a value that is not allowed.`);
	}
	return value;
}

function list<T = string>(value: unknown, field: string, check: (entry: unknown) => T): T[] {
	if (value === undefined || value === null) {
		return [];
	}
	if (!Array.isArray(value) || value.length > 50) {
		invalid(`"${field}" must be a list of up to 50 entries.`);
	}
	return value.map(check);
}

function packageSpec(value: unknown): string {
	if (typeof value !== "string" || value.length > 214 || !PACKAGE_PATTERN.test(value) || PACKAGE_ARCHIVE_PATTERN.test(value)) {
		invalid(`"packages" has an entry that is not an npm package name with an optional version: ${text(String(value), "packages")}`);
	}
	return value;
}

/** Items without a `type` are templates; kinds other than these two are for a newer CLI */
function isTemplateType(value: unknown): boolean {
	return value === undefined || value === "template";
}

const PROJECT_TYPE = "project";

/**
 * Stops when an item is of another type than the one asked for. Called before the files of the item
 * are looked at: the two types have different limits and path rules.
 */
export function checkItemType(raw: unknown, expected: "template" | "project", id: string): void {
	const type = record(raw, "The registry item").type;
	if (expected === "template" ? isTemplateType(type) : type === PROJECT_TYPE) {
		return;
	}
	if (type === PROJECT_TYPE) {
		throw new RegistryError("unsupported_item",
			`"${id}" is a project template. Create a project from it with: ig new <name> --template <namespace>/${id}`);
	}
	if (isTemplateType(type)) {
		throw new RegistryError("unsupported_item", `"${id}" is a view template, not a project template. Add it to a project with ig add.`);
	}
	throw new RegistryError("unsupported_item",
		`"${id}" is not a template (${text(String(type), "type")}). This version of the CLI can't use it; try a newer one.`);
}

/** The checks every file list gets, with the limits and the path rule of the item's type */
function checkFiles(files: RegistryItemFile[], limits: RegistryFileLimits, isAllowed: (filePath: unknown) => boolean, hint: string): void {
	if (!files.length) {
		invalid("The item has no files.");
	}
	if (files.length > limits.files) {
		throw new RegistryError("too_large", `The item has ${files.length} files; the limit is ${limits.files}.`);
	}
	let total = 0;
	const seen = new Set<string>();
	for (const file of files) {
		if (!isAllowed(file.path)) {
			invalid(`The item has a file path that is not allowed: ${text(String(file.path), "path")}. ${hint}`);
		}
		// file systems that ignore case would write both to one file
		const key = file.path.toLowerCase();
		if (seen.has(key)) {
			invalid(`The item lists ${file.path} more than once.`);
		}
		seen.add(key);
		if (file.data.length > limits.fileBytes) {
			throw new RegistryError("too_large", `${file.path} is larger than ${limits.fileBytes} bytes.`);
		}
		total += file.data.length;
	}
	if (total > limits.itemBytes) {
		throw new RegistryError("too_large", `The item's files are larger than ${limits.itemBytes} bytes in total.`);
	}
}

export const PROJECT_FILE_PATH_HINT = "A project template cannot hold .git, node_modules or ignite-ui-cli.json.";

function requirements(value: unknown): { [packageName: string]: string } {
	const result: { [packageName: string]: string } = {};
	if (value === undefined || value === null) {
		return result;
	}
	const entries = Object.entries(record(value, `"requires"`));
	if (entries.length > 50) {
		invalid(`"requires" must have up to 50 entries.`);
	}
	for (const [name, range] of entries) {
		if (name.length > 214 || !PACKAGE_NAME_PATTERN.test(name) || typeof range !== "string" || !RANGE_PATTERN.test(range)) {
			invalid(`"requires" has an entry that is not a package name with a version range: ${text(name, "requires")}`);
		}
		result[name] = range;
	}
	return result;
}

/**
 * An Angular dependency: every value is written into the user's TypeScript as an import,
 * so names are identifiers and the source is a package, never a path.
 */
function templateDependency(value: unknown): TemplateDependency {
	const entry = record(value, `An entry of "dependencies"`);
	const result: TemplateDependency = {};
	for (const field of ["import", "declare", "provide", "schema", "export"] as const) {
		const names = entry[field];
		if (names === undefined) {
			continue;
		}
		const all = Array.isArray(names) ? names : [names];
		if (all.length > 50 || !all.every(name => typeof name === "string" && IDENTIFIER_PATTERN.test(name))) {
			invalid(`"dependencies" has a "${field}" that is not a class or function name.`);
		}
		result[field] = names as string | string[];
	}
	if (entry.from !== undefined) {
		if (typeof entry.from !== "string" || entry.from.length > 214 || !IMPORT_SOURCE_PATTERN.test(entry.from)) {
			invalid(`"dependencies" has a "from" that is not a package: ${text(String(entry.from), "from")}`);
		}
		result.from = entry.from;
	}
	for (const field of ["root", "standalone"] as const) {
		if (entry[field] !== undefined) {
			if (typeof entry[field] !== "boolean") {
				invalid(`"${field}" of a dependency must be true or false.`);
			}
			result[field] = entry[field] as boolean;
		}
	}
	return result;
}

function record(raw: unknown, what: string): { [key: string]: unknown } {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		invalid(`${what} is not a JSON object.`);
	}
	return raw as { [key: string]: unknown };
}

export function validateIndex(raw: unknown): RegistryIndex {
	const items = record(raw, "The registry index").items;
	if (!Array.isArray(items) || items.length > REGISTRY_LIMITS.indexItems) {
		invalid(`The registry index must have an "items" list of up to ${REGISTRY_LIMITS.indexItems} entries.`);
	}
	return {
		items: items.map(entry => record(entry, "An entry of the registry index"))
		.filter(item => isTemplateType(item.type) || item.type === PROJECT_TYPE)
		.map((item): RegistryIndexItem => {
			if (!isRegistryItemId(item.id)) {
				invalid(`The registry index has an entry with an id that is not allowed.`);
			}
			if (item.path !== undefined && !isSafeRelativePath(item.path)) {
				invalid(`The registry index entry "${item.id}" has a path that is not allowed.`);
			}
			if (item.version !== undefined && (typeof item.version !== "string" || !VERSION_PATTERN.test(item.version))) {
				invalid(`The registry index entry "${item.id}" has a version that is not allowed.`);
			}
			return {
				id: item.id,
				name: text(item.name, "name") || item.id,
				description: text(item.description, "description"),
				framework: token(item.framework, "framework"),
				projectType: token(item.projectType, "projectType"),
				version: item.version as string | undefined,
				requires: requirements(item.requires),
				path: item.path as string | undefined,
				...(item.type === PROJECT_TYPE ? { type: PROJECT_TYPE } : {})
			};
		})
	};
}

/**
 * Builds an item from untrusted data. Only the fields of `RegistryItem` are read, each with its own check;
 * anything else in `raw` is dropped.
 * @param expectedId the id the item was asked for by
 * @param fallbackVersion used when the item names no version, e.g. a commit of a GitHub registry
 */
export function validateItem(raw: unknown, files: RegistryItemFile[], expectedId: string, fallbackVersion?: string): RegistryItem {
	const meta = record(raw, "The registry item");
	if (meta.id !== expectedId) {
		invalid(`The registry answered with a different item than "${expectedId}".`);
	}
	checkItemType(meta, "template", expectedId);
	const version = meta.version ?? fallbackVersion;
	if (typeof version !== "string" || !VERSION_PATTERN.test(version)) {
		invalid(`"version" is missing or has a value that is not allowed.`);
	}
	const flag = (value: unknown, field: string, byDefault: boolean) => {
		if (value !== undefined && typeof value !== "boolean") {
			invalid(`"${field}" must be true or false.`);
		}
		return value === undefined ? byDefault : value as boolean;
	};

	checkFiles(files, REGISTRY_LIMITS, isRegistryFilePath, REGISTRY_FILE_PATH_HINT);
	if (files.every(file => isHiddenPath(file.path))) {
		invalid("The item has no files other than dot files.");
	}

	const framework = token(meta.framework, "framework");
	const optionalFlag = (field: string) => meta[field] === undefined ? undefined : flag(meta[field], field, false);
	const item: RegistryItem = {
		id: expectedId,
		name: text(meta.name, "name") || expectedId,
		description: text(meta.description, "description"),
		framework,
		projectType: token(meta.projectType, "projectType"),
		version,
		components: list(meta.components, "components", entry => token(entry, "components")),
		controlGroup: text(meta.controlGroup, "controlGroup"),
		listInComponentTemplates: flag(meta.listInComponentTemplates, "listInComponentTemplates", false),
		listInCustomTemplates: flag(meta.listInCustomTemplates, "listInCustomTemplates", true),
		dependencies: list<string | TemplateDependency>(meta.dependencies, "dependencies", entry =>
			typeof entry === "string" || framework !== "angular" ? token(entry, "dependencies") : templateDependency(entry)),
		packages: list(meta.packages, "packages", packageSpec),
		requires: requirements(meta.requires),
		files
	};
	const notes = text(meta.notes, "notes");
	if (notes) {
		item.notes = notes;
	}
	for (const field of ["addAsNgModuleDeclaration", "addAsNgModuleImport"] as const) {
		const value = optionalFlag(field);
		if (value !== undefined) {
			item[field] = value;
		}
	}
	return item;
}

/**
 * Builds a project template from untrusted data. Only the fields of `RegistryProjectItem` are read.
 * @param expectedId the id the item was asked for by
 * @param fallbackVersion used when the item names no version, e.g. a commit of a GitHub registry
 */
export function validateProject(raw: unknown, files: RegistryItemFile[], expectedId: string, fallbackVersion?: string): RegistryProjectItem {
	const meta = record(raw, "The registry item");
	if (meta.id !== expectedId) {
		invalid(`The registry answered with a different item than "${expectedId}".`);
	}
	checkItemType(meta, PROJECT_TYPE, expectedId);
	const version = meta.version ?? fallbackVersion;
	if (typeof version !== "string" || !VERSION_PATTERN.test(version)) {
		invalid(`"version" is missing or has a value that is not allowed.`);
	}
	if (meta.placeholders !== undefined && typeof meta.placeholders !== "boolean") {
		invalid(`"placeholders" must be true or false.`);
	}
	checkFiles(files, REGISTRY_LIMITS.project, isProjectFilePath, PROJECT_FILE_PATH_HINT);
	// not jquery: `ig start` loads a file of such a project into the CLI
	if (!REGISTRY_PROJECT_FRAMEWORKS.includes(meta.framework as string)) {
		invalid(`A project template is for one of ${REGISTRY_PROJECT_FRAMEWORKS.join(", ")}.`);
	}
	// the built-in commands look the project type up in the framework's own list
	const builtInType = BUILT_IN_PROJECT_TYPES[meta.framework as string];
	if (builtInType && meta.projectType !== builtInType) {
		invalid(`A project template for ${meta.framework} has the projectType "${builtInType}".`);
	}

	const item: RegistryProjectItem = {
		type: PROJECT_TYPE,
		id: expectedId,
		name: text(meta.name, "name") || expectedId,
		description: text(meta.description, "description"),
		framework: token(meta.framework, "framework"),
		projectType: token(meta.projectType, "projectType"),
		version,
		requires: requirements(meta.requires),
		placeholders: meta.placeholders !== false,
		files
	};
	const notes = text(meta.notes, "notes");
	if (notes) {
		item.notes = notes;
	}
	return item;
}

/** Decodes the `files` list of an item served as one JSON document */
export function decodeItemFiles(raw: unknown, limit = REGISTRY_LIMITS.files): RegistryItemFile[] {
	const files = record(raw, "The registry item").files;
	if (!Array.isArray(files)) {
		invalid(`The item has no "files" list.`);
	}
	if (files.length > limit) {
		throw new RegistryError("too_large", `The item has ${files.length} files; the limit is ${limit}.`);
	}
	return files.map(entry => {
		const file = record(entry, "An entry of the item's files");
		if (typeof file.path !== "string" || typeof file.content !== "string") {
			invalid(`Every file of the item needs a "path" and a "content" string.`);
		}
		if (file.encoding !== undefined && file.encoding !== "utf8" && file.encoding !== "base64") {
			invalid(`${text(file.path, "path")} has an encoding other than utf8 or base64.`);
		}
		return { path: file.path, data: Buffer.from(file.content, file.encoding === "base64" ? "base64" : "utf8") };
	});
}
