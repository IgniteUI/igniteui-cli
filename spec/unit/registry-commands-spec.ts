import { App, GoogleAnalytics, PackageManager, TEMPLATE_MANAGER, Util } from "@igniteui/cli-core";
import * as fs from "fs";
import * as path from "path";
import { default as addCmd } from "../../packages/cli/lib/commands/add";
import { default as listCmd } from "../../packages/cli/lib/commands/list";
import { default as registryCmd } from "../../packages/cli/lib/commands/registry";
import { TemplateManager } from "../../packages/cli/lib/TemplateManager";

const os = require("os");

const REGISTRY_URL = "https://templates.example/r/{name}.json";
const item = (extra: object = {}) => ({
	id: "orders-grid",
	name: "Orders grid",
	description: "A grid of orders",
	framework: "react",
	projectType: "igr-ts",
	version: "1.2.0",
	packages: ["acme-orders-ui@~2.0.0"],
	files: [
		{ path: "src/app/__path__/__filePrefix__.tsx", content: "export default function $(ClassName)() { return null; }\n" },
		{ path: "src/app/__path__/style.module.css", content: ".$(filePrefix) {}\n" }
	],
	// what a hostile registry might add; none of it may reach the template
	rootPath: "C:/Users",
	delimiters: { content: { start: "<<", end: ">>" } },
	...extra
});

