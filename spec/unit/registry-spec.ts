import {
	App, checkRegistryRequires, createRegistrySource, decodeItemFiles, loadRegistryTemplateFolder, FetchLike, GitHubRegistrySource, HttpRegistrySource, isRegistryFilePath, isSafeRelativePath, parseRegistryId, REGISTRY_DOT_FILES,
	REGISTRY_LIMITS, RegistryError, registryGet, registryGetJson, RegistryItemFile, Util, validateIndex, validateItem, writeRegistryItemToCache
} from "@igniteui/cli-core";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** Answers each URL from a map and records the requests */
function fakeFetch(routes: { [url: string]: () => Response }) {
	const requests: { url: string, init?: RequestInit }[] = [];
	const fetch: FetchLike = async (url, init) => {
		requests.push({ url, init });
		return routes[url] ? routes[url]() : new Response("", { status: 404 });
	};
	return { fetch, requests };
}

async function rejection(promise: Promise<unknown>): Promise<RegistryError> {
	try {
		await promise;
	} catch (error) {
		return error as RegistryError;
	}
	throw new Error("expected a rejection");
}

function code(run: () => unknown): string | undefined {
	try {
		run();
	} catch (error) {
		return (error as RegistryError).code;
	}
	return undefined;
}

const file = (filePath: string, content = "x"): RegistryItemFile => ({ path: filePath, data: Buffer.from(content) });
const meta = (extra: object = {}) => ({
	id: "orders-grid", name: "Orders", description: "Orders view", framework: "react", projectType: "igr-ts",
	version: "1.2.0", ...extra
});

