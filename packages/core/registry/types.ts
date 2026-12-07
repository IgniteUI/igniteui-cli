/** Failure of a registry operation; `code` is stable, `message` is for people */
export class RegistryError extends Error {
	constructor(public code: RegistryErrorCode, message: string) {
		super(message);
		this.name = "RegistryError";
	}
}

export type RegistryErrorCode =
	| "invalid_id"
	| "registry_not_configured"
	| "invalid_registry_config"
	| "network"
	| "not_found"
	| "invalid_payload"
	| "too_large"
	| "unsupported_item"
	| "framework_mismatch";

/** An entry of a registry's `registry.json` */
export interface RegistryIndexItem {
	id: string;
	name: string;
	description: string;
	framework: string;
	projectType: string;
	version?: string;
	/** Package ranges the item was written for */
	requires?: { [packageName: string]: string };
	/** GitHub registries: folder of the item in the repository, the id by default */
	path?: string;
}

export interface RegistryIndex {
	items: RegistryIndexItem[];
}

export interface RegistryItemFile {
	/** Path under the template's `files/` folder, `/`-separated; may hold path placeholders */
	path: string;
	data: Buffer;
}

/** A validated item: only the fields listed here are ever taken from a registry */
export interface RegistryItem {
	id: string;
	name: string;
	description: string;
	framework: string;
	projectType: string;
	version: string;
	components: string[];
	controlGroup: string;
	listInComponentTemplates: boolean;
	listInCustomTemplates: boolean;
	dependencies: string[];
	packages: string[];
	files: RegistryItemFile[];
}

/** Where items come from */
export interface RegistrySource {
	/** Shown to the user before anything is written */
	readonly location: string;
	getIndex(): Promise<RegistryIndex>;
	getItem(id: string): Promise<RegistryItem>;
}

/** The parts of `fetch` the registry client uses, so tests can pass their own */
export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
