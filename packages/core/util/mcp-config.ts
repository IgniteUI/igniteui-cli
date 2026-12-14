import { FS_TOKEN, IFileSystem } from "../types/FileSystem";
import * as jsonc from "jsonc-parser";
import { App } from "./App";

export interface McpServerEntry {
	/** Transport, written only to files whose config sets `addStdioType` */
	type?: "stdio";
	command: string;
	args: string[];
}

export const AI_ASSISTANT_CHOICES = ["generic", "cursor", "gemini", "junie"] as const;
export type AiCodingAssistant = typeof AI_ASSISTANT_CHOICES[number];

export type AiCodingAssistantAlias = keyof typeof AI_ASSISTANT_ALIASES;
/** A value of `--assistants` */
export type AiCodingAssistantOption = AiCodingAssistant | AiCodingAssistantAlias | "none";

interface AssistantMcpConfig {
	mcpFilePath: string;
	rootKey: "servers" | "mcpServers";
	/** Entries get `"type": "stdio"`, as VS Code documents the workspace-root `.mcp.json` */
	addStdioType?: boolean;
}

export const AI_ASSISTANT_LABELS: Record<AiCodingAssistant, string> = {
	"generic":	".mcp.json (VS Code, Claude Code, GitHub Copilot, and other assistants)",
	"cursor":	"Cursor",
	"gemini":	"Gemini",
	"junie":	"JetBrains Junie",
};

export const AI_ASSISTANT_MCP_CONFIGS: Record<AiCodingAssistant, AssistantMcpConfig> = {
	"generic":	{ mcpFilePath: ".mcp.json",              rootKey: "mcpServers", addStdioType: true },
	"cursor":	{ mcpFilePath: ".cursor/mcp.json",       rootKey: "mcpServers" },
	"gemini":	{ mcpFilePath: ".gemini/settings.json",  rootKey: "mcpServers" },
	"junie":	{ mcpFilePath: ".junie/mcp/mcp.json",    rootKey: "mcpServers" },
};

/**
 * Written by CLI versions that had a `vscode` choice. VS Code reads it only in its deprecated Local harness.
 * The CLI no longer writes it; `getLegacyMcpConfigReport` still reports it.
 */
export const LEGACY_VSCODE_MCP_CONFIG: AssistantMcpConfig = { mcpFilePath: ".vscode/mcp.json", rootKey: "servers" };

/**
 * `--assistants` values that are still accepted but write the file of another choice. They are left out of prompts.
 * Each has the choice it stands for and a note that says why, printed when the alias is used.
 * VS Code reads the workspace-root `.mcp.json`; `.vscode/mcp.json` belongs to its deprecated Local harness.
 */
export const AI_ASSISTANT_ALIASES = {
	vscode: {
		assistant: "generic",
		note: `VS Code reads ${AI_ASSISTANT_MCP_CONFIGS.generic.mcpFilePath}, so the vscode assistant now writes it ` +
			`instead of ${LEGACY_VSCODE_MCP_CONFIG.mcpFilePath}.`
	}
} as const satisfies Record<string, { assistant: AiCodingAssistant; note: string }>;

function isAssistantAlias(value: string): value is AiCodingAssistantAlias {
	return Object.prototype.hasOwnProperty.call(AI_ASSISTANT_ALIASES, value);
}

/** The choice an assistant value stands for: the value itself, or the choice of an alias */
function resolveAssistant(value: AiCodingAssistant | AiCodingAssistantAlias): AiCodingAssistant {
	return isAssistantAlias(value) ? AI_ASSISTANT_ALIASES[value].assistant : value;
}

/**
 * Resolves `--assistants` values: `none` selects no assistant, aliases become the choice they stand for,
 * and duplicates are dropped.
 * @returns the assistants to configure, and a note for each alias among the values
 */
function resolveAssistants(values: readonly AiCodingAssistantOption[]): { assistants: AiCodingAssistant[]; notes: string[] } {
	if (values.includes("none")) {
		return { assistants: [], notes: [] };
	}
	const choices = values.filter((value): value is AiCodingAssistant | AiCodingAssistantAlias => value !== "none");
	return {
		assistants: [...new Set(choices.map(resolveAssistant))],
		notes: [...new Set(choices.filter(isAssistantAlias))].map(alias => AI_ASSISTANT_ALIASES[alias].note)
	};
}

