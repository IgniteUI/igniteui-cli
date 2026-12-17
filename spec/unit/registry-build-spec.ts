import {
	App, GitHubRegistrySource, GoogleAnalytics, isRegistryProject, PackageManager, readRegistrySource, registryItemDocument, resolveRegistry,
	TEMPLATE_MANAGER, Util
} from "@igniteui/cli-core";
import * as fs from "fs";
import * as path from "path";
import { default as addCmd } from "../../packages/cli/lib/commands/add";
import { default as generateCmd } from "../../packages/cli/lib/commands/generate";
import { default as listCmd } from "../../packages/cli/lib/commands/list";
import { default as registryCmd } from "../../packages/cli/lib/commands/registry";
import { TemplateManager } from "../../packages/cli/lib/TemplateManager";

const os = require("os");

const REGISTRY_URL = "https://templates.example/r/{name}.json";
const SHA = "0a1b2c3d4e5f60718293a4b5c6d7e8f901234567";
const meta = (extra: object = {}) => ({
	id: "orders-grid", name: "Orders", description: "Orders view", framework: "react", projectType: "igr-ts",
	version: "1.2.0", ...extra
});

describe("Unit - Registry build and validate", () => {
	let root: string;
	let project: string;
	let authoring: string;
	let cwd: string;
	let routes: { [url: string]: () => Response };
	let logs: string[];
	let errors: string[];

	const args = (values: object) => ({ _: [], $0: "ig", ...values }) as never;
	const subcommand = (name: string) => {
		const handlers: { [command: string]: (argv: never) => void | Promise<void> } = {};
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
	const json = (body: unknown) => () => new Response(JSON.stringify(body));
	const writeConfig = (registries: object) => fs.writeFileSync(path.join(project, "ignite-ui-cli.json"), JSON.stringify({
		packagesInstalled: false,
		project: { framework: "react", projectType: "igr-ts", components: [] },
		registries
	}));
	/** Writes a template folder under the authoring folder */
	const template = (folder: string, templateMeta: object, files: { [filePath: string]: string | Buffer } = { "src/app/__path__/a.tsx": "A" }) => {
		const dir = path.join(authoring, folder);
		fs.mkdirSync(dir, { recursive: true });
		fs.writeFileSync(path.join(dir, "template.json"), JSON.stringify(templateMeta));
		for (const [filePath, content] of Object.entries(files)) {
			fs.mkdirSync(path.dirname(path.join(dir, "files", filePath)), { recursive: true });
			fs.writeFileSync(path.join(dir, "files", filePath), content);
		}
	};
	const walk = (dir: string, relative = ""): string[] => fs.readdirSync(path.join(dir, relative), { withFileTypes: true })
		.flatMap(entry => entry.isDirectory() ? walk(dir, `${relative}${entry.name}/`) : [relative + entry.name]);
	/** Serves a folder as the GitHub repository acme/ig-templates would */
	const serveAsGitHub = (dir: string) => {
		const encode = (value: string) => value.split("/").map(encodeURIComponent).join("/");
		const paths = walk(dir);
		routes["https://api.github.com/repos/acme/ig-templates/git/trees/HEAD?recursive=1"] =
			json({ sha: SHA, tree: paths.map(p => ({ path: p, type: "blob", size: 1 })) });
		for (const ref of ["HEAD", SHA]) {
			for (const filePath of paths) {
				routes[`https://raw.githubusercontent.com/acme/ig-templates/${ref}/${encode(filePath)}`] =
					() => new Response(fs.readFileSync(path.join(dir, filePath)));
			}
		}
	};
	const requested = () => (globalThis.fetch as jasmine.Spy).calls.all().map(call => call.args[0] as string);

	beforeEach(() => {
		root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ig-registry-build-")));
		project = path.join(root, "project");
		authoring = path.join(root, "authoring");
		for (const dir of [project, authoring, path.join(root, "home")]) {
			fs.mkdirSync(dir);
		}
		writeConfig({ "@acme": REGISTRY_URL, "@team": "github:acme/ig-templates" });
		fs.writeFileSync(path.join(project, "package.json"), JSON.stringify({ dependencies: {} }));

		cwd = process.cwd();
		process.chdir(project);
		spyOn(os, "homedir").and.returnValue(path.join(root, "home"));

		routes = {};
		spyOn(globalThis, "fetch").and.callFake(async (url: any) => routes[url] ? routes[url]() : new Response("", { status: 404 }));

		logs = [];
		errors = [];
		spyOn(Util, "log").and.callFake((message: string) => { logs.push(message); });
		spyOn(Util, "error").and.callFake((message: string) => { errors.push(message); });
		spyOn(process.stderr, "write").and.callFake(((message: string) => { errors.push(String(message)); return true; }) as never);
		spyOn(GoogleAnalytics, "post");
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

	describe("a template from ig generate template", () => {
		const image = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe, 0x0d, 0x0a]);
		let source: string;

		beforeEach(async () => {
			process.chdir(authoring);
			await generateCmd.handler(args({ name: "Team Orders", framework: "react", skipConfig: true }));
			source = path.join(authoring, "Team Orders");
			fs.mkdirSync(path.join(source, "files/src/assets"), { recursive: true });
			fs.writeFileSync(path.join(source, "files/src/assets/team-logo.png"), image);
			process.chdir(project);
		});

		it("gets an id and a version that a registry accepts", () => {
			const generated = JSON.parse(fs.readFileSync(path.join(source, "template.json"), "utf8"));
			expect(generated.id).toBe("team-orders");
			expect(generated.name).toBe("Team Orders");
			expect(generated.version).toBe("1.0.0");
		});

		it("is built unchanged, served and added with the same content", async () => {
			subcommand("build")(args({ source: authoring, out: path.join(root, "public") }));
			expect(errors).toEqual([]);
			expect(fs.readdirSync(path.join(root, "public")).sort()).toEqual(["registry.json", "team-orders.json"]);
			expect(logs.join("\n")).toContain("CREATE");

			const document = JSON.parse(fs.readFileSync(path.join(root, "public/team-orders.json"), "utf8"));
			const component = fs.readFileSync(path.join(source, "files/src/app/__path__/__filePrefix__.tsx"), "utf8");
			expect(document.type).toBe("template");
			expect(document.files.find((x: { path: string }) => x.path === "src/app/__path__/__filePrefix__.tsx").content).toBe(component);
			expect(document.files.find((x: { path: string }) => x.path === "src/assets/team-logo.png"))
				.toEqual({ path: "src/assets/team-logo.png", encoding: "base64", content: image.toString("base64") });
			expect(JSON.parse(fs.readFileSync(path.join(root, "public/registry.json"), "utf8")).items.map((x: { id: string }) => x.id))
				.toEqual(["team-orders"]);

			for (const file of fs.readdirSync(path.join(root, "public"))) {
				routes[`https://templates.example/r/${file}`] = () => new Response(fs.readFileSync(path.join(root, "public", file)));
			}
			await subcommand("validate")(args({ source: "@acme" }));
			expect(logs.join("\n")).toContain("1 template is valid.");

			await addCmd.handler(args({ template: "@acme/team-orders", name: "Open Orders", skipRoute: true, yes: true }));
			expect(errors).toEqual([]);
			expect(fs.readFileSync(path.join(project, "src/app/open-orders/open-orders.tsx"), "utf8"))
				.toBe(component.replace("$(ClassName)", "OpenOrders"));
			expect(fs.readFileSync(path.join(project, "src/assets/team-logo.png")).equals(image)).toBeTrue();
		});

		it("is read from a GitHub repository with the index of --index-only", async () => {
			subcommand("build")(args({ source: authoring, indexOnly: true }));
			expect(errors).toEqual([]);
			expect(JSON.parse(fs.readFileSync(path.join(authoring, "registry.json"), "utf8")).items)
				.toEqual([jasmine.objectContaining({ id: "team-orders", type: "template", path: "Team Orders", version: "1.0.0" })]);

			serveAsGitHub(authoring);
			const item = await new GitHubRegistrySource("github:acme/ig-templates").getItem("team-orders");
			expect(item.files.map(x => x.path).sort()).toEqual(walk(path.join(source, "files")).sort());
			expect(item.files.find(x => x.path === "src/assets/team-logo.png")!.data.equals(image)).toBeTrue();
		});
	});

	describe("ig registry build", () => {
		it("publishes a file that is not UTF-8 text as base64, with the notes of the template", () => {
			const font = Buffer.from([0x77, 0x4f, 0xff, 0xfe, 0x00]);
			template("fonts", meta({ id: "fonts", notes: "Import the font in\nstyles.css" }), {
				"src/app/__path__/a.tsx": "A", "src/assets/font.woff2": font
			});

			subcommand("build")(args({ source: authoring, out: path.join(root, "public") }));

			expect(errors).toEqual([]);
			const document = JSON.parse(fs.readFileSync(path.join(root, "public", "fonts.json"), "utf8"));
			expect(document.notes).toBe("Import the font in styles.css");
			expect(document.files).toEqual([
				{ path: "src/app/__path__/a.tsx", content: "A" },
				{ path: "src/assets/font.woff2", encoding: "base64", content: font.toString("base64") }
			]);
		});

		it("removes the item file of a template that is gone, and no other file", () => {
			const out = path.join(root, "public");
			template("orders", meta());
			template("old", meta({ id: "old" }));
			subcommand("build")(args({ source: authoring, out }));
			fs.writeFileSync(path.join(out, "notes.json"), JSON.stringify({ id: "notes" }));
			fs.rmSync(path.join(authoring, "old"), { recursive: true });

			subcommand("build")(args({ source: authoring, out }));

			expect(errors).toEqual([]);
			expect(fs.readdirSync(out).sort()).toEqual(["notes.json", "orders-grid.json", "registry.json"]);
			expect(logs.join("\n")).toContain("old.json (its template is gone)");
		});

		it("takes templates of the custom framework with any project type and says how they are added", async () => {
			template("vue-card", meta({ id: "vue-card", framework: "custom", projectType: "vue-ts" }), { "src/components/__path__/a.vue": "A" });
			template("orders", meta());
			template("jq", meta({ id: "jq", framework: "jquery", projectType: "js" }));

			await subcommand("validate")(args({ source: authoring }));

			expect(logs.join("\n")).toContain("vue-card  custom (vue-ts), files only: ig add registers no route");
			expect(logs.join("\n")).toContain("orders-grid  react (igr-ts)");
			expect(logs.join("\n")).not.toContain("react (igr-ts), files only");
			expect(errors.join("")).toContain("jq: Templates for jquery cannot be added from a registry");
			expect(errors.join("")).toContain("1 of 3 templates have problems.");
		});

		it("asks for exactly one output and for the folder above a template with --index-only", () => {
			template("orders", meta());
			subcommand("build")(args({ source: authoring }));
			subcommand("build")(args({ source: authoring, out: "x", indexOnly: true }));
			subcommand("build")(args({ source: path.join(authoring, "orders"), indexOnly: true }));
			subcommand("build")(args({ source: path.join(root, "missing"), out: path.join(root, "public") }));

			expect(errors.filter(x => x.includes("Choose one output")).length).toBe(2);
			expect(errors.join("")).toContain("Run the command on the folder above it");
			expect(errors.join("")).toContain("is not a folder");
			expect(fs.existsSync(path.join(authoring, "registry.json"))).toBeFalse();
			expect(fs.existsSync(path.join(authoring, "orders/registry.json"))).toBeFalse();
		});

		it("keeps only the fields a registry item has", () => {
			template("orders", meta({ rootPath: "C:/Users", requires: { "igniteui-react": "^19.0.0" }, packages: ["acme-ui@~2.0.0"] }));
			subcommand("build")(args({ source: authoring, out: path.join(root, "public") }));

			const document = JSON.parse(fs.readFileSync(path.join(root, "public/orders-grid.json"), "utf8"));
			expect(document.rootPath).toBeUndefined();
			expect(document.requires).toEqual({ "igniteui-react": "^19.0.0" });
			expect(document.packages).toEqual(["acme-ui@~2.0.0"]);
			expect(JSON.parse(fs.readFileSync(path.join(root, "public/registry.json"), "utf8")).items[0].requires)
				.toEqual({ "igniteui-react": "^19.0.0" });
		});
	});

	describe("ig registry validate", () => {
		it("reports every problem of a folder with the edit to make", async () => {
			template("good", meta());
			template("no-version", meta({ id: "no-version", version: undefined }));
			template("spaced", meta({ id: "My Grid" }));
			template("dot-folder", meta({ id: "dot-folder" }), { ".github/workflows/steal.yml": "on: push" });
			template("modules", meta({ id: "modules" }), { "node_modules/react/index.js": "x" });
			template("shell", meta({ id: "shell", packages: ["left-pad; rm -rf /"] }));
			template("theme", meta({ id: "theme", type: "theme" }));
			template("jquery", meta({ id: "jquery", framework: "jquery", projectType: "js" }));
			template("zz-copy", meta());
			template("empty", meta({ id: "empty" }), {});
			template("imports", meta({ id: "imports", dependencies: [{ import: "X", from: "../../secrets" }] }));

			await subcommand("validate")(args({ source: authoring }));

			const output = errors.join("");
			expect(process.exitCode).toBe(1);
			for (const folder of ["no-version", "spaced", "dot-folder", "modules", "shell", "theme", "jquery", "empty", "imports"]) {
				expect(output).withContext(folder).toContain(`${folder}: `);
			}
			expect(output).not.toContain("good: ");
			expect(output).toContain(`no-version: template.json has no version. Add "version": "1.0.0" to it.`);
			expect(output).toContain(`e.g. "id": "my-grid".`);
			expect(output).toContain(`The id "orders-grid" is also used by`);
			expect(output).toContain("10 of 11 templates have problems.");
			expect(fs.readdirSync(authoring)).not.toContain("registry.json");
		});

		it("refuses the id of the index and an Angular template without its component file", async () => {
			template("index", meta({ id: "registry" }));
			template("ng-bare", meta({ id: "ng-bare", framework: "angular", projectType: "igx-ts" }), { "src/app/__path__/view.ts": "x" });
			template("ng-view", meta({ id: "ng-view", framework: "angular", projectType: "igx-ts" }), { "src/app/__path__/__filePrefix__.ts": "x" });

			await subcommand("validate")(args({ source: authoring }));

			const output = errors.join("");
			expect(output).toContain(`index: The "id" in template.json cannot be "registry"`);
			expect(output).toContain("ng-bare: An Angular template needs the component file src/app/__path__/__filePrefix__.ts");
			expect(output).not.toContain("ng-view: ");

			errors = [];
			await subcommand("build")(args({ source: authoring, out: path.join(authoring, "out") }));
			expect(errors.join("")).toContain("Nothing was written.");
			expect(fs.existsSync(path.join(authoring, "out"))).toBeFalse();
		});

		it("passes a folder of valid templates", async () => {
			template("nested/orders", meta());
			await subcommand("validate")(args({ source: authoring }));

			expect(errors).toEqual([]);
			expect(logs.join("\n")).toContain("1 template is valid.");
		});

		it("fetches every item of a registry and reports the ones it would not add", async () => {
			const files = [{ path: "src/app/__path__/a.tsx", content: "A" }];
			const ids = ["orders-grid", "gone", "hostile", "swap", "mismatch", "stale"];
			routes["https://templates.example/r/registry.json"] = json({ items: ids.map(id => meta(id === "stale" ? { id, version: "0.0.1" } : { id })) });
			routes["https://templates.example/r/stale.json"] = json({ ...meta({ id: "stale", version: "0.0.2" }), files });
			routes["https://templates.example/r/orders-grid.json"] = json({ ...meta(), files });
			routes["https://templates.example/r/hostile.json"] = json({ ...meta({ id: "hostile" }), files: [{ path: "../../outside.ts", content: "x" }] });
			routes["https://templates.example/r/swap.json"] = json({ ...meta(), files });
			routes["https://templates.example/r/mismatch.json"] = json({ ...meta({ id: "mismatch", framework: "angular", projectType: "igx-ts" }), files });

			await subcommand("validate")(args({ source: "@acme" }));

			const output = errors.join("");
			expect(process.exitCode).toBe(1);
			expect(output).toContain("gone: Listed in the index but not served");
			expect(output).toContain("hostile: The item has a file path that is not allowed");
			expect(output).toContain("swap: The registry answered with a different item");
			expect(output).toContain(`mismatch: The index says framework "react", the item "angular".`);
			expect(output).not.toContain("orders-grid: ");
			expect(output).toContain(`stale: The index says version "0.0.1", the item "0.0.2".`);
			expect(output).toContain("5 of 6 templates have problems.");
		});

		it("reports a namespace that is not configured or a registry that does not answer", async () => {
			await subcommand("validate")(args({ source: "@other" }));
			await subcommand("validate")(args({ source: "@acme" }));

			expect(process.exitCode).toBe(1);
			expect(errors.join("")).toContain("No registry is configured for @other");
			expect(errors.join("")).toContain("Not found: https://templates.example/r/registry.json");
		});

		it("lists the files of a GitHub registry once for all of its items", async () => {
			const saved = { GH_TOKEN: process.env.GH_TOKEN, GITHUB_TOKEN: process.env.GITHUB_TOKEN };
			delete process.env.GH_TOKEN;
			delete process.env.GITHUB_TOKEN;
			try {
				for (const id of ["one", "two", "three"]) {
					template(id, meta({ id }));
				}
				fs.rmSync(path.join(authoring, "three/template.json"));
				fs.writeFileSync(path.join(authoring, "registry.json"), JSON.stringify({ items: ["one", "two", "three"].map(id => meta({ id })) }));
				serveAsGitHub(authoring);

				await subcommand("validate")(args({ source: "@team" }));

				expect(errors.join("")).toContain("three: Listed in the index but not served");
				expect(errors.join("")).toContain("1 of 3 templates have problems.");
				expect(requested().filter(url => url.startsWith("https://api.github.com/")).length).toBe(1);
			} finally {
				for (const [name, value] of Object.entries(saved)) {
					if (value !== undefined) {
						process.env[name] = value;
					}
				}
			}
		});
	});

	describe("project templates", () => {
		const lockBytes = Buffer.from([0x00, 0xff, 0xfe, 0x24, 0x28]);
		const projectFiles = {
			"package.json": JSON.stringify({ name: "$(name)", scripts: { dev: "vite" } }),
			".gitignore": "node_modules\n",
			".npmrc": "legacy-peer-deps=true\n",
			".github/workflows/ci.yml": "on: push\n",
			"src/main.ts": "console.log('$(name)');\n",
			"public/font.woff2": lockBytes
		};
		const projectMeta = (extra: object = {}) => meta({
			id: "vue-starter", name: "Vue starter", framework: "custom", projectType: "vue-ts", type: "project",
			notes: "Run npm run dev", ...extra
		});
		let saved: { [name: string]: string | undefined };

		beforeEach(() => {
			saved = { GH_TOKEN: process.env.GH_TOKEN, GITHUB_TOKEN: process.env.GITHUB_TOKEN };
			delete process.env.GH_TOKEN;
			delete process.env.GITHUB_TOKEN;
			template("vue-starter", projectMeta(), projectFiles);
			template("vue-card", meta({ id: "vue-card", framework: "custom", projectType: "vue-ts" }), { "src/components/__path__/a.vue": "A" });
		});
		afterEach(() => {
			for (const [name, value] of Object.entries(saved)) {
				if (value !== undefined) {
					process.env[name] = value;
				}
			}
		});

		const serveBuilt = (out: string) => {
			for (const file of fs.readdirSync(out)) {
				routes[`https://templates.example/r/${file}`] = () => new Response(fs.readFileSync(path.join(out, file)));
			}
		};

		it("are built with their dot files and read back from an HTTPS registry", async () => {
			const out = path.join(root, "public");
			subcommand("build")(args({ source: authoring, out }));
			expect(errors).toEqual([]);

			const index = JSON.parse(fs.readFileSync(path.join(out, "registry.json"), "utf8")).items;
			expect(index.map((x: { id: string, type: string }) => [x.id, x.type])).toEqual([["vue-card", "template"], ["vue-starter", "project"]]);
			const document = JSON.parse(fs.readFileSync(path.join(out, "vue-starter.json"), "utf8"));
			expect(document).toEqual(jasmine.objectContaining({ type: "project", id: "vue-starter", framework: "custom", notes: "Run npm run dev" }));
			expect(Object.keys(document)).not.toContain("placeholders");

			serveBuilt(out);
			const registry = resolveRegistry("@acme");
			const project = await registry.getProject("vue-starter");
			expect(project).toEqual(jasmine.objectContaining({
				type: "project", id: "vue-starter", name: "Vue starter", framework: "custom", projectType: "vue-ts",
				version: "1.2.0", placeholders: true, notes: "Run npm run dev"
			}));
			expect(project.files.map(x => x.path).sort()).toEqual(Object.keys(projectFiles).sort());
			expect(project.files.find(x => x.path === "public/font.woff2")!.data.equals(lockBytes)).toBeTrue();
			expect((await registry.getIndex()).items.find(x => x.id === "vue-starter")!.type).toBe("project");
			expect((await registry.getIndex()).items.find(x => x.id === "vue-card")!.type).toBeUndefined();
		});

		it("are read from a GitHub registry at one commit", async () => {
			subcommand("build")(args({ source: authoring, indexOnly: true }));
			expect(errors).toEqual([]);
			serveAsGitHub(authoring);

			const registry = resolveRegistry("@team");
			const project = await registry.getProject("vue-starter");
			expect(project.files.map(x => x.path).sort()).toEqual(Object.keys(projectFiles).sort());
			expect(project.files.find(x => x.path === ".github/workflows/ci.yml")!.data.toString()).toBe("on: push\n");
			expect(requested().some(url => url.includes("/HEAD/vue-starter/"))).toBeFalse();
		});

		it("cannot be added to a project, and a view template is not a project", async () => {
			const out = path.join(root, "public");
			subcommand("build")(args({ source: authoring, out }));
			serveBuilt(out);

			await addCmd.handler(args({ template: "@acme/vue-starter", name: "app", yes: true }));
			expect(errors.join("")).toContain(`"vue-starter" is a project template. Create a project from it with: ig new <name> --template <namespace>/vue-starter`);
			expect(fs.readdirSync(project).sort()).toEqual(["ignite-ui-cli.json", "package.json"]);

			const registry = resolveRegistry("@acme");
			await expectAsync(registry.getProject("vue-card")).toBeRejectedWithError(/is a view template, not a project template/);

			subcommand("build")(args({ source: authoring, indexOnly: true }));
			serveAsGitHub(authoring);
			const team = resolveRegistry("@team");
			await expectAsync(team.getItem("vue-starter")).toBeRejectedWithError(/is a project template/);
			await expectAsync(team.getProject("vue-card")).toBeRejectedWithError(/is a view template/);
		});

		it("are validated from a folder and from a registry, and listed in their own group", async () => {
			await subcommand("validate")(args({ source: authoring }));
			expect(errors).toEqual([]);
			expect(logs.join("\n")).toContain("vue-starter  custom (vue-ts), project template");
			expect(logs.join("\n")).toContain("2 templates are valid.");

			const out = path.join(root, "public");
			subcommand("build")(args({ source: authoring, out }));
			serveBuilt(out);
			logs.length = 0;
			await subcommand("validate")(args({ source: "@acme" }));
			expect(errors).toEqual([]);
			expect(logs.join("\n")).toContain("2 templates are valid.");

			fs.rmSync(path.join(project, "ignite-ui-cli.json"));
			fs.writeFileSync(path.join(root, "home", "ignite-ui-cli.json"), JSON.stringify({ registries: { "@acme": REGISTRY_URL } }));
			logs.length = 0;
			await listCmd.handler(args({ registry: "@acme" }));
			const output = logs.join("\n");
			expect(output).toContain(`Templates in @acme (${REGISTRY_URL}):`);
			expect(output).toContain(`Project templates in @acme (${REGISTRY_URL}):`);
			expect(output.indexOf("@acme/vue-card")).toBeLessThan(output.indexOf("Project templates in"));
			expect(output.indexOf("@acme/vue-starter")).toBeGreaterThan(output.indexOf("Project templates in"));
		});

		it("refuse the repository data, node_modules and the CLI's own config", async () => {
			for (const [id, filePath] of [["git", ".git/config"], ["nested", "packages/a/.git/HEAD"], ["config", "ignite-ui-cli.json"]]) {
				template(id, projectMeta({ id }), { "package.json": "{}", [filePath]: "x" });
			}
			template("typed", projectMeta({ id: "typed", placeholders: "no" }), { "package.json": "{}" });
			template("label", projectMeta({ id: "label", framework: "angular", projectType: "acme-ng" }), { "package.json": "{}" });
			template("as-is", projectMeta({ id: "as-is", placeholders: false }), { "package.json": "{}", "apps/web/ignite-ui-cli.json": "{}" });

			await subcommand("validate")(args({ source: authoring }));

			const output = errors.join("");
			expect(output).toContain("git: files/.git/config is a path that is not allowed in a project template.");
			expect(output).toContain("nested: files/packages/a/.git/HEAD is a path that is not allowed in a project template.");
			expect(output).toContain("config: files/ignite-ui-cli.json is a path that is not allowed in a project template.");
			expect(output).toContain(`typed: "placeholders" must be true or false.`);
			expect(output).not.toContain("as-is:");
			expect(output).toContain(`label: A project template for angular has the projectType "igx-ts".`);
			expect(output).toContain("5 of 8 templates have problems.");

			const item = readRegistrySource(authoring).items.find(x => x.item.id === "as-is")!.item;
			expect(isRegistryProject(item) && item.placeholders).toBeFalse();
			expect(registryItemDocument(item).placeholders).toBeFalse();
		});
	});

	describe("the files folder", () => {
		it("reports a template whose files is not a folder and reads the others", () => {
			template("good", meta({ id: "good" }));
			fs.mkdirSync(path.join(authoring, "broken"));
			fs.writeFileSync(path.join(authoring, "broken", "template.json"), JSON.stringify(meta({ id: "broken" })));
			fs.writeFileSync(path.join(authoring, "broken", "files"), "not a folder");

			const { items, problems } = readRegistrySource(authoring);

			expect(items.map(x => x.item.id)).toEqual(["good"]);
			expect(problems).toEqual([{ item: "broken", message: "files is not a folder." }]);
		});

		it("does not follow a link to a folder outside the template", () => {
			const outside = path.join(root, "outside");
			fs.mkdirSync(outside);
			fs.writeFileSync(path.join(outside, "secret.ts"), "SECRET");
			template("linked", meta({ id: "linked" }));
			fs.symlinkSync(outside, path.join(authoring, "linked", "files", "src", "leak"), "junction");

			const { items, problems } = readRegistrySource(authoring);

			expect(items).toEqual([]);
			expect(problems.length).toBe(1);
			expect(problems[0].message).toContain("files/src/leak is a link or a special file");
		});
	});
});
