import {
	configureMcpServers,
	AI_AGENT_LABELS,
	AI_AGENT_CHOICES,
	AI_AGENT_PROMPT_CHOICES,
	type AIAgentPromptChoice,
	type AIAgentTarget,
	copyAgentInstructionFiles,
	copyAISkillsToProject,
	GoogleAnalytics,
	InquirerWrapper,
	Util,
	type AiCodingAssistant,
	AI_ASSISTANT_MCP_CONFIGS,
	AI_ASSISTANT_CHOICES,
	AI_ASSISTANT_LABELS,
	AI_ASSISTANT_ALIASES,
	type AiCodingAssistantOption,
	detectFramework,
	App,
	type BaseTemplateManager,
	TEMPLATE_MANAGER,
	type AISkillsCopyResult,
	getSkillsDirs,
	isScannedByGhSkill,
	type SkillsSource,
} from "@igniteui/cli-core";
import { ArgumentsCamelCase, CommandModule } from "yargs";

/**
 * @param assistants the `--assistants` values
 * @returns the assistants configured
 */
export function configureMCP(assistants: AiCodingAssistantOption[]): AiCodingAssistant[] {
	const { configured, notes, errors } = configureMcpServers(assistants, "ig ai-config");
	errors.forEach(message => Util.warn(message, "yellow"));
	if (!configured.length && !errors.length) {
		Util.log("No MCP configuration selected. Skipping.");
	}
	for (const { assistant, modified } of configured) {
		const { mcpFilePath } = AI_ASSISTANT_MCP_CONFIGS[assistant];

		if (!modified) {
			Util.log(Util.greenCheck() + ` Ignite UI MCP servers already configured in ${mcpFilePath}`);
		} else {
			Util.log(Util.greenCheck() + ` MCP servers configured in ${mcpFilePath}`);
		}
	}
	notes.forEach(note => Util.log(note));
	return configured.map(x => x.assistant);
}

function logFileActions(result: AISkillsCopyResult): void {
	for (const detail of result.details) {
		if (detail.action === "created") {
			Util.log(`  Created ${detail.path}`);
		} else if (detail.action === "updated") {
			Util.log(`  Updated ${detail.path}`);
		}
	}
}

function logResultSummary(result: AISkillsCopyResult, label: string): void {
	const written = result.details.filter(d => d.action === "created" || d.action === "updated").length;
	const kept = result.details.filter(d => d.action === "kept").length;
	const managed = result.managedExternally?.length ?? 0;
	if (result.failed > 0) {
		Util.warn(`Failed to write ${result.failed} ${label} file(s) out of ${result.found}.`, "yellow");
	} else if (written > 0) {
		Util.log(Util.greenCheck() + ` ${written} ${label} file(s) created or updated.`);
	} else if (managed > 0 && !result.skippedInSkills) {
		Util.log(Util.greenCheck() + ` ${label} file(s) are managed by gh skill. Nothing to write.`);
	} else if (result.found > 0 && !kept) {
		// a kept file has its own note, and with one the files are not all up-to-date
		Util.log(Util.greenCheck() + ` ${label} file(s) already up-to-date.`);
	}
}