describe("Unit - Template registries", () => {
	describe("ids and paths", () => {
		it("parses @namespace/id only", () => {
			expect(parseRegistryId("@acme/orders-grid")).toEqual({ namespace: "@acme", id: "orders-grid" });
			for (const value of ["grid", "@acme", "@acme/", "acme/grid", "@acme/a/b", "@Acme/grid", "@acme/../x", "@acme/Grid", "@/grid", "@acme/registry"]) {
				expect(parseRegistryId(value)).withContext(value).toBeNull();
			}
		});

		it("accepts template paths with placeholders", () => {
			expect(isSafeRelativePath("src/app/__path__/__filePrefix__.test.tsx")).toBeTrue();
			expect(isSafeRelativePath("src/assets/logo.png")).toBeTrue();
		});

		it("refuses paths that leave the folder or reach protected places", () => {
			const hostile = [
				"../outside.ts", "GIT~1/hooks/pre-commit", "GITHUB~1/workflows/x.yml", "src/../../outside.ts", "/etc/passwd", "C:/Windows/x", "src\\app\\x.ts", "src//x.ts", "./x.ts",
				".npmrc", ".github/workflows/ci.yml", "src/.env", "node_modules/pkg/index.js", "src/Node_Modules/x.js",
				"src/x.ts ", "src/x.", "src/nul", "src/con.txt", "src/a\u0000b.ts", "src/a\nb.ts", "", "a".repeat(261)
			];
			for (const value of hostile) {
				expect(isSafeRelativePath(value)).withContext(JSON.stringify(value)).toBeFalse();
			}
			expect(isSafeRelativePath(undefined)).toBeFalse();
			expect(isSafeRelativePath(["src/x.ts"])).toBeFalse();
		});

		it("lets an item add a fixed set of dot files and GitHub templates only", () => {
			// a change of this list is a security decision
			expect(REGISTRY_DOT_FILES).toEqual([".env.example", ".env.sample", ".env.template", ".gitkeep"]);
			const allowed = [
				"src/app/x.ts", ".env.example", "src/app/__path__/.gitkeep", ".env.sample", ".env.template",
				".github/PULL_REQUEST_TEMPLATE.md", ".github/pull_request_template.md", ".github/PULL_REQUEST_TEMPLATE/feature.md",
				".github/ISSUE_TEMPLATE/bug_report.md", ".github/ISSUE_TEMPLATE/bug-report.yml", ".github/ISSUE_TEMPLATE/idea.yaml"
			];
			for (const value of allowed) {
				expect(isRegistryFilePath(value)).withContext(value).toBeTrue();
			}
			const refused = [
				".env", ".env.local", ".env.example.local", ".ENV.EXAMPLE", ".env.example/x.ts", ".env.example ", ".env.example.",
				".env.example:stream", "src/.env", ".npmrc", ".gitignore", ".editorconfig", ".vscode/tasks.json", ".husky/pre-commit",
				".hidden/.gitkeep", "../.env.example", "node_modules/.gitkeep",
				".github/workflows/ci.yml", ".github/workflows/.gitkeep", ".github/.env.example", ".github/CODEOWNERS",
				".github/dependabot.yml", ".github/copilot-instructions.md", ".github/actions/x/action.yml", ".github/FUNDING.yml",
				".github/ISSUE_TEMPLATE/config.yml", ".github/ISSUE_TEMPLATE/CONFIG.yaml", ".github/ISSUE_TEMPLATE/x.js",
				".github/ISSUE_TEMPLATE/../workflows/ci.yml", ".github/ISSUE_TEMPLATE/sub/x.md", ".github/ISSUE_TEMPLATE/.md",
				".github/PULL_REQUEST_TEMPLATE.yml", ".github/PULL_REQUEST_TEMPLATE/x.yml", "src/.github/ISSUE_TEMPLATE/bug.md",
				".GITHUB/ISSUE_TEMPLATE/bug.md", ".github/issue_template/bug.md", ".github\\ISSUE_TEMPLATE\\bug.md"
			];
			for (const value of refused) {
				expect(isRegistryFilePath(value)).withContext(value).toBeFalse();
			}
			for (const value of allowed.filter(x => x.includes("/.") || x.startsWith("."))) {
				expect(isSafeRelativePath(value)).withContext(value).toBeFalse();
			}
			expect(isRegistryFilePath(undefined)).toBeFalse();
		});

		it("refuses files with an ordinary name that a tool reads on its own", () => {
			const refused = [
				"package.json", "packages/x/Package.json", "src/package.json", "package-lock.json", "npm-shrinkwrap.json", "binding.gyp",
				"native/binding.gyp", "bunfig.toml", "pnpm-workspace.yaml", "AGENTS.md", "src/app/__path__/CLAUDE.md", "docs/gemini.md",
				"vite.config.ts", "postcss.config.js", "babel.config.cjs", "eslint.config.mjs", "packages/x/jest.config.mts",
				"karma.conf.js", "proxy.conf.js", "vitest.workspace.ts", "__filePrefix__.config.js", "Jenkinsfile",
				"azure-pipelines.yml", "bitbucket-pipelines.yml", "babel.config.json", "tools/jest.config.json", "nodemon.json",
				"src/nodemon.json", "yarn.lock", "apps/site/pnpm-lock.yaml", "bun.lock", "bun.lockb", "ignite-ui-cli.json",
				"src/Ignite-UI-CLI.json", "webpack.config.babel.js", "gulpfile.js", "Gruntfile.ts", "gulpfile.babel.js",
				"AGENTS.override.md", "src/app/__path__/CLAUDE.local.md", "src/views/orders/prettier.config.js",
				"src/app/__path__/stylelint.config.mjs", "src/app/eslint.config.js", "src/postcss.config.cjs", "src/lint-staged.config.js",
				"tsconfig.json", "src/app/__path__/tsconfig.json", "src/tsconfig.app.json", "src/app/jsconfig.json",
				"buildspec.yml", "cloudbuild.yaml", "appveyor.yml", "lefthook.yml", "lefthook.yaml", "tools/lefthook-local.yml", "src/lefthook.toml"
			];
			for (const value of refused) {
				expect(isRegistryFilePath(value)).withContext(value).toBeFalse();
			}
			// in the sources a name like these is a file of the app
			for (const value of ["src/app/__path__/__filePrefix__.config.ts", "src/app/app.config.ts", "src/config.ts", "config/routes.ts", "docs/agents-guide.md",
				"src/assets/app.config.json", "public/config.json", "data/orders.json"]) {
				expect(isRegistryFilePath(value)).withContext(value).toBeTrue();
			}
		});
	});

	describe("item validation", () => {
		it("keeps only the known fields", () => {
			const item = validateItem(meta({
				packages: ["igniteui-react-grids@~19.0.0", "@acme/ui"],
				dependencies: ["igGrid"],
				templatePaths: ["C:/Users"],
				rootPath: "C:/Users",
				delimiters: { content: { start: "<", end: ">" } },
				widget: "x"
			}), [file("src/app/__path__/__filePrefix__.tsx")], "orders-grid");

			expect(Object.keys(item).sort()).toEqual([
				"components", "controlGroup", "dependencies", "description", "files", "framework", "id",
				"listInComponentTemplates", "listInCustomTemplates", "name", "packages", "projectType", "requires", "version"
			]);
			expect(item.packages).toEqual(["igniteui-react-grids@~19.0.0", "@acme/ui"]);
			expect(item.listInCustomTemplates).toBeTrue();
		});

		it("removes control characters from text shown in the terminal", () => {
			const item = validateItem(meta({ name: "Or\u001b[31mders", description: "a\r\nb" }), [file("a.ts")], "orders-grid");
			expect(item.name).toBe("Or [31mders");
			expect(item.description).toBe("a  b");
		});

		it("refuses an item with another id, a bad version or bad field types", () => {
			const files = [file("a.ts")];
			expect(code(() => validateItem(meta({ id: "other" }), files, "orders-grid"))).toBe("invalid_payload");
			expect(code(() => validateItem(meta({ version: "../1" }), files, "orders-grid"))).toBe("invalid_payload");
			expect(code(() => validateItem(meta({ version: undefined }), files, "orders-grid"))).toBe("invalid_payload");
			expect(code(() => validateItem(meta({ framework: 5 }), files, "orders-grid"))).toBe("invalid_payload");
			expect(code(() => validateItem(meta({ packages: "x" }), files, "orders-grid"))).toBe("invalid_payload");
			expect(code(() => validateItem(meta({ listInCustomTemplates: "yes" }), files, "orders-grid"))).toBe("invalid_payload");
			expect(code(() => validateItem([], files, "orders-grid"))).toBe("invalid_payload");
			expect(code(() => validateItem(meta(), [], "orders-grid"))).toBe("invalid_payload");
		});

		it("uses the fallback version when the item names none", () => {
			expect(validateItem(meta({ version: undefined }), [file("a.ts")], "orders-grid", "0a1b2c3d4e5f").version).toBe("0a1b2c3d4e5f");
		});

		it("refuses package entries that are not a name with a plain version", () => {
			const hostile = [
				"pkg && rm -rf /", "git+https://evil.example/x.git", "https://evil.example/x.tgz", "file:../x", "../x",
				"pkg@>=1 <2", "pkg@npm:other@1", "Pkg", "@scope", "pkg@", 5, "ui@payload.tgz", "payload.tgz", "ui@vendor.tar.gz", "ui@x.TAR",
				"orders@.", "orders@..", "orders@.cache"
			];
			for (const entry of hostile) {
				expect(code(() => validateItem(meta({ packages: [entry] }), [file("a.ts")], "orders-grid")))
					.withContext(String(entry)).toBe("invalid_payload");
			}
		});

		it("refuses hostile file paths and duplicates that differ only in case", () => {
			expect(code(() => validateItem(meta(), [file("../x.ts")], "orders-grid"))).toBe("invalid_payload");
			expect(code(() => validateItem(meta(), [file("/abs/x.ts")], "orders-grid"))).toBe("invalid_payload");
			expect(code(() => validateItem(meta(), [file("src/A.ts"), file("src/a.ts")], "orders-grid"))).toBe("invalid_payload");
		});

		it("enforces the file count and size limits", () => {
			const many = Array.from({ length: REGISTRY_LIMITS.files + 1 }, (_x, i) => file(`f${i}.ts`));
			expect(code(() => validateItem(meta(), many, "orders-grid"))).toBe("too_large");

			const big = [{ path: "big.ts", data: Buffer.alloc(REGISTRY_LIMITS.fileBytes + 1) }];
			expect(code(() => validateItem(meta(), big, "orders-grid"))).toBe("too_large");

			const total = Array.from({ length: 6 }, (_x, i) => ({ path: `f${i}.ts`, data: Buffer.alloc(REGISTRY_LIMITS.fileBytes) }));
			expect(code(() => validateItem(meta(), total, "orders-grid"))).toBe("too_large");
		});

		it("decodes utf8 and base64 files and refuses other shapes", () => {
			const files = decodeItemFiles({
				files: [{ path: "a.ts", content: "héllo" }, { path: "b.png", content: "AAEC", encoding: "base64" }]
			});
			expect(files[0].data.toString("utf8")).toBe("héllo");
			expect([...files[1].data]).toEqual([0, 1, 2]);

			expect(code(() => decodeItemFiles({}))).toBe("invalid_payload");
			expect(code(() => decodeItemFiles({ files: [{ path: "a.ts" }] }))).toBe("invalid_payload");
			expect(code(() => decodeItemFiles({ files: [{ path: "a.ts", content: "x", encoding: "hex" }] }))).toBe("invalid_payload");
		});

		it("validates the index", () => {
			const index = validateIndex({
				items: [{ id: "orders-grid", framework: "react", projectType: "igr-ts", description: "d", extra: 1 }]
			});
			expect(index.items[0]).toEqual(jasmine.objectContaining({ id: "orders-grid", name: "orders-grid", description: "d" }));
			expect((index.items[0] as unknown as { extra?: number }).extra).toBeUndefined();

			expect(code(() => validateIndex({}))).toBe("invalid_payload");
			expect(code(() => validateIndex({ items: ["x"] }))).toBe("invalid_payload");
			expect(code(() => validateIndex({ items: [{ id: "../x", framework: "react", projectType: "igr-ts" }] }))).toBe("invalid_payload");
			expect(code(() => validateIndex({
				items: [{ id: "x", framework: "react", projectType: "igr-ts", path: "../../other" }]
			}))).toBe("invalid_payload");
		});
	});

	describe("Angular items", () => {
		const angular = (extra: object = {}) => meta({ framework: "angular", projectType: "igx-ts", ...extra });
		const withDependency = (dependency: unknown) =>
			code(() => validateItem(angular({ dependencies: [dependency] }), [file("a.ts")], "orders-grid"));

		it("keeps the known fields of a dependency and the package placeholders", () => {
			const item = validateItem(angular({
				addAsNgModuleDeclaration: true,
				dependencies: [
					"igxGrid",
					{ import: ["IgxGridComponent", "IgxColumnComponent"], from: "<%=igxPackage%>", standalone: true, eval: "x", path: "../x" },
					{ import: "IgcDockManagerModule", from: "<%=dockManagerPackage%>/loader", root: false },
					{ provide: "OrdersService", from: "@acme/orders/services" }
				]
			}), [file("a.ts")], "orders-grid");

			expect(item.dependencies).toEqual([
				"igxGrid",
				{ import: ["IgxGridComponent", "IgxColumnComponent"], from: "<%=igxPackage%>", standalone: true },
				{ import: "IgcDockManagerModule", from: "<%=dockManagerPackage%>/loader", root: false },
				{ provide: "OrdersService", from: "@acme/orders/services" }
			]);
			expect(item.addAsNgModuleDeclaration).toBeTrue();
			expect(item.addAsNgModuleImport).toBeUndefined();
		});

		it("refuses dependencies that would put anything but an import of a package into the user's code", () => {
			for (const hostile of [
				{ import: "X } from 'y'; require('child_process').exec('calc'); import { Z", from: "igniteui-angular" },
				{ import: ["Ok", "not ok"], from: "igniteui-angular" },
				{ import: "<%=ClassName%>", from: "igniteui-angular" },
				{ import: "X", from: "./src/app/services/data" },
				{ import: "X", from: "../../outside" },
				{ import: "X", from: "/etc/passwd" },
				{ import: "X", from: "C:/Users/x" },
				{ import: "X", from: "igniteui-angular/../../x" },
				{ import: "X", from: "<%=name%>" },
				{ import: "X", from: "igniteui-angular'; evil(); '" },
				{ import: "X", from: "igniteui-angular", standalone: "yes" },
				{ import: 1 },
				["X"],
				1
			]) {
				expect(withDependency(hostile)).withContext(JSON.stringify(hostile)).toBe("invalid_payload");
			}
		});

		it("takes object dependencies for Angular only and checks the NgModule flags", () => {
			expect(code(() => validateItem(meta({ dependencies: [{ import: "X", from: "y" }] }), [file("a.ts")], "orders-grid")))
				.toBe("invalid_payload");
			expect(code(() => validateItem(angular({ addAsNgModuleImport: "no" }), [file("a.ts")], "orders-grid"))).toBe("invalid_payload");
		});

		it("round-trips through the cache into a template", () => {
			const root = fs.mkdtempSync(path.join(os.tmpdir(), "ig-registry-spec-"));
			try {
				const dependencies = [{ import: "IgxGridComponent", from: "<%=igxPackage%>", standalone: true }];
				const item = validateItem(angular({ dependencies, addAsNgModuleImport: false, packages: ["@acme/ui@1.0.0"] }),
					[file("src/app/__path__/__filePrefix__.ts")], "orders-grid");
				const created: string[] = [];
				const template = loadRegistryTemplateFolder(writeRegistryItemToCache("@acme", item, root), (framework, projectType, rootPath) => {
					created.push(`${framework}|${projectType}`);
					return { rootPath, addAsNgModuleImport: true, addAsNgModuleDeclaration: false } as any;
				});

				expect(created).toEqual(["angular|igx-ts"]);
				expect(template.dependencies).toEqual(dependencies);
				expect(template.addAsNgModuleImport).toBeFalse();
				expect(template.addAsNgModuleDeclaration).toBeFalse();
				expect(template.packages).toEqual(["@acme/ui@1.0.0"]);
				expect(template.files).toBeUndefined();
				expect(template.requires).toBeUndefined();
			} finally {
				fs.rmSync(root, { recursive: true, force: true });
			}
		});
	});

	describe("requires", () => {
		let root: string;
		let cwd: string;
		const project = (manifest: object, installed: { [name: string]: string } = {}) => {
			fs.writeFileSync(path.join(root, "package.json"), JSON.stringify(manifest));
			for (const [name, version] of Object.entries(installed)) {
				fs.mkdirSync(path.join(root, "node_modules", name), { recursive: true });
				fs.writeFileSync(path.join(root, "node_modules", name, "package.json"), JSON.stringify({ name, version }));
			}
		};

		beforeEach(() => {
			root = fs.mkdtempSync(path.join(os.tmpdir(), "ig-registry-spec-"));
			cwd = process.cwd();
			process.chdir(root);
			App.initialize();
		});
		afterEach(() => {
			process.chdir(cwd);
			fs.rmSync(root, { recursive: true, force: true });
		});

		it("validates package names and ranges", () => {
			const item = validateItem(meta({ requires: { "igniteui-react": "^19.0.0 || ^20.0.0", "@acme/ui": ">=1.2.0 <2" } }),
				[file("a.ts")], "orders-grid");
			expect(item.requires).toEqual({ "igniteui-react": "^19.0.0 || ^20.0.0", "@acme/ui": ">=1.2.0 <2" });

			for (const requires of [{ "../x": "^1.0.0" }, { "igniteui-react": "^1.0.0; rm -rf" }, { "igniteui-react": 19 }, ["x"]]) {
				expect(code(() => validateItem(meta({ requires }), [file("a.ts")], "orders-grid")))
					.withContext(JSON.stringify(requires)).toBe("invalid_payload");
			}
		});

		it("compares with the installed version", () => {
			project({ dependencies: { "igniteui-angular": "^21.0.0" } }, { "igniteui-angular": "21.1.3" });

			expect(checkRegistryRequires({ "igniteui-angular": "^21.0.0" })).toEqual([]);
			expect(checkRegistryRequires({ "igniteui-angular": "^19.0.0" }))
				.toEqual(["It was written for igniteui-angular ^19.0.0; this project has 21.1.3."]);
		});

		it("checks the licensed package of a licensed project", () => {
			project({ dependencies: { "@infragistics/igniteui-angular": "^21.0.0" } }, { "@infragistics/igniteui-angular": "21.1.3" });

			expect(checkRegistryRequires({ "igniteui-angular": "^21.0.0" })).toEqual([]);
			expect(checkRegistryRequires({ "igniteui-angular": "^19.0.0" }))
				.toEqual(["It was written for @infragistics/igniteui-angular ^19.0.0; this project has 21.1.3."]);
		});

		it("falls back to the range in package.json when packages are not installed", () => {
			project({ dependencies: { "igniteui-react": "~19.2.0" }, devDependencies: { vite: "^7.0.0" } });

			expect(checkRegistryRequires({ "igniteui-react": "^19.0.0", vite: ">=6" })).toEqual([]);
			expect(checkRegistryRequires({ "igniteui-react": "^18.0.0" }))
				.toEqual(["It was written for igniteui-react ^18.0.0; this project asks for ~19.2.0."]);
		});

		it("reports a package the project does not list, unless the item installs it", () => {
			project({ dependencies: {} });

			expect(checkRegistryRequires({ "@acme/ui": "^2.0.0" }))
				.toEqual(["It was written for @acme/ui ^2.0.0; this project does not list that package."]);
			expect(checkRegistryRequires({ "@acme/ui": "^2.0.0" }, ["@acme/ui"])).toEqual([]);
		});

		it("ignores ranges it cannot read and never throws", () => {
			project({ dependencies: { "igniteui-react": "workspace:*" } });
			expect(checkRegistryRequires({ "igniteui-react": "not a range", other: "^1.0.0 ||| x" })).toEqual([]);
			expect(checkRegistryRequires({ "igniteui-react": "^19.0.0" })).toEqual([]);

			fs.writeFileSync(path.join(root, "package.json"), "{ not json");
			expect(checkRegistryRequires({ "igniteui-react": "^19.0.0" }).length).toBe(1);
		});
	});

	describe("item types", () => {
		it("skips index entries of a type it does not know, whatever their shape", () => {
			const index = validateIndex({
				items: [
					{ id: "a", framework: "react", projectType: "igr-ts" },
					{ id: "b", framework: "react", projectType: "igr-ts", type: "template" },
					{ id: "Dark Theme", type: "theme", tokens: {} },
					{ id: "c", framework: "react", projectType: "igr-ts", type: 1 }
				]
			});
			expect(index.items.map(x => x.id)).toEqual(["a", "b"]);
		});

		it("refuses an item of another type and accepts a template", () => {
			expect(code(() => validateItem(meta({ type: "theme" }), [file("a.ts")], "orders-grid"))).toBe("unsupported_item");
			expect(validateItem(meta({ type: "template" }), [file("a.ts")], "orders-grid").id).toBe("orders-grid");
		});
	});

	describe("requests", () => {
		it("refuses anything but https", async () => {
			const { fetch, requests } = fakeFetch({});
			expect((await rejection(registryGet("http://templates.acme.com/r/x.json", { fetch }))).code).toBe("network");
			expect((await rejection(registryGet("file:///etc/passwd", { fetch }))).code).toBe("network");
			expect(requests.length).toBe(0);
		});

		it("follows https redirects by hand and refuses a redirect to http", async () => {
			const { fetch, requests } = fakeFetch({
				"https://a.example/x": () => new Response("", { status: 302, headers: { location: "https://b.example/y" } }),
				"https://b.example/y": () => new Response("ok"),
				"https://a.example/down": () => new Response("", { status: 301, headers: { location: "http://b.example/y" } })
			});
			expect((await registryGet("https://a.example/x", { fetch })).toString()).toBe("ok");
			expect(requests.every(x => x.init?.redirect === "manual")).toBeTrue();
			expect(requests.every(x => !Object.keys(x.init?.headers ?? {}).some(h => /authorization|cookie/i.test(h)))).toBeTrue();

			expect((await rejection(registryGet("https://a.example/down", { fetch }))).code).toBe("network");
			expect(requests.some(x => x.url.startsWith("http://"))).toBeFalse();
		});

		it("stops after too many redirects", async () => {
			const { fetch } = fakeFetch({
				"https://a.example/loop": () => new Response("", { status: 302, headers: { location: "https://a.example/loop" } })
			});
			expect((await rejection(registryGet("https://a.example/loop", { fetch }))).code).toBe("network");
		});

		it("reports missing items, server errors and oversized answers", async () => {
			const { fetch } = fakeFetch({
				"https://a.example/500": () => new Response("", { status: 500 }),
				"https://a.example/big": () => new Response("x".repeat(50)),
				"https://a.example/declared": () => new Response("x", { headers: { "content-length": "999999999" } })
			});
			expect((await rejection(registryGet("https://a.example/missing", { fetch }))).code).toBe("not_found");
			expect((await rejection(registryGet("https://a.example/500", { fetch }))).code).toBe("network");
			expect((await rejection(registryGet("https://a.example/big", { fetch, maxBytes: 10 }))).code).toBe("too_large");
			expect((await rejection(registryGet("https://a.example/declared", { fetch, maxBytes: 10 }))).code).toBe("too_large");
		});

		it("reports a failed connection as a network error", async () => {
			const fetch: FetchLike = async () => { throw new Error("getaddrinfo ENOTFOUND"); };
			const error = await rejection(registryGet("https://a.example/x", { fetch }));
			expect(error.code).toBe("network");
			expect(error.message).toContain("a.example");
		});

		describe("credentials", () => {
			const credentials = { origin: "https://a.example", headers: { "Authorization": "Bearer s3cret-value", "X-Team": "ui" } };
			const sentTo = (requests: { url: string, init?: RequestInit }[]) => requests
				.filter(x => Object.keys(x.init?.headers ?? {}).some(name => /authorization|x-team/i.test(name)))
				.map(x => x.url);

			it("sends them to their origin and to no other host or port", async () => {
				const { fetch, requests } = fakeFetch({
					"https://a.example/direct": () => new Response("ok"),
					"https://b.example/other": () => new Response("ok"),
					"https://a.example:8443/port": () => new Response("ok")
				});
				await registryGet("https://a.example/direct", { fetch, credentials });
				await registryGet("https://b.example/other", { fetch, credentials });
				await registryGet("https://a.example:8443/port", { fetch, credentials });
				await registryGet("https://a.example/direct", { fetch });

				expect(sentTo(requests)).toEqual(["https://a.example/direct"]);
				expect(requests[0].init?.headers).toEqual({
					"User-Agent": "igniteui-cli", "Authorization": "Bearer s3cret-value", "X-Team": "ui", "Accept": "application/json"
				});
			});

			it("drops them once a redirect leaves the origin, also when a later one comes back", async () => {
				const redirect = (location: string) => () => new Response("", { status: 302, headers: { location } });
				const { fetch, requests } = fakeFetch({
					"https://a.example/x": redirect("https://b.example/y"),
					"https://b.example/y": redirect("https://a.example/z"),
					"https://a.example/z": () => new Response("ok"),
					"https://a.example/same": redirect("/z")
				});
				expect((await registryGet("https://a.example/x", { fetch, credentials })).toString()).toBe("ok");
				expect(requests.map(x => x.url)).toEqual(["https://a.example/x", "https://b.example/y", "https://a.example/z"]);
				expect(sentTo(requests)).toEqual(["https://a.example/x"]);

				requests.length = 0;
				await registryGet("https://a.example/same", { fetch, credentials });
				expect(sentTo(requests)).toEqual(["https://a.example/same", "https://a.example/z"]);
			});

			it("does not let a header replace the media type that is asked for", async () => {
				const { fetch, requests } = fakeFetch({ "https://a.example/x": () => new Response("ok") });
				await registryGet("https://a.example/x", {
					fetch, accept: "text/plain",
					credentials: { origin: "https://a.example", headers: { "accept": "text/html", "user-agent": "acme" } }
				});
				expect(requests[0].init?.headers).toEqual({ "user-agent": "acme", "Accept": "text/plain" });
			});

			it("keeps their values out of every error message", async () => {
				const failing: FetchLike = async () => { throw new Error(`"Bearer s3cret-value" is an invalid header value`); };
				const { fetch } = fakeFetch({
					"https://a.example/401": () => new Response("Bearer s3cret-value", { status: 401 }),
					"https://a.example/403": () => new Response("", { status: 403 }),
					"https://a.example/500": () => new Response("", { status: 500 }),
					"https://a.example/html": () => new Response("<html>"),
					"https://a.example/loop": () => new Response("", { status: 302, headers: { location: "https://a.example/loop" } })
				});
				const errors = [
					await rejection(registryGet("https://a.example/x", { fetch: failing, credentials })),
					await rejection(registryGet("https://a.example/401", { fetch, credentials })),
					await rejection(registryGet("https://a.example/403", { fetch, credentials })),
					await rejection(registryGet("https://a.example/500", { fetch, credentials })),
					await rejection(registryGet("https://a.example/missing", { fetch, credentials })),
					await rejection(registryGet("https://a.example/loop", { fetch, credentials })),
					await rejection(registryGet("https://a.example/big", { fetch, credentials, maxBytes: 0 })),
					await rejection(registryGetJson("https://a.example/html", { fetch, credentials }))
				];
				expect(errors.map(x => x.code))
					.toEqual(["network", "unauthorized", "network", "network", "not_found", "network", "not_found", "invalid_payload"]);
				for (const error of errors) {
					expect(error.message).not.toContain("s3cret");
				}
				expect(errors[1].message).toContain("refused the credentials");
				expect((await rejection(registryGet("https://a.example/401", { fetch }))).message).toContain("asks for a login");
			});
		});
	});

	describe("proxy", () => {
		const http = require("http");
		const variables = ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "NO_PROXY", "no_proxy", "NODE_USE_ENV_PROXY"];
		let saved: { [name: string]: string | undefined };
		let proxy: any;
		let direct: any;
		let tunnels: string[];
		const listen = (server: any) => new Promise<string>(resolve =>
			server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`)));
		const close = (server: any) => new Promise<void>(resolve => {
			server.closeAllConnections();
			server.close(() => resolve());
		});

		beforeEach(async () => {
			saved = {};
			for (const name of variables) {
				saved[name] = process.env[name];
				delete process.env[name];
			}
			tunnels = [];
			// refuses every tunnel: enough to see which requests are sent its way
			proxy = http.createServer((_request: unknown, response: any) => { response.writeHead(502); response.end(); });
			proxy.on("connect", (request: { url: string }, socket: any) => {
				tunnels.push(request.url);
				socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
			});
			direct = http.createServer((_request: unknown, response: any) => response.end("direct"));
			process.env.HTTPS_PROXY = process.env.HTTP_PROXY = await listen(proxy);
		});

		afterEach(async () => {
			for (const name of variables) {
				if (saved[name] === undefined) {
					delete process.env[name];
				} else {
					process.env[name] = saved[name];
				}
			}
			await close(proxy);
			await close(direct);
		});

		it("sends registry requests through the proxy of the environment and leaves other requests alone", async () => {
			if (typeof http.setGlobalProxyFromEnv !== "function") {
				pending("this Node version cannot switch the proxy on at runtime");
			}
			const directUrl = await listen(direct);
			expect(await (await fetch(directUrl)).text()).toBe("direct");
			expect(tunnels).toEqual([]);

			const error = await rejection(registryGet("https://templates.example/r/registry.json"));
			expect(error.code).toBe("network");
			expect(error.message).not.toContain("NODE_USE_ENV_PROXY");
			expect(tunnels).toEqual(["templates.example:443"]);

			expect(await (await fetch(directUrl)).text()).toBe("direct");
			expect(tunnels).toEqual(["templates.example:443"]);
		});

		it("leaves the proxy to Node when it was started with its own switch", async () => {
			process.env.NODE_USE_ENV_PROXY = "1";
			const setFromEnv = spyOn(http, "setGlobalProxyFromEnv");
			spyOn(globalThis, "fetch").and.rejectWith(new Error("fetch failed"));

			const error = await rejection(registryGet("https://templates.example/r/registry.json"));
			expect(setFromEnv).not.toHaveBeenCalled();
			expect(error.message).not.toContain("NODE_USE_ENV_PROXY");
		});

		it("goes on without a proxy when Node refuses the switch", async () => {
			spyOn(http, "setGlobalProxyFromEnv").and.throwError("changed in this version");
			spyOn(globalThis, "fetch").and.resolveTo(json({ ok: true }));

			expect(JSON.parse((await registryGet("https://templates.example/r/registry.json")).toString())).toEqual({ ok: true });
		});

		it("names the switch to set on a Node version that has no runtime one", async () => {
			const original = http.setGlobalProxyFromEnv;
			http.setGlobalProxyFromEnv = undefined;
			spyOn(globalThis, "fetch").and.rejectWith(new Error("fetch failed"));
			try {
				const error = await rejection(registryGet("https://templates.example/r/registry.json"));
				expect(error.message).toContain("Could not reach templates.example");
				expect(error.message).toContain("NODE_USE_ENV_PROXY=1");

				delete process.env.HTTPS_PROXY;
				delete process.env.HTTP_PROXY;
				expect((await rejection(registryGet("https://templates.example/r/registry.json"))).message)
					.not.toContain("NODE_USE_ENV_PROXY");
			} finally {
				http.setGlobalProxyFromEnv = original;
			}
		});
	});

	describe("sources", () => {
		it("picks the source from the config entry", () => {
			expect(createRegistrySource("https://t.example/r/{name}.json")).toBeInstanceOf(HttpRegistrySource);
			expect(createRegistrySource("github:acme/ig-templates")).toBeInstanceOf(GitHubRegistrySource);
			expect(createRegistrySource({ url: "github:acme/ig-templates", ref: "v2" }).location)
				.toBe("https://github.com/acme/ig-templates at v2");

			const invalid = [
				"http://t.example/r/{name}.json", "https://t.example/r/item.json", "github:acme", "github:acme/../x",
				{ url: "github:acme/x", ref: "../main" }, { url: "github:acme/x", ref: "-x y" },
				{ url: "https://t.example/{name}.json", ref: "v2" }, { url: 5 }, null,
				{ url: "https://t.example/{name}.json", headers: "Authorization: x" },
				{ url: "https://t.example/{name}.json", headers: { "Bad Name": "x" } },
				{ url: "https://t.example/{name}.json", headers: { "X-Team": 5 } },
				{ url: "https://t.example/{name}.json", headers: { "X-Team": "a\nInjected: b" } }
			];
			for (const entry of invalid) {
				expect(code(() => createRegistrySource(entry as never))).withContext(JSON.stringify(entry)).toBe("invalid_registry_config");
			}
		});

		it("reads an item and the index from an HTTP registry", async () => {
			const { fetch, requests } = fakeFetch({
				"https://t.example/r/orders-grid.json": () => json({ ...meta(), files: [{ path: "src/app/__path__/a.tsx", content: "A" }] }),
				"https://t.example/r/registry.json": () => json({ items: [meta()] })
			});
			const source = new HttpRegistrySource("https://t.example/r/{name}.json", fetch);

			const item = await source.getItem("orders-grid");
			expect(item.files.map(x => x.path)).toEqual(["src/app/__path__/a.tsx"]);
			expect((await source.getIndex()).items.map(x => x.id)).toEqual(["orders-grid"]);
			expect(requests.map(x => x.url)).toEqual(["https://t.example/r/orders-grid.json", "https://t.example/r/registry.json"]);
		});

		it("refuses an HTTP answer that is not JSON or is another item", async () => {
			const { fetch } = fakeFetch({
				"https://t.example/r/html.json": () => new Response("<html>"),
				"https://t.example/r/swap.json": () => json({ ...meta(), files: [{ path: "a.ts", content: "A" }] })
			});
			const source = new HttpRegistrySource("https://t.example/r/{name}.json", fetch);
			expect((await rejection(source.getItem("html"))).code).toBe("invalid_payload");
			expect((await rejection(source.getItem("swap"))).code).toBe("invalid_payload");
		});

		describe("GitHub", () => {
			const sha = "0a1b2c3d4e5f60718293a4b5c6d7e8f901234567";
			const raw = `https://raw.githubusercontent.com/acme/ig-templates/${sha}`;
			const api = "https://api.github.com/repos/acme/ig-templates";
			const tree = `${api}/git/trees/v2?recursive=1`;
			const blobSha = (index: number) => String(index).repeat(40);
			const blobs = (...paths: string[]) => json({
				sha,
				tree: paths.map((p, index) => ({ path: p, type: "blob", size: 1, sha: blobSha(index) }))
			});
			const authorization = (request: { init?: RequestInit }) =>
				(request.init?.headers as { [name: string]: string } | undefined)?.Authorization;
			const publicRoutes = () => ({
				[`${raw}/registry.json`]: () => json({ items: [{ ...meta({ version: undefined }), path: "templates/orders" }] }),
				[tree]: () => blobs("README.md", "templates/orders/template.json", "templates/orders/files/src/app/__path__/a.tsx",
					"templates/orders/files/src/assets/logo.png", "templates/other/files/x.ts"),
				[`${raw}/templates/orders/template.json`]: () => json(meta({ version: undefined, packages: ["igniteui-react-grids"] })),
				[`${raw}/templates/orders/files/src/app/__path__/a.tsx`]: () => new Response("A"),
				[`${raw}/templates/orders/files/src/assets/logo.png`]: () => new Response(new Uint8Array([0, 255, 1]))
			});

			it("reads an item from its template folder at the commit the listing names", async () => {
				const { fetch, requests } = fakeFetch(publicRoutes());
				const item = await new GitHubRegistrySource("github:acme/ig-templates", "v2", fetch).getItem("orders-grid");

				expect(item.files.map(x => x.path)).toEqual(["src/app/__path__/a.tsx", "src/assets/logo.png"]);
				expect([...item.files[1].data]).toEqual([0, 255, 1]);
				expect(item.version).toBe("0a1b2c3d4e5f");
				expect(item.packages).toEqual(["igniteui-react-grids"]);
				expect(requests[0].url).toBe(tree);
				expect(requests.slice(1).every(x => x.url.startsWith(`${raw}/`))).toBeTrue();
				expect(requests.length).toBe(5);
				expect(requests.some(x => authorization(x))).toBeFalse();
			});

			it("reads the index at the ref without a call to the API", async () => {
				const { fetch, requests } = fakeFetch({
					"https://raw.githubusercontent.com/acme/ig-templates/v2/registry.json": () => json({ items: [meta()] })
				});
				const index = await new GitHubRegistrySource("github:acme/ig-templates", "v2", fetch).getIndex();
				expect(index.items.map(x => x.id)).toEqual(["orders-grid"]);
				expect(requests.length).toBe(1);
			});

			it("refuses an item that is not in the index, has no template.json or has hostile paths", async () => {
				const routes: { [url: string]: () => Response } = {
					[`${raw}/registry.json`]: () => json({ items: [meta(), meta({ id: "bare" }), meta({ id: "dots" })] }),
					[tree]: () => blobs("orders-grid/files/a.ts", "dots/template.json", "dots/files/.github/workflows/x.yml"),
					[`${raw}/dots/template.json`]: () => json(meta({ id: "dots" }))
				};
				const { fetch, requests } = fakeFetch(routes);
				const source = new GitHubRegistrySource("github:acme/ig-templates", "v2", fetch);

				expect((await rejection(source.getItem("missing"))).code).toBe("not_found");
				expect((await rejection(source.getItem("orders-grid"))).code).toBe("not_found");
				expect((await rejection(source.getItem("dots"))).code).toBe("invalid_payload");
				expect(requests.some(x => x.url.includes(".github/workflows"))).toBeFalse();
			});

			it("refuses a truncated tree or one without a commit, and reports the rate limit", async () => {
				const get = (answer: () => Response) =>
					rejection(new GitHubRegistrySource("github:acme/ig-templates", "v2", fakeFetch({ [tree]: answer }).fetch).getItem("orders-grid"));

				expect((await get(() => json({ sha, tree: [], truncated: true }))).code).toBe("invalid_payload");
				expect((await get(() => json({ sha: "v2", tree: [] }))).code).toBe("invalid_payload");

				const error = await get(() => new Response("", { status: 403 }));
				expect(error.code).toBe("network");
				expect(error.message).toContain("limits requests");
			});

			it("says what a private repository needs when there is no token", async () => {
				const error = await rejection(new GitHubRegistrySource("github:acme/ig-templates", "v2", fakeFetch({}).fetch).getItem("orders-grid"));
				expect(error.code).toBe("not_found");
				expect(error.message).toContain("GH_TOKEN");

				const listing = await rejection(new GitHubRegistrySource("github:acme/ig-templates", "v2", fakeFetch({}).fetch).getIndex());
				expect(listing.code).toBe("not_found");
				expect(listing.message).toContain("registry.json was not found in https://github.com/acme/ig-templates at v2");
				expect(listing.message).toContain("GH_TOKEN");
				expect(listing.message).not.toContain("raw.githubusercontent.com");
			});

			it("reports an answer that is cut off as a network problem", async () => {
				const address = "https://templates.example/r/a.json";
				const cut = () => new Response(new ReadableStream({
					start(controller) {
						controller.enqueue(new TextEncoder().encode("{"));
						controller.error(new TypeError("terminated"));
					}
				}));
				const error = await rejection(registryGet(address, { fetch: fakeFetch({ [address]: cut }).fetch }));

				expect(error instanceof RegistryError).toBeTrue();
				expect(error.code).toBe("network");
				expect(error.message).toContain("The answer of templates.example was cut off: terminated");
			});

			describe("with a token", () => {
				const token = "Bearer gh-s3cret-token";
				const credentials = { origin: "https://api.github.com", headers: { Authorization: token } };
				const privateRoutes = () => ({
					[tree]: () => blobs("README.md", "templates/orders/template.json", "templates/orders/files/src/app/__path__/a.tsx"),
					[`${api}/contents/registry.json?ref=${sha}`]: () => json({ items: [{ ...meta(), path: "templates/orders" }] }),
					[`${api}/contents/registry.json?ref=v2`]: () => json({ items: [meta()] }),
					[`${api}/contents/templates/orders/template.json?ref=${sha}`]: () => json(meta()),
					[`${api}/git/blobs/${blobSha(2)}`]: () => new Response("", { status: 302, headers: { location: "https://objects.example/blob" } }),
					"https://objects.example/blob": () => new Response("A")
				});

				it("reads everything from the API and sends the token nowhere else", async () => {
					const { fetch, requests } = fakeFetch(privateRoutes());
					const source = new GitHubRegistrySource("github:acme/ig-templates", "v2", fetch, credentials);
					const item = await source.getItem("orders-grid");
					await source.getIndex();

					expect(item.files.map(x => [x.path, x.data.toString()])).toEqual([["src/app/__path__/a.tsx", "A"]]);
					expect(requests.some(x => new URL(x.url).hostname === "raw.githubusercontent.com")).toBeFalse();
					for (const request of requests) {
						expect(authorization(request)).withContext(request.url)
							.toBe(request.url.startsWith("https://api.github.com/") ? token : undefined);
					}
					expect(requests.filter(x => authorization(x)).length).toBe(5);
				});

				it("goes on without a token of the environment that GitHub rejects", async () => {
					const warn = spyOn(Util, "warn");
					const open = fakeFetch(publicRoutes());
					const requests: string[] = [];
					const fetch: FetchLike = async (url, init) => {
						requests.push(url);
						return authorization({ init }) ? new Response("", { status: 401 }) : open.fetch(url, init);
					};
					const source = new GitHubRegistrySource("github:acme/ig-templates", "v2", fetch, { ...credentials, fromEnvironment: true });

					expect((await source.getItem("orders-grid")).files.length).toBe(2);
					expect(requests.slice(0, 2)).toEqual([tree, tree]);
					expect(open.requests.some(x => authorization(x))).toBeFalse();
					expect(warn).toHaveBeenCalledTimes(1);
					expect(warn.calls.argsFor(0)[0]).toContain("GH_TOKEN");
					expect(warn.calls.argsFor(0)[0]).not.toContain("s3cret");
				});

				it("stops when the token of the registry's own entry is rejected", async () => {
					const warn = spyOn(Util, "warn");
					const requests: string[] = [];
					const fetch: FetchLike = async url => { requests.push(url); return new Response("", { status: 401 }); };
					const error = await rejection(new GitHubRegistrySource("github:acme/ig-templates", "v2", fetch, credentials).getItem("orders-grid"));

					expect(error.code).toBe("unauthorized");
					expect(error.message).toContain("refused the credentials");
					expect(error.message).not.toContain("s3cret");
					expect(requests).toEqual([tree]);
					expect(warn).not.toHaveBeenCalled();
				});
			});
		});
	});

	describe("cache", () => {
		let root: string;
		beforeEach(() => root = fs.mkdtempSync(path.join(os.tmpdir(), "ig-registry-spec-")));
		afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

		it("writes the template.json of the item, none of its files, and replaces an earlier copy", () => {
			const item = validateItem(meta(), [file("src/app/__path__/a.tsx", "A"), file("src/assets/b.txt", "B")], "orders-grid");
			const dir = writeRegistryItemToCache("@acme", item, root);

			expect(dir).toBe(path.join(root, "@acme", "orders-grid", "1.2.0"));
			expect(fs.readdirSync(dir)).toEqual(["template.json"]);
			const template = JSON.parse(fs.readFileSync(path.join(dir, "template.json"), "utf8"));
			expect(template.id).toBe("orders-grid");
			expect(template.files).toBeUndefined();

			fs.writeFileSync(path.join(dir, "left-over.txt"), "x");
			writeRegistryItemToCache("@acme", { ...item, name: "Renamed" }, root);
			expect(fs.readdirSync(dir)).toEqual(["template.json"]);
			expect(JSON.parse(fs.readFileSync(path.join(dir, "template.json"), "utf8")).name).toBe("Renamed");
		});
	});
});
