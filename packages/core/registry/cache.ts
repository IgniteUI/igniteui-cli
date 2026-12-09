import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { RegistryItem } from "./types";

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
 * Writes the template.json of a validated item to a folder outside the project and returns the folder.
 * The item's files are not written: `ig add` takes them from the item itself.
 */
export function writeRegistryItemToCache(namespace: string, item: RegistryItem, cacheRoot = registryCacheRoot()): string {
	const dir = path.join(cacheRoot, namespace, item.id, item.version);
	fs.rmSync(dir, { recursive: true, force: true });
	fs.mkdirSync(dir, { recursive: true });

	const meta: { [key: string]: unknown } = {};
	for (const field of REGISTRY_TEMPLATE_FIELDS) {
		meta[field] = item[field];
	}
	fs.writeFileSync(path.join(dir, REGISTRY_TEMPLATE_FILE), JSON.stringify(meta, null, 2) + "\n");
	return dir;
}