function describeTracking(source: SkillsSource): string {
	if (!source.github) {
		return "  Not tracked by gh skill: no source information for these skills";
	}
	const repo = source.github.repo.replace("https://github.com/", "");
	const version = source.github.ref.replace(/^refs\/(tags|heads)\//, "");
	return source.github.pinned
		? `  Tracked by gh skill as ${repo}, pinned to your installed Ignite UI version ${source.github.pinned}`
		: `  Tracked by gh skill as ${repo} at ${version}; update with: gh skill update`;
}

export function configureSkills(agents: AIAgentTarget[], framework: string, verbose = true): void {
	const result = copyAISkillsToProject(agents, framework);
	if (result.found === 0) {
		Util.warn("No AI skill files found. Make sure packages are installed (npm install) " +
			"and your Ignite UI packages are up-to-date.", "yellow");
		return;
	}

	if (verbose) {
		for (const source of result.sources) {
			if (source.type === "package") {
				Util.log(`Using skills from ${source.packageName}@${source.packageVersion}`);
			} else {
				Util.log("Using bundled Ignite UI skills");
			}
			Util.log(describeTracking(source));
		}
		for (const file of result.untracked ?? []) {
			Util.log(`  Not tracked by gh skill: ${file} has no frontmatter or metadata that can be extended`);
		}
		logFileActions(result);
	}

	const managed = result.managedExternally ?? [];
	if (managed.length) {
		Util.log(`Left ${managed.length} skill(s) managed by gh skill as they are:`);
		managed.forEach(dir => Util.log(`  ${dir}`));
		Util.log("  To get the copy bundled with the CLI back, delete the skill folder and run ig ai-config again.");
	}

	const replaced = result.replacedExternally ?? [];
	if (replaced.length) {
		Util.log(`Replaced ${replaced.length} skill(s) that gh skill had updated with the installed package's skills:`);
		replaced.forEach(dir => Util.log(`  ${dir}`));
		Util.log("  These skills follow your installed Ignite UI version. To move them, update the package and run ig ai-config again.");
	}

	result.notes?.forEach(note => Util.log(note));

	const unscanned = getSkillsDirs(agents.filter(a => !isScannedByGhSkill(a)));
	if (unscanned.length && result.sources.some(source => source.github)) {
		Util.log(`gh skill does not look in ${unscanned.join(", ")} by default. Pass the folder, e.g. ` +
			`gh skill list --dir ${unscanned[0]} or gh skill update --dir ${unscanned[0]}`);
	}

	logResultSummary(result, "AI skill");
}

export function configureInstructions(agents: AIAgentTarget[], framework: string, verbose = true): void {
	const result = copyAgentInstructionFiles(agents, framework);
	if (verbose) {
		logFileActions(result);
	}
	result.notes?.forEach(note => Util.log(note));
	logResultSummary(result, "instruction");
}

type AIAgentOption = AIAgentTarget | "none";

/** Values `--agents` accepts: every agent, also those the prompt leaves out, and `none` */
export const AI_AGENT_OPTION_CHOICES: string[] = [...AI_AGENT_CHOICES, "none"];

/** Values `--assistants` accepts: the choices, then the aliases the prompt leaves out */
export const AI_ASSISTANT_OPTION_CHOICES: string[] = [...AI_ASSISTANT_CHOICES, ...Object.keys(AI_ASSISTANT_ALIASES), "none"];

interface ConfigureOptions {
	agents?: AIAgentOption[];
	assistants?: AiCodingAssistantOption[];
	skills?: boolean;
	verbose?: boolean;
}

export async function configure(framework: string, options: ConfigureOptions = {}): Promise<{ agents: AIAgentTarget[], assistants: AiCodingAssistant[] }> {
	const { skills = true, verbose = true } = options;
	let { agents = [], assistants = [] } = options;
	if (framework === "jquery") {
		// currently not supported
		return { agents: [], assistants: [] };
	}

	if (!agents.length) {
		agents = await promptForAgents();
	}

	if (!assistants.length) {
		assistants = await promptForAssistant();
	}

	const resolvedAgents: AIAgentTarget[] = agents.includes("none") ? [] : agents as AIAgentTarget[];
	const resolvedAssistants = configureMCP(assistants);

	if (!resolvedAgents.length) {
		Util.log("No AI configuration selected. Skipping.");
	} else {
		if (skills) {
			configureSkills(resolvedAgents, framework, verbose);
		}
		configureInstructions(resolvedAgents, framework, verbose);
	}

	return { agents: resolvedAgents, assistants: resolvedAssistants };
}

const AI_AGENT_CHECKBOX_DEFAULTS: AIAgentPromptChoice[] = ["generic", "claude"];
const AI_ASSISTANT_CHECKBOX_DEFAULTS: AiCodingAssistant[] = ["generic"];

const AI_AGENT_CHECKBOX_CHOICES = [
	{ value: "none", name: "None (skip skills and instructions)" },
	...AI_AGENT_PROMPT_CHOICES.map(agent => ({
		value: agent,
		name: AI_AGENT_LABELS[agent],
		checked: AI_AGENT_CHECKBOX_DEFAULTS.includes(agent)
	}))
];

const AI_ASSISTANT_CHECKBOX_CHOICES = [
	{ value: "none", name: "None (skip MCP configuration)" },
	...AI_ASSISTANT_CHOICES.map(a => ({
		value: a,
		name: AI_ASSISTANT_LABELS[a],
		checked: AI_ASSISTANT_CHECKBOX_DEFAULTS.includes(a)
	}))
];

async function promptForAgents(): Promise<AIAgentOption[]> {
	let selected: AIAgentOption[] = AI_AGENT_CHECKBOX_DEFAULTS;
	if (Util.canPrompt()) {
		const result = await InquirerWrapper.exclusiveCheckbox({
			message: "Which AI agents do you want to generate skills and instructions for?",
			required: true,
			choices: AI_AGENT_CHECKBOX_CHOICES,
			exclusiveValues: ["none"]
		});
		selected = result as AIAgentOption[];
	}
	return selected;
}

async function promptForAssistant(): Promise<AiCodingAssistantOption[]> {
	let selected: AiCodingAssistantOption[] = AI_ASSISTANT_CHECKBOX_DEFAULTS;
	if (Util.canPrompt()) {
		const result = await InquirerWrapper.exclusiveCheckbox({
			message: "Which coding assistants should MCP servers be configured for?",
			required: true,
			choices: AI_ASSISTANT_CHECKBOX_CHOICES,
			exclusiveValues: ["none"]
		});
		selected = result as AiCodingAssistantOption[];
	}
	return selected;
}

/** delayed call so it's not immediate on module import for testing purposes */
function getTemplateManager(): BaseTemplateManager {
	return App.container.get<BaseTemplateManager>(TEMPLATE_MANAGER);
}

/** Separate from the PromptSession prompt due to step by step config w/ jQuery and w/o Blazor */
async function promptForFrameworkId(): Promise<string> {
	const tm = getTemplateManager();
	const frameRes: string = await InquirerWrapper.select({
		name: "framework",
		message: "Choose framework:",
		choices: tm.getFrameworkNames(true).filter(x => x !== "jQuery" && x !== "Custom"),
		default: "Angular"
	});
	return tm.getFrameworkByName(frameRes)!.id;
}

const command: CommandModule = {
	command: "ai-config",
	describe: "Configures Ignite UI AI tooling (MCP servers, AI coding skills and instructions)",
	builder: (yargs) => yargs
		.usage("")
		.option("agents", {
			describe: "AI agents/tools to generate configuration files for",
			choices: AI_AGENT_OPTION_CHOICES,
			type: "array"
		})
		.option("assistants", {
			describe: "Coding assistant(s) to configure MCP servers for",
			choices: AI_ASSISTANT_OPTION_CHOICES,
			type: "array"
		})
		.option("framework", {
			alias: "f",
			describe: "Manually set project framework to configure AI for.",
			choices: getTemplateManager()?.getFrameworkIds(true).filter(x => x !== "jquery" && x !== "custom"),
			type: "string"
		}),
	async handler(argv: ArgumentsCamelCase) {
		const agents = (argv.agents ?? []) as AIAgentOption[];
		const assistants = (argv.assistants ?? []) as AiCodingAssistantOption[];
		GoogleAnalytics.post({
			t: "screenview",
			cd: "Ai Config"
		});

		let framework: string = argv.framework as string ?? detectFramework();
		if (!framework) {
			Util.log("Framework not provided and couldn't detect project from config or structure.");
			if (Util.canPrompt()) {
				framework = await promptForFrameworkId();
			} else {
				return Util.error("Please provide --framework argument.", "red");
			}
		}
		if (framework === "custom") {
			return Util.log("The AI skills, instructions and MCP servers of the CLI are for Ignite UI projects. " +
				"There is nothing to configure for this project; pass --framework to configure it for an Ignite UI framework.");
		}
		if (!getTemplateManager()?.getFrameworkById(framework)) {
			return Util.error("Framework not supported", "red");
		}

		if (framework === "jquery") {
			Util.log("AI Config currently not available for jQuery projects.");
		}

		const result = await configure(framework, { agents, assistants });

		GoogleAnalytics.post({
			t: "event",
			ec: "$ig ai-config",
			ea: `agent: ${result.agents.join(", ") || "none"}; assistant: ${result.assistants.join(", ") || "none"}`,
			cd1: framework
		});
	}
};

export default command;
