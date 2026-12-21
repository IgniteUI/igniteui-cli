import { JsonArray, workspaces } from "@angular-devkit/core";
import { Tree } from "@angular-devkit/schematics/src/tree/interface";
import { createWorkspaceHost, NPM_ANGULAR, resolvePackage } from "@igniteui/cli-core";
import * as path from "path";

export async function importDefaultTheme(tree: Tree): Promise<void> {
	const projects = await getProjects(tree);
	for (const project of projects.values()) {
		const sourceRoot = project?.sourceRoot;
		if (!sourceRoot) { continue; }
		const pathWithoutExt = path.join(sourceRoot, "styles");
		if (tree.exists(`${pathWithoutExt}.sass`)) {
			importDefaultThemeSass(tree, `${pathWithoutExt}.sass`);
			continue;
		} else if (tree.exists(`${pathWithoutExt}.scss`)) {
			importDefaultThemeSass(tree, `${pathWithoutExt}.scss`);
			continue;
		}

		await importIgDefaultTheme(tree);
		continue;
	}
}

export async function addFontsToIndexHtml(tree: Tree) {
	const titillium = '<link href="https://fonts.googleapis.com/css?family=Titillium+Web" rel="stylesheet">';
	const materialIcons = '<link href="https://fonts.googleapis.com/icon?family=Material+Icons" rel="stylesheet">';
	const projects = await getProjects(tree);
	projects.forEach(project => {
		const indexOptions = project.targets.get("build")?.options?.index as any;

		// newer version of angular.json has index either as string or as object with input property
		let targetFile = typeof indexOptions === "string" ? indexOptions : indexOptions?.input;
		if (!targetFile && project.sourceRoot) {
			targetFile = path.posix.join(project.sourceRoot, "index.html");
		}

		if (targetFile && tree.exists(targetFile)) {
			let content = tree.read(targetFile)!.toString();
			if (!content.includes(titillium)) {
				content = content.replace("</head>", `  ${titillium}\n</head>`);
			}
			if (!content.includes(materialIcons)) {
				content = content.replace("</head>", `  ${materialIcons}\n</head>`);
			}

			tree.overwrite(targetFile, content);
		}
	});
}

function importDefaultThemeSass(tree: Tree, filePath: string) {
	const igxPackage = resolvePackage(NPM_ANGULAR);
	const sassImports =
		`
@use "${igxPackage}/theming" as *;
// Uncomment the following lines if you want to add a custom palette:
// $primary: #731963 !default;
// $secondary: #ce5712 !default;
// $app-palette: palette($primary, $secondary, $surface);

/* autoprefixer grid: on */

@include core();
@include typography($font-family: $material-typeface, $type-scale: $material-type-scale);
@include theme($default-palette);
`;

	let content = tree.read(filePath)!.toString();

	if (!content.includes(sassImports)) {
		// Sass requires `@use` and `@forward` before any other rule
		const index = Math.max(endOfLoadRules(content, filePath.endsWith(".sass")), 0);
		content = content.slice(0, index) + sassImports + content.slice(index);
	}

	tree.overwrite(filePath, content);
}

// Comments and strings are blanked out with spaces, so text in them isn't taken for a rule, and the positions stay the same.
function blankOut(content: string): string {
	return content.replace(/url\(\s*[^)"'\s]*\s*\)|\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g,
		text => text.startsWith("url(") ? text : text.replace(/[^\n]/g, " "));
}

function endOfLoadRules(content: string, indented: boolean): number {
	const blank = blankOut(content);
	const last = [...blank.matchAll(/@(?:use|forward)\b/g)].pop();
	if (!last) {
		return -1;
	}

	let end = last.index!;
	for (let depth = 0; end < blank.length; end++) {
		const char = blank[end];
		if (char === "(") {
			depth++;
		} else if (char === ")") {
			depth--;
		} else if (depth === 0 && char === (indented ? "\n" : ";")) {
			break;
		}
	}
	if (!indented) {
		end = Math.min(end + 1, blank.length);
	}
	const rest = /^(?:[ \t]*\/\*[^*]*\*+(?:[^/*][^*]*\*+)*\/)*[ \t]*(?:\/\/[^\r\n]*)?(?=\r?\n|$)/.exec(content.slice(end));
	return rest ? end + rest[0].length : end;
}

async function importIgDefaultTheme(tree: Tree): Promise<void> {
	const host = createWorkspaceHost(tree);
	const { workspace } = await workspaces.readWorkspace("/", host);

	importDefaultThemeToAngularWorkspace(workspace, "build");
	importDefaultThemeToAngularWorkspace(workspace, "test");

	// workspace tracks changes internally:
	await workspaces.writeWorkspace(workspace, host);
}

export async function getProjects(tree: Tree): Promise<workspaces.ProjectDefinitionCollection> {
	const { workspace } = await workspaces.readWorkspace("/", createWorkspaceHost(tree));
	return workspace.projects;
}

function importDefaultThemeToAngularWorkspace(workspace: workspaces.WorkspaceDefinition, key: string) {
	const igxPackage = resolvePackage(NPM_ANGULAR);
	const cssImport = `node_modules/${igxPackage}/styles/igniteui-angular.css`;
	const project = workspace.extensions.defaultProject ?
		workspace.projects.get(workspace.extensions.defaultProject as string) :
		workspace.projects.values().next().value as workspaces.ProjectDefinition;

	const target = project?.targets.get(key);
	if (!target) {
		// TODO: Log target not found
		return;
	}

	target.options = target.options || {};
	target.options.styles = target.options.styles || [];
	const styles = target.options.styles as JsonArray;
	if (!styles.includes(cssImport)) {
		styles.push(cssImport);
	}
}
