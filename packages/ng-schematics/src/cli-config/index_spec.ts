import * as path from "path";

import { DependencyNotFoundException } from "@angular-devkit/core";
import { EmptyTree } from "@angular-devkit/schematics";
import { SchematicTestRunner, UnitTestTree } from "@angular-devkit/schematics/testing";
import { App, FEED_ANGULAR, NPM_ANGULAR, TEMPLATE_MANAGER } from "@igniteui/cli-core";
import { SKIP_AI_CONFIG_ENV } from "@igniteui/angular-templates";
import { SchematicsTemplateManager } from "../SchematicsTemplateManager";

describe("cli-config schematic", () => {
	const collectionPath = path.join(__dirname, "../collection.json");
	const runner: SchematicTestRunner = new SchematicTestRunner("cli-schematics", collectionPath);
	let tree: UnitTestTree;
	const sourceRoot = "src";
	// TODO:
	// TS compiles export * from "./util", __createBinding defines each re-exported name as an accessor descriptor (getter-only, no setter, writable is N/A on accessor descriptors)
	// Require the leaf module directly so spyOn works — cliCore re-exports via __createBinding getter chains
	// (index → util/index → ai-skills), making the property non-writable at the top level.
	// The leaf module's exports object uses plain assignments, which are writable and spyable.
	const aiSkillsModule = require("@igniteui/cli-core/util/ai-skills");

	const ngJsonConfig = {
		projects: {
			testProj: {
				root: "",
				sourceRoot,
				architect: {
					build: {
						options: {
							main: `${sourceRoot}/main.ts`,
							polyfills: `${sourceRoot}/polyfills.ts`,
							scripts: [],
							index: `${sourceRoot}/index.html`
						}
					},
					serve: {},
					test: {}
				}
			}
		},
		version: 1
	};

	const pkgJsonConfig = {
		dependencies: {},
		devDependencies: {},
		peerDependencies: {}
	};

	function createIgPkgJson(igxPkg = NPM_ANGULAR) {
		const filePath = `node_modules/${igxPkg}/package.json`;
		tree.create(filePath, JSON.stringify(pkgJsonConfig));
		const pkgJson = JSON.parse(tree.readContent(filePath));
		const angularCommon = "@angular/common";
		const angularCore = "@angular/core";
		const targetVersion = "^7.0.3";
		pkgJson.peerDependencies[angularCommon] = targetVersion;
		pkgJson.peerDependencies[angularCore] = targetVersion;

		tree.overwrite(filePath, JSON.stringify(pkgJson));
	}

	function populatePkgJson(igxPkg = NPM_ANGULAR) {
		const targetFile = "/package.json";
		const angularCore = "@angular/core";
		const angularCommon = "@angular/common";
		const version = "^6.1.0";
		const pkgJson = JSON.parse(tree.readContent(targetFile));
		pkgJson.dependencies[angularCore] = version;
		pkgJson.dependencies[angularCommon] = version;
		pkgJson.dependencies[igxPkg] = "~7.0.0";
		tree.overwrite(targetFile, JSON.stringify(pkgJson));
	}

	function resetTree() {
		tree.overwrite("/angular.json", JSON.stringify(ngJsonConfig));
		tree.overwrite("/package.json", JSON.stringify(pkgJsonConfig));
		tree.overwrite("/src/index.html",
			`<head>
			 </head>
			 <body>
			 </body>`);
		tree.delete("/ignite-ui-cli.json");
	}

	beforeEach(() => {
		tree = new UnitTestTree(new EmptyTree());
		tree.create("/angular.json", JSON.stringify(ngJsonConfig));
		tree.create("/package.json", JSON.stringify(pkgJsonConfig));
		tree.create("/src/index.html",
			`<head>
			 </head>
			 <body>
			 </body>`);
		createIgPkgJson();
		populatePkgJson();
		const emptyResult = () => ({ found: 0, skipped: 0, failed: 0, details: [], sources: [], notes: [] });
		spyOn(aiSkillsModule, "copyAISkillsToProject").and.callFake(emptyResult);
		spyOn(aiSkillsModule, "copyAgentInstructionFiles").and.callFake(emptyResult);
	});

	it("should set the template manager correctly", async () => {
		await runner.runSchematic("cli-config", {}, tree);
		expect(App.container.get(TEMPLATE_MANAGER)).toBeInstanceOf(SchematicsTemplateManager);
	});

	it("should create an ignite-ui-cli.json file correctly", async () => {
		await runner.runSchematic("cli-config", {}, tree);
		expect(tree.exists("ignite-ui-cli.json")).toBeTruthy();

		const cliJsonData = JSON.parse(tree.readContent("/ignite-ui-cli.json"));
		expect(cliJsonData.project.projectTemplate).toEqual("ng-cli");
	});

	it("should add typography correctly", async () => {
		const targetFile = "/src/index.html";
		await runner.runSchematic("cli-config", {}, tree);

		const content = tree.readContent(targetFile);
		expect(content.includes("<body class=\"ig-typography ig-scrollbar\">")).toBeTruthy();
	});

	it("should add Titillium and Material Icons stylesheets correctly", async () => {
		const targetFile = "/src/index.html";
		await runner.runSchematic("cli-config", {}, tree);

		const content = tree.readContent(targetFile);
		const headContentsRegex = /(?:<head>)([\s\S]*)(?:<\/head>)/;

		expect(headContentsRegex.test(content)).toBeTruthy();
		expect(headContentsRegex.exec(content)!.pop()).toContain("family=Titillium+Web");
		expect(headContentsRegex.exec(content)!.pop()).toContain("family=Material+Icons");
	});

	it("should add Titillium and Material Icons when build options do not have index", async () => {
		const targetFile = "/src/index.html";
		const ngJsonWithoutBuildIndex = {
			projects: {
				testProj: {
					root: "",
					sourceRoot,
					architect: {
						build: {
							options: {
								main: `${sourceRoot}/main.ts`,
								polyfills: `${sourceRoot}/polyfills.ts`,
								scripts: []
							}
						},
						serve: {},
						test: {}
					}
				}
			},
			version: 1
		};

		tree.overwrite("/angular.json", JSON.stringify(ngJsonWithoutBuildIndex));
		await runner.runSchematic("cli-config", {}, tree);

		const content = tree.readContent(targetFile);
		const headContentsRegex = /(?:<head>)([\s\S]*)(?:<\/head>)/;
		expect(headContentsRegex.test(content)).toBeTruthy();
		expect(headContentsRegex.exec(content)!.pop()).toContain("family=Titillium+Web");
		expect(headContentsRegex.exec(content)!.pop()).toContain("family=Material+Icons");
	});

	it("should add Titillium and Material Icons when build index is an object input", async () => {
		const targetFile = "/src/index.html";
		const ngJsonWithIndexObject = {
			projects: {
				testProj: {
					root: "",
					sourceRoot,
					architect: {
						build: {
							options: {
								main: `${sourceRoot}/main.ts`,
								polyfills: `${sourceRoot}/polyfills.ts`,
								scripts: [],
								index: {
									input: `${sourceRoot}/index.html`
								}
							}
						},
						serve: {},
						test: {}
					}
				}
			},
			version: 1
		};

		tree.overwrite("/angular.json", JSON.stringify(ngJsonWithIndexObject));
		await runner.runSchematic("cli-config", {}, tree);

		const content = tree.readContent(targetFile);
		const headContentsRegex = /(?:<head>)([\s\S]*)(?:<\/head>)/;
		expect(headContentsRegex.test(content)).toBeTruthy();
		expect(headContentsRegex.exec(content)!.pop()).toContain("family=Titillium+Web");
		expect(headContentsRegex.exec(content)!.pop()).toContain("family=Material+Icons");
	});

	it("should add the default scss theme correctly", async () => {
		const targetFile = "/src/styles.scss";
		tree.create(targetFile, "");

		await runner.runSchematic("cli-config", {}, tree);

		let content = tree.readContent(targetFile);
		expect(content.includes(`@use "${NPM_ANGULAR}`)).toBeTruthy();

		tree.overwrite(targetFile, "");
		resetTree();
		createIgPkgJson(FEED_ANGULAR);
		populatePkgJson(FEED_ANGULAR);

		await runner.runSchematic("cli-config", {}, tree);
		content = tree.readContent(targetFile);
		expect(content.includes(`@use "${FEED_ANGULAR}`)).toBeTruthy();
	});

	for (const { file, rules } of [
		{ file: "styles.scss", rules: `@use "sass:math";\n@use "config" with (\n  $a: 1\n);` },
		{ file: "styles.scss", rules: `@forward "config";` },
		{ file: "styles.sass", rules: `@use "sass:math"\n@use "config"` }
	]) {
		it(`should add the default theme after the existing rules of ${file}: ${rules.replace(/\s+/g, " ")}`, async () => {
			tree.create(`/src/${file}`, `${rules}\nbody {}\n`);

			await runner.runSchematic("cli-config", {}, tree);

			const content = tree.readContent(`/src/${file}`);
			expect(content.startsWith(`${rules}\n@use "${NPM_ANGULAR}/theming" as *;`)).toBeTrue();
			expect(content.endsWith("@include theme($default-palette);\n\nbody {}\n")).toBeTrue();
		});
	}

	for (const [file, content, expected] of [
		["styles.scss", `@use "a";\n/*\n@use "b";\n*/\nbody {}\n`, `@use "a";THEME\n/*\n@use "b";\n*/\nbody {}\n`],
		["styles.scss", `@use "a" with (\n  $sep: ";",\n  $b: 1\n);\nbody {}\n`, `@use "a" with (\n  $sep: ";",\n  $b: 1\n);THEME\nbody {}\n`],
		["styles.scss", `@use "a"; // note\nbody {}\n`, `@use "a"; // noteTHEME\nbody {}\n`],
		["styles.scss", `@use "a"; /* note\n  continued */\nbody {}\n`, `@use "a"; /* note\n  continued */THEME\nbody {}\n`],
		["styles.sass", `@use "a" with (\n  $b: 1\n)\nbody\n`, `@use "a" with (\n  $b: 1\n)THEME\nbody\n`],
		["styles.sass", `@use "a" with (\n  $map: (x: 1)\n)\nbody\n`, `@use "a" with (\n  $map: (x: 1)\n)THEME\nbody\n`],
		["styles.scss", `@use "a"; @use "b";\nbody {}\n`, `@use "a"; @use "b";THEME\nbody {}\n`],
		["styles.scss", `@use "a";\n  @use "b";\nbody {}\n`, `@use "a";\n  @use "b";THEME\nbody {}\n`],
		["styles.sass", `@use "a" with (\n  $map: (light: (primary: red))\n)\nbody\n`, `@use "a" with (\n  $map: (light: (primary: red))\n)THEME\nbody\n`],
		["styles.sass", `@use "a" with ($map: (x: (y: (z: 1))))\nbody\n`, `@use "a" with ($map: (x: (y: (z: 1))))THEME\nbody\n`],
		["styles.scss", `@use "a" with ($image: url(https://example.com/a.png));\nbody {}\n`, `@use "a" with ($image: url(https://example.com/a.png));THEME\nbody {}\n`],
		["styles.scss", `$background: url(//cdn.example.com/a.png); @use "sass:math";\nbody {}\n`, `$background: url(//cdn.example.com/a.png); @use "sass:math";THEME\nbody {}\n`]
	]) {
		it(`should add the default theme outside comments and @use configurations of ${file}: ${JSON.stringify(content)}`, async () => {
			tree.create(`/src/${file}`, content);

			await runner.runSchematic("cli-config", {}, tree);

			const content2 = tree.readContent(`/src/${file}`);
			const [before, after] = expected.split("THEME");
			expect(content2.startsWith(`${before}\n@use "${NPM_ANGULAR}/theming" as *;`)).toBeTrue();
			expect(content2.endsWith(`@include theme($default-palette);\n${after}`)).toBeTrue();
		});
	}

	it("should add the default css theme to the workspace", async () => {
		const targetFile = "/angular.json";
		expect(tree.exists(targetFile)).toBeTruthy();

		let targetImport = `node_modules/${NPM_ANGULAR}/styles/igniteui-angular.css`;
		await runner.runSchematic("cli-config", {}, tree);
		let workspace = JSON.parse(tree.read("/angular.json")!.toString());

		expect(
			workspace.projects.testProj.architect.build.options.styles.filter(
				(s: string) => s.includes(targetImport)).length
		)
			.toBeGreaterThan(0);
		expect(
			workspace.projects.testProj.architect.test.options.styles.filter(
				(s: string) => s.includes(targetImport)).length
		)
			.toBeGreaterThan(0);

		resetTree();
		createIgPkgJson(FEED_ANGULAR);
		populatePkgJson(FEED_ANGULAR);
		targetImport = `node_modules/${FEED_ANGULAR}/styles/igniteui-angular.css`;

		await runner.runSchematic("cli-config", {}, tree);
		workspace = JSON.parse(tree.read("/angular.json")!.toString());

		expect(
			workspace.projects.testProj.architect.build.options.styles.filter(
				(s: string) => s.includes(targetImport)).length
		)
			.toBeGreaterThan(0);
		expect(
			workspace.projects.testProj.architect.test.options.styles.filter(
				(s: string) => s.includes(targetImport)).length
		)
			.toBeGreaterThan(0);
	});

	it("should not add the default css theme to the workspace if the global styles file is scss", async () => {
		// if the global styles file is scss or sass - the default theme is imported there
		const stylesheet = "/src/styles.scss";
		tree.create(stylesheet, "");
		const targetFile = "/angular.json";
		expect(tree.exists(targetFile)).toBeTruthy();

		await runner.runSchematic("cli-config", {}, tree);
		const workspace = JSON.parse(tree.read("/angular.json")!.toString());

		// the schematic creates the hierarchy that leads to the styles object within the workspace,
		// providing that it is not already present
		expect(workspace.projects.testProj.architect.build.styles).toBeUndefined();
		expect(workspace.projects.testProj.architect.test.styles).toBeUndefined();
	});

	it("should add the default sass theme correctly", async () => {
		const targetFile = "/src/styles.sass";
		tree.create(targetFile, "");

		await runner.runSchematic("cli-config", {}, tree);

		let content = tree.readContent(targetFile);
		expect(content.includes(`@use "${NPM_ANGULAR}`)).toBeTruthy();

		tree.overwrite(targetFile, "");
		resetTree();
		createIgPkgJson(FEED_ANGULAR);
		populatePkgJson(FEED_ANGULAR);

		await runner.runSchematic("cli-config", {}, tree);
		content = tree.readContent(targetFile);
		expect(content.includes(`@use "${FEED_ANGULAR}`)).toBeTruthy();
	});

	it("should add BrowserAnimationsModule to app-module.ts", async () => {
		const moduleContent =
`import { NgModule } from '@angular/core';
@NgModule({
	imports: []
})
export class AppModule {
}
`;

		const moduleContentAfterSchematic =
`import { NgModule } from '@angular/core';
import { BrowserAnimationsModule } from "@angular/platform-browser/animations";
@NgModule({
	imports: [BrowserAnimationsModule]
})
export class AppModule {
}
`;
		const targetFile = "./src/app/app-module.ts";
		tree.create(targetFile, moduleContent);

		await runner.runSchematic("cli-config", {}, tree);
		const content = tree.readContent(targetFile);
		expect(content.replace(/\r\n/g, "\n")).toEqual(moduleContentAfterSchematic.replace(/\r\n/g, "\n"));
	});

	it("should add provideAnimations to app.config.ts", async () => {
		const moduleContent =
`import { ApplicationConfig } from '@angular/core';
import { provideRouter } from '@angular/router';
import { routes } from './app.routes';

export const appConfig: ApplicationConfig = {
	providers: [provideRouter(routes)]
};
`;

		const moduleContentAfterSchematic =
`import { ApplicationConfig } from '@angular/core';
import { provideRouter } from '@angular/router';
import { routes } from './app.routes';
import { provideAnimations } from "@angular/platform-browser/animations";

export const appConfig: ApplicationConfig = {
	providers: [provideRouter(routes), provideAnimations()]
};
`;
		const targetFile = "./src/app/app.config.ts";
		tree.create(targetFile, moduleContent);

		await runner.runSchematic("cli-config", {}, tree);
		const content = tree.readContent(targetFile);
		expect(content.replace(/\r\n/g, "\n")).toEqual(moduleContentAfterSchematic.replace(/\r\n/g, "\n"));
	});

	it("should NOT add provideAnimations to app.config.ts if it already exists", async () => {
		const moduleContent =
`import { ApplicationConfig } from '@angular/core';
import { provideRouter } from '@angular/router';
import { routes } from './app.routes';
import { provideAnimations } from "@angular/platform-browser/animations";

export const appConfig: ApplicationConfig = {
	providers: [provideRouter(routes), provideAnimations()]
};
`;
		const targetFile = "./src/app/app.config.ts";
		tree.create(targetFile, moduleContent);

		await runner.runSchematic("cli-config", {}, tree);
		const content = tree.readContent(targetFile);
		expect(content.replace(/\r\n/g, "\n")).toEqual(moduleContent.replace(/\r\n/g, "\n"));
	});

	it("should properly display the dependency mismatch warning", async () => {
		const warns: string[] = [];
		runner.logger.subscribe(entry => {
			if (entry.level === "warn") {
				warns.push(entry.message);
			}
		});
		await runner.runSchematic("cli-config", {}, tree);
		let pattern = new RegExp(`WARNING Version mismatch detected - ${NPM_ANGULAR}`);
		expect(warns).toContain(jasmine.stringMatching(pattern));

		resetTree();
		createIgPkgJson(FEED_ANGULAR);
		populatePkgJson(FEED_ANGULAR);
		pattern = new RegExp(`WARNING Version mismatch detected - ${FEED_ANGULAR}`);

		await runner.runSchematic("cli-config", {}, tree);
		expect(warns).toContain(jasmine.stringMatching(pattern));
	});

	describe("dependency version check", () => {
		const warnings = () => {
			const warns: string[] = [];
			runner.logger.subscribe(entry => {
				if (entry.level === "warn") {
					warns.push(entry.message);
				}
			});
			return warns;
		};

		const setPkgJson = (pkgJson: object) => tree.overwrite("/package.json", JSON.stringify(pkgJson));

		it("should not warn when the project Angular version satisfies the peer dependencies", async () => {
			const warns = warnings();
			setPkgJson({ dependencies: { "@angular/core": "^7.0.3", "@angular/common": "^7.0.3" } });

			await runner.runSchematic("cli-config", {}, tree);

			expect(warns).not.toContain(jasmine.stringMatching(/Version mismatch/));
		});

		it("should read Angular versions from devDependencies and peerDependencies", async () => {
			const warns = warnings();
			setPkgJson({
				dependencies: {},
				devDependencies: { "@angular/core": "^6.0.0" },
				peerDependencies: { "@angular/common": "^6.0.0" }
			});

			await runner.runSchematic("cli-config", {}, tree);

			expect(warns).toContain(jasmine.stringMatching(/Version mismatch detected/));
		});

		it("should handle a package.json without devDependencies and peerDependencies", async () => {
			const warns = warnings();
			setPkgJson({ dependencies: { "@angular/core": "^6.0.0", "@angular/common": "^6.0.0" } });

			await runner.runSchematic("cli-config", {}, tree);

			expect(warns).toContain(jasmine.stringMatching(/Version mismatch detected/));
		});

		it("should fail when Angular is not a dependency", async () => {
			setPkgJson({ dependencies: {} });

			await expectAsync(runner.runSchematic("cli-config", {}, tree))
				.toBeRejectedWithError(DependencyNotFoundException);
		});
	});

	it("should schedule the ai-config schematic task", async () => {
		await runner.runSchematic("cli-config", {}, tree);

		const taskOptions = runner.tasks.map(task => task.options);
		expect(taskOptions).toContain(jasmine.objectContaining({ name: "ai-config" }));
	});

	it("should not schedule the ai-config schematic task when the project scaffold runs its own", async () => {
		process.env[SKIP_AI_CONFIG_ENV] = "true";
		try {
			await runner.runSchematic("cli-config", {}, tree);
		} finally {
			delete process.env[SKIP_AI_CONFIG_ENV];
		}

		const taskOptions = runner.tasks.map(task => task.options);
		expect(taskOptions).not.toContain(jasmine.objectContaining({ name: "ai-config" }));
	});


	describe("ai-config schematic", () => {
		const mcpFilePath = "/.mcp.json";

		it("should call copyAISkillsToProject with claude and generic defaults when no options", async () => {
			await runner.runSchematic("ai-config", {}, tree);

			expect(aiSkillsModule.copyAISkillsToProject).toHaveBeenCalledTimes(1);
			expect(aiSkillsModule.copyAISkillsToProject).toHaveBeenCalledWith(["claude", "generic"], "angular");
			expect(aiSkillsModule.copyAgentInstructionFiles).toHaveBeenCalledWith(["claude", "generic"], "angular");
		});

		it("should create .mcp.json with stdio igniteui and angular-cli servers when file does not exist", async () => {
			await runner.runSchematic("ai-config", { assistants: ["generic"] }, tree);

			expect(tree.exists(mcpFilePath)).toBeTruthy();
			const content = JSON.parse(tree.readContent(mcpFilePath));
			expect(content.mcpServers["igniteui-cli"]).toEqual({ type: "stdio", command: "npx", args: ["-y", "@igniteui/mcp-server"] });
			expect(content.mcpServers["igniteui-theming"]).toEqual({ type: "stdio", command: "npx", args: ["-y", "igniteui-theming", "igniteui-theming-mcp"] });
			expect(content.mcpServers["angular-cli"]).toEqual({ type: "stdio", command: "npx", args: ["-y", "@angular/cli", "mcp"] });
		});

		it("should start the docs server through the project's CLI when package.json lists igniteui-cli", async () => {
			const pkgJson = JSON.parse(tree.readContent("/package.json"));
			pkgJson.devDependencies["igniteui-cli"] = "~15.8.2";
			tree.overwrite("/package.json", JSON.stringify(pkgJson));

			await runner.runSchematic("ai-config", { assistants: ["generic"] }, tree);

			const content = JSON.parse(tree.readContent(mcpFilePath));
			expect(content.mcpServers["igniteui-cli"]).toEqual({ type: "stdio", command: "npx", args: ["-y", "igniteui-cli", "mcp"] });
			expect(content.mcpServers["igniteui-theming"]).toEqual({ type: "stdio", command: "npx", args: ["-y", "igniteui-theming", "igniteui-theming-mcp"] });
		});

		it("should add all three servers to existing .mcp.json that has no servers", async () => {
			tree.create(mcpFilePath, JSON.stringify({ mcpServers: {} }));

			await runner.runSchematic("ai-config", { assistants: ["generic"] }, tree);

			const content = JSON.parse(tree.readContent(mcpFilePath));
			expect(content.mcpServers["igniteui-cli"]).toEqual({ type: "stdio", command: "npx", args: ["-y", "@igniteui/mcp-server"] });
			expect(content.mcpServers["igniteui-theming"]).toEqual({ type: "stdio", command: "npx", args: ["-y", "igniteui-theming", "igniteui-theming-mcp"] });
			expect(content.mcpServers["angular-cli"]).toEqual({ type: "stdio", command: "npx", args: ["-y", "@angular/cli", "mcp"] });
		});

		it("should add all three servers to an existing .mcp.json that holds no JSON object", async () => {
			tree.create(mcpFilePath, "// todo\n");

			await runner.runSchematic("ai-config", { assistants: ["vscode"] }, tree);

			const content = JSON.parse(tree.readContent(mcpFilePath));
			expect(content.mcpServers["igniteui-cli"]).toEqual({ type: "stdio", command: "npx", args: ["-y", "@igniteui/mcp-server"] });
			expect(content.mcpServers["igniteui-theming"]).toEqual({ type: "stdio", command: "npx", args: ["-y", "igniteui-theming", "igniteui-theming-mcp"] });
			expect(content.mcpServers["angular-cli"]).toEqual({ type: "stdio", command: "npx", args: ["-y", "@angular/cli", "mcp"] });
		});

		it("should leave an existing .mcp.json with syntax errors unchanged", async () => {
			const broken = "{ \"mcpServers\": {";
			tree.create(mcpFilePath, broken);
			const warnings: string[] = [];
			const subscription = runner.logger.subscribe(entry => {
				if (entry.level === "warn") {
					warnings.push(entry.message);
				}
			});

			await runner.runSchematic("ai-config", { assistants: ["vscode"] }, tree);
			subscription.unsubscribe();

			expect(tree.readContent(mcpFilePath)).toBe(broken);
			expect(warnings.some(w => w.includes(".mcp.json") && w.includes("syntax errors"))).toBe(true);
		});

		it("should add missing servers when only some are already present", async () => {
			tree.create(mcpFilePath, JSON.stringify({
				mcpServers: {
					"igniteui-cli": { command: "npx", args: ["-y", "@igniteui/mcp-server"] }
				}
			}));

			await runner.runSchematic("ai-config", { assistants: ["generic"] }, tree);

			const content = JSON.parse(tree.readContent(mcpFilePath));
			expect(content.mcpServers["igniteui-cli"]).toEqual({ type: "stdio", command: "npx", args: ["-y", "@igniteui/mcp-server"] });
			expect(content.mcpServers["igniteui-theming"]).toEqual({ type: "stdio", command: "npx", args: ["-y", "igniteui-theming", "igniteui-theming-mcp"] });
			expect(content.mcpServers["angular-cli"]).toEqual({ type: "stdio", command: "npx", args: ["-y", "@angular/cli", "mcp"] });
		});

		it("should not modify .mcp.json if all servers are already present", async () => {
			const existing = {
				mcpServers: {
					"igniteui-cli": { type: "stdio", command: "npx", args: ["-y", "@igniteui/mcp-server"] },
					"igniteui-theming": { type: "stdio", command: "npx", args: ["-y", "igniteui-theming", "igniteui-theming-mcp"] },
					"angular-cli": { type: "stdio", command: "npx", args: ["-y", "@angular/cli", "mcp"] }
				}
			};
			tree.create(mcpFilePath, JSON.stringify(existing));

			await runner.runSchematic("ai-config", { assistants: ["generic"] }, tree);

			const content = JSON.parse(tree.readContent(mcpFilePath));
			expect(content).toEqual(existing);
		});

		it("should preserve existing servers when adding new ones", async () => {
			tree.create(mcpFilePath, JSON.stringify({
				mcpServers: {
					"other-server": { command: "node", args: ["server.js"] }
				}
			}));

			await runner.runSchematic("ai-config", { assistants: ["generic"] }, tree);

			const content = JSON.parse(tree.readContent(mcpFilePath));
			expect(content.mcpServers["other-server"]).toEqual({ command: "node", args: ["server.js"] });
			expect(content.mcpServers["igniteui-cli"]).toBeDefined();
			expect(content.mcpServers["igniteui-theming"]).toBeDefined();
			expect(content.mcpServers["angular-cli"]).toBeDefined();
		});

		it("should pass agents when agents option is provided", async () => {
			await runner.runSchematic("ai-config", { agents: ["cursor"] }, tree);

			expect(aiSkillsModule.copyAISkillsToProject).toHaveBeenCalledWith(["cursor"], "angular");
			expect(aiSkillsModule.copyAgentInstructionFiles).toHaveBeenCalledWith(["cursor"], "angular");
		});

		it("should pass agents for copilot agents", async () => {
			await runner.runSchematic("ai-config", { agents: ["copilot"] }, tree);

			expect(aiSkillsModule.copyAISkillsToProject).toHaveBeenCalledWith(["copilot"], "angular");
			expect(aiSkillsModule.copyAgentInstructionFiles).toHaveBeenCalledWith(["copilot"], "angular");
		});

		it("should pass agents for generic agents", async () => {
			await runner.runSchematic("ai-config", { agents: ["generic"] }, tree);

			expect(aiSkillsModule.copyAISkillsToProject).toHaveBeenCalledWith(["generic"], "angular");
			expect(aiSkillsModule.copyAgentInstructionFiles).toHaveBeenCalledWith(["generic"], "angular");
		});

		it("should log the notes on copies an earlier version wrote", async () => {
			(aiSkillsModule.copyAISkillsToProject as jasmine.Spy).and.returnValue({ notes: ["skills note"] });
			(aiSkillsModule.copyAgentInstructionFiles as jasmine.Spy).and.returnValue({ notes: ["instructions note"] });
			const messages: string[] = [];
			runner.logger.subscribe(entry => entry.level === "info" && messages.push(entry.message));

			await runner.runSchematic("ai-config", { agents: ["generic"], assistants: ["none"] }, tree);

			expect(messages).toEqual(["skills note", "instructions note"]);
		});

		it("should configure multiple agents", async () => {
			await runner.runSchematic("ai-config", { agents: ["claude", "cursor"] }, tree);

			expect(aiSkillsModule.copyAISkillsToProject).toHaveBeenCalledTimes(1);
			expect(aiSkillsModule.copyAISkillsToProject).toHaveBeenCalledWith(["claude", "cursor"], "angular");
			expect(aiSkillsModule.copyAgentInstructionFiles).toHaveBeenCalledWith(["claude", "cursor"], "angular");
		});

		it("should write .mcp.json, not .vscode/mcp.json, for the vscode assistant", async () => {
			await runner.runSchematic("ai-config", { assistants: ["vscode"] }, tree);

			expect(tree.exists("/.vscode/mcp.json")).toBeFalse();
			const content = JSON.parse(tree.readContent(mcpFilePath));
			expect(content.servers).toBeUndefined();
			expect(content.mcpServers["igniteui-cli"]).toEqual({ type: "stdio", command: "npx", args: ["-y", "@igniteui/mcp-server"] });
		});

		it("should leave an existing .vscode/mcp.json as it is", async () => {
			const legacy = JSON.stringify({ servers: { "igniteui-cli": { command: "npx", args: ["-y", "igniteui-cli", "mcp"] } } });
			tree.create("/.vscode/mcp.json", legacy);
			const messages: string[] = [];
			runner.logger.subscribe(entry => entry.level === "info" && messages.push(entry.message));

			await runner.runSchematic("ai-config", { assistants: ["vscode", "generic"] }, tree);

			expect(tree.readContent("/.vscode/mcp.json")).toBe(legacy);
			expect(JSON.parse(tree.readContent(mcpFilePath)).mcpServers["angular-cli"]).toBeDefined();
			expect(messages).toEqual([
				"VS Code reads .mcp.json, so the vscode assistant now writes it instead of .vscode/mcp.json.",
				".vscode/mcp.json lists Ignite UI MCP servers, but VS Code reads it only in its deprecated Local harness. " +
					"Remove the Ignite UI servers from .vscode/mcp.json: .mcp.json lists them too."
			]);
		});

		it("should name the schematic in the .vscode/mcp.json note when .mcp.json does not list the servers", async () => {
			tree.create("/.vscode/mcp.json", JSON.stringify({ servers: { "igniteui-theming": { command: "npx", args: [] } } }));
			const messages: string[] = [];
			runner.logger.subscribe(entry => entry.level === "info" && messages.push(entry.message));

			await runner.runSchematic("ai-config", { assistants: ["cursor"] }, tree);

			expect(messages).toEqual([jasmine.stringContaining(
				"Run: ng g @igniteui/angular-schematics:ai-config --assistants generic.")]);
		});

		it("should not print the .vscode/mcp.json note when assistants is none", async () => {
			tree.create("/.vscode/mcp.json", JSON.stringify({ servers: { "igniteui-theming": { command: "npx", args: [] } } }));
			const messages: string[] = [];
			runner.logger.subscribe(entry => entry.level === "info" && messages.push(entry.message));

			await runner.runSchematic("ai-config", { assistants: ["none"] }, tree);

			expect(messages).toEqual([]);
		});

		it("should write to .cursor/mcp.json with mcpServers key when assistant is cursor", async () => {
			await runner.runSchematic("ai-config", { assistants: ["cursor"] }, tree);

			const filePath = "/.cursor/mcp.json";
			expect(tree.exists(filePath)).toBeTruthy();
			const content = JSON.parse(tree.readContent(filePath));
			expect(content.mcpServers).toBeDefined();
			expect(content.mcpServers["igniteui-cli"]).toEqual({ command: "npx", args: ["-y", "@igniteui/mcp-server"] });
			expect(content.mcpServers["angular-cli"]).toEqual({ command: "npx", args: ["-y", "@angular/cli", "mcp"] });
			expect(content.servers).toBeUndefined();
		});

		for (const assistant of ["antigravity", "gemini"]) {
			it(`should write .agents/mcp_config.json and .gemini/settings.json when assistant is ${assistant}`, async () => {
				const messages: string[] = [];
				runner.logger.subscribe(entry => entry.level === "info" && messages.push(entry.message));

				await runner.runSchematic("ai-config", { assistants: [assistant] }, tree);

				for (const filePath of ["/.agents/mcp_config.json", "/.gemini/settings.json"]) {
					const content = JSON.parse(tree.readContent(filePath));
					expect(content.mcpServers["igniteui-cli"]).withContext(filePath).toEqual({ command: "npx", args: ["-y", "@igniteui/mcp-server"] });
					expect(content.mcpServers["angular-cli"]).withContext(filePath).toEqual({ command: "npx", args: ["-y", "@angular/cli", "mcp"] });
				}
				expect(messages).toEqual(assistant === "gemini"
					? ["Google moves Gemini CLI users to Antigravity, so the gemini assistant now configures Antigravity: " +
						"it writes .agents/mcp_config.json as well as .gemini/settings.json."]
					: []);
			});
		}

		it("should name the schematic in the note on a .gemini/settings.json whose servers .agents/mcp_config.json lacks", async () => {
			tree.create("/.gemini/settings.json", JSON.stringify({ mcpServers: { "igniteui-theming": { command: "npx", args: [] } } }));
			const messages: string[] = [];
			runner.logger.subscribe(entry => entry.level === "info" && messages.push(entry.message));

			await runner.runSchematic("ai-config", { assistants: ["generic"] }, tree);

			expect(messages).toEqual([
				".gemini/settings.json lists Ignite UI MCP servers, but Antigravity reads them from .agents/mcp_config.json, " +
					"which doesn't exist. Run: ng g @igniteui/angular-schematics:ai-config --assistants antigravity."
			]);
		});

		it("should pass the antigravity and gemini agents", async () => {
			await runner.runSchematic("ai-config", { agents: ["antigravity", "gemini"] }, tree);

			expect(aiSkillsModule.copyAISkillsToProject).toHaveBeenCalledWith(["antigravity", "gemini"], "angular");
			expect(aiSkillsModule.copyAgentInstructionFiles).toHaveBeenCalledWith(["antigravity", "gemini"], "angular");
		});

		it("should not copy agent files when agents is none", async () => {
			await runner.runSchematic("ai-config", { agents: ["none"] }, tree);

			expect(aiSkillsModule.copyAISkillsToProject).toHaveBeenCalledWith([], "angular");
			expect(aiSkillsModule.copyAgentInstructionFiles).toHaveBeenCalledWith([], "angular");
		});

		it("should not write MCP config when assistants is none", async () => {
			await runner.runSchematic("ai-config", { assistants: ["none"] }, tree);

			expect(tree.exists(mcpFilePath)).toBeFalse();
			expect(tree.exists("/.vscode/mcp.json")).toBeFalse();
			expect(tree.exists("/.cursor/mcp.json")).toBeFalse();
		});

		it("should write to .mcp.json when assistant is claude-code", async () => {
			await runner.runSchematic("ai-config", { assistants: ["generic"] }, tree);

			const filePath = "/.mcp.json";
			expect(tree.exists(filePath)).toBeTruthy();
			const content = JSON.parse(tree.readContent(filePath));
			expect(content.mcpServers["igniteui-cli"]).toBeDefined();
			expect(content.mcpServers["angular-cli"]).toBeDefined();
		});
	});
});
