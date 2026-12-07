import { RegistryError, RegistryIndex, RegistryIndexItem, RegistryItem, RegistryItemFile } from "./types";

export const REGISTRY_LIMITS = {
	files: 200,
	fileBytes: 1024 * 1024,
	itemBytes: 5 * 1024 * 1024,
	/** Largest response read from a registry, an item JSON with base64 content included */
	responseBytes: 8 * 1024 * 1024,
	indexItems: 1000,
	text: 500
};

const NAMESPACE_PATTERN = /^@[a-z0-9][a-z0-9-]{0,63}$/;
const ITEM_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,99}$/;
const VERSION_PATTERN = /^[A-Za-z0-9][\w.+-]{0,63}$/;
const TOKEN_PATTERN = /^[\w.@\/ -]{1,100}$/;
// a name with an optional version or range of the characters `Util.sanitizeShellArg` keeps
const PACKAGE_PATTERN = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(@[\w.^~-]+)?$/;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

export function isRegistryNamespace(value: unknown): value is string {
	return typeof value === "string" && NAMESPACE_PATTERN.test(value);
}

/** Splits `@namespace/item`; null for anything else */
export function parseRegistryId(value: string): { namespace: string, id: string } | null {
	const [namespace, id, ...rest] = value.split("/");
	if (rest.length || !isRegistryNamespace(namespace) || !ITEM_ID_PATTERN.test(id ?? "")) {
		return null;
	}
	return { namespace, id };
}

/**
 * Whether a `/`-separated path stays where it is put: relative, without `.` or `..` segments.
 * Dot folders and files, `node_modules` and names Windows reserves are refused as well, so an item
 * cannot add e.g. `.npmrc` or a CI workflow.
 */
export function isSafeRelativePath(filePath: unknown): filePath is string {
	if (typeof filePath !== "string" || !filePath || filePath.length > 260 || /[\x00-\x1f\x7f\\:*?"<>|]/.test(filePath)) {
		return false;
	}
	return filePath.split("/").every(segment =>
		segment !== "" && !segment.startsWith(".") && !/[ .]$/.test(segment)
		&& segment.toLowerCase() !== "node_modules" && !WINDOWS_RESERVED.test(segment));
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
	return value.replace(/[\x00-\x1f\x7f-\x9f]/g, " ").trim().slice(0, REGISTRY_LIMITS.text);
}

function token(value: unknown, field: string): string {
	if (typeof value !== "string" || !TOKEN_PATTERN.test(value)) {
		invalid(`"${field}" has a value that is not allowed.`);
	}
	return value;
}

function list(value: unknown, field: string, check: (entry: unknown) => string): string[] {
	if (value === undefined || value === null) {
		return [];
	}
	if (!Array.isArray(value) || value.length > 50) {
		invalid(`"${field}" must be a list of up to 50 entries.`);
	}
	return value.map(check);
}

function packageSpec(value: unknown): string {
	if (typeof value !== "string" || value.length > 214 || !PACKAGE_PATTERN.test(value)) {
		invalid(`"packages" has an entry that is not an npm package name with an optional version: ${text(String(value), "packages")}`);
	}
	return value;
}

/** Items without a `type` are templates; other kinds are for a newer CLI */
function isTemplateType(value: unknown): boolean {
	return value === undefined || value === "template";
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
		items: items.map(entry => record(entry, "An entry of the registry index")).filter(item => isTemplateType(item.type))
		.map((item): RegistryIndexItem => {
			if (typeof item.id !== "string" || !ITEM_ID_PATTERN.test(item.id)) {
				invalid(`The registry index has an entry with an id that is not allowed.`);
			}
			if (item.path !== undefined && !isSafeRelativePath(item.path)) {
				invalid(`The registry index entry "${item.id}" has a path that is not allowed.`);
			}
			if (item.version !== undefined && (typeof item.version !== "string" || !VERSION_PATTERN.test(item.version))) {
				invalid(`The registry index entry "${item.id}" has a version that is not allowed.`);
			}
			const requires: { [packageName: string]: string } = {};
			if (item.requires !== undefined) {
				for (const [name, range] of Object.entries(record(item.requires, `"requires" of "${item.id}"`))) {
					requires[text(name, "requires")] = text(range, "requires");
				}
			}
			return {
				id: item.id,
				name: text(item.name, "name") || item.id,
				description: text(item.description, "description"),
				framework: token(item.framework, "framework"),
				projectType: token(item.projectType, "projectType"),
				version: item.version as string | undefined,
				requires,
				path: item.path as string | undefined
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
	if (!isTemplateType(meta.type)) {
		throw new RegistryError("unsupported_item",
			`"${expectedId}" is not a template (${text(String(meta.type), "type")}). This version of the CLI can't add it; try a newer one.`);
	}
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

	if (!files.length) {
		invalid("The item has no files.");
	}
	if (files.length > REGISTRY_LIMITS.files) {
		throw new RegistryError("too_large", `The item has ${files.length} files; the limit is ${REGISTRY_LIMITS.files}.`);
	}
	let total = 0;
	const seen = new Set<string>();
	for (const file of files) {
		if (!isSafeRelativePath(file.path)) {
			invalid(`The item has a file path that is not allowed: ${text(String(file.path), "path")}`);
		}
		// file systems that ignore case would write both to one file
		const key = file.path.toLowerCase();
		if (seen.has(key)) {
			invalid(`The item lists ${file.path} more than once.`);
		}
		seen.add(key);
		if (file.data.length > REGISTRY_LIMITS.fileBytes) {
			throw new RegistryError("too_large", `${file.path} is larger than ${REGISTRY_LIMITS.fileBytes} bytes.`);
		}
		total += file.data.length;
	}
	if (total > REGISTRY_LIMITS.itemBytes) {
		throw new RegistryError("too_large", `The item's files are larger than ${REGISTRY_LIMITS.itemBytes} bytes in total.`);
	}

	return {
		id: expectedId,
		name: text(meta.name, "name") || expectedId,
		description: text(meta.description, "description"),
		framework: token(meta.framework, "framework"),
		projectType: token(meta.projectType, "projectType"),
		version,
		components: list(meta.components, "components", entry => token(entry, "components")),
		controlGroup: text(meta.controlGroup, "controlGroup"),
		listInComponentTemplates: flag(meta.listInComponentTemplates, "listInComponentTemplates", false),
		listInCustomTemplates: flag(meta.listInCustomTemplates, "listInCustomTemplates", true),
		dependencies: list(meta.dependencies, "dependencies", entry => token(entry, "dependencies")),
		packages: list(meta.packages, "packages", packageSpec),
		files
	};
}

/** Decodes the `files` list of an item served as one JSON document */
export function decodeItemFiles(raw: unknown): RegistryItemFile[] {
	const files = record(raw, "The registry item").files;
	if (!Array.isArray(files)) {
		invalid(`The item has no "files" list.`);
	}
	if (files.length > REGISTRY_LIMITS.files) {
		throw new RegistryError("too_large", `The item has ${files.length} files; the limit is ${REGISTRY_LIMITS.files}.`);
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
