import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { RegistryError, RegistryItem } from "./types";

export const REGISTRY_TEMPLATE_FILE = "template.json";

/** The fields of a cached item's template.json, which are also the only ones a template takes from it */
export const REGISTRY_TEMPLATE_FIELDS = [
	"id", "name", "description", "framework", "projectType", "version", "components", "controlGroup",
	"listInComponentTemplates", "listInCustomTemplates", "addAsNgModuleDeclaration", "addAsNgModuleImport", "dependencies", "packages"
] as const;

export function registryCacheRoot(): string {
	return path.join(os.homedir(), ".igniteui-cli", "registry-cache");
}

/**
 * Writes a validated item as a template folder (`template.json`, `files/`) outside the project and returns it.
 * The folder is replaced: its content is always what the registry served last.
 */
export function writeRegistryItemToCache(namespace: string, item: RegistryItem, cacheRoot = registryCacheRoot()): string {
	const dir = path.join(cacheRoot, namespace, item.id, item.version);
	const filesDir = path.join(dir, "files");
	fs.rmSync(dir, { recursive: true, force: true });
	fs.mkdirSync(filesDir, { recursive: true });

	const meta: { [key: string]: unknown } = {};
	for (const field of REGISTRY_TEMPLATE_FIELDS) {
		meta[field] = item[field];
	}
	fs.writeFileSync(path.join(dir, REGISTRY_TEMPLATE_FILE), JSON.stringify(meta, null, 2) + "\n");

	for (const file of item.files) {
		const target = path.resolve(filesDir, file.path);
		if (!target.startsWith(filesDir + path.sep)) {
			throw new RegistryError("invalid_payload", `The item has a file path that is not allowed: ${file.path}`);
		}
		fs.mkdirSync(path.dirname(target), { recursive: true });
		fs.writeFileSync(target, file.data);
	}
	return dir;
}
