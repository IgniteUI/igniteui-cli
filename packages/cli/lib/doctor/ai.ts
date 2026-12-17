import {
	AI_AGENT_CHOICES, AI_LEGACY_LOCATIONS, type AILegacyLocation, App, FS_TOKEN, getGeminiCliMcpConfigReport, getInstructionFilePaths,
	getLegacyMcpConfigReport, getMcpConfigStatus, getSkillsDirs, holdsIgniteUIInstructions, holdsIgniteUISkills, IFileSystem,
	type LegacyMcpConfigReport, McpConfigStatus
} from "@igniteui/cli-core";
import { default as doc } from "../commands/doc";
import { resolveMcpServerEntry } from "../commands/mcp";
import { CheckResult, DoctorContext } from "./types";

const GROUP = "AI setup";
const AI_CONFIG_FIX = "Run: ig ai-config";

export async function checkBundledServer(context: DoctorContext): Promise<CheckResult> {
	const id = "mcp-server";
	const fix = "Reinstall igniteui-cli";
	if (!resolveMcpServerEntry(context.cliDir)) {
		return { id, group: GROUP, status: "fail", detail: "The bundled MCP server was not found", fix };
	}
	try {
		const api = await doc.loadDocs();
		await new api.LocalDocsProvider().init();
	} catch (error) {
		return {
			id, group: GROUP, status: "fail",
			detail: `The bundled docs database can't be opened: ${(error as Error).message}`, fix
		};
	}
	return { id, group: GROUP, status: "ok", detail: "Bundled MCP server found and docs database opens" };
}

export function checkMcpConfig(): CheckResult {
	const configs = getMcpConfigStatus();
	const reports = [getLegacyMcpConfigReport({ configs }), getGeminiCliMcpConfigReport({ configs })]
		.filter((report): report is LegacyMcpConfigReport => report !== null);
	if (!reports.length) {
		return checkMcpConfigFiles(configs);
	}
	// A report's fix runs ai-config for the file it names, which does what AI_CONFIG_FIX would; an invalid file is fixed first
	const fix = reports.map(report => report.fix).join("; ");
	const result = checkMcpConfigFiles(configs, fix);
	return {
		...result, status: "warn",
		detail: [result.detail, ...reports.map(report => report.detail)].join("; "),
		fix: result.fix ?? fix
	};
}

/** @param aiConfigFix the fix for a project that needs `ig ai-config` to write the servers */
function checkMcpConfigFiles(configs: McpConfigStatus[], aiConfigFix = AI_CONFIG_FIX): CheckResult {
	const id = "mcp-config";
	if (!configs.length) {
		return { id, group: GROUP, status: "warn", detail: "No MCP configuration file found", fix: aiConfigFix };
	}
	const complete = configs.filter(x => !x.missingServers.length);
	if (!complete.length) {
		const invalid = configs.filter(x => x.invalid);
		return {
			id, group: GROUP, status: "warn",
			detail: configs
				.map(x => x.invalid ? `${x.mcpFilePath} is not a valid MCP configuration` : `${x.mcpFilePath} lacks ${x.missingServers.join(", ")}`)
				.join("; "),
			fix: invalid.length ? `Fix ${invalid.map(x => x.mcpFilePath).join(", ")}` : aiConfigFix
		};
	}
	return {
		id, group: GROUP, status: "ok",
		detail: `Ignite UI MCP servers configured in ${complete.map(x => x.mcpFilePath).join(", ")}`
	};
}

/**
 * Checks the instruction files or the skills folders: ok when one exists, unless earlier versions of ig ai-config wrote
 * Ignite UI files for an agent to a location whose replacement is missing, so that agent has only the old copy.
 */
function checkAILocations(options: {
	id: string; kind: AILegacyLocation["kind"]; label: string; none: string;
	locations: string[]; exists: (path: string) => boolean; holdsIgniteUI: (path: string) => boolean;
}): CheckResult {
	const { id, kind, label, none, locations, exists, holdsIgniteUI } = options;
	const outdated = AI_LEGACY_LOCATIONS
		.filter(l => l.kind === kind && !exists(l.replacement) && holdsIgniteUI(l.path));
	if (outdated.length) {
		return {
			id, group: GROUP, status: "warn", fix: AI_CONFIG_FIX,
			detail: outdated.map(l => `${label} in ${l.path}, where earlier versions of ig ai-config wrote them, and not in ${l.replacement}`)
				.join("; ")
		};
	}
	const found = locations.filter(exists);
	return found.length
		? { id, group: GROUP, status: "ok", detail: `${label}: ${found.join(", ")}` }
		: { id, group: GROUP, status: "warn", detail: none, fix: AI_CONFIG_FIX };
}

export function checkInstructions(): CheckResult {
	const fileSystem = App.container.get<IFileSystem>(FS_TOKEN);
	return checkAILocations({
		id: "ai-instructions", kind: "instructionFile", label: "Instructions", none: "No agent instruction file found",
		locations: getInstructionFilePaths(AI_AGENT_CHOICES),
		exists: file => fileSystem.fileExists(file),
		holdsIgniteUI: file => holdsIgniteUIInstructions(fileSystem, file)
	});
}

export function checkSkills(): CheckResult {
	const fileSystem = App.container.get<IFileSystem>(FS_TOKEN);
	return checkAILocations({
		id: "ai-skills", kind: "skillsDir", label: "Skills", none: "No agent skills folder found",
		locations: getSkillsDirs(AI_AGENT_CHOICES),
		exists: dir => fileSystem.directoryExists(dir),
		holdsIgniteUI: dir => holdsIgniteUISkills(fileSystem, dir)
	});
}

export async function aiChecks(context: DoctorContext): Promise<CheckResult[]> {
	const results = [await checkBundledServer(context)];
	if (!context.inProject) {
		results.push({ id: "ai-project", group: GROUP, status: "skip", detail: "Not in an Ignite UI project" });
	} else if (context.framework === "jquery") {
		results.push({ id: "ai-project", group: GROUP, status: "skip", detail: "Not available for jQuery projects" });
	} else if ((context.framework as string) === "custom") {
		results.push({ id: "ai-project", group: GROUP, status: "skip", detail: "Not available for a project of another framework" });
	} else {
		results.push(checkMcpConfig(), checkInstructions(), checkSkills());
	}
	return results;
}
