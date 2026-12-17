import { Tree } from "@angular-devkit/schematics";
import { SchematicTestRunner } from "@angular-devkit/schematics/testing";
import {
	App, BaseTemplate, Config, GoogleAnalytics, PackageManager, ProjectConfig, ProjectLibrary, ProjectTemplate, Template,
	TEMPLATE_MANAGER, Util
} from "@igniteui/cli-core";
import * as fs from "fs";
import * as path from "path";
import { default as addCmd } from "../../../cli/lib/commands/add";
import { TemplateManager } from "../../../cli/lib/TemplateManager";
import { SchematicsPromptSession } from "../prompt/SchematicsPromptSession";
import { SchematicsTemplateManager } from "../SchematicsTemplateManager";

const os = require("os");

const collectionPath = path.join(__dirname, "../collection.json");

describe("component", () => {
	let runner: SchematicTestRunner;
	let mockTemplate: Template;
	let mockLib: ProjectLibrary;
	let projLibSpy: jasmine.Spy;

	function createMocks(packages: string[]) {
		const mockBaseTemplate: BaseTemplate = {
			id: "mock-template-id",
			name: "mock-template",
			description: "A mock template",
			delimiters: {
				content: { start: "{{", end: "}}" },
				path: { start: "[[", end: "]]" }
			},
			dependencies: ["mock-dependency"],
			framework: "angular",
			projectType: "ts",
			hasExtraConfiguration: true,
			isHidden: false,
			// no template folders, so the schematic doesn't resolve real files
			templatePaths: [],
			generateConfig: jasmine.createSpy().and.returnValue({}),
			getExtraConfiguration: jasmine.createSpy().and.returnValue([]),
			setExtraConfiguration: jasmine.createSpy()
		};

		const mockProjectTemplate: ProjectTemplate = {
			...mockBaseTemplate,
			installModules: jasmine.createSpy().and.callFake(() => {}),
			upgradeIgniteUIPackages: jasmine.createSpy().and.returnValue(Promise.resolve(true))
		};

		mockTemplate = {
			...mockBaseTemplate,
			components: ["mock-component"],
			controlGroup: "mock-group",
			listInComponentTemplates: true,
			listInCustomTemplates: true,
			packages,
			registerInProject: jasmine.createSpy(),
		};

		const mockComponent = {
			name: "mock-component",
			description: "A mock component",
			group: "mock-group",
			groupPriority: 1,
			templates: [mockTemplate]
		};

		mockLib = {
			name: "mock-library",
			themes: ["mock-theme"],
			components: [mockComponent],
			projectIds: ["another-mock"],
			projects: [mockProjectTemplate],
			templates: [mockTemplate],
			projectType: "ts",
			generateTemplateFolderPath: "/path/to/templates",
			getCustomTemplateNames: jasmine.createSpy().and.returnValue([]),
			getTemplateByName: jasmine.createSpy().and.returnValue(mockTemplate),
			getTemplateById: jasmine.createSpy().and.returnValue(mockTemplate),
			getComponentByName: jasmine.createSpy().and.returnValue(mockComponent),
			getComponentGroupNames: jasmine.createSpy().and.returnValue(["mock-group"]),
			getComponentsByGroup: jasmine.createSpy().and.returnValue([mockComponent]),
			getComponentGroups: jasmine.createSpy().and.returnValue([{
				name: "mock-group",
				description: "A mock component group"
			}]),
			getCustomTemplates: jasmine.createSpy().and.returnValue([mockTemplate]),
			getProject: jasmine.createSpy().and.returnValue(mockProjectTemplate),
			hasProject: jasmine.createSpy().and.returnValue(false),
			hasTemplate: jasmine.createSpy().and.returnValue(true),
			registerTemplate: jasmine.createSpy()
		};

		projLibSpy = spyOn(SchematicsTemplateManager.prototype, "getProjectLibrary").and.returnValue(mockLib);
	}

	function createTree(dependencies: { [name: string]: string } = {}): Tree {
		const tree = Tree.empty();
		tree.create("package.json", JSON.stringify({ dependencies }));
		return tree;
	}

	beforeEach(() => {
		runner = new SchematicTestRunner("schematics", collectionPath);
		spyOn(GoogleAnalytics, "post");
		spyOn(ProjectConfig, "getConfig").and.returnValue({ customTemplates: [], project: { theme: "Custom" } } as unknown as Config);
	});

	it("generates and registers the template when called with arguments", async () => {
		createMocks([]);

		const state = await runner.runSchematic("component",
			{ name: "my-combo", template: "combo", skipRoute: false }, createTree());

		expect(projLibSpy).toHaveBeenCalledWith("angular", "igx-ts");
		expect(mockLib.hasTemplate).toHaveBeenCalledWith("combo");
		expect(mockLib.getTemplateById).toHaveBeenCalledWith("combo");
		expect(mockTemplate.generateConfig).toHaveBeenCalledWith("my-combo", {});
		expect(mockTemplate.registerInProject).toHaveBeenCalledWith("", "my-combo", { skipRoute: false, modulePath: undefined });
		expect(runner.tasks).toEqual([]);
		expect(JSON.parse(state.readContent("/package.json"))).toEqual({ dependencies: {} });
	});

	it("passes skipRoute and module to registerInProject", async () => {
		createMocks([]);

		await runner.runSchematic("component",
			{ name: "my-combo", template: "combo", skipRoute: true, module: "app.module.ts" }, createTree());

		expect(mockTemplate.registerInProject).toHaveBeenCalledWith("", "my-combo", { skipRoute: true, modulePath: "app.module.ts" });
	});

	it("throws for an unknown template", async () => {
		createMocks([]);
		(mockLib.hasTemplate as jasmine.Spy).and.returnValue(false);

		await expectAsync(runner.runSchematic("component", { name: "my-combo", template: "unknown" }, createTree()))
			.toBeRejectedWithError(/template with id 'unknown' not found/);
		expect(mockTemplate.registerInProject).not.toHaveBeenCalled();
	});

	it("adds missing template packages to package.json and schedules install", async () => {
		createMocks(["igniteui-angular-charts@~19.0.0", "@scope/pkg"]);

		const state = await runner.runSchematic("component",
			{ name: "my-chart", template: "chart" }, createTree({ "existing": "^1.0.0" }));

		expect(JSON.parse(state.readContent("/package.json")).dependencies).toEqual({
			"existing": "^1.0.0",
			"igniteui-angular-charts": "~19.0.0",
			"@scope/pkg": "*"
		});
		expect(runner.tasks.map(t => t.name)).toEqual(["node-package"]);
	});

	it("does not touch package.json or install when packages are already present", async () => {
		createMocks(["igniteui-angular-charts@~19.0.0"]);
		const original = JSON.stringify({ dependencies: { "igniteui-angular-charts": "^18.0.0" } });
		const tree = Tree.empty();
		tree.create("package.json", original);

		const state = await runner.runSchematic("component", { name: "my-chart", template: "chart" }, tree);

		expect(state.readContent("/package.json")).toEqual(original);
		expect(runner.tasks).toEqual([]);
	});

	it("runs the prompt session and schedules start when no template is given", async () => {
		createMocks([]);
		const loopSpy = spyOn(SchematicsPromptSession.prototype, "chooseActionLoop").and.returnValue(Promise.resolve());

		await runner.runSchematic("component", { name: "my-combo" }, createTree());

		expect(loopSpy).toHaveBeenCalledWith(mockLib);
		expect(mockTemplate.registerInProject).not.toHaveBeenCalled();
		expect(runner.tasks.map(t => t.name)).toEqual(["run-schematic"]);
	});

	it("generates a template chosen in the prompt session, keeping its prototype methods", async () => {
		createMocks([]);
		// like the real templates: methods on the prototype, which a `structuredClone` of the schematic options drops
		class ClassTemplate {
			public id = "grid";
			public name = "Grid";
			public hasExtraConfiguration = false;
			public templatePaths: string[] = [];
			public packages = ["igniteui-angular-charts@~19.0.0"];
			public generateConfig(_name: string, _options: {}) { return {}; }
			public registerInProject(_path: string, _name: string, _options: {}) { }
		}
		const generateSpy = spyOn(ClassTemplate.prototype, "generateConfig").and.callThrough();
		const registerSpy = spyOn(ClassTemplate.prototype, "registerInProject");
		spyOn(SchematicsPromptSession.prototype, "chooseActionLoop").and.callFake(async function (this: any) {
			spyOn(this, "chooseTemplateName").and.resolveTo("my-grid");
			expect(await this.templateSelectedTask()(undefined, { template: new ClassTemplate() })).toBe(true);
		});

		const state = await runner.runSchematic("component", { name: "my-grid" }, createTree());

		expect(generateSpy).toHaveBeenCalledWith("my-grid", {});
		expect(registerSpy).toHaveBeenCalledWith("", "my-grid", { skipRoute: false, modulePath: undefined });
		expect(JSON.parse(state.readContent("/package.json")).dependencies).toEqual({ "igniteui-angular-charts": "~19.0.0" });
	});
});

