import { FS_TOKEN, IFileSystem } from "../types/FileSystem";
import * as jsonc from "jsonc-parser";
import { App } from "./App";

export interface McpServerEntry {
	command: string;
	args: string[];
}

export const AI_ASSISTANT_CHOICES = ["generic", "vscode", "cursor", "gemini", "junie"] as const;
export type AiCodingAssistant = typeof AI_ASSISTANT_CHOICES[number];

interface AssistantMcpConfig {
	mcpFilePath: string;
	rootKey: "servers" | "mcpServers";
}

export const AI_ASSISTANT_LABELS: Record<AiCodingAssistant, string> = {
	"generic":	".mcp.json (generic for Claude Code, GitHub Copilot, and other assistants)",
	"vscode":	"VS Code",
	"cursor":	"Cursor",
	"gemini":	"Gemini",
	"junie":	"JetBrains Junie",
};

export const AI_ASSISTANT_MCP_CONFIGS: Record<AiCodingAssistant, AssistantMcpConfig> = {
	"generic":	{ mcpFilePath: ".mcp.json",              rootKey: "mcpServers" },
	"vscode":	{ mcpFilePath: ".vscode/mcp.json",      rootKey: "servers" },
	"cursor":	{ mcpFilePath: ".cursor/mcp.json",       rootKey: "mcpServers" },
	"gemini":	{ mcpFilePath: ".gemini/settings.json",  rootKey: "mcpServers" },
	"junie":	{ mcpFilePath: ".junie/mcp/mcp.json",    rootKey: "mcpServers" },
};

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

/** Reports the Ignite UI servers of every assistant MCP config file found in the project. */
export function getMcpConfigStatus(): McpConfigStatus[] {
	const fileSystem = App.container.get<IFileSystem>(FS_TOKEN);
	const result: McpConfigStatus[] = [];
	for (const { mcpFilePath, rootKey } of Object.values(AI_ASSISTANT_MCP_CONFIGS)) {
		if (!fileSystem.fileExists(mcpFilePath)) {
			continue;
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
		result.push({
			mcpFilePath,
			missingServers: Object.keys(IGNITEUI_MCP_SERVERS).filter(key => !servers[key]),
			invalid
		});
	}
	return result;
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
 * @param assistant target AI coding assistant (defaults to "vscode")
 * @param additionalServers optional extra servers to include alongside the built-in ones
 * @returns whether the file was modified
 * @throws InvalidMcpConfigError when the existing file has syntax errors, or its root or server entry is not an object; it is not written
 */
export function addMcpServers(
	assistant: AiCodingAssistant,
	additionalServers?: Record<string, McpServerEntry>
): boolean {
	const { mcpFilePath, rootKey } = AI_ASSISTANT_MCP_CONFIGS[assistant];
	const fileSystem = App.container.get<IFileSystem>(FS_TOKEN);
	const servers = { ...additionalServers, ...getIgniteUIMcpServers(fileSystem) };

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
		// Update only the fields we write, so user-added ones (env, type, ...) survive a re-run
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
