import * as fs from "fs";
import * as path from "path";
import { Util } from "../util/Util";
import { REGISTRY_ADD_FRAMEWORKS } from "./add";
import { REGISTRY_TEMPLATE_FIELDS, REGISTRY_TEMPLATE_FILE } from "./cache";
import { parseRegistryJson, RegistryError, RegistryIndexItem, RegistryItem, RegistryItemFile, RegistryProjectItem, RegistrySource } from "./types";
import {
	isProjectFilePath, isRegistryFilePath, isRegistryItemId, isSafeRelativePath, isUtf8Text, parseRegistryId, PROJECT_FILE_PATH_HINT,
	REGISTRY_FILE_PATH_HINT, REGISTRY_INDEX_NAME, REGISTRY_LIMITS, registryItemProblem, validateItem, validateProject
} from "./validate";

const FILES_FOLDER = "files";
const INDEX_FILE = "registry.json";
const SEARCH_DEPTH = 3;

export interface RegistryProblem {
	/** Template folder or item id the problem is in; empty for the registry as a whole */
	item: string;
	message: string;
}

export interface RegistrySourceItem {
	/** Folder of the template under the source folder, `/`-separated; empty when the source is the template */
	folder: string;
	item: RegistryItem | RegistryProjectItem;
}

export function isRegistryProject(item: RegistryItem | RegistryProjectItem): item is RegistryProjectItem {
	return (item as RegistryProjectItem).type === "project";
}

export interface RegistryBuildOptions {
	/** Folder for the HTTPS format: `registry.json` and one `<id>.json` per item */
	out?: string;
	/** Write only `registry.json`, into the source folder, with the folder of each item */
	indexOnly?: boolean;
}