describe("component from a registry", () => {
	const REGISTRY_URL = "https://templates.example/r/{name}.json";
	const png = [0x89, 0x50, 0x4e, 0x47, 0, 255];
	const componentSource = [
		"import { Component } from '@angular/core';",
		"",
		"@Component({",
		"  selector: 'app-<%=filePrefix%>',",
		"  templateUrl: './<%=filePrefix%>.html',",
		"  imports: []",
		"})",
		"export class <%=ClassName%> {}",
		""
	].join("\n");
	const item = (extra: object = {}) => ({
		id: "orders-grid",
		name: "Orders grid",
		description: "A grid of orders",
		framework: "angular",
		projectType: "igx-ts",
		version: "1.2.0",
		packages: ["@acme/orders-ui@~2.0.0"],
		dependencies: [{ import: "IgxGridComponent", from: "<%=igxPackage%>", standalone: true }],
		files: [
			{ path: "src/app/__path__/__filePrefix__.ts", content: componentSource },
			{ path: "src/app/__path__/__filePrefix__.html", content: "<% require('child_process').execSync('exit 1') %><%=name%> <%= 1 + 1 %>" },
			{ path: "src/assets/orders.png", content: Buffer.from(png).toString("base64"), encoding: "base64" }
		],
		...extra
	});

	let runner: SchematicTestRunner;
	let home: string;
	let served: { [url: string]: unknown };
	let analytics: jasmine.Spy;

	function createTree(config: object | null = { project: { framework: "angular", projectType: "igx-ts" }, registries: { "@acme": REGISTRY_URL } }): Tree {
		const tree = Tree.empty();
		tree.create("package.json", JSON.stringify({ dependencies: { "igniteui-angular": "^21.0.0" } }));
		tree.create("src/app/app.routes.ts", "import { Routes } from '@angular/router';\n\nexport const routes: Routes = [];\n");
		if (config) {
			tree.create("ignite-ui-cli.json", JSON.stringify(config));
		}
		return tree;
	}
	const run = (tree: Tree, options: object = {}) =>
		runner.runSchematic("component", { template: "@acme/orders-grid", name: "Open Orders", yes: true, ...options }, tree);

	beforeEach(() => {
		runner = new SchematicTestRunner("schematics", collectionPath);
		home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ig-registry-ng-")));
		spyOn(os, "homedir").and.returnValue(home);
		served = { "https://templates.example/r/orders-grid.json": item() };
		spyOn(globalThis, "fetch").and.callFake(async (url: any) => served[url] !== undefined
			? new Response(JSON.stringify(served[url]))
			: new Response("", { status: 404 }));
		analytics = spyOn(GoogleAnalytics, "post");
	});

	afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

	it("creates the files in the tree, registers the route and updates package.json", async () => {
		const state = await run(createTree());

		const added = state.readContent("/src/app/open-orders/open-orders.ts");
		expect(added).toContain("export class OpenOrders {");
		expect(added).toContain("import { IgxGridComponent } from 'igniteui-angular';");
		expect(added).toMatch(/imports: \[\s*IgxGridComponent\s*\]/);
		expect([...state.read("/src/assets/orders.png")!]).toEqual(png);
		expect(state.readContent("/src/app/app.routes.ts")).toContain("path: 'open-orders'");
		expect(JSON.parse(state.readContent("/package.json")).dependencies["@acme/orders-ui"]).toBe("~2.0.0");
		expect(JSON.parse(state.readContent("/ignite-ui-cli.json")).project.registryItems)
			.toEqual([{ id: "@acme/orders-grid", version: "1.2.0", name: "Open Orders" }]);
		expect(runner.tasks.map(t => t.name)).toEqual(["node-package"]);
	});

	it("writes template blocks as text and evaluates nothing", async () => {
		const state = await run(createTree());

		expect(state.readContent("/src/app/open-orders/open-orders.html"))
			.toBe("<% require('child_process').execSync('exit 1') %>Open Orders <%= 1 + 1 %>");
	});

	it("does not send the template or the file name to analytics", async () => {
		await run(createTree(), { name: "Secret Name" });

		const sent = JSON.stringify(analytics.calls.allArgs());
		expect(sent).toContain("registry template");
		for (const text of ["orders-grid", "@acme", "Secret", "secret-name", "templates.example", "Orders grid"]) {
			expect(sent).withContext(text).not.toContain(text);
		}
	});

	it("fails and leaves the tree as it was when a target exists", async () => {
		const tree = createTree();
		tree.create("src/assets/orders.png", "mine");

		await expectAsync(run(tree)).toBeRejectedWithError(/src\/assets\/orders.png already exists/);
		expect(tree.exists("src/app/open-orders/open-orders.ts")).toBeFalse();
		expect(tree.readText("src/assets/orders.png")).toBe("mine");
		expect(tree.readText("src/app/app.routes.ts")).not.toContain("open-orders");
	});

	it("creates the allowed dot files and keeps the ones the project has", async () => {
		served["https://templates.example/r/orders-grid.json"] = item({
			files: [
				...item().files,
				{ path: ".env.example", content: "theirs" },
				{ path: ".github/ISSUE_TEMPLATE/bug.md", content: "Bug in <%=ClassName%>" }
			]
		});
		const tree = createTree();
		tree.create(".env.example", "mine");
		const state = await run(tree);

		expect(state.readContent("/.env.example")).toBe("mine");
		expect(state.readContent("/.github/ISSUE_TEMPLATE/bug.md")).toBe("Bug in OpenOrders");
		expect(state.exists("/src/app/open-orders/open-orders.ts")).toBeTrue();

		served["https://templates.example/r/orders-grid.json"] =
			item({ files: [...item().files, { path: ".github/workflows/ci.yml", content: "on: push" }] });
		await expectAsync(run(createTree())).toBeRejectedWithError(/file path that is not allowed/);
	});

	it("adds the files to a project without ignite-ui-cli.json and skips the record", async () => {
		fs.writeFileSync(path.join(home, "ignite-ui-cli.json"), JSON.stringify({ registries: { "@acme": REGISTRY_URL } }));
		const state = await run(createTree(null));

		expect(state.exists("/src/app/open-orders/open-orders.ts")).toBeTrue();
		expect(state.exists("/ignite-ui-cli.json")).toBeFalse();
	});

	it("writes to the tree only, so a dry run leaves the project alone", async () => {
		const cwdBefore = fs.readdirSync(process.cwd()).sort();
		await run(createTree());

		expect(fs.readdirSync(process.cwd()).sort()).toEqual(cwdBefore);
		expect(fs.existsSync(path.join(process.cwd(), "src/app/open-orders"))).toBeFalse();
		expect(fs.existsSync(path.join(home, ".igniteui-cli/registry-cache/@acme/orders-grid/1.2.0/template.json"))).toBeTrue();
	});

	it("stops without --yes when it cannot ask", async () => {
		spyOn(Util, "canPrompt").and.returnValue(false);
		const tree = createTree();

		await expectAsync(run(tree, { yes: false })).toBeRejectedWithError(/--yes/);
		expect(tree.exists("src/app/open-orders/open-orders.ts")).toBeFalse();
	});

	it("refuses hostile names, modules, items for another framework and unknown registries", async () => {
		const exit = spyOn(process, "exit");
		await expectAsync(run(createTree(), { name: "../../x/orders" })).toBeRejectedWithError(/folder in the name is not valid/);
		await expectAsync(run(createTree(), { module: "../../outside.ts" })).toBeRejectedWithError(/Wrong module path/);
		await expectAsync(run(createTree(), { template: "@other/orders-grid" })).toBeRejectedWithError(/ig registry add @other/);
		served["https://templates.example/r/orders-grid.json"] = item({ framework: "react", projectType: "igr-ts", dependencies: [] });
		await expectAsync(run(createTree())).toBeRejectedWithError(/this is a angular \(igx-ts\) project/);
		expect(exit).not.toHaveBeenCalled();
	});

	it("writes the same files as ig add", async () => {
		const state = await run(createTree());

		const project = path.join(home, "project");
		fs.mkdirSync(path.join(project, "src/app"), { recursive: true });
		const initial = createTree();
		for (const file of ["package.json", "src/app/app.routes.ts", "ignite-ui-cli.json"]) {
			fs.writeFileSync(path.join(project, file), initial.readText(file));
		}
		const cwd = process.cwd();
		process.chdir(project);
		try {
			App.initialize();
			App.container.set(TEMPLATE_MANAGER, new TemplateManager());
			spyOn(Util, "log");
			spyOn(PackageManager, "flushQueue").and.resolveTo();
			spyOn(PackageManager, "ensureIgniteUISource").and.resolveTo();
			await addCmd.handler({ _: [], $0: "ig", template: "@acme/orders-grid", name: "Open Orders", yes: true } as never);
		} finally {
			process.chdir(cwd);
		}

		for (const file of [
			"src/app/open-orders/open-orders.ts", "src/app/open-orders/open-orders.html", "src/assets/orders.png", "src/app/app.routes.ts"
		]) {
			expect(state.read("/" + file)!.equals(fs.readFileSync(path.join(project, file)))).withContext(file).toBeTrue();
		}
	});
});
