import * as ts from "typescript";
import { DependencyNotFoundException } from "@angular-devkit/core";
import { chain, FileDoesNotExistException, Rule, SchematicContext, Tree } from "@angular-devkit/schematics";
import { RunSchematicTask } from "@angular-devkit/schematics/tasks";
import { addClassToBody, AIAgentTarget, AiCodingAssistantOption, App, configureMcpServers, copyAgentInstructionFiles, copyAISkillsToProject, FormatSettings, McpServerEntry, NPM_ANGULAR, resolvePackage, TEMPLATE_MANAGER, TypeScriptAstTransformer, TypeScriptUtils } from "@igniteui/cli-core";
import { AngularTypeScriptFileUpdate, SKIP_AI_CONFIG_ENV } from "@igniteui/angular-templates";
import { createCliConfig } from "../utils/cli-config";
import { setVirtual } from "../utils/NgFileSystem";
import { addFontsToIndexHtml, getProjects, importDefaultTheme } from "../utils/theme-import";
import { SchematicsTemplateManager } from "../SchematicsTemplateManager";

function getDependencyVersion(pkg: string, tree: Tree): string {
	const targetFile = "/package.json";
	if (tree.exists(targetFile)) {
		const sourceText = tree.read(targetFile)!.toString();
		const json = JSON.parse(sourceText);

		const targetDep = json.dependencies?.[pkg] || json.devDependencies?.[pkg] || json.peerDependencies?.[pkg];
		if (!targetDep) {
			throw new DependencyNotFoundException();
		}

		return targetDep;
	}

	throw new FileDoesNotExistException(`${tree.root.path}/${targetFile}`);
}

function displayVersionMismatch(): Rule {
	return (tree: Tree, context: SchematicContext) => {
		const igxPackage = resolvePackage(NPM_ANGULAR);
		const pkgJson = JSON.parse(tree.read(`/node_modules/${igxPackage}/package.json`)!.toString());
		const ngKey = "@angular/core";
		const ngCommonKey = "@angular/common";
		const ngCoreProjVer = getDependencyVersion(ngKey, tree);
		const ngCommonProjVer = getDependencyVersion(ngCommonKey, tree);
		const ngCoreVer = pkgJson.peerDependencies[ngKey];
		const ngCommonVer = pkgJson.peerDependencies[ngCommonKey];

		if (ngCoreProjVer < ngCoreVer || ngCommonProjVer < ngCommonVer) {
			context.logger.warn(`
WARNING Version mismatch detected - ${igxPackage} is built against a newer version of @angular/core (${ngCoreVer}).
Running 'ng update' will prevent potential version conflicts.\n`);
		}
	};
}

function addTypographyToProj(): Rule {
	return (tree: Tree) => {
		addClassToBody(tree, "ig-typography");
		addClassToBody(tree, "ig-scrollbar");
	};
}

function importBrowserAnimations(): Rule {
	return async (tree: Tree) => {
		const projects = await getProjects(tree);
		projects.forEach(project => {
			// TODO: Resolve hardcoded paths instead
			const moduleFilePath = `${project.sourceRoot}/app/app-module.ts`;
			if (tree.exists(moduleFilePath)) {
				const mainModule = new AngularTypeScriptFileUpdate(
					moduleFilePath,
					false,
					{
						indentSize: 4,
						convertTabsToSpaces: false,
						singleQuotes: false
					});
				mainModule.addNgModuleMeta({ import: "BrowserAnimationsModule", from: "@angular/platform-browser/animations" });
				mainModule.finalize();
			}
			const appConfigFilePath = `${project.sourceRoot}/app/app.config.ts`;
			if (tree.exists(appConfigFilePath)) {
				const sourceFile = TypeScriptUtils.getFileSource(appConfigFilePath);
				const formatSettings: FormatSettings = {
					indentSize: 4,
					convertTabsToSpaces: false,
					singleQuotes: false
				};
				const configTransformer = new TypeScriptAstTransformer(sourceFile, undefined, undefined, formatSettings);
				const providerMeta = { provide: "provideAnimations", from: "@angular/platform-browser/animations" };
				if (!configTransformer.importDeclarationCollides({name: providerMeta.provide})) {
					configTransformer.requestNewImportDeclaration({
						identifiers: { name: providerMeta.provide },
						moduleName: providerMeta.from
					});
				}

				configTransformer
					.requestNewMembersInArrayLiteral((node) =>
						!!configTransformer.findNodeAncestor(node, (node) => ts.isPropertyAssignment(node) &&
							node.name.getText() === "providers" &&
							ts.isObjectLiteralExpression(node.parent) &&
							ts.isArrayLiteralExpression(node.initializer) &&
							!node.initializer.elements.some(el => ts.isCallExpression(el) && el.expression.getText() === providerMeta.provide) &&
							node.initializer.elements.some(el => ts.isCallExpression(el) && el.expression.getText() === "provideRouter")),
					[ts.factory.createCallExpression(ts.factory.createIdentifier(providerMeta.provide), undefined, [])]
				)

				const result = configTransformer.finalize();
				TypeScriptUtils.saveFile(appConfigFilePath, result);
			}
		});
	};
}

function importStyles(): Rule {
	return async (tree: Tree) => {
		await addFontsToIndexHtml(tree);
		await importDefaultTheme(tree);
	};
}

/** Initialize the App container with TemplateManager and virtual FS */
function appInit(tree: Tree) {
	App.initialize("angular-cli");
	// must be initialized with physical fs first:
	App.container.set(TEMPLATE_MANAGER, new SchematicsTemplateManager());
	setVirtual(tree);
}

function aiConfig({ init, agents, assistants }: { init: boolean; agents: AIAgentTarget[]; assistants: AiCodingAssistantOption[] }): Rule {
	return (tree: Tree, context: SchematicContext) => {
		if (init) {
			appInit(tree);
		}
		const skills = copyAISkillsToProject(agents, "angular");
		const instructions = copyAgentInstructionFiles(agents, "angular");
		[...skills.notes ?? [], ...instructions.notes ?? []].forEach(note => context.logger.info(note));

		const angularCliServer: Record<string, McpServerEntry> = {
			"angular-cli": {
				command: "npx",
				args: ["-y", "@angular/cli", "mcp"]
			}
		};

		const { notes, errors } = configureMcpServers(assistants, "ng g @igniteui/angular-schematics:ai-config", angularCliServer);
		errors.forEach(message => context.logger.warn(message));
		notes.forEach(note => context.logger.info(note));
	};
}

/** Standalone `ai-config` schematic entry */
export function addAIConfig(options: { agents?: AIAgentTarget[]; assistants?: string[] } = {}): Rule {
	const selected = options.agents?.length ? options.agents : [] as AIAgentTarget[];
	const agents = selected.includes("none" as any) ? [] : selected;
	const selectedAssistants = options.assistants?.length ? options.assistants : [];
	const assistants = selectedAssistants as AiCodingAssistantOption[];
	return aiConfig({ init: true, agents, assistants });
}

export default function (): Rule {
	return (tree: Tree, context: SchematicContext) => {
		appInit(tree);
		// queue ai-config with prompts, unless the project scaffold runs its own after `ng add`:
		if (!process.env[SKIP_AI_CONFIG_ENV]) {
			context.addTask(new RunSchematicTask("ai-config", {}));
		}

		return chain([
			importStyles(),
			addTypographyToProj(),
			importBrowserAnimations(),
			createCliConfig(),
			displayVersionMismatch(),
		]);
	};
}