// The key stays "igniteui-cli" so re-running ai-config updates configs written by earlier versions
const IGNITEUI_DOCS_SERVER_KEY = "igniteui-cli";

const IGNITEUI_MCP_SERVERS: Record<string, McpServerEntry> = {
	[IGNITEUI_DOCS_SERVER_KEY]: {
		command: "npx",
		args: ["-y", "@igniteui/mcp-server"]
	},
	"igniteui-theming": {
		command: "npx",
		args: ["-y", "igniteui-theming", "igniteui-theming-mcp"]
	}
};

/**
 * Docs server entry for projects that list `igniteui-cli`: npx runs the project's own CLI copy, which starts
 * its bundled server. Starting `@igniteui/mcp-server` directly fails there under pnpm, because npx finds the
 * server as a transitive dependency but pnpm doesn't link its `igniteui-mcp` bin into `node_modules/.bin`.
 */
const IGNITEUI_CLI_DOCS_SERVER: McpServerEntry = {
	command: "npx",
	args: ["-y", "igniteui-cli", "mcp"]
};

function projectListsIgniteUICli(fileSystem: IFileSystem): boolean {
	if (!fileSystem.fileExists("./package.json")) {
		return false;
	}
	try {
		const packageJson = JSON.parse(fileSystem.readFile("./package.json"));
		return !!(packageJson.dependencies?.["igniteui-cli"] || packageJson.devDependencies?.["igniteui-cli"]);
	} catch {
		return false;
	}
}

function getIgniteUIMcpServers(fileSystem: IFileSystem): Record<string, McpServerEntry> {
	if (projectListsIgniteUICli(fileSystem)) {
		return { ...IGNITEUI_MCP_SERVERS, [IGNITEUI_DOCS_SERVER_KEY]: IGNITEUI_CLI_DOCS_SERVER };
	}
	return IGNITEUI_MCP_SERVERS;
}

interface ParsedMcpConfig {
	/** The file has syntax errors, its root is not a JSON object or its server entry is not an object; it must not be edited. */
	invalid: boolean;
	/** The root object, or undefined when the file holds no JSON object at all (whitespace, comments only or `null`). */
	root?: Record<string, any>;
}

/**
 * Editors on Windows often save JSON with a UTF-8 BOM. jsonc reports a leading BOM as a syntax error,
 * and jsonc.modify rewrites the whole document instead of editing it, so it's set aside for both.
 */
const UTF8_BOM = "\uFEFF";

function splitBom(content: string): { bom: string, text: string } {
	return content.startsWith(UTF8_BOM)
		? { bom: UTF8_BOM, text: content.slice(UTF8_BOM.length) }
		: { bom: "", text: content };
}

function isPlainObject(value: unknown): value is Record<string, any> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseMcpConfig(content: string, rootKey: string): ParsedMcpConfig {
	// jsonc recovers from syntax errors instead of throwing
	const errors: jsonc.ParseError[] = [];
	// allowEmptyContent: whitespace and comments only are an empty file, not an error
	const parsed = jsonc.parse(splitBom(content).text, errors, { allowTrailingComma: true, allowEmptyContent: true });
	if (parsed === undefined || parsed === null) {
		return { invalid: errors.length > 0 };
	}
	// a server entry that is not an object (`[]`, `"x"`, `null`) can't be edited either
	if (errors.length > 0 || !isPlainObject(parsed) || (parsed[rootKey] !== undefined && !isPlainObject(parsed[rootKey]))) {
		return { invalid: true };
	}
	return { invalid: false, root: parsed };
}

export interface McpConfigStatus {
	mcpFilePath: string;
	/** Ignite UI servers the file doesn't list. */
	missingServers: string[];
	/** The file can't be read or has syntax errors; its servers are not trusted. */
	invalid: boolean;
}

