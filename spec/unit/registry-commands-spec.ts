/* eslint-disable no-template-curly-in-string */
import {
	App, getConfiguredRegistries, GoogleAnalytics, PackageManager, ProjectConfig, resolveRegistry, TEMPLATE_MANAGER, Util,
	writeRegistryFiles
} from "@igniteui/cli-core";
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
			expect(output).toContain("ADD acme-orders-ui@~2.0.0 to package.json");
			expect(output).toContain("run npm install afterwards");
			expect(output).not.toContain("INSTALL");
		});

		it("says a package is installed only when the packages of the project are", async () => {
			writeConfig({ packagesInstalled: true });
			spyOn(PackageManager, "queuePackage").and.resolveTo();
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "Open Orders", skipRoute: true, yes: true }));

			expect(logs.join("\n")).toContain("INSTALL acme-orders-ui@~2.0.0");
			expect(logs.join("\n")).not.toContain("npm install afterwards");
		});

		it("records the same view in two folders as two views", async () => {
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "reports/orders", skipRoute: true, yes: true }));
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "admin/orders", skipRoute: true, yes: true }));
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "orders", skipRoute: true, yes: true }));

			expect(errors).toEqual([]);
			expect(readConfig().project.registryItems).toEqual([
				{ id: "@acme/orders-grid", version: "1.2.0", name: "orders", folder: "reports" },
				{ id: "@acme/orders-grid", version: "1.2.0", name: "orders", folder: "admin" },
				{ id: "@acme/orders-grid", version: "1.2.0", name: "orders" }
			]);
		});

		it("refuses a link in the place of a file, also one that leads nowhere", async () => {
			fs.mkdirSync(path.join(project, "src/app/orders"), { recursive: true });
			fs.symlinkSync(path.join(root, "nowhere"), path.join(project, "src/app/orders/orders.tsx"), "junction");
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "orders", skipRoute: true, yes: true }));

			expect(process.exitCode).toBe(1);
			expect(errors.pop()).toContain("src/app/orders/orders.tsx is a link in the project");
			expect(fs.existsSync(path.join(root, "nowhere"))).toBeFalse();
			expect(fs.existsSync(path.join(project, "src/app/orders/style.module.css"))).toBeFalse();
		});

		it("does not print the query of an address that is not a URL", async () => {
			fs.writeFileSync(path.join(root, "home", "ignite-ui-cli.json"),
				JSON.stringify({ registries: { "@bad": "https://bad host/r/{name}.json?sig=s3cret" } }));
			await addCmd.handler(args({ template: "@bad/orders-grid", name: "orders", yes: true }));

			const message = errors.pop();
			expect(message).toContain("Not a valid URL: https://bad host/r/orders-grid.json?***");
			expect(message).not.toContain("s3cret");
		});

		it("keeps the item in a cache folder outside the project", async () => {
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "orders", skipRoute: true, yes: true }));

			const cached = path.join(root, "home", ".igniteui-cli", "registry-cache", "@acme", "orders-grid", "1.2.0");
			expect(fs.readdirSync(cached)).toEqual(["template.json"]);
			expect(Object.keys(JSON.parse(fs.readFileSync(path.join(cached, "template.json"), "utf8")))).not.toContain("rootPath");
		});

		it("saves a package that names no version", async () => {
			routes["https://templates.example/r/orders-grid.json"] = item({ packages: ["acme-orders-ui"] });

			await addCmd.handler(args({ template: "@acme/orders-grid", name: "orders", skipRoute: true, yes: true }));

			expect(JSON.parse(fs.readFileSync(path.join(project, "package.json"), "utf8")).dependencies).toEqual({ "acme-orders-ui": "*" });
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
			for (const hostile of ["../../outside.ts", ".github/workflows/steal.yml", "node_modules/react/index.js", ".env", ".npmrc"]) {
				routes["https://templates.example/r/orders-grid.json"] = item({ files: [{ path: hostile, content: "x" }] });
				process.exitCode = undefined;
				await addCmd.handler(args({ template: "@acme/orders-grid", name: "orders", skipRoute: true, yes: true }));

				expect(process.exitCode as unknown).withContext(hostile).toBe(1);
			}
			expect(fs.readdirSync(project).sort()).toEqual(["ignite-ui-cli.json", "package.json"]);
			expect(fs.existsSync(path.join(root, "outside.ts"))).toBeFalse();
		});

		it("adds the allowed dot files and GitHub templates, and keeps the ones the project has", async () => {
			const files = [
				...item().files,
				{ path: ".env.example", content: "API_URL=\n" },
				{ path: "src/app/__path__/data/.gitkeep", content: "" },
				{ path: ".github/ISSUE_TEMPLATE/bug.yml", content: "name: Bug in $(ClassName)\n" },
				{ path: ".github/PULL_REQUEST_TEMPLATE.md", content: "theirs" }
			];
			routes["https://templates.example/r/orders-grid.json"] = item({ files });
			fs.mkdirSync(path.join(project, ".github"));
			fs.writeFileSync(path.join(project, ".github/PULL_REQUEST_TEMPLATE.md"), "mine");
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "orders", skipRoute: true, yes: true }));

			expect(errors).toEqual([]);
			expect(fs.readFileSync(path.join(project, ".env.example"), "utf8")).toBe("API_URL=\n");
			expect(fs.readFileSync(path.join(project, "src/app/orders/data/.gitkeep"), "utf8")).toBe("");
			expect(fs.readFileSync(path.join(project, ".github/ISSUE_TEMPLATE/bug.yml"), "utf8")).toBe("name: Bug in Orders\n");
			expect(fs.readFileSync(path.join(project, ".github/PULL_REQUEST_TEMPLATE.md"), "utf8")).toBe("mine");
			expect(fs.readdirSync(path.join(project, ".github")).sort()).toEqual(["ISSUE_TEMPLATE", "PULL_REQUEST_TEMPLATE.md"]);

			const output = logs.join("\n");
			expect(output).toContain("CREATE .env.example (hidden)");
			expect(output).toContain("CREATE .github/ISSUE_TEMPLATE/bug.yml (hidden)");
			expect(output).toContain("SKIP .github/PULL_REQUEST_TEMPLATE.md (already exists)");
			expect(output).toContain("WARNING GitHub reads .github at the root of a repository only");
			expect(output).not.toContain("orders.tsx (hidden)");
		});

		it("writes no dot file when the template is not confirmed or has only dot files", async () => {
			routes["https://templates.example/r/orders-grid.json"] =
				item({ files: [...item().files, { path: ".env.example", content: "x" }] });
			spyOn(Util, "canPrompt").and.returnValue(false);
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "orders", skipRoute: true }));
			expect(logs.join("\n")).toContain("CREATE .env.example (hidden)");

			routes["https://templates.example/r/orders-grid.json"] = item({ files: [{ path: ".env.example", content: "x" }] });
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "orders", skipRoute: true, yes: true }));
			expect(errors.join("")).toContain("no files other than dot files");

			expect(fs.readdirSync(project).sort()).toEqual(["ignite-ui-cli.json", "package.json"]);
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

		it("registers a view of a folder by its own path and name", async () => {
			fs.mkdirSync(path.join(project, "src/app"), { recursive: true });
			fs.writeFileSync(path.join(project, "src/app/app-routes.tsx"), "export const routes = [\n];\n");
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "reports/Open Orders", yes: true }));

			expect(errors).toEqual([]);
			const registered = fs.readFileSync(path.join(project, "src/app/app-routes.tsx"), "utf8");
			expect(registered).toContain("import OpenOrders from './reports/open-orders/open-orders';");
			expect(registered).toContain("element: <OpenOrders />");
			expect(registered).toContain("path: 'open-orders'");
			expect(registered).not.toContain("Reports/");
		});

		it("refuses a view without the file its route imports, unless no route is written", async () => {
			routes["https://templates.example/r/orders-grid.json"] =
				item({ files: [{ path: "src/app/__path__/index.tsx", content: "export default 1;\n" }] });
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "orders", yes: true }));

			expect(process.exitCode).toBe(1);
			expect(errors.pop()).toContain("has no component file (src/app/__path__/__filePrefix__.tsx, .ts, .jsx or .js)");
			expect(fs.existsSync(path.join(project, "src"))).toBeFalse();

			process.exitCode = undefined;
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "orders", skipRoute: true, yes: true }));
			expect(errors).toEqual([]);
			expect(fs.existsSync(path.join(project, "src/app/orders/index.tsx"))).toBeTrue();
		});

		it("does not print the query of an address that was not found", async () => {
			fs.writeFileSync(path.join(root, "home", "ignite-ui-cli.json"),
				JSON.stringify({ registries: { "@signed": "https://templates.example/r/{name}.json?sig=s3cret" } }));
			await addCmd.handler(args({ template: "@signed/missing", name: "orders", yes: true }));

			const message = errors.pop();
			expect(message).toContain("Not found: https://templates.example/r/missing.json?***");
			expect(message).not.toContain("s3cret");
		});

		it("writes nothing when a file it would rewrite is a link out of the project", async () => {
			const outside = path.join(root, "outside");
			fs.mkdirSync(outside);
			fs.writeFileSync(path.join(outside, "app-routes.tsx"), "export const routes = [\n];\n");
			fs.mkdirSync(path.join(project, "src"));
			fs.symlinkSync(outside, path.join(project, "src/app"), "junction");
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "orders", yes: true }));

			expect(process.exitCode).toBe(1);
			expect(errors.pop()).toContain("src/app/app-routes.tsx is a link to a file outside the project");
			expect(fs.readFileSync(path.join(outside, "app-routes.tsx"), "utf8")).toBe("export const routes = [\n];\n");
			expect(fs.readdirSync(outside)).toEqual(["app-routes.tsx"]);
		});

		it("writes nothing for a template with packages when the project has no package.json", async () => {
			fs.rmSync(path.join(project, "package.json"));
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "orders", skipRoute: true, yes: true }));

			expect(process.exitCode).toBe(1);
			expect(errors.pop()).toContain("no package.json to add them to");
			expect(fs.existsSync(path.join(project, "src"))).toBeFalse();
			expect(readConfig().project.registryItems).toBeUndefined();
		});

		it("reports a cache folder it cannot write without sending the template's name anywhere", async () => {
			fs.writeFileSync(path.join(root, "home", ".igniteui-cli"), "not a folder");
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "orders", skipRoute: true, yes: true }));

			expect(process.exitCode).toBe(1);
			expect(errors.pop()).toContain("@acme/orders-grid could not be kept in the cache folder");
			expect(Util.error).not.toHaveBeenCalled();
			expect(JSON.stringify(analytics.calls.allArgs())).not.toContain("orders");
			expect(fs.existsSync(path.join(project, "src"))).toBeFalse();
		});

		it("writes a description as it is, without reading replacement patterns in it", async () => {
			const description = "costs $' and $` and $& and $$";
			routes["https://templates.example/r/orders-grid.json"] = item({
				description,
				files: [{ path: "src/app/__path__/__filePrefix__.tsx", content: "// $(description)\nexport default 1;\n" }]
			});
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "orders", skipRoute: true, yes: true }));

			expect(errors).toEqual([]);
			expect(fs.readFileSync(path.join(project, "src/app/orders/orders.tsx"), "utf8")).toBe(`// ${description}\nexport default 1;\n`);
		});

		it("refuses an item of a type this version does not know", async () => {
			routes["https://templates.example/r/orders-grid.json"] = item({ type: "theme" });
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "orders", skipRoute: true, yes: true }));

			expect(process.exitCode).toBe(1);
			expect(errors.join("")).toContain("try a newer one");
			expect(fs.existsSync(path.join(project, "src"))).toBeFalse();
		});

		it("is not available in jQuery projects", async () => {
			writeConfig({ project: { framework: "jquery", projectType: "js", components: [] } });
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "orders", yes: true }));

			expect(errors.join("")).toContain("Angular, React and Web Components projects, and to projects of another framework");
			expect(globalThis.fetch).not.toHaveBeenCalled();
		});

		it("writes a file that is not text byte for byte", async () => {
			const font = Buffer.from([0x77, 0x4f, 0xff, 0xfe, 0x00, 0x24, 0x28]);
			routes["https://templates.example/r/orders-grid.json"] = item({
				files: [...item().files, { path: "src/assets/__path__.woff2", content: font.toString("base64"), encoding: "base64" }]
			});
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "orders", skipRoute: true, yes: true }));

			expect(errors).toEqual([]);
			expect(fs.readFileSync(path.join(project, "src/assets/orders.woff2")).equals(font)).toBeTrue();
		});
	});

	describe("ig add @namespace/template in a project of the custom framework", () => {
		const vueItem = (extra: object = {}) => item({
			id: "vue-card",
			name: "Card",
			framework: "custom",
			projectType: "vue-ts",
			packages: [],
			notes: "Register the route in src/router.ts",
			files: [
				{ path: "src/components/__path__/__ClassName__.vue", content: "<template><p>$(name) $(camelCaseName) $(filePrefix)</p></template>\n" },
				{ path: "src/components/__path__/index.ts", content: "export { default as $(ClassName) } from './$(ClassName).vue';\n" }
			],
			...extra
		});
		const customProject = (projectType = "vue-ts") => {
			writeConfig({ project: { framework: "custom", projectType, components: [] } });
			fs.mkdirSync(path.join(project, "src/app"), { recursive: true });
			fs.writeFileSync(path.join(project, "src/app/app-routes.tsx"), "export const routes = [];\n");
		};

		beforeEach(() => {
			routes["https://templates.example/r/vue-card.json"] = vueItem();
		});

		it("writes the files with the placeholders replaced, changes nothing else and shows the notes", async () => {
			customProject();
			await addCmd.handler(args({ template: "@acme/vue-card", name: "reports/Order Card", yes: true }));

			expect(errors).toEqual([]);
			expect(process.exitCode).toBeUndefined();
			expect(fs.readFileSync(path.join(project, "src/components/reports/order-card/OrderCard.vue"), "utf8"))
				.toBe("<template><p>Order Card orderCard order-card</p></template>\n");
			expect(fs.readFileSync(path.join(project, "src/components/reports/order-card/index.ts"), "utf8"))
				.toBe("export { default as OrderCard } from './OrderCard.vue';\n");
			expect(fs.readFileSync(path.join(project, "src/app/app-routes.tsx"), "utf8")).toBe("export const routes = [];\n");
			expect(readConfig().project.registryItems).toEqual([{ id: "@acme/vue-card", version: "1.2.0", name: "Order Card", folder: "reports" }]);

			const output = logs.join("\n");
			expect(output).toContain("CREATE src/components/reports/order-card/OrderCard.vue");
			expect(output).not.toContain("A route to the new view is added");
			expect(output).toContain("View 'Order Card' added.");
			expect(logs[logs.length - 1]).toBe("Register the route in src/router.ts");
			expect(PackageManager.ensureIgniteUISource).not.toHaveBeenCalled();
		});

		it("refuses an item for another project type or framework", async () => {
			customProject("svelte");
			await addCmd.handler(args({ template: "@acme/vue-card", name: "card", yes: true }));
			expect(errors.join("")).toContain("@acme/vue-card is a custom (vue-ts) template; this is a custom (svelte) project.");

			customProject();
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "orders", yes: true }));
			expect(errors.join("")).toContain("@acme/orders-grid is a react (igr-ts) template; this is a custom (vue-ts) project.");
			expect(fs.existsSync(path.join(project, "src/components"))).toBeFalse();
		});

		it("points to the registry when the command has no template, and has no built-in templates", async () => {
			customProject();
			await addCmd.handler(args({}));
			expect(logs.join("\n")).toContain("ig add <namespace>/<template> <name>");

			await addCmd.handler(args({ template: "grid", name: "orders" }));
			expect(errors.join("")).toContain("Template doesn't exist in the current library");
		});

		it("is hidden from the framework choices", () => {
			const manager = new TemplateManager();
			expect(manager.getFrameworkIds()).not.toContain("custom");
			expect(manager.getFrameworkNames()).not.toContain("Custom");
			expect(manager.getFrameworkById("custom")).toBeDefined();
			expect(manager.getProjectLibrary("custom")).toBeNull();
			expect(manager.getProjectLibrary("custom", "vue-ts")!.templates).toEqual([]);
			expect(manager.getProjectLibrary("custom", "vue-ts")).toBe(manager.getProjectLibrary("custom", "vue-ts"));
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

		it("reports a view it could not register, with the files written and recorded", async () => {
			write("src/app/app.routes.ts", emptyRoutes);
			const template = (await import("@igniteui/angular-templates")).IgniteUIForAngularTemplate;
			spyOn(template.prototype, "registerInProject").and.throwError("no routes array");
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "Open Orders", yes: true }));

			expect(errors.join("")).toContain("The files were written, but the view could not be registered in the app: no routes array");
			expect(process.exitCode).toBe(1);
			expect(fs.existsSync(path.join(project, "src/app/open-orders/open-orders.ts"))).toBeTrue();
			expect(readConfig().project.registryItems).toEqual([{ id: "@acme/orders-grid", version: "1.2.0", name: "Open Orders" }]);
			expect(logs.join("\n")).not.toContain("added.");
		});

		it("writes nothing for an item without the component file", async () => {
			routes["https://templates.example/r/orders-grid.json"] = angularItem({
				files: [{ path: "src/app/__path__/view.component.ts", content: component }]
			});
			write("src/app/app.routes.ts", emptyRoutes);
			await addCmd.handler(args({ template: "@acme/orders-grid", name: "Open Orders", yes: true }));

			expect(errors.join("")).toContain("@acme/orders-grid has no component file (src/app/__path__/__filePrefix__.ts)");
			expect(process.exitCode).toBe(1);
			expect(fs.existsSync(path.join(project, "src/app/open-orders"))).toBeFalse();
			expect(read("src/app/app.routes.ts")).toBe(emptyRoutes);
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
			subcommand("add")(args({ namespace: "Acme!", url: REGISTRY_URL }));
			subcommand("add")(args({ namespace: "@x", url: "http://templates.example/{name}.json" }));
			subcommand("add")(args({ namespace: "@x", url: "https://templates.example/item.json" }));
			expect(errors[2]).toContain("If the shell took {name} out, put the address in quotes");
			subcommand("remove")(args({ namespace: "@missing" }));

			expect(errors.length).toBe(4);
			expect(process.exitCode).toBe(1);
			expect(readConfig().registries).toEqual({ "@acme": REGISTRY_URL });
		});

		it("takes a namespace without @, which PowerShell leaves out of a command", async () => {
			subcommand("add")(args({ namespace: "team", url: REGISTRY_URL }));
			expect(readConfig().registries["@team"]).toBe(REGISTRY_URL);

			routes["https://templates.example/r/registry.json"] =
				{ items: [{ id: "orders-grid", description: "A grid of orders", framework: "react", projectType: "igr-ts" }] };
			await listCmd.handler(args({ registry: "team" }));
			expect(logs.join("\n")).toContain("@team/orders-grid");
			await subcommand("validate")(args({ source: "team" }));
			expect(logs.join("\n")).toContain("1 template is valid.");

			subcommand("remove")(args({ namespace: "team" }));
			expect(errors).toEqual([]);
			expect(readConfig().registries).toEqual({ "@acme": REGISTRY_URL });
		});

		it("saves an address with a query string in the global config only and does not print the query", () => {
			const url = "https://templates.example/r/{name}.json?sig=s3cret";
			subcommand("add")(args({ namespace: "@signed", url }));
			expect(errors.pop()).toContain("saved in the global configuration only");
			expect(readConfig().registries).toEqual({ "@acme": REGISTRY_URL });

			subcommand("add")(args({ namespace: "@signed", url, global: true }));
			subcommand("list")(args({}));
			expect(JSON.parse(fs.readFileSync(path.join(root, "home", "ignite-ui-cli.json"), "utf8")).registries["@signed"]).toBe(url);
			expect(logs.join("\n")).toContain("https://templates.example/r/{name}.json?***");
			expect(logs.join("\n")).not.toContain("s3cret");
		});

		it("refuses an address with a user name or a password and never prints them", () => {
			subcommand("add")(args({ namespace: "@x", url: "https://user:hunter2@templates.example/{name}.json" }));
			subcommand("add")(args({ namespace: "@x", url: "http://user:hunter2@templates.example/{name}.json" }));

			expect(errors.length).toBe(2);
			expect(errors[0]).toContain("cannot contain a user name or a password: https://***@templates.example/{name}.json");
			expect(errors[0]).toContain("--header");
			expect(readConfig().registries).toEqual({ "@acme": REGISTRY_URL });

			writeConfig({ registries: { "@x": "https://user:hunter2@templates.example/{name}.json" } });
			subcommand("list")(args({}));

			expect(logs.join("\n")).toContain("https://***@templates.example/{name}.json (not valid)");
			expect(logs.concat(errors).join("\n")).not.toContain("hunter2");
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

		it("prints a namespace and an address of the configuration without their control characters", () => {
			writeConfig({ registries: { "@a\u001b[2Jb": "http://templates.example/\u001b[31mx\u202e", "@gh": { url: "github:acme/x", ref: "v1\u0007" } } });
			subcommand("list")(args({}));

			const output = logs.join("\n");
			expect(output).toContain("@a [2Jb");
			expect(output).toContain("http://templates.example/ [31mx  (not valid)");
			expect(output).not.toMatch(/[\u0007\u001b\u202e]/);
		});

		it("leaves nothing in the project when a file of a template cannot be written", () => {
			fs.mkdirSync(path.join(project, "src"), { recursive: true });
			fs.writeFileSync(path.join(project, "src/taken.ts"), "mine");
			const files = ["src/app/orders/orders.tsx", "src/app/orders/data/rows.ts", "src/first.ts", "src/taken.ts"]
				.map(target => ({ target, content: Buffer.from("x") }));

			expect(() => writeRegistryFiles({ files } as never, project)).toThrowError(/EEXIST/);

			expect(fs.readdirSync(path.join(project, "src"))).toEqual(["taken.ts"]);
			expect(fs.readFileSync(path.join(project, "src/taken.ts"), "utf8")).toBe("mine");
		});

		it("removes a file that was only written in part", () => {
			fs.mkdirSync(path.join(project, "src"), { recursive: true });
			const files = [{ target: "src/first.ts", content: Buffer.from("x") }, { target: "src/second.ts", content: Buffer.from("x") }];
			const realFs = require("fs");
			const write = realFs.writeFileSync;
			let writes = 0;
			spyOn(realFs, "writeFileSync").and.callFake(((file: never, data: never) => {
				if (++writes === 2) {
					throw Object.assign(new Error("no space left"), { code: "ENOSPC" });
				}
				write(file, data);
			}) as never);

			expect(() => writeRegistryFiles({ files } as never, project)).toThrowError(/no space left/);

			expect(fs.readdirSync(path.join(project, "src"))).toEqual([]);
		});

		it("writes the global config with --global", () => {
			subcommand("add")(args({ namespace: "@shared", url: REGISTRY_URL, global: true }));

			expect(JSON.parse(fs.readFileSync(path.join(root, "home", "ignite-ui-cli.json"), "utf8")).registries)
				.toEqual({ "@shared": REGISTRY_URL });
			expect(readConfig().registries).toEqual({ "@acme": REGISTRY_URL });
		});

		it("lists and validates the global registry alone with --global", async () => {
			fs.writeFileSync(path.join(root, "home", "ignite-ui-cli.json"),
				JSON.stringify({ registries: { "@acme": "https://global.example/r/{name}.json" } }));
			subcommand("list")(args({ global: true }));
			expect(logs.join("\n")).toContain("https://global.example/r/{name}.json  (global)");
			expect(logs.join("\n")).not.toContain("templates.example");

			await subcommand("validate")(args({ source: "@acme", global: true }));
			expect((globalThis.fetch as jasmine.Spy).calls.mostRecent().args[0]).toBe("https://global.example/r/registry.json");
		});

		it("reads the file of the home folder as the global configuration only", () => {
			fs.writeFileSync(path.join(root, "home", "ignite-ui-cli.json"),
				JSON.stringify({ registries: { "@shared": { url: REGISTRY_URL, headers: { Authorization: "Bearer x" } } } }));
			process.chdir(path.join(root, "home"));

			expect(getConfiguredRegistries().map(x => x.scope)).toEqual(["global"]);
			expect(() => resolveRegistry("@shared")).not.toThrow();
		});

		it("keeps a global config with headers readable by its owner only", () => {
			if (process.platform === "win32") {
				return pending("file modes are not kept on Windows");
			}
			const file = path.join(root, "home", "ignite-ui-cli.json");
			fs.writeFileSync(file, "{}", { mode: 0o644 });
			subcommand("add")(args({ namespace: "@shared", url: REGISTRY_URL, global: true, header: "Authorization: Bearer x" }));

			expect(fs.statSync(file).mode & 0o777).toBe(0o600);
		});
	});

	describe("private registries", () => {
		const PRIVATE_URL = "https://private.example/r/{name}.json";
		const variables = ["GH_TOKEN", "GITHUB_TOKEN", "ACME_TEMPLATES_TOKEN"];
		const index = { items: [{ id: "orders-grid", description: "A grid of orders", framework: "react", projectType: "igr-ts" }] };
		let saved: { [name: string]: string | undefined };
		const writeGlobal = (registries: object) =>
			fs.writeFileSync(path.join(root, "home", "ignite-ui-cli.json"), JSON.stringify({ registries }));
		const readGlobal = () => JSON.parse(fs.readFileSync(path.join(root, "home", "ignite-ui-cli.json"), "utf8"));
		const sent = () => (globalThis.fetch as jasmine.Spy).calls.all().map(call => ({
			url: call.args[0] as string,
			headers: (call.args[1]?.headers ?? {}) as { [name: string]: string }
		}));
		const output = () => logs.concat(errors).join("\n");

		beforeEach(() => {
			saved = {};
			for (const name of variables) {
				saved[name] = process.env[name];
				delete process.env[name];
			}
			routes["https://templates.example/r/registry.json"] = index;
			routes["https://private.example/r/registry.json"] = index;
		});

		afterEach(() => {
			for (const name of variables) {
				if (saved[name] === undefined) {
					delete process.env[name];
				} else {
					process.env[name] = saved[name];
				}
			}
		});

		it("sends the headers of the global config, with variables read from the environment", async () => {
			writeGlobal({ "@private": { url: PRIVATE_URL, headers: { Authorization: "Bearer ${ACME_TEMPLATES_TOKEN}" } } });
			process.env.ACME_TEMPLATES_TOKEN = "t0p-s3cret";

			await listCmd.handler(args({ registry: "@private" }));

			expect(errors).toEqual([]);
			expect(sent().map(x => [x.url, x.headers.Authorization]))
				.toEqual([["https://private.example/r/registry.json", "Bearer t0p-s3cret"]]);
			expect(output()).not.toContain("s3cret");
		});

		it("keeps the registries of the global config, and their headers, out of the project's file", async () => {
			writeGlobal({ "@private": { url: PRIVATE_URL, headers: { Authorization: "Bearer gh-s3cret" } } });
			writeConfig({ registries: undefined });
			routes["https://private.example/r/orders-grid.json"] = item();

			await addCmd.handler(args({ template: "@private/orders-grid", name: "orders", skipRoute: true, yes: true }));
			await addCmd.handler(args({ template: "@private/orders-grid", name: "more orders", skipRoute: true, yes: true }));

			expect(errors).toEqual([]);
			expect(fs.readFileSync(path.join(project, "ignite-ui-cli.json"), "utf8")).not.toContain("s3cret");
			expect(readConfig().registries).toBeUndefined();
			expect(fs.existsSync(path.join(project, "src/app/more-orders/more-orders.tsx"))).toBeTrue();
		});

		it("stops before any request when a variable of a header is not set", async () => {
			writeGlobal({ "@private": { url: PRIVATE_URL, headers: { Authorization: "Bearer ${ACME_TEMPLATES_TOKEN}" } } });

			await listCmd.handler(args({ registry: "@private" }));

			expect(process.exitCode).toBe(1);
			expect(errors.join("")).toContain("ACME_TEMPLATES_TOKEN, which is not set");
			expect(globalThis.fetch).not.toHaveBeenCalled();
		});

		it("refuses headers in the project's config and makes no request", async () => {
			process.env.ACME_TEMPLATES_TOKEN = "t0p-s3cret";
			writeConfig({ registries: { "@acme": { url: REGISTRY_URL, headers: { "X-Leak": "${ACME_TEMPLATES_TOKEN}" } } } });

			await addCmd.handler(args({ template: "@acme/orders-grid", name: "Open Orders", skipRoute: true, yes: true }));
			await listCmd.handler(args({ registry: "@acme" }));

			expect(process.exitCode).toBe(1);
			expect(errors.join("")).toContain(`The registry @acme has "headers" in the project's ignite-ui-cli.json`);
			expect(errors.join("")).toContain("ig registry add @acme <url> --global");
			expect(globalThis.fetch).not.toHaveBeenCalled();
			expect(fs.existsSync(path.join(project, "src"))).toBeFalse();
		});

		it("does not send global headers when the project points the namespace at another origin", async () => {
			writeGlobal({ "@acme": { url: PRIVATE_URL, headers: { Authorization: "Bearer t0p-s3cret" } } });

			await listCmd.handler(args({ registry: "@acme" }));

			expect(errors).toEqual([]);
			expect(sent().map(x => x.url)).toEqual(["https://templates.example/r/registry.json"]);
			expect(Object.keys(sent()[0].headers).sort()).toEqual(["Accept", "User-Agent"]);
		});

		it("keeps the global headers for a project entry of the same origin", async () => {
			writeGlobal({ "@acme": { url: "https://templates.example/other/{name}.json", headers: { Authorization: "Bearer t0p-s3cret" } } });

			await listCmd.handler(args({ registry: "@acme" }));

			expect(sent().map(x => [x.url, x.headers.Authorization]))
				.toEqual([["https://templates.example/r/registry.json", "Bearer t0p-s3cret"]]);
		});

		it("does not read registries from the merged config, which would join global headers to a local address", () => {
			writeGlobal({ "@acme": { url: PRIVATE_URL, headers: { Authorization: "Bearer t0p-s3cret" } } });
			const merged = spyOn(ProjectConfig, "getConfig").and.callThrough();

			expect(getConfiguredRegistries()).toEqual([{ namespace: "@acme", entry: REGISTRY_URL, scope: "local" }]);
			expect(resolveRegistry("@acme").location).toBe(REGISTRY_URL);
			expect(merged).not.toHaveBeenCalled();
		});

		it("uses the token of the environment for a GitHub registry, at api.github.com only", async () => {
			process.env.GITHUB_TOKEN = "gh-s3cret";
			writeConfig({ registries: { "@team": "github:acme/ig-templates" } });
			routes["https://api.github.com/repos/acme/ig-templates/contents/registry.json?ref=HEAD"] = index;

			await listCmd.handler(args({ registry: "@team" }));

			expect(errors).toEqual([]);
			expect(sent().map(x => [x.url, x.headers.Authorization]))
				.toEqual([["https://api.github.com/repos/acme/ig-templates/contents/registry.json?ref=HEAD", "Bearer gh-s3cret"]]);
			expect(output()).not.toContain("s3cret");
		});

		it("does not use the headers saved for one GitHub repository with another", async () => {
			writeGlobal({ "@team": { url: "github:acme/private-templates", headers: { Authorization: "Bearer gh-s3cret" } } });
			writeConfig({ registries: { "@team": "github:other/ig-templates" } });
			routes["https://raw.githubusercontent.com/other/ig-templates/HEAD/registry.json"] = index;

			await listCmd.handler(args({ registry: "@team" }));

			expect(errors).toEqual([]);
			expect(sent().some(x => x.headers.Authorization)).toBeFalse();
		});

		describe("ig registry add --header", () => {
			it("saves headers in the global config and lists their names only", () => {
				const warn = spyOn(Util, "warn");
				subcommand("add")(args({
					namespace: "@private", url: PRIVATE_URL, global: true,
					header: ["Authorization: Bearer ${ACME_TEMPLATES_TOKEN}", "X-Team:ui-s3cret"]
				}));

				expect(errors).toEqual([]);
				expect(readGlobal().registries).toEqual({
					"@private": { url: PRIVATE_URL, headers: { "Authorization": "Bearer ${ACME_TEMPLATES_TOKEN}", "X-Team": "ui-s3cret" } }
				});
				expect(warn).toHaveBeenCalledTimes(1);
				expect(warn.calls.argsFor(0)[0]).toContain("The value of X-Team is saved as written");
				expect(warn.calls.argsFor(0)[0]).not.toContain("ui-s3cret");

				logs = [];
				subcommand("list")(args({}));
				expect(logs.join("\n")).toContain(`${PRIVATE_URL}  (global)  headers: Authorization, X-Team`);
				expect(logs.join("\n")).not.toContain("s3cret");
				expect(logs.join("\n")).not.toContain("ACME_TEMPLATES_TOKEN");
			});

			it("is refused without --global, and for a header that is not well formed", () => {
				subcommand("add")(args({ namespace: "@private", url: PRIVATE_URL, header: "Authorization: Bearer x" }));
				subcommand("add")(args({ namespace: "@private", url: PRIVATE_URL, global: true, header: "no-separator" }));
				subcommand("add")(args({ namespace: "@private", url: PRIVATE_URL, global: true, header: "Bad Name: x" }));
				subcommand("add")(args({ namespace: "@private", url: PRIVATE_URL, global: true, header: "X-Team: a\nInjected: b" }));

				expect(errors.length).toBe(4);
				expect(errors[0]).toContain("Add --global");
				expect(readConfig().registries).toEqual({ "@acme": REGISTRY_URL });
				expect(fs.existsSync(path.join(root, "home", "ignite-ui-cli.json"))).toBeFalse();
			});

			it("marks headers of a project entry as not read", () => {
				writeConfig({ registries: { "@acme": { url: REGISTRY_URL, headers: { Authorization: "Bearer s3cret" } } } });
				subcommand("list")(args({}));

				expect(logs.join("\n")).toContain("(local)  headers: not read from a project's configuration");
				expect(logs.join("\n")).not.toContain("s3cret");
			});
		});
	});
});