function templateFolders(root: string, relative = "", depth = 0): string[] {
	const dir = path.join(root, relative);
	if (fs.existsSync(path.join(dir, REGISTRY_TEMPLATE_FILE))) {
		return [relative];
	}
	if (depth >= SEARCH_DEPTH) {
		return [];
	}
	return fs.readdirSync(dir, { withFileTypes: true })
		.filter(entry => entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules")
		.sort((a, b) => a.name.localeCompare(b.name))
		.flatMap(entry => templateFolders(root, relative ? `${relative}/${entry.name}` : entry.name, depth + 1));
}

// a link is refused, never followed: it could publish a file from outside the template folder
function listFiles(dir: string, relative = ""): string[] {
	if (!relative) {
		const stats = fs.lstatSync(dir, { throwIfNoEntry: false });
		if (!stats) {
			return [];
		}
		if (!stats.isDirectory()) {
			throw new RegistryError("invalid_payload", `${FILES_FOLDER} is not a folder.`);
		}
	}
	return fs.readdirSync(path.join(dir, relative), { withFileTypes: true })
		.sort((a, b) => a.name.localeCompare(b.name))
		.flatMap(entry => {
			const entryPath = relative ? `${relative}/${entry.name}` : entry.name;
			if (!entry.isDirectory() && !entry.isFile()) {
				throw new RegistryError("invalid_payload", `${FILES_FOLDER}/${entryPath} is a link or a special file; only files and folders can be published.`);
			}
			return entry.isDirectory() ? listFiles(dir, entryPath) : [entryPath];
		});
}

function readTemplateFolder(dir: string): RegistryItem | RegistryProjectItem {
	const fail = (message: string): never => { throw new RegistryError("invalid_payload", message); };
	let meta: { [key: string]: unknown };
	try {
		meta = parseRegistryJson(fs.readFileSync(path.join(dir, REGISTRY_TEMPLATE_FILE), "utf8"));
	} catch {
		return fail(`${REGISTRY_TEMPLATE_FILE} is not JSON.`);
	}
	if (!meta || typeof meta !== "object") {
		return fail(`${REGISTRY_TEMPLATE_FILE} is not a JSON object.`);
	}
	if (meta.id === REGISTRY_INDEX_NAME) {
		fail(`The "id" in ${REGISTRY_TEMPLATE_FILE} cannot be "${REGISTRY_INDEX_NAME}": that is the name of the registry's index.`);
	}
	if (typeof meta.id !== "string" || !parseRegistryId(`@registry/${meta.id}`)) {
		const suggestion = typeof meta.id === "string" ? Util.lowerDashed(meta.id).replace(/[^a-z0-9_-]/g, "") : "";
		fail(`The "id" in ${REGISTRY_TEMPLATE_FILE} is not allowed: use lowercase letters, numbers and dashes` +
			(parseRegistryId(`@registry/${suggestion}`) ? `, e.g. "id": "${suggestion}".` : "."));
	}
	if (meta.version === undefined) {
		fail(`${REGISTRY_TEMPLATE_FILE} has no version. Add "version": "1.0.0" to it.`);
	}
	if (typeof meta.framework === "string" && !REGISTRY_ADD_FRAMEWORKS.includes(meta.framework)) {
		fail(`Templates for ${meta.framework} cannot be added from a registry; the frameworks are ${REGISTRY_ADD_FRAMEWORKS.join(", ")}.`);
	}

	const project = meta.type === "project";
	const limits = project ? REGISTRY_LIMITS.project : REGISTRY_LIMITS;
	const filesDir = path.join(dir, FILES_FOLDER);
	const paths = listFiles(filesDir);
	if (paths.length > limits.files) {
		throw new RegistryError("too_large", `The template has ${paths.length} files; the limit is ${limits.files}.`);
	}
	const files: RegistryItemFile[] = [];
	for (const filePath of paths) {
		if (project ? !isProjectFilePath(filePath) : !isRegistryFilePath(filePath)) {
			fail(project
				? `${FILES_FOLDER}/${filePath} is a path that is not allowed in a project template. ${PROJECT_FILE_PATH_HINT}`
				: `${FILES_FOLDER}/${filePath} is a path that is not allowed in a registry template. ${REGISTRY_FILE_PATH_HINT}`);
		}
		const full = path.join(filesDir, filePath);
		if (fs.statSync(full).size > limits.fileBytes) {
			throw new RegistryError("too_large", `${FILES_FOLDER}/${filePath} is larger than ${limits.fileBytes} bytes.`);
		}
		files.push({ path: filePath, data: fs.readFileSync(full) });
	}
	const item = project ? validateProject(meta, files, meta.id as string) : validateItem(meta, files, meta.id as string);
	const problem = registryItemProblem(item);
	return problem ? fail(problem) : item;
}

/** Reads every template folder (`template.json`, `files/`) under a folder with the checks `ig add` applies */
export function readRegistrySource(source: string): { items: RegistrySourceItem[], problems: RegistryProblem[] } {
	const items: RegistrySourceItem[] = [];
	const problems: RegistryProblem[] = [];
	if (!fs.existsSync(source) || !fs.statSync(source).isDirectory()) {
		return { items, problems: [{ item: "", message: `${source} is not a folder.` }] };
	}
	const folders = templateFolders(source);
	if (!folders.length) {
		problems.push({ item: "", message: `No template folders (a ${REGISTRY_TEMPLATE_FILE} next to a ${FILES_FOLDER} folder) found in ${source}.` });
	}
	for (const folder of folders) {
		try {
			const item = readTemplateFolder(path.join(source, folder));
			const other = items.find(x => x.item.id === item.id);
			if (other) {
				throw new RegistryError("invalid_payload", `The id "${item.id}" is also used by ${other.folder || "the source folder"}.`);
			}
			items.push({ folder, item });
		} catch (error) {
			if (!(error instanceof RegistryError)) {
				throw error;
			}
			problems.push({ item: folder || path.basename(path.resolve(source)), message: error.message });
		}
	}
	return { items, problems };
}

function indexEntry(item: RegistryItem | RegistryProjectItem, folder?: string): Omit<RegistryIndexItem, "type"> & { type: string } {
	return {
		id: item.id,
		type: isRegistryProject(item) ? "project" : "template",
		name: item.name,
		description: item.description,
		framework: item.framework,
		projectType: item.projectType,
		version: item.version,
		...(Object.keys(item.requires).length ? { requires: item.requires } : {}),
		...(folder !== undefined ? { path: folder } : {})
	};
}

/** An item as one JSON document, the form an HTTPS registry serves */
export function registryItemDocument(item: RegistryItem | RegistryProjectItem): { [key: string]: unknown } {
	const document: { [key: string]: unknown } = { type: "template" };
	if (isRegistryProject(item)) {
		const { files, requires, notes, placeholders, ...fields } = item;
		Object.assign(document, fields, placeholders ? {} : { placeholders });
	} else {
		for (const field of REGISTRY_TEMPLATE_FIELDS) {
			if (item[field] !== undefined) {
				document[field] = item[field];
			}
		}
	}
	if (Object.keys(item.requires).length) {
		document.requires = item.requires;
	}
	if (item.notes) {
		document.notes = item.notes;
	}
	document.files = item.files.map(file => Util.isImageFile(file.path) || !isUtf8Text(file.data)
		? { path: file.path, encoding: "base64", content: file.data.toString("base64") }
		: { path: file.path, content: file.data.toString("utf8") });
	return document;
}

/**
 * The item files of an earlier build whose template is gone. An HTTPS registry serves an item by its file,
 * whatever the index lists, so a file left behind would keep a removed template addable.
 * Only a file that is an item document under its own id is taken; other JSON in the folder is left alone.
 */
function staleItemFiles(out: string, written: Set<string>): string[] {
	const stale: string[] = [];
	for (const name of fs.readdirSync(out)) {
		const file = path.join(out, name);
		const id = name.slice(0, -".json".length);
		if (!name.endsWith(".json") || written.has(file) || !isRegistryItemId(id) || !fs.lstatSync(file).isFile()) {
			continue;
		}
		try {
			const document = parseRegistryJson(fs.readFileSync(file, "utf8"));
			if (document?.id === id && Array.isArray(document.files)) {
				stale.push(file);
			}
		} catch {
			// not an item document
		}
	}
	return stale;
}

/**
 * Writes a registry from a folder of template folders. Nothing is written when a template has a problem.
 * @returns the files written, or the problems
 */
export function buildRegistry(
	source: string, options: RegistryBuildOptions
): { written: string[], problems: RegistryProblem[], removed?: string[] } {
	const { items, problems } = readRegistrySource(source);
	if (options.indexOnly) {
		for (const entry of items.filter(x => !isSafeRelativePath(x.folder))) {
			problems.push({
				item: entry.folder || entry.item.id,
				message: entry.folder
					? `The folder name cannot be used as a path in ${INDEX_FILE}.`
					: `${source} is a template folder itself. Run the command on the folder above it.`
			});
		}
	}
	if (problems.length) {
		return { written: [], problems };
	}

	const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n";
	const output = new Map<string, string>();
	if (options.indexOnly) {
		output.set(path.join(source, INDEX_FILE), json({ items: items.map(x => indexEntry(x.item, x.folder)) }));
	} else {
		const out = options.out as string;
		output.set(path.join(out, INDEX_FILE), json({ items: items.map(x => indexEntry(x.item)) }));
		for (const { item } of items) {
			output.set(path.join(out, `${item.id}.json`), json(registryItemDocument(item)));
		}
		fs.mkdirSync(out, { recursive: true });
	}
	const removed = options.indexOnly ? [] : staleItemFiles(options.out as string, new Set(output.keys()));
	for (const [file, content] of output) {
		fs.writeFileSync(file, content);
	}
	for (const file of removed) {
		fs.rmSync(file);
	}
	return { written: [...output.keys()], problems: [], removed };
}

/** Fetches the index of a registry and every item it lists, with the checks `ig add` applies */
export async function validateRegistry(registry: RegistrySource): Promise<{ items: number, problems: RegistryProblem[] }> {
	const problems: RegistryProblem[] = [];
	const report = (item: string, error: unknown) => {
		if (!(error instanceof RegistryError)) {
			throw error;
		}
		problems.push({
			item,
			message: item && error.code === "not_found" ? `Listed in the index but not served: ${error.message}` : error.message
		});
	};

	let entries: RegistryIndexItem[];
	try {
		entries = (await registry.getIndex()).items;
	} catch (error) {
		report("", error);
		return { items: 0, problems };
	}
	const seen = new Set<string>();
	for (const entry of entries) {
		if (seen.has(entry.id)) {
			problems.push({ item: entry.id, message: "Listed in the index more than once." });
			continue;
		}
		seen.add(entry.id);
		try {
			const item = entry.type === "project" ? await registry.getProject(entry.id) : await registry.getItem(entry.id);
			for (const field of ["framework", "projectType"] as const) {
				if (item[field] !== entry[field]) {
					problems.push({ item: entry.id, message: `The index says ${field} "${entry[field]}", the item "${item[field]}".` });
				}
			}
			if (entry.version !== undefined && item.version !== entry.version) {
				problems.push({ item: entry.id, message: `The index says version "${entry.version}", the item "${item.version}".` });
			}
			const problem = registryItemProblem(item);
			if (problem) {
				problems.push({ item: entry.id, message: problem });
			}
			if (!REGISTRY_ADD_FRAMEWORKS.includes(item.framework)) {
				problems.push({ item: entry.id, message: `Templates for ${item.framework} cannot be added from a registry.` });
			}
		} catch (error) {
			report(entry.id, error);
		}
	}
	return { items: entries.length, problems };
}