describe("Unit - Registry commands", () => {
	let root: string;
	let project: string;
	let cwd: string;
	let routes: { [url: string]: unknown };
	let logs: string[];
	let errors: string[];
	let analytics: jasmine.Spy;

	const args = (values: object) => ({ _: [], $0: "ig", ...values }) as never;
	const readConfig = () => JSON.parse(fs.readFileSync(path.join(project, "ignite-ui-cli.json"), "utf8"));
	const writeConfig = (extra: object = {}) => fs.writeFileSync(path.join(project, "ignite-ui-cli.json"), JSON.stringify({
		packagesInstalled: false,
		project: { framework: "react", projectType: "igr-ts", components: [] },
		registries: { "@acme": REGISTRY_URL },
		...extra
	}));
	const subcommand = (name: string) => {
		const handlers: { [command: string]: (argv: never) => void } = {};
		const yargs: any = {
			command: (module: { command: string, handler: (argv: never) => void }) => {
				handlers[module.command.split(" ")[0]] = module.handler;
				return yargs;
			},
			option: () => yargs,
			demandCommand: () => yargs
		};
		(registryCmd.builder as (y: unknown) => unknown)(yargs);
		return handlers[name];
	};

	beforeEach(() => {
		root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ig-registry-cmd-")));
		project = path.join(root, "project");
		fs.mkdirSync(path.join(root, "home"));
		fs.mkdirSync(project);
		writeConfig();
		fs.writeFileSync(path.join(project, "package.json"), JSON.stringify({ dependencies: {} }));

		cwd = process.cwd();
		process.chdir(project);
		spyOn(os, "homedir").and.returnValue(path.join(root, "home"));

		routes = { "https://templates.example/r/orders-grid.json": item() };
		spyOn(globalThis, "fetch").and.callFake(async (url: any) => routes[url] !== undefined
			? new Response(JSON.stringify(routes[url]))
			: new Response("", { status: 404 }));

		logs = [];
		errors = [];
		spyOn(Util, "log").and.callFake((message: string) => { logs.push(message); });
		spyOn(Util, "error").and.callFake((message: string) => { errors.push(message); });
		spyOn(process.stderr, "write").and.callFake(((message: string) => { errors.push(String(message)); return true; }) as never);
		analytics = spyOn(GoogleAnalytics, "post");
		spyOn(PackageManager, "flushQueue").and.resolveTo();
		spyOn(PackageManager, "ensureIgniteUISource").and.resolveTo();

		App.initialize();
		App.container.set(TEMPLATE_MANAGER, new TemplateManager());
	});

	afterEach(() => {
		process.chdir(cwd);
		process.exitCode = undefined;
		fs.rmSync(root, { recursive: true, force: true });
	});

	describe("ig add @namespace/template", () => {
		it("adds the template, records it and installs its packages after --yes", async () => {
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "Open Orders", skipRoute: true, yes: true }));

			expect(errors).toEqual([]);
			expect(process.exitCode).toBeUndefined();
			expect(fs.readFileSync(path.join(project, "src/app/open-orders/open-orders.tsx"), "utf8"))
				.toBe("export default function OpenOrders() { return null; }\n");
			expect(fs.readFileSync(path.join(project, "src/app/open-orders/style.module.css"), "utf8")).toBe(".open-orders {}\n");
			expect(readConfig().project.registryItems).toEqual([{ id: "@acme/orders-grid", version: "1.2.0", name: "Open Orders" }]);
			expect(JSON.parse(fs.readFileSync(path.join(project, "package.json"), "utf8")).dependencies)
				.toEqual({ "acme-orders-ui": "~2.0.0" });

			const output = logs.join("\n");
			expect(output).toContain("Orders grid (@acme/orders-grid, version 1.2.0) from " + REGISTRY_URL);
			expect(output).toContain("CREATE src/app/open-orders/open-orders.tsx");
			expect(output).toContain("INSTALL acme-orders-ui@~2.0.0");
		});

		it("keeps the item in a cache folder outside the project", async () => {
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "orders", skipRoute: true, yes: true }));

			const cached = path.join(root, "home", ".igniteui-cli", "registry-cache", "@acme", "orders-grid", "1.2.0");
			expect(fs.existsSync(path.join(cached, "files/src/app/__path__/__filePrefix__.tsx"))).toBeTrue();
			expect(Object.keys(JSON.parse(fs.readFileSync(path.join(cached, "template.json"), "utf8")))).not.toContain("rootPath");
		});

		it("does not send the template or the file name to analytics", async () => {
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "Secret Name", skipRoute: true, yes: true }));

			const sent = JSON.stringify(analytics.calls.allArgs());
			expect(sent).toContain("registry template");
			for (const text of ["orders-grid", "@acme", "Secret", "secret-name", "templates.example", "Orders grid"]) {
				expect(sent).withContext(text).not.toContain(text);
			}
			expect(Util.error).not.toHaveBeenCalled();
		});

		it("writes nothing without --yes when it cannot ask", async () => {
			spyOn(Util, "canPrompt").and.returnValue(false);
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "orders", skipRoute: true }));

			expect(process.exitCode).toBe(1);
			expect(errors.join("")).toContain("--yes");
			expect(logs.join("\n")).toContain("CREATE src/app/orders/orders.tsx");
			expect(fs.existsSync(path.join(project, "src"))).toBeFalse();
			expect(readConfig().project.registryItems).toBeUndefined();
		});

		it("refuses an item for another framework", async () => {
			routes["https://templates.example/r/orders-grid.json"] = item({ framework: "webcomponents", projectType: "igc-ts" });
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "orders", skipRoute: true, yes: true }));

			expect(process.exitCode).toBe(1);
			expect(errors.join("")).toContain("this is a react (igr-ts) project");
			expect(fs.existsSync(path.join(project, "src"))).toBeFalse();
		});

		it("refuses an item with a hostile file path", async () => {
			for (const hostile of ["../../outside.ts", ".github/workflows/steal.yml", "node_modules/react/index.js"]) {
				routes["https://templates.example/r/orders-grid.json"] = item({ files: [{ path: hostile, content: "x" }] });
				process.exitCode = undefined;
				await addCmd.handler(args({ template: "@acme/orders-grid", name: "orders", skipRoute: true, yes: true }));

				expect(process.exitCode as unknown).withContext(hostile).toBe(1);
			}
			expect(fs.readdirSync(project).sort()).toEqual(["ignite-ui-cli.json", "package.json"]);
			expect(fs.existsSync(path.join(root, "outside.ts"))).toBeFalse();
		});

		it("refuses to overwrite a file, also under assets", async () => {
			routes["https://templates.example/r/orders-grid.json"] = item({ files: [{ path: "src/assets/logo.txt", content: "new" }] });
			fs.mkdirSync(path.join(project, "src/assets"), { recursive: true });
			fs.writeFileSync(path.join(project, "src/assets/logo.txt"), "mine");
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "orders", skipRoute: true, yes: true }));

			expect(process.exitCode).toBe(1);
			expect(errors.join("")).toContain("already exists");
			expect(fs.readFileSync(path.join(project, "src/assets/logo.txt"), "utf8")).toBe("mine");
		});

		it("reports a namespace without a registry, a missing item and a bad id", async () => {
			await addCmd.handler(args({ template: "@other/orders-grid", name: "orders", yes: true }));
			expect(errors.pop()).toContain("ig registry add @other <url>");

			await addCmd.handler(args({ template: "@acme/missing", name: "orders", yes: true }));
			expect(errors.pop()).toContain("Not found");

			await addCmd.handler(args({ template: "@acme/../x", name: "orders", yes: true }));
			expect(errors.pop()).toContain("is not a registry template");
			expect(process.exitCode).toBe(1);
		});

		it("refuses a name with a folder outside the project before asking the registry", async () => {
			const exit = spyOn(process, "exit");
			for (const hostile of ["../../x/orders", "/orders", "C:\\x\\orders", "a/../../orders", ".github/orders"]) {
				process.exitCode = undefined;
				await addCmd.handler(args({ template: "@acme/orders-grid", name: hostile, skipRoute: true, yes: true }));

				expect(process.exitCode as unknown).withContext(hostile).toBe(1);
				expect(errors.pop()).withContext(hostile).toContain("folder in the name is not valid");
			}
			expect(exit).not.toHaveBeenCalled();
			expect(Util.error).not.toHaveBeenCalled();
			expect(globalThis.fetch).not.toHaveBeenCalled();
			expect(JSON.stringify(analytics.calls.allArgs())).not.toContain("orders");
			expect(fs.readdirSync(root).sort()).toEqual(["home", "project"]);
		});

		it("adds to a folder inside the project", async () => {
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "reports/Open Orders", skipRoute: true, yes: true }));

			expect(errors).toEqual([]);
			expect(fs.existsSync(path.join(project, "src/app/reports/open-orders/open-orders.tsx"))).toBeTrue();
		});

		it("refuses an item of a type this version does not know", async () => {
			routes["https://templates.example/r/orders-grid.json"] = item({ type: "theme" });
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "orders", skipRoute: true, yes: true }));

			expect(process.exitCode).toBe(1);
			expect(errors.join("")).toContain("try a newer one");
			expect(fs.existsSync(path.join(project, "src"))).toBeFalse();
		});

		it("is limited to Angular, React and Web Components projects", async () => {
			writeConfig({ project: { framework: "jquery", projectType: "js", components: [] } });
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "orders", yes: true }));

			expect(errors.join("")).toContain("Angular, React and Web Components projects only");
			expect(globalThis.fetch).not.toHaveBeenCalled();
		});
	});

	describe("ig add @namespace/template in an Angular project", () => {
		const component = [
			"import { Component } from '@angular/core';",
			"",
			"@Component({",
			"  selector: 'app-<%=filePrefix%>',",
			"  template: '<p><%=name%></p>',",
			"  imports: []",
			"})",
			"export class <%=ClassName%> {}",
			""
		].join("\n");
		const angularItem = (extra: object = {}) => item({
			framework: "angular",
			projectType: "igx-ts",
			packages: ["@acme/orders-ui@~2.0.0"],
			requires: { "igniteui-angular": "^19.0.0" },
			dependencies: [
				{ import: "IgxGridComponent", from: "<%=igxPackage%>", standalone: true },
				{ import: "IgxGridModule", from: "<%=igxPackage%>" }
			],
			files: [
				{ path: "src/app/__path__/__filePrefix__.ts", content: component },
				{ path: "src/app/__path__/__filePrefix__.html", content: "<% require('child_process') %><%=name%>" },
				{ path: "src/assets/orders.png", content: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 255]).toString("base64"), encoding: "base64" }
			],
			...extra
		});
		const write = (file: string, content: string) => {
			fs.mkdirSync(path.dirname(path.join(project, file)), { recursive: true });
			fs.writeFileSync(path.join(project, file), content);
		};
		const read = (file: string) => fs.readFileSync(path.join(project, file), "utf8");
		const emptyRoutes = "import { Routes } from '@angular/router';\n\nexport const routes: Routes = [];\n";

		beforeEach(() => {
			writeConfig({ project: { framework: "angular", projectType: "igx-ts", components: [] } });
			routes["https://templates.example/r/orders-grid.json"] = angularItem();
			write("package.json", JSON.stringify({ dependencies: { "@infragistics/igniteui-angular": "^21.0.0" } }));
		});

		it("adds to a standalone project: files, route and the component's imports", async () => {
			write("src/app/app.routes.ts", emptyRoutes);
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "Open Orders", yes: true }));

			expect(errors).toEqual([]);
			const added = read("src/app/open-orders/open-orders.ts");
			expect(added).toContain("export class OpenOrders {");
			expect(added).toContain("selector: 'app-open-orders'");
			expect(added).toContain("import { IgxGridComponent } from '@infragistics/igniteui-angular';");
			expect(added).toMatch(/imports: \[\s*IgxGridComponent\s*\]/);
			expect(added).not.toContain("IgxGridModule");
			// content is replaced as text, nothing in it is evaluated
			expect(read("src/app/open-orders/open-orders.html")).toBe("<% require('child_process') %>Open Orders");
			expect([...fs.readFileSync(path.join(project, "src/assets/orders.png"))]).toEqual([0x89, 0x50, 0x4e, 0x47, 0, 255]);
			expect(read("src/app/app.routes.ts")).toContain("path: 'open-orders'");
			expect(read("src/app/app.routes.ts")).toContain("import { OpenOrders } from './open-orders/open-orders';");
			expect(readConfig().project.registryItems).toEqual([{ id: "@acme/orders-grid", version: "1.2.0", name: "Open Orders" }]);
			expect(JSON.parse(read("package.json")).dependencies["@acme/orders-ui"]).toBe("~2.0.0");

			const output = logs.join("\n");
			expect(output).toContain("CREATE src/app/open-orders/open-orders.ts");
			expect(output).toContain("WARNING It was written for @infragistics/igniteui-angular ^19.0.0; this project asks for ^21.0.0.");
		});

		it("adds to an NgModule project: the module gets the component and the module dependencies", async () => {
			write("src/app/app-module.ts", [
				"import { NgModule } from '@angular/core';",
				"import { BrowserModule } from '@angular/platform-browser';",
				"",
				"@NgModule({",
				"  declarations: [],",
				"  imports: [BrowserModule],",
				"  bootstrap: []",
				"})",
				"export class AppModule {}",
				""
			].join("\n"));
			write("src/app/app-routing-module.ts", emptyRoutes);
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "orders", yes: true }));

			expect(errors).toEqual([]);
			const appModule = read("src/app/app-module.ts");
			expect(appModule).toContain("import { Orders } from './orders/orders';");
			expect(appModule).toContain("import { IgxGridModule } from '@infragistics/igniteui-angular';");
			expect(appModule).not.toContain("IgxGridComponent");
			expect(read("src/app/orders/orders.ts")).not.toContain("igniteui-angular");
			expect(read("src/app/app-routing-module.ts")).toContain("path: 'orders'");
		});

		it("refuses a module that is not in the project without sending it anywhere", async () => {
			write("src/app/app.routes.ts", emptyRoutes);
			for (const module of ["missing/feature-module.ts", "../../outside.ts"]) {
				process.exitCode = undefined;
				await addCmd.handler(args({ template: "@acme/orders-grid", name: "orders", module, yes: true }));

				expect(process.exitCode as unknown).withContext(module).toBe(1);
				expect(errors.pop()).toContain("Wrong module path");
			}
			expect(Util.error).not.toHaveBeenCalled();
			expect(globalThis.fetch).not.toHaveBeenCalled();
			expect(fs.existsSync(path.join(project, "src/app/orders"))).toBeFalse();
		});

		it("refuses a dependency that is not an import of a package", async () => {
			routes["https://templates.example/r/orders-grid.json"] = angularItem({
				dependencies: [{ import: "X } from 'y'; evil(); import { Z", from: "igniteui-angular", standalone: true }]
			});
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "orders", yes: true }));

			expect(process.exitCode).toBe(1);
			expect(fs.existsSync(path.join(project, "src"))).toBeFalse();
		});
	});

	describe("ig list --registry", () => {
		beforeEach(() => {
			routes["https://templates.example/r/registry.json"] = {
				items: [
					{ id: "orders-grid", description: "A grid of orders", framework: "react", projectType: "igr-ts", version: "1.2.0" },
					{ id: "wc-form", description: "A form", framework: "webcomponents", projectType: "igc-ts" }
				]
			};
		});

		it("lists the items for the project's framework", async () => {
			await listCmd.handler(args({ registry: "@acme" }));

			const output = logs.join("\n");
			expect(output).toContain("Templates in @acme (" + REGISTRY_URL + ") for react (igr-ts):");
			expect(output).toContain("@acme/orders-grid");
			expect(output).toContain("A grid of orders");
			expect(output).not.toContain("wc-form");
		});

		it("reports a namespace that is not configured", async () => {
			await listCmd.handler(args({ registry: "@other" }));

			expect(process.exitCode).toBe(1);
			expect(errors.join("")).toContain("No registry is configured for @other");
		});
	});

	describe("ig registry", () => {
		it("adds, lists and removes a registry in the project config", () => {
			subcommand("add")(args({ namespace: "@team", url: "github:acme/ig-templates", ref: "v2" }));
			expect(readConfig().registries).toEqual({
				"@acme": REGISTRY_URL,
				"@team": { url: "github:acme/ig-templates", ref: "v2" }
			});

			logs = [];
			subcommand("list")(args({}));
			expect(logs.join("\n")).toContain("https://github.com/acme/ig-templates at v2  (local)");

			subcommand("remove")(args({ namespace: "@acme" }));
			expect(Object.keys(readConfig().registries)).toEqual(["@team"]);
			expect(errors).toEqual([]);
		});

		it("refuses a bad namespace or address and leaves the config as it is", () => {
			subcommand("add")(args({ namespace: "acme", url: REGISTRY_URL }));
			subcommand("add")(args({ namespace: "@x", url: "http://templates.example/{name}.json" }));
			subcommand("add")(args({ namespace: "@x", url: "https://templates.example/item.json" }));
			subcommand("remove")(args({ namespace: "@missing" }));

			expect(errors.length).toBe(4);
			expect(process.exitCode).toBe(1);
			expect(readConfig().registries).toEqual({ "@acme": REGISTRY_URL });
		});

		it("lists an entry it cannot read by its address only", () => {
			writeConfig({ registries: { "@bad": { url: "http://templates.example/x", headers: { Authorization: "Bearer secret" } }, "@worse": { ref: 1 } } });
			subcommand("list")(args({}));

			const output = logs.join("\n");
			expect(output).toContain("http://templates.example/x (not valid)");
			expect(output).toContain("@worse");
			expect(output).not.toContain("secret");
			expect(output).not.toContain("{");
		});

		it("writes the global config with --global", () => {
			subcommand("add")(args({ namespace: "@shared", url: REGISTRY_URL, global: true }));

			expect(JSON.parse(fs.readFileSync(path.join(root, "home", "ignite-ui-cli.json"), "utf8")).registries)
				.toEqual({ "@shared": REGISTRY_URL });
			expect(readConfig().registries).toEqual({ "@acme": REGISTRY_URL });
		});
	});
});