/** Reports the Ignite UI servers of an MCP config file, or `null` when the project doesn't have it. */
function readMcpConfigStatus(fileSystem: IFileSystem, { mcpFilePath, rootKey }: AssistantMcpConfig): McpConfigStatus | null {
	if (!fileSystem.fileExists(mcpFilePath)) {
		return null;
	}
	let servers: Record<string, unknown> = {};
	let invalid = false;
	try {
		const config = parseMcpConfig(fileSystem.readFile(mcpFilePath), rootKey);
		invalid = config.invalid;
		servers = config.root?.[rootKey] || {};
	} catch {
		invalid = true;
	}
	return {
		mcpFilePath,
		missingServers: Object.keys(IGNITEUI_MCP_SERVERS).filter(key => !servers[key]),
		invalid
	};
}

/** Reports the Ignite UI servers of every assistant MCP config file found in the project. */
export function getMcpConfigStatus(): McpConfigStatus[] {
	const fileSystem = App.container.get<IFileSystem>(FS_TOKEN);
	return Object.values(AI_ASSISTANT_MCP_CONFIGS)
		.map(config => readMcpConfigStatus(fileSystem, config))
		.filter((status): status is McpConfigStatus => status !== null);
}

export interface LegacyMcpConfigReport {
	/** What the file lists and why VS Code doesn't read it */
	detail: string;
	/**
	 * What to do: remove the entries when `.mcp.json` lists every Ignite UI server, otherwise configure `.mcp.json`,
	 * after fixing it when it is not a valid MCP configuration
	 */
	fix: string;
}

/**
 * Reports a `.vscode/mcp.json` that lists Ignite UI servers. The file is never changed.
 * @param configs the result of `getMcpConfigStatus`, when the caller already has it
 * @param command the command that configures the MCP servers, named in the fix, e.g. `ig ai-config`
 * @returns `null` when the file is missing, invalid or lists no Ignite UI server
 */
export function getLegacyMcpConfigReport(
	{ configs = getMcpConfigStatus(), command = "ig ai-config" }: { configs?: McpConfigStatus[]; command?: string } = {}
): LegacyMcpConfigReport | null {
	const legacy = readMcpConfigStatus(App.container.get<IFileSystem>(FS_TOKEN), LEGACY_VSCODE_MCP_CONFIG);
	// an invalid file lists no servers
	if (!legacy || legacy.missingServers.length === Object.keys(IGNITEUI_MCP_SERVERS).length) {
		return null;
	}
	const generic = AI_ASSISTANT_MCP_CONFIGS.generic.mcpFilePath;
	const genericStatus = configs.find(x => x.mcpFilePath === generic);
	let fix = `Run: ${command} --assistants generic`;
	if (genericStatus?.invalid) {
		fix = `Fix ${generic}, then run: ${command} --assistants generic`;
	} else if (genericStatus && !genericStatus.missingServers.length) {
		fix = `Remove the Ignite UI servers from ${legacy.mcpFilePath}: ${generic} lists them too`;
	}
	return {
		detail: `${legacy.mcpFilePath} lists Ignite UI MCP servers, but VS Code reads it only in its deprecated Local harness`,
		fix
	};
}

export interface McpServersResult {
	/** The assistants configured, each with whether its file changed */
	configured: { assistant: AiCodingAssistant; modified: boolean }[];
	/** A note for each alias among the values, and one for a `.vscode/mcp.json` that lists Ignite UI servers */
	notes: string[];
	/** The message of each assistant whose existing file is invalid, so it was left unchanged */
	errors: string[];
}

/**
 * Adds the Ignite UI MCP servers to the config files of the `--assistants` values.
 * @param values `none` selects no assistant and skips the `.vscode/mcp.json` note; an alias writes the file
 * of the choice it stands for
 * @param command the command the caller runs, e.g. `ig ai-config`, named in the note that tells how to add
 * the servers to `.mcp.json`
 * @param additionalServers servers to add next to the Ignite UI ones
 */
export function configureMcpServers(
	values: readonly AiCodingAssistantOption[],
	command: string,
	additionalServers?: Record<string, McpServerEntry>
): McpServersResult {
	if (values.includes("none")) {
		return { configured: [], notes: [], errors: [] };
	}
	const { assistants, notes } = resolveAssistants(values);
	const configured: McpServersResult["configured"] = [];
	const errors: string[] = [];
	for (const assistant of assistants) {
		try {
			configured.push({ assistant, modified: addMcpServers(assistant, additionalServers) });
		} catch (error) {
			if (error instanceof InvalidMcpConfigError) {
				errors.push(error.message);
				continue;
			}
			throw error;
		}
	}
	// read after writing, so the note knows whether .mcp.json lists the servers now
	const legacy = getLegacyMcpConfigReport({ command });
	return { configured, notes: legacy ? [...notes, `${legacy.detail}. ${legacy.fix}.`] : notes, errors };
}

