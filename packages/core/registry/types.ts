import { TemplateDependency } from "../types/TemplateDependency";

/** Control characters, and the ones that reorder or hide text in a terminal */
export const UNPRINTABLE = /[\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

/** Reads JSON as npm does: a byte order mark at the start of a file is not part of it */
export function parseRegistryJson(text: string): any {
	return JSON.parse(text.replace(/^\uFEFF/, ""));
}

/** A registry address for the terminal, without the user name, the password and the query string a URL can carry */
export function maskRegistryUrl(url: string): string {
	const masked = url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#]*@/i, "$1***@");
	const query = masked.search(/[?#]/);
	return query === -1 ? masked : `${masked.slice(0, query + 1)}***`;
}

/** Failure of a registry operation; `code` is stable, `message` is for people */
export class RegistryError extends Error {
	/** HTTP status of the answer the error comes from */
	public status?: number;

	constructor(public code: RegistryErrorCode, message: string) {
		// a message is printed, and parts of it come from a registry or a project's configuration
		super(message.replace(UNPRINTABLE, " "));
		this.name = "RegistryError";
	}
}

export type RegistryErrorCode =
	| "invalid_id"
	| "registry_not_configured"
	| "invalid_registry_config"
	| "network"
	| "not_found"
	| "unauthorized"
	| "invalid_payload"
	| "too_large"
	| "unsupported_item"
	| "invalid_name"
	| "cache_failed"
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
	/** Set for a project template; a view template has none */
	type?: "project";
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
	/** Angular: whether the component goes into the NgModule's declarations or imports */
	addAsNgModuleDeclaration?: boolean;
	addAsNgModuleImport?: boolean;
	/** Component names, or for Angular what to import into the component or module file */
	dependencies: Array<string | TemplateDependency>;
	packages: string[];
	/** Package ranges the item was written for */
	requires: { [packageName: string]: string };
	/** Shown after the item is added: the steps the CLI does not do */
	notes?: string;
	files: RegistryItemFile[];
}

/** A validated project template: a whole project as a file tree. Nothing of it is run by the CLI. */
export interface RegistryProjectItem {
	type: "project";
	id: string;
	name: string;
	description: string;
	framework: string;
	projectType: string;
	version: string;
	/** Package ranges the item was written for */
	requires: { [packageName: string]: string };
	/** Shown after the project is created */
	notes?: string;
	/** Whether the project name is filled into the files; off for a tree taken from a project as it is */
	placeholders: boolean;
	files: RegistryItemFile[];
}

/** Where items come from */
export interface RegistrySource {
	/** Shown to the user before anything is written */
	readonly location: string;
	getIndex(): Promise<RegistryIndex>;
	/** A view template. @throws RegistryError `unsupported_item` for an item of another type */
	getItem(id: string): Promise<RegistryItem>;
	/** A project template. @throws RegistryError `unsupported_item` for an item of another type */
	getProject(id: string): Promise<RegistryProjectItem>;
}

/** Headers of a private registry and the only origin they are sent to */
export interface RegistryCredentials {
	origin: string;
	headers: { [name: string]: string };
	/** Taken from GH_TOKEN or GITHUB_TOKEN instead of the registry's own entry */
	fromEnvironment?: boolean;
}

/** The parts of `fetch` the registry client uses, so tests can pass their own */
export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