/** The assistant's MCP config file has JSON syntax errors or an unexpected structure, so it was left unchanged. */
export class InvalidMcpConfigError extends Error {
	constructor(public readonly mcpFilePath: string, rootKey: string) {
		super(`Cannot configure MCP servers in ${mcpFilePath}: it has JSON syntax errors or an unexpected structure (the root and the "${rootKey}" entry must be objects). Fix the file and run the command again.`);
		this.name = "InvalidMcpConfigError";
		Object.setPrototypeOf(this, InvalidMcpConfigError.prototype);
	}
}

type Update = [path: jsonc.JSONPath, value: unknown, currentValue: unknown];

/**
 * Reads the assistant-specific MCP config file, ensures all IgniteUI MCP servers are present,
 * optionally adds additional servers. Creates the file if it doesn't exist.
 * @param assistant target AI coding assistant, or an alias of one. Aliases are accepted because callers
 * built against earlier versions, where `vscode` was a choice, may pass them.
 * @param additionalServers optional extra servers to include alongside the built-in ones
 * @returns whether the file was modified
 * @throws InvalidMcpConfigError when the existing file has syntax errors, or its root or server entry is not an object; it is not written
 */
export function addMcpServers(
	assistant: AiCodingAssistant | AiCodingAssistantAlias,
	additionalServers?: Record<string, McpServerEntry>
): boolean {
	const { mcpFilePath, rootKey, addStdioType } = AI_ASSISTANT_MCP_CONFIGS[resolveAssistant(assistant)];
	const fileSystem = App.container.get<IFileSystem>(FS_TOKEN);
	const servers: Record<string, McpServerEntry> = { ...additionalServers, ...getIgniteUIMcpServers(fileSystem) };
	if (addStdioType) {
		for (const [key, entry] of Object.entries(servers)) {
			servers[key] = { type: "stdio", ...entry };
		}
	}

	let existingContent: string | undefined;
	try {
		existingContent = fileSystem.readFile(mcpFilePath);
	} catch {
		existingContent = undefined;
	}

	const config = existingContent ? parseMcpConfig(existingContent, rootKey) : undefined;
	// Editing a file with syntax errors would leave it invalid: leave it for the user to fix
	if (config?.invalid) {
		throw new InvalidMcpConfigError(mcpFilePath, rootKey);
	}
	const parsed = config?.root;
	// A file with no JSON object (whitespace, comments only or `null`) is treated like a missing file
	if (!existingContent || !parsed) {
		if (Object.keys(servers).length === 0) {
			return false;
		}
		fileSystem.writeFile(mcpFilePath, JSON.stringify({ [rootKey]: servers }, null, 2) + "\n");
		return true;
	}

	const existing = parsed[rootKey] ?? {};
	const formattingOptions: jsonc.FormattingOptions = { tabSize: 2, insertSpaces: true };

	// edit the text without the BOM and put it back when writing
	const { bom, text: content } = splitBom(existingContent);
	let text = content;
	let modified = false;

	for (const [key, value] of Object.entries(servers)) {
		const current = existing[key];
		// Update only the fields we write, so fields the user added, such as env, survive a re-run.
		// In a file with addStdioType, type is one of our fields, so a re-run sets it to "stdio".
		const updates: Update[] = current && typeof current === "object" && !Array.isArray(current)
			? Object.entries(value).map(([field, fieldValue]): Update => [[rootKey, key, field], fieldValue, current[field]])
			: [[[rootKey, key], value, current]];
		for (const [path, update, currentValue] of updates) {
			if (JSON.stringify(update) === JSON.stringify(currentValue)) {
				continue;
			}
			const edits = jsonc.modify(text, path, update, { formattingOptions });
			const newText = jsonc.applyEdits(text, edits);
			if (newText !== text) {
				text = newText;
				modified = true;
			}
		}
	}

	if (modified) {
		fileSystem.writeFile(mcpFilePath, bom + text);
	}

	return modified;
}
