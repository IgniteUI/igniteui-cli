/* eslint-disable no-template-curly-in-string */
import { App, FS_TOKEN, GoogleAnalytics, IFileSystem, ProjectConfig, TEMPLATE_MANAGER, Util } from "@igniteui/cli-core";
import * as cli from "../../packages/cli/lib/cli";
import { default as doc } from "../../packages/cli/lib/commands/doc";
import { default as doctor } from "../../packages/cli/lib/commands/doctor";
import * as doctorRunner from "../../packages/cli/lib/doctor";
import {
	aiChecks, checkBundledServer, checkInstructions, checkMcpConfig, checkSkills
} from "../../packages/cli/lib/doctor/ai";
import {
	checkCliVersion, checkGit, checkNode, checkNpm, environmentChecks
} from "../../packages/cli/lib/doctor/environment";
import { feedChecks } from "../../packages/cli/lib/doctor/feed";
import {
	checkAngularMajor, checkConfig, checkInstalledPackages, checkMixedPackages, checkPackageJson, checkPackageVersions,
	projectChecks
} from "../../packages/cli/lib/doctor/project";
import { registryChecks } from "../../packages/cli/lib/doctor/registries";
import { formatJson, formatText } from "../../packages/cli/lib/doctor/report";
import { CheckResult, DoctorContext } from "../../packages/cli/lib/doctor/types";
import { satisfies, shell } from "../../packages/cli/lib/doctor/util";
import * as fs from "fs";
import * as path from "path";

const os = require("os");

const CLI_DIR = path.resolve(__dirname, "../../packages/cli");

const MCP_SERVERS = {
	"igniteui-cli": { command: "npx", args: ["-y", "@igniteui/mcp-server"] },
	"igniteui-theming": { command: "npx", args: ["-y", "igniteui-theming", "igniteui-theming-mcp"] }
};

/** `files` are keyed by project-relative path; `node_modules` lookups arrive as absolute paths. */
function mockFileSystem(files: Record<string, string | object> = {}, dirs: string[] = []) {
	const find = (filePath: string) => {
		const normalized = filePath.replace(/\\/g, "/").replace(/^\.\//, "");
		return Object.keys(files).find(key => normalized === key || normalized.endsWith("/" + key));
	};
	const fileSystem: IFileSystem = {
		fileExists: (filePath) => find(filePath) !== undefined,
		readFile: (filePath) => {
			const content = files[find(filePath)!];
			return typeof content === "string" ? content : JSON.stringify(content);
		},
		writeFile: () => fail("the doctor must not write files"),
		directoryExists: (dirPath) => dirs.includes(dirPath),
		glob: (dirPath) => Object.keys(files).filter(key => key.startsWith(`${dirPath}/`))
	};
	const getProjectLibrary = jasmine.createSpy("getProjectLibrary").and.callFake(
		(framework: string, type?: string) => framework === "angular" && (!type || type === "igx-ts")
			? { projectType: "igx-ts" }
			: undefined);
	(spyOn(App.container, "get") as jasmine.Spy).and.callFake((token: string) => {
		if (token === FS_TOKEN) {
			return fileSystem;
		}
		return token === TEMPLATE_MANAGER ? { getProjectLibrary } : undefined;
	});
}

function context(overrides: Partial<DoctorContext> = {}): DoctorContext {
	return {
		offline: false,
		cliDir: CLI_DIR,
		framework: "angular",
		inProject: true,
		hasPackageJson: true,
		packageJson: {},
		...overrides
	};
}

function stubDocs() {
	return spyOn(doc, "loadDocs").and.resolveTo({
		LocalDocsProvider: class { public init = () => Promise.resolve(); }
	} as any);
}

function installed(name: string, version: string): Record<string, object> {
	return { [`node_modules/${name}/package.json`]: { version } };
}

describe("Unit - Doctor", () => {
	describe("version ranges", () => {
		it("evaluates the common range forms", () => {
			expect(satisfies("22.2.1", "~22.2.0")).toBeTrue();
			expect(satisfies("22.3.0", "~22.2.0")).toBeFalse();
			expect(satisfies("22.3.0", "^22.2.0")).toBeTrue();
			expect(satisfies("23.0.0", "^22.2.0")).toBeFalse();
			expect(satisfies("22.1.9", "^22.2.0")).toBeFalse();
			expect(satisfies("0.11.4", "^0.11.0")).toBeTrue();
			expect(satisfies("0.12.0", "^0.11.0")).toBeFalse();
			expect(satisfies("7.3.2", "7.3.2")).toBeTrue();
			expect(satisfies("7.3.3", "7.3.2")).toBeFalse();
			expect(satisfies("7.3.3", ">=7.0.0")).toBeTrue();
			expect(satisfies("22.2.1", "22")).toBeTrue();
			expect(satisfies("23.0.0", "22")).toBeFalse();
			expect(satisfies("22.2.1", "22.2")).toBeTrue();
			expect(satisfies("22.3.0", "22.2")).toBeFalse();
		});
		it("evaluates compound ranges and prereleases as npm does", () => {
			expect(satisfies("1.5.0", ">=1.0.0 <2.0.0")).toBeTrue();
			expect(satisfies("2.0.0", ">=1.0.0 <2.0.0")).toBeFalse();
			expect(satisfies("1.5.0", "^1.0.0 || ^3.0.0")).toBeTrue();
			expect(satisfies("22.0.0-rc.0", "^22.0.0")).toBeFalse();
			expect(satisfies("22.0.0-rc.1", "^22.0.0-rc.0")).toBeTrue();
		});
		it("does not evaluate what is not a range", () => {
			expect(satisfies("1.0.0", "latest")).toBeNull();
			expect(satisfies("1.0.0", "file:../pkg")).toBeNull();
			expect(satisfies("1.0.0", "workspace:*")).toBeNull();
		});
	});

	describe("environment", () => {
		it("fails below Node 20 and warns below Node 24", () => {
			expect(checkNode("18.20.0").status).toBe("fail");
			expect(checkNode("22.12.0").status).toBe("warn");
			expect(checkNode("24.1.0").status).toBe("ok");
			expect(checkNode("26.0.0").fix).toBeUndefined();
		});
		it("fails without npm and warns without git", async () => {
			spyOn(shell, "run").and.resolveTo(null);
			expect((await checkNpm()).status).toBe("fail");
			expect((await checkGit()).status).toBe("warn");
		});
		it("reports the npm and git versions", async () => {
			spyOn(shell, "run").and.callFake(async (command: string) =>
				command.startsWith("npm") ? "11.0.0" : "git version 2.50.0");
			expect(await checkNpm()).toEqual(jasmine.objectContaining({ status: "ok", detail: "npm 11.0.0" }));
			expect(await checkGit()).toEqual(jasmine.objectContaining({ status: "ok", detail: "git version 2.50.0" }));
		});
		it("checks dotnet for Blazor projects only", async () => {
			spyOn(shell, "run").and.resolveTo(null);
			const angular = await environmentChecks(context({ framework: "angular", offline: true }));
			expect(angular.map(x => x.id)).toEqual(["node", "npm", "git", "cli-version"]);
			const blazor = await environmentChecks(context({ framework: "blazor", offline: true }));
			expect(blazor.map(x => x.id)).toEqual(["node", "npm", "git", "dotnet", "cli-version"]);
			expect(blazor.find(x => x.id === "dotnet")!.status).toBe("fail");
		});
		it("compares the CLI version with the latest on npm", async () => {
			const run = spyOn(shell, "run").and.resolveTo("999.0.0");
			const outdated = await checkCliVersion(context());
			expect(outdated.status).toBe("warn");
			expect(outdated.detail).toContain("latest is 999.0.0");
			expect(run).toHaveBeenCalledWith("npm view igniteui-cli version", jasmine.any(Number));

			run.and.resolveTo("0.0.1");
			expect((await checkCliVersion(context())).status).toBe("ok");

			run.and.resolveTo(null);
			expect((await checkCliVersion(context())).status).toBe("skip");
		});
		it("treats a prerelease as older than its release", async () => {
			const cliDir = "prerelease-cli";
			const moduleLoader = require("module");
			const originalLoad = moduleLoader._load;
			spyOn(moduleLoader, "_load").and.callFake(function (this: unknown, request: string, ...args: unknown[]) {
				return request === path.join(cliDir, "package.json")
					? { version: "15.9.0-beta.1" }
					: originalLoad.call(this, request, ...args);
			});
			spyOn(shell, "run").and.resolveTo("15.9.0");
			const result = await checkCliVersion(context({ cliDir }));
			expect(result.status).toBe("warn");
			expect(result.detail).toBe("Ignite UI CLI 15.9.0-beta.1 (latest is 15.9.0)");
		});
		it("does not query npm when offline", async () => {
			const run = spyOn(shell, "run");
			expect((await checkCliVersion(context({ offline: true }))).status).toBe("skip");
			expect(run).not.toHaveBeenCalled();
		});
	});

	describe("project", () => {
		it("skips outside a project", async () => {
			expect(await projectChecks(context({ inProject: false }))).toEqual([
				jasmine.objectContaining({ id: "project", status: "skip" })
			]);
		});
		it("skips the config check without a config file", () => {
			spyOn(ProjectConfig, "hasLocalConfig").and.returnValue(false);
			expect(checkConfig().status).toBe("skip");
		});
		it("fails on a config file that doesn't parse", () => {
			spyOn(ProjectConfig, "hasLocalConfig").and.returnValue(true);
			spyOn(ProjectConfig, "localConfig").and.throwError("The ignite-ui-cli.json file is not parsed correctly.");
			const result = checkConfig();
			expect(result.status).toBe("fail");
			expect(result.detail).toContain("not parsed correctly");
		});
		it("resolves the framework and project type to a project library", () => {
			mockFileSystem();
			spyOn(ProjectConfig, "hasLocalConfig").and.returnValue(true);
			const localConfig = spyOn(ProjectConfig, "localConfig")
				.and.returnValue({ project: { framework: "angular", projectType: "igx-ts" } } as any);
			expect(checkConfig()).toEqual(jasmine.objectContaining({ status: "ok", detail: "ignite-ui-cli.json: angular / igx-ts" }));

			localConfig.and.returnValue({ project: { framework: "angular", projectType: "igr-ts" } } as any);
			expect(checkConfig().status).toBe("fail");
		});
		it("skips a config file that sets no framework", () => {
			spyOn(ProjectConfig, "hasLocalConfig").and.returnValue(true);
			spyOn(ProjectConfig, "localConfig").and.returnValue({ customTemplates: [] } as any);
			expect(checkConfig().status).toBe("skip");
		});
		it("reports a package.json that doesn't parse", () => {
			expect(checkPackageJson(context()).status).toBe("ok");
			expect(checkPackageJson(context({ hasPackageJson: false, packageJson: null })).status).toBe("skip");
			const broken = checkPackageJson(context({ packageJson: null, packageJsonError: "Unexpected token" }));
			expect(broken.status).toBe("fail");
			expect(broken.detail).toContain("Unexpected token");
		});
		it("fails when an Ignite UI package is missing or outside its range", () => {
			mockFileSystem(installed("igniteui-angular", "21.0.0"));
			const result = checkInstalledPackages(context({
				packageJson: {
					dependencies: { "igniteui-angular": "~22.2.0", "igniteui-dockmanager": "^2.0.0", "rxjs": "^7.0.0" }
				}
			}));
			expect(result.status).toBe("fail");
			expect(result.detail).toBe("igniteui-angular 21.0.0 doesn't satisfy ~22.2.0; igniteui-dockmanager is not installed");
			expect(result.fix).toBe("Run: npm install");
		});
		it("passes when the Ignite UI packages are installed", () => {
			mockFileSystem({ ...installed("igniteui-angular", "22.2.4"), ...installed("igniteui-cli", "15.9.0") });
			const result = checkInstalledPackages(context({
				packageJson: { dependencies: { "igniteui-angular": "~22.2.0" }, devDependencies: { "igniteui-cli": "latest" } }
			}));
			expect(result).toEqual(jasmine.objectContaining({ status: "ok", detail: "2 Ignite UI package(s) installed" }));
		});
		it("checks the jQuery ignite-ui package", () => {
			mockFileSystem();
			const result = checkInstalledPackages(context({ packageJson: { dependencies: { "ignite-ui": "~23.1" } } }));
			expect(result).toEqual(jasmine.objectContaining({ status: "fail", detail: "ignite-ui is not installed" }));
		});
		it("lists the installed Ignite UI packages with the latest version on npm", async () => {
			mockFileSystem({
				...installed("igniteui-angular", "22.2.4"), ...installed("igniteui-dockmanager", "2.3.0"),
				...installed("igniteui-webcomponents", "7.6.0-beta.1")
			});
			const latest: Record<string, string> = {
				"igniteui-angular": "22.3.0", "igniteui-dockmanager": "2.3.0", "igniteui-webcomponents": "7.5.0"
			};
			const run = spyOn(shell, "run").and.callFake(async (command: string) => latest[command.split(" ")[2]] ?? null);
			const results = await checkPackageVersions(context({
				packageJson: {
					dependencies: {
						"igniteui-webcomponents": "next", "igniteui-angular": "~22.2.0", "igniteui-dockmanager": "^2.0.0",
						"igniteui-angular-charts": "^22.0.0", "rxjs": "^7.0.0"
					}
				}
			}));
			expect(results).toEqual([
				jasmine.objectContaining({
					id: "package-version:igniteui-angular", status: "warn",
					detail: "igniteui-angular 22.2.4 (latest is 22.3.0)", fix: "Update with: ng update igniteui-angular"
				}),
				jasmine.objectContaining({ status: "ok", detail: "igniteui-dockmanager 2.3.0 (latest)" }),
				jasmine.objectContaining({ status: "ok", detail: "igniteui-webcomponents 7.6.0-beta.1 (latest is 7.5.0)" })
			]);
			expect(run).toHaveBeenCalledWith("npm view igniteui-dockmanager version", 15000);
			expect(run).not.toHaveBeenCalledWith("npm view igniteui-angular-charts version", 15000);
		});
		it("shows the installed versions without the latest when offline or when npm does not answer", async () => {
			mockFileSystem(installed("igniteui-react", "19.5.1"));
			const packageJson = { dependencies: { "igniteui-react": "^19.5.0" } };
			const run = spyOn(shell, "run").and.resolveTo(null);
			expect(await checkPackageVersions(context({ packageJson, offline: true }))).toEqual([jasmine.objectContaining({
				status: "skip", detail: "igniteui-react 19.5.1 (latest version not checked: --offline)"
			})]);
			expect(run).not.toHaveBeenCalled();
			expect(await checkPackageVersions(context({ packageJson }))).toEqual([jasmine.objectContaining({
				status: "skip", detail: "igniteui-react 19.5.1 (could not read the latest version from npm)"
			})]);
		});
		it("suggests npm install for packages other than igniteui-angular", async () => {
			mockFileSystem(installed("igniteui-react", "19.5.1"));
			spyOn(shell, "run").and.resolveTo("19.11.0");
			const [result] = await checkPackageVersions(context({ packageJson: { dependencies: { "igniteui-react": "^19.5.0" } } }));
			expect(result.fix).toBe("Update with: npm install igniteui-react@latest");
		});
		it("does not pass a malformed package name to the shell", async () => {
			mockFileSystem(installed("igniteui-x; echo pwned", "1.0.0"));
			const run = spyOn(shell, "run");
			const results = await checkPackageVersions(context({
				packageJson: { dependencies: { "igniteui-x; echo pwned": "1.0.0" } }
			}));
			expect(run).not.toHaveBeenCalled();
			expect(results[0].status).toBe("skip");
		});
		it("skips the package checks without Ignite UI packages", () => {
			mockFileSystem({ "package.json": { dependencies: { rxjs: "^7.0.0" } } });
			const packageJson = { dependencies: { rxjs: "^7.0.0" } };
			expect(checkInstalledPackages(context({ packageJson })).status).toBe("skip");
			expect(checkMixedPackages(context({ packageJson })).status).toBe("skip");
		});
		it("warns when trial and licensed packages are mixed", () => {
			const packageJson = {
				dependencies: { "@infragistics/igniteui-angular": "~22.2.0", "igniteui-dockmanager": "^2.0.0" }
			};
			mockFileSystem({ "package.json": packageJson });
			const result = checkMixedPackages(context({ packageJson }));
			expect(result.status).toBe("warn");
			expect(result.detail).toContain("igniteui-dockmanager");
			expect(result.fix).toBe("Run: ig upgrade-packages");
		});
		it("finds trial packages in devDependencies", () => {
			const packageJson = {
				dependencies: { "@infragistics/igniteui-angular": "~22.2.0" },
				devDependencies: { "igniteui-dockmanager": "^2.0.0" }
			};
			mockFileSystem({ "package.json": packageJson });
			const result = checkMixedPackages(context({ packageJson }));
			expect(result.status).toBe("warn");
			expect(result.detail).toContain("igniteui-dockmanager");
		});
		it("fails on a framework that is not a string", () => {
			mockFileSystem();
			spyOn(ProjectConfig, "hasLocalConfig").and.returnValue(true);
			spyOn(ProjectConfig, "localConfig").and.returnValue({ project: { framework: 1 } } as any);
			const result = checkConfig();
			expect(result.status).toBe("fail");
			expect(result.detail).toContain("not a string");
		});
		it("is in a project only when the folder uses Ignite UI", () => {
			spyOn(ProjectConfig, "hasLocalConfig").and.returnValue(false);
			const files: Record<string, string | object> = { "package.json": { dependencies: { express: "^5.0.0" } } };
			mockFileSystem(files);
			expect(doctorRunner.createContext(true).inProject).toBeFalse();

			files["package.json"] = { devDependencies: { "igniteui-webcomponents": "^6.0.0" } };
			expect(doctorRunner.createContext(true).inProject).toBeTrue();

			files["package.json"] = "{ broken";
			expect(doctorRunner.createContext(true).inProject).toBeTrue();
		});
		it("reports a package.json that is not an object", () => {
			spyOn(ProjectConfig, "hasLocalConfig").and.returnValue(false);
			mockFileSystem({ "package.json": "null" });
			const result = checkPackageJson(doctorRunner.createContext(true));
			expect(result.status).toBe("fail");
			expect(result.detail).toBe("package.json doesn't parse: the content is not a JSON object");
		});
		it("accepts trial only and licensed only projects", () => {
			const trial = { dependencies: { "igniteui-angular": "~22.2.0" } };
			mockFileSystem({ "package.json": trial });
			expect(checkMixedPackages(context({ packageJson: trial })).detail).toBe("Trial packages only");
		});
		it("warns when igniteui-angular and Angular are on different majors", () => {
			mockFileSystem({ ...installed("igniteui-angular", "21.1.0"), ...installed("@angular/core", "22.0.1") });
			const packageJson = { dependencies: { "igniteui-angular": "^21.0.0", "@angular/core": "^22.0.0" } };
			const result = checkAngularMajor(context({ packageJson }))!;
			expect(result.status).toBe("warn");
			expect(result.detail).toBe("igniteui-angular 21 with @angular/core 22");
		});
		it("falls back to the declared Angular versions when nothing is installed", () => {
			mockFileSystem();
			const packageJson = { dependencies: { "@infragistics/igniteui-angular": "~22.2.0", "@angular/core": "^22.0.0" } };
			expect(checkAngularMajor(context({ packageJson }))!.status).toBe("ok");
			expect(checkAngularMajor(context({ packageJson: { dependencies: { "@angular/core": "^22.0.0" } } }))).toBeNull();
		});
	});

	describe("licensed feed", () => {
		const packageJson = { dependencies: { "@infragistics/igniteui-angular": "~22.2.0" } };

		it("skips projects without licensed packages", async () => {
			const run = spyOn(shell, "run");
			expect(await feedChecks(context({ packageJson: { dependencies: { "igniteui-angular": "~22.2.0" } } })))
				.toEqual([jasmine.objectContaining({ id: "feed", status: "skip" })]);
			expect(run).not.toHaveBeenCalled();
		});
		it("fails when the scope has no registry", async () => {
			spyOn(shell, "run").and.resolveTo("undefined");
			const results = await feedChecks(context({ packageJson }));
			expect(results.length).toBe(1);
			expect(results[0].status).toBe("fail");
			expect(results[0].fix).toContain("npm config set @infragistics:registry");
		});
		it("fails when not logged in to the registry", async () => {
			spyOn(shell, "run").and.resolveTo("https://packages.infragistics.com/npm/js-licensed/");
			spyOn(shell, "attempt").and.resolveTo({ ok: false, output: "npm error code ENEEDAUTH" });
			const results = await feedChecks(context({ packageJson }));
			expect(results.map(x => x.status)).toEqual(["ok", "fail"]);
			expect(results[1].fix)
				.toBe("Run: npm login --registry=https://packages.infragistics.com/npm/js-licensed/ --scope=@infragistics");
		});
		it("warns when the login cannot be checked", async () => {
			spyOn(shell, "run").and.resolveTo("https://packages.infragistics.com/npm/js-licensed/");
			spyOn(shell, "attempt").and.resolveTo({ ok: false, output: "" });
			const results = await feedChecks(context({ packageJson }));
			expect(results.map(x => x.status)).toEqual(["ok", "warn"]);
			expect(results[1].detail).toContain("Could not check the login");
		});
		it("passes when logged in", async () => {
			spyOn(shell, "run").and.resolveTo("https://packages.infragistics.com/npm/js-licensed/");
			const attempt = spyOn(shell, "attempt").and.resolveTo({ ok: true, output: "jane" });
			const results = await feedChecks(context({ packageJson }));
			expect(results.map(x => x.status)).toEqual(["ok", "ok"]);
			expect(results[1].detail).toBe("Logged in as jane");
			expect(attempt).toHaveBeenCalledWith(
				"npm whoami --registry=https://packages.infragistics.com/npm/js-licensed/", jasmine.any(Number));
		});
		it("does not check the login when offline", async () => {
			const run = spyOn(shell, "run").and.resolveTo("https://packages.infragistics.com/npm/js-licensed/");
			const attempt = spyOn(shell, "attempt");
			const results = await feedChecks(context({ packageJson, offline: true }));
			expect(results.map(x => x.status)).toEqual(["ok", "skip"]);
			expect(run).toHaveBeenCalledTimes(1);
			expect(attempt).not.toHaveBeenCalled();
		});
	});

	describe("template registries", () => {
		const REGISTRY_URL = "https://templates.example/r/{name}.json";
		const INDEX_URL = "https://templates.example/r/registry.json";
		const variables = ["GH_TOKEN", "GITHUB_TOKEN", "ACME_TOKEN", "HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "NODE_USE_ENV_PROXY"];
		const index = (count: number) => () => new Response(JSON.stringify({
			items: Array.from({ length: count }, (_x, i) => ({ id: `item-${i}`, framework: "react", projectType: "igr-ts" }))
		}));
		let saved: { [name: string]: string | undefined };
		let home: string;
		let routes: { [url: string]: () => Response };
		let fetchSpy: jasmine.Spy;

		const configure = (local: object, global?: object) => {
			spyOn(ProjectConfig, "localConfig").and.returnValue({ registries: local } as never);
			if (global) {
				fs.writeFileSync(path.join(home, "ignite-ui-cli.json"), JSON.stringify({ registries: global }));
			}
		};
		const sentHeaders = () => fetchSpy.calls.all().flatMap(call => Object.keys(call.args[1]?.headers ?? {}));

		beforeEach(() => {
			saved = {};
			for (const name of variables) {
				saved[name] = process.env[name];
				delete process.env[name];
			}
			home = fs.mkdtempSync(path.join(os.tmpdir(), "ig-doctor-home-"));
			spyOn(os, "homedir").and.returnValue(home);
			routes = {};
			fetchSpy = spyOn(globalThis, "fetch").and.callFake(async (url: any) => routes[url] ? routes[url]() : new Response("", { status: 404 }));
		});
		afterEach(() => {
			for (const name of variables) {
				if (saved[name] === undefined) {
					delete process.env[name];
				} else {
					process.env[name] = saved[name];
				}
			}
			fs.rmSync(home, { recursive: true, force: true });
		});

		it("skips when no registry is configured or the config cannot be read", async () => {
			const localConfig = spyOn(ProjectConfig, "localConfig").and.returnValue({} as never);
			expect(await registryChecks(context())).toEqual([jasmine.objectContaining({ id: "registries", status: "skip" })]);

			localConfig.and.throwError("The ignite-ui-cli.json file is not parsed correctly.");
			expect(await registryChecks(context())).toEqual([jasmine.objectContaining({ id: "registries", status: "skip" })]);
			expect(fetchSpy).not.toHaveBeenCalled();
		});

		it("reads the index of every registry and sends no header or token", async () => {
			process.env.ACME_TOKEN = "t0p-s3cret";
			process.env.GH_TOKEN = "gh-s3cret";
			configure(
				{ "@team": { url: "github:acme/ig-templates", ref: "v2" } },
				{ "@acme": { url: REGISTRY_URL, headers: { "Authorization": "Bearer ${ACME_TOKEN}", "X-Team": "ui-s3cret" } } }
			);
			routes[INDEX_URL] = index(3);
			routes["https://raw.githubusercontent.com/acme/ig-templates/v2/registry.json"] = index(1);

			const results = await registryChecks(context());

			expect(results).toEqual([
				{ id: "registry-@acme", group: "Template registries", status: "ok", detail: `@acme: 3 templates at ${REGISTRY_URL}` },
				{
					id: "registry-@team", group: "Template registries", status: "ok",
					detail: "@team: 1 template at https://github.com/acme/ig-templates at v2"
				}
			]);
			expect(fetchSpy.calls.all().map(call => call.args[0]).sort())
				.toEqual(["https://raw.githubusercontent.com/acme/ig-templates/v2/registry.json", INDEX_URL]);
			expect([...new Set(sentHeaders())].sort()).toEqual(["Accept", "User-Agent"]);
			expect(JSON.stringify(results)).not.toContain("s3cret");
		});

		it("takes an answer that asks for a login as reachable", async () => {
			process.env.GITHUB_TOKEN = "gh-s3cret";
			configure({
				"@closed": "https://closed.example/{name}.json",
				"@denied": "https://denied.example/{name}.json",
				"@private": "github:acme/private-templates"
			});
			routes["https://closed.example/registry.json"] = () => new Response("", { status: 401 });
			routes["https://denied.example/registry.json"] = () => new Response("", { status: 403 });

			const results = await registryChecks(context());

			expect(results.map(x => x.status)).toEqual(["ok", "ok", "ok"]);
			for (const result of results) {
				expect(result.detail).toContain("is reachable, authentication not checked");
			}
		});

		it("fails for a registry that is missing, broken or out of reach", async () => {
			configure({
				"@missing": "https://missing.example/{name}.json",
				"@broken": "https://broken.example/{name}.json",
				"@down": "https://down.example/{name}.json",
				"@public": "github:acme/no-such-repository"
			});
			routes["https://broken.example/registry.json"] = () => new Response("<html>");
			routes["https://down.example/registry.json"] = () => { throw new Error("getaddrinfo ENOTFOUND down.example"); };

			const results = await registryChecks(context());

			expect(results.map(x => [x.id, x.status])).toEqual([
				["registry-@missing", "fail"], ["registry-@broken", "fail"], ["registry-@down", "fail"], ["registry-@public", "fail"]
			]);
			expect(results[0].detail).toContain("@missing: Not found: https://missing.example/registry.json");
			expect(results[0].fix).toContain("ig registry validate @missing");
			expect(results[2].detail).toContain("Could not reach down.example");
			expect(results[2].fix).toContain("network connection");
		});

		it("reports entries that cannot be used without a request", async () => {
			configure(
				{
					"@plain": "http://templates.example/{name}.json",
					"@leak": { url: REGISTRY_URL, headers: { "X-Leak": "s3cret-value" } }
				},
				{ "@odd": { url: 5 }, "@acme": { url: REGISTRY_URL, headers: { "Authorization": "Bearer ${ACME_TOKEN} ${ACME_TOKEN}", "X-Team": "${TEAM_NOT_SET}" } } }
			);

			const results = await registryChecks(context({ offline: true }));

			expect(results.map(x => [x.id, x.status])).toEqual([
				["registry-@odd", "fail"], ["registry-@acme-headers", "warn"], ["registry-@acme", "skip"],
				["registry-@plain", "fail"], ["registry-@leak", "fail"]
			]);
			expect(results[0].fix).toBe("Run: ig registry add @odd <url> --global");
			expect(results[1].detail).toBe("@acme: the environment variables ACME_TOKEN, TEAM_NOT_SET of its headers are not set");
			expect(results[2].detail).toContain("not checked: --offline");
			expect(results[3].fix).toBe("Run: ig registry add @plain <url>");
			expect(results[4].detail).toContain(`"headers" in the project's configuration are not read`);
			expect(results[4].fix).toContain("ig registry add @leak <url> --global --header");
			expect(JSON.stringify(results)).not.toContain("s3cret");
			expect(fetchSpy).not.toHaveBeenCalled();
		});

		it("says whether a proxy of the environment is in effect", async () => {
			const http = require("http");
			configure({ "@acme": REGISTRY_URL });
			routes[INDEX_URL] = index(1);
			process.env.HTTPS_PROXY = "http://127.0.0.1:9";
			const original = http.setGlobalProxyFromEnv;
			try {
				http.setGlobalProxyFromEnv = jasmine.createSpy("setGlobalProxyFromEnv").and.returnValue(() => undefined);
				expect(await registryChecks(context()))
					.toContain(jasmine.objectContaining({ id: "registry-proxy", status: "ok" }));

				http.setGlobalProxyFromEnv = undefined;
				expect(await registryChecks(context())).toContain(jasmine.objectContaining({
					id: "registry-proxy", status: "warn", fix: "Set NODE_USE_ENV_PROXY=1, or update Node.js to 24.14 or newer"
				}));

				process.env.NODE_USE_ENV_PROXY = "1";
				expect(await registryChecks(context()))
					.toContain(jasmine.objectContaining({ id: "registry-proxy", status: "ok" }));

				expect((await registryChecks(context({ offline: true }))).some(x => x.id === "registry-proxy")).toBeFalse();
			} finally {
				http.setGlobalProxyFromEnv = original;
			}
		});
	});

	describe("shell", () => {
		it("returns the output of a command, or null when it fails", async () => {
			expect(await shell.run("node --version")).toBe(process.version);
			expect(await shell.run("node --no-such-option")).toBeNull();
		});
		it("stops waiting for a command that outlives the timeout", async () => {
			const start = Date.now();
			const result = await shell.attempt(`node -e "setTimeout(() => {}, 60000)"`, 500);
			expect(result).toEqual({ ok: false, output: "" });
			expect(Date.now() - start).toBeLessThan(10000);
			expect(await shell.run(`node -e "setTimeout(() => {}, 60000)"`, 500)).toBeNull();
		});
		it("returns the error output of a failed command", async () => {
			const result = await shell.attempt("node --no-such-option");
			expect(result.ok).toBeFalse();
			expect(result.output).toContain("--no-such-option");
		});
	});

	describe("AI setup", () => {
		it("warns without an MCP configuration", () => {
			mockFileSystem();
			expect(checkMcpConfig()).toEqual(jasmine.objectContaining({ status: "warn", fix: "Run: ig ai-config" }));
		});
		it("warns when a configuration lacks an Ignite UI server", () => {
			mockFileSystem({ ".cursor/mcp.json": { mcpServers: { "igniteui-cli": MCP_SERVERS["igniteui-cli"] } } });
			const result = checkMcpConfig();
			expect(result.status).toBe("warn");
			expect(result.detail).toBe(".cursor/mcp.json lacks igniteui-theming");
		});
		it("passes with the Ignite UI servers configured", () => {
			mockFileSystem({ ".mcp.json": `{ // comment\n "mcpServers": ${JSON.stringify(MCP_SERVERS)} }` });
			expect(checkMcpConfig()).toEqual(jasmine.objectContaining({
				status: "ok", detail: "Ignite UI MCP servers configured in .mcp.json"
			}));
		});
		it("warns about a configuration with syntax errors", () => {
			mockFileSystem({ ".mcp.json": `{ "mcpServers": ${JSON.stringify(MCP_SERVERS)}` });
			expect(checkMcpConfig()).toEqual(jasmine.objectContaining({
				status: "warn", detail: ".mcp.json is not a valid MCP configuration", fix: "Fix .mcp.json"
			}));
		});
		for (const [description, content] of [
			["whitespace only", " \n\n"],
			["comments only", "// todo\n/* nothing yet */\n"],
			["null", "null\n"]
		]) {
			it(`reports missing servers for a configuration that holds ${description}`, () => {
				mockFileSystem({ ".mcp.json": content });
				expect(checkMcpConfig()).toEqual(jasmine.objectContaining({
					status: "warn",
					detail: ".mcp.json lacks igniteui-cli, igniteui-theming",
					fix: "Run: ig ai-config"
				}));
			});
		}
		for (const [description, content] of [
			["a number root", "42"],
			["an array root", "[]"],
			["punctuation only", "}"],
			["an array server entry", "{ \"mcpServers\": [] }"],
			["a null server entry", "{ \"mcpServers\": null }"]
		]) {
			it(`reports an invalid configuration that holds ${description}`, () => {
				mockFileSystem({ ".mcp.json": content });
				expect(checkMcpConfig()).toEqual(jasmine.objectContaining({
					status: "warn", detail: ".mcp.json is not a valid MCP configuration", fix: "Fix .mcp.json"
				}));
			});
		}
		it("accepts a configuration that starts with a UTF-8 BOM", () => {
			mockFileSystem({ ".mcp.json": `\uFEFF{ "mcpServers": ${JSON.stringify(MCP_SERVERS)} }` });
			expect(checkMcpConfig().status).toBe("ok");
		});
		it("accepts trailing commas in a configuration", () => {
			mockFileSystem({ ".mcp.json": `{ "mcpServers": ${JSON.stringify(MCP_SERVERS)}, }` });
			expect(checkMcpConfig().status).toBe("ok");
		});
		it("looks for instruction files and skills folders", () => {
			mockFileSystem();
			expect(checkInstructions().status).toBe("warn");
			expect(checkSkills().status).toBe("warn");
		});
		it("finds instruction files and skills folders", () => {
			mockFileSystem({ ".claude/CLAUDE.md": "# rules" }, [".claude/skills"]);
			expect(checkInstructions()).toEqual(jasmine.objectContaining({ status: "ok", detail: "Instructions: .claude/CLAUDE.md" }));
			expect(checkSkills()).toEqual(jasmine.objectContaining({ status: "ok", detail: "Skills: .claude/skills" }));
		});
		it("warns when Ignite UI files are only where earlier versions wrote them", () => {
			mockFileSystem({
				".cursor/rules/cursor.mdc": "Use the igniteui-angular components.",
				".cursor/skills/igniteui-angular-grids/SKILL.md": "# Grids"
			}, [".cursor/skills"]);
			expect(checkInstructions()).toEqual(jasmine.objectContaining({
				status: "warn", fix: "Run: ig ai-config",
				detail: "Instructions in .cursor/rules/cursor.mdc, where earlier versions of ig ai-config wrote them, and not in AGENTS.md"
			}));
			expect(checkSkills()).toEqual(jasmine.objectContaining({
				status: "warn", fix: "Run: ig ai-config",
				detail: "Skills in .cursor/skills, where earlier versions of ig ai-config wrote them, and not in .agents/skills"
			}));
		});
		it("warns for an agent whose replacement is missing, also when another agent's files exist", () => {
			mockFileSystem({ ".claude/CLAUDE.md": "# rules", ".gemini/GEMINI.md": "Use Ignite UI for React." }, [".claude/skills"]);
			expect(checkInstructions()).toEqual(jasmine.objectContaining({
				status: "warn",
				detail: "Instructions in .gemini/GEMINI.md, where earlier versions of ig ai-config wrote them, and not in GEMINI.md"
			}));
			expect(checkSkills()).toEqual(jasmine.objectContaining({ status: "ok", detail: "Skills: .claude/skills" }));
		});
		it("ignores a user's own files in the locations earlier versions wrote", () => {
			mockFileSystem({ ".junie/guidelines.md": "# Our team's rules", ".cursor/skills/my-skill/SKILL.md": "# Mine" }, [".cursor/skills"]);
			expect(checkInstructions()).toEqual(jasmine.objectContaining({ status: "warn", detail: "No agent instruction file found" }));
			expect(checkSkills()).toEqual(jasmine.objectContaining({ status: "warn", detail: "No agent skills folder found" }));
		});
		it("does not mention the locations of earlier versions when their replacements exist", () => {
			mockFileSystem({
				"AGENTS.md": "# rules", ".junie/guidelines.md": "Use igniteui-react.",
				".junie/skills/igniteui-react-components/SKILL.md": "# Components"
			}, [".agents/skills", ".junie/skills"]);
			expect(checkInstructions()).toEqual(jasmine.objectContaining({ status: "ok", detail: "Instructions: AGENTS.md" }));
			expect(checkSkills()).toEqual(jasmine.objectContaining({ status: "ok", detail: "Skills: .agents/skills" }));
		});
		it("passes when one configuration is complete and another is not", () => {
			mockFileSystem({
				".cursor/mcp.json": { mcpServers: MCP_SERVERS },
				".gemini/settings.json": { theme: "dark" }
			});
			expect(checkMcpConfig()).toEqual(jasmine.objectContaining({
				status: "ok", detail: "Ignite UI MCP servers configured in .cursor/mcp.json"
			}));
		});
		it("warns when only .vscode/mcp.json lists the Ignite UI servers", () => {
			mockFileSystem({ ".vscode/mcp.json": { servers: MCP_SERVERS } });
			expect(checkMcpConfig()).toEqual(jasmine.objectContaining({
				status: "warn",
				detail: "No MCP configuration file found; " +
					".vscode/mcp.json lists Ignite UI MCP servers, but VS Code reads it only in its deprecated Local harness",
				fix: "Run: ig ai-config --assistants generic"

			}));
		});
		it("warns about .vscode/mcp.json next to a complete .mcp.json", () => {
			mockFileSystem({ ".mcp.json": { mcpServers: MCP_SERVERS }, ".vscode/mcp.json": { servers: MCP_SERVERS } });
			expect(checkMcpConfig()).toEqual(jasmine.objectContaining({
				status: "warn",
				detail: "Ignite UI MCP servers configured in .mcp.json; " +
					".vscode/mcp.json lists Ignite UI MCP servers, but VS Code reads it only in its deprecated Local harness",
				fix: "Remove the Ignite UI servers from .vscode/mcp.json: .mcp.json lists them too"
			}));
		});
		it("suggests .mcp.json, not removing .vscode/mcp.json, when only another configuration is complete", () => {
			mockFileSystem({ ".cursor/mcp.json": { mcpServers: MCP_SERVERS }, ".vscode/mcp.json": { servers: MCP_SERVERS } });
			expect(checkMcpConfig()).toEqual(jasmine.objectContaining({
				status: "warn",
				detail: "Ignite UI MCP servers configured in .cursor/mcp.json; " +
					".vscode/mcp.json lists Ignite UI MCP servers, but VS Code reads it only in its deprecated Local harness",
				fix: "Run: ig ai-config --assistants generic"

			}));
		});
		it("adds the .vscode/mcp.json note to an incomplete configuration", () => {
			mockFileSystem({
				".mcp.json": { mcpServers: { "igniteui-cli": MCP_SERVERS["igniteui-cli"] } },
				".vscode/mcp.json": { servers: MCP_SERVERS }
			});
			expect(checkMcpConfig()).toEqual(jasmine.objectContaining({
				status: "warn",
				detail: ".mcp.json lacks igniteui-theming; " +
					".vscode/mcp.json lists Ignite UI MCP servers, but VS Code reads it only in its deprecated Local harness",
				fix: "Run: ig ai-config --assistants generic"

			}));
		});
		it("asks to fix the JSON first when .vscode/mcp.json lists the servers", () => {
			mockFileSystem({ ".mcp.json": `{ "mcpServers": {`, ".vscode/mcp.json": { servers: MCP_SERVERS } });
			expect(checkMcpConfig()).toEqual(jasmine.objectContaining({
				status: "warn",
				detail: ".mcp.json is not a valid MCP configuration; " +
					".vscode/mcp.json lists Ignite UI MCP servers, but VS Code reads it only in its deprecated Local harness",
				fix: "Fix .mcp.json"
			}));
		});
		it("asks to fix the JSON of .mcp.json when another configuration is complete", () => {
			mockFileSystem({
				".mcp.json": `{ "mcpServers": {`,
				".cursor/mcp.json": { mcpServers: MCP_SERVERS },
				".vscode/mcp.json": { servers: MCP_SERVERS }
			});
			expect(checkMcpConfig()).toEqual(jasmine.objectContaining({
				status: "warn",
				detail: "Ignite UI MCP servers configured in .cursor/mcp.json; " +
					".vscode/mcp.json lists Ignite UI MCP servers, but VS Code reads it only in its deprecated Local harness",
				fix: "Fix .mcp.json, then run: ig ai-config --assistants generic"
			}));
		});
		it("ignores a .vscode/mcp.json without Ignite UI servers", () => {
			mockFileSystem({ ".mcp.json": { mcpServers: MCP_SERVERS }, ".vscode/mcp.json": { servers: { other: { command: "node" } } } });
			expect(checkMcpConfig().status).toBe("ok");
		});
		it("ignores a .vscode/mcp.json with syntax errors", () => {
			mockFileSystem({ ".mcp.json": { mcpServers: MCP_SERVERS }, ".vscode/mcp.json": `{ "servers": ${JSON.stringify(MCP_SERVERS)}` });
			expect(checkMcpConfig().status).toBe("ok");
		});
		describe("with a .gemini/settings.json", () => {
			const geminiDetail = ".gemini/settings.json lists Ignite UI MCP servers, but Antigravity reads them from .agents/mcp_config.json, ";
			it("warns when only it lists the Ignite UI servers, and points to .agents/mcp_config.json", () => {
				mockFileSystem({ ".gemini/settings.json": { mcpServers: MCP_SERVERS } });
				expect(checkMcpConfig()).toEqual(jasmine.objectContaining({
					status: "warn",
					detail: "Ignite UI MCP servers configured in .gemini/settings.json; " + geminiDetail + "which doesn't exist",
					fix: "Run: ig ai-config --assistants antigravity"
				}));
			});
			it("warns next to another complete configuration", () => {
				mockFileSystem({ ".gemini/settings.json": { mcpServers: MCP_SERVERS }, ".mcp.json": { mcpServers: MCP_SERVERS } });
				expect(checkMcpConfig()).toEqual(jasmine.objectContaining({
					status: "warn",
					detail: "Ignite UI MCP servers configured in .mcp.json, .gemini/settings.json; " + geminiDetail + "which doesn't exist",
					fix: "Run: ig ai-config --assistants antigravity"
				}));
			});
			it("names the servers .agents/mcp_config.json lacks", () => {
				mockFileSystem({
					".gemini/settings.json": { mcpServers: MCP_SERVERS },
					".agents/mcp_config.json": { mcpServers: { "igniteui-theming": MCP_SERVERS["igniteui-theming"] } }
				});
				expect(checkMcpConfig()).toEqual(jasmine.objectContaining({
					status: "warn",
					detail: "Ignite UI MCP servers configured in .gemini/settings.json; " + geminiDetail + "which lacks igniteui-cli",
					fix: "Run: ig ai-config --assistants antigravity"
				}));
			});
			it("asks to fix the JSON of .agents/mcp_config.json first", () => {
				mockFileSystem({
					".gemini/settings.json": { mcpServers: MCP_SERVERS },
					".agents/mcp_config.json": `{ "mcpServers": {`
				});
				expect(checkMcpConfig()).toEqual(jasmine.objectContaining({
					status: "warn",
					detail: "Ignite UI MCP servers configured in .gemini/settings.json; " + geminiDetail + "which is not a valid MCP configuration",
					fix: "Fix .agents/mcp_config.json, then run: ig ai-config --assistants antigravity"
				}));
			});
			it("passes when .agents/mcp_config.json lists the servers too", () => {
				mockFileSystem({ ".gemini/settings.json": { mcpServers: MCP_SERVERS }, ".agents/mcp_config.json": { mcpServers: MCP_SERVERS } });
				expect(checkMcpConfig()).toEqual(jasmine.objectContaining({
					status: "ok", detail: "Ignite UI MCP servers configured in .agents/mcp_config.json, .gemini/settings.json"
				}));
			});
			it("reports it next to a .vscode/mcp.json", () => {
				mockFileSystem({ ".gemini/settings.json": { mcpServers: MCP_SERVERS }, ".vscode/mcp.json": { servers: MCP_SERVERS } });
				expect(checkMcpConfig()).toEqual(jasmine.objectContaining({
					status: "warn",
					detail: "Ignite UI MCP servers configured in .gemini/settings.json; " +
						".vscode/mcp.json lists Ignite UI MCP servers, but VS Code reads it only in its deprecated Local harness; " +
						geminiDetail + "which doesn't exist",
					fix: "Run: ig ai-config --assistants generic; Run: ig ai-config --assistants antigravity"
				}));
			});
			it("does not warn about a .gemini/settings.json that lists no Ignite UI server", () => {
				mockFileSystem({ ".gemini/settings.json": { theme: "dark" }, ".mcp.json": { mcpServers: MCP_SERVERS } });
				expect(checkMcpConfig()).toEqual(jasmine.objectContaining({ status: "ok" }));
			});
		});
		it("checks only the bundled server outside a project and for jQuery", async () => {
			mockFileSystem();
			stubDocs();
			const ids = async (overrides: Partial<DoctorContext>) => (await aiChecks(context(overrides))).map(x => x.id);
			expect(await ids({ inProject: false })).toEqual(["mcp-server", "ai-project"]);
			expect(await ids({ framework: "jquery" })).toEqual(["mcp-server", "ai-project"]);
			expect(await ids({ framework: "custom" as never })).toEqual(["mcp-server", "ai-project"]);
			expect(await ids({})).toEqual(["mcp-server", "mcp-config", "ai-instructions", "ai-skills"]);
		});
		it("fails when the bundled server is missing", async () => {
			const loadDocs = stubDocs();
			const result = await checkBundledServer(context({ cliDir: "does/not/exist" }));
			expect(result).toEqual(jasmine.objectContaining({ id: "mcp-server", status: "fail" }));
			expect(loadDocs).not.toHaveBeenCalled();
		});
		it("opens the docs database the way ig doc does", async () => {
			const init = stubDocs();
			expect((await checkBundledServer(context())).status).toBe("ok");

			init.and.returnValue({
				LocalDocsProvider: class { public init = () => Promise.reject(new Error("Database not found at x.db")); }
			} as any);
			const result = await checkBundledServer(context());
			expect(result.status).toBe("fail");
			expect(result.detail).toContain("Database not found at x.db");

			init.and.rejectWith(new Error("Cannot find module"));
			expect((await checkBundledServer(context())).status).toBe("fail");
		});
	});

	describe("command", () => {
		const results: CheckResult[] = [
			{ id: "node", group: "Environment", status: "ok", detail: "Node.js 24.0.0" },
			{ id: "git", group: "Environment", status: "warn", detail: "git not found", fix: "Install git" },
			{ id: "project", group: "Project", status: "skip", detail: "Not in a project folder" }
		];
		const failed: CheckResult = { id: "npm", group: "Environment", status: "fail", detail: "npm not found" };
		let exitCode: typeof process.exitCode;

		beforeEach(() => {
			exitCode = process.exitCode;
			spyOn(GoogleAnalytics, "post");
			spyOn(Util, "log");
			spyOn(Util, "style").and.callFake((text: string, style: string) => `<${style}>${text}</${style}>`);
		});
		afterEach(() => {
			process.exitCode = exitCode;
		});

		it("prints grouped results with fix hints and a summary", () => {
			(Util.style as jasmine.Spy).and.callFake((text: string) => text);
			expect(formatText(results)).toBe([
				"Environment",
				"  ok    Node.js 24.0.0",
				"  warn  git not found",
				"        Install git",
				"",
				"Project",
				"  skip  Not in a project folder",
				"",
				"1 ok, 1 warning(s), 0 failed, 1 skipped"
			].join("\n"));
		});
		it("styles the status by its outcome", () => {
			expect(formatText([failed])).toContain("<red>fail</red>  npm not found");
			expect(formatText(results)).toContain("<green>ok  </green>  Node.js 24.0.0");
		});
		it("prints JSON with a summary and every check", () => {
			expect(JSON.parse(formatJson([...results, failed]))).toEqual({
				ok: false,
				summary: { ok: 1, warn: 1, fail: 1, skip: 1 },
				checks: [...results, failed]
			});
		});
		it("exits with 0 when nothing fails", async () => {
			const runDoctor = spyOn(doctorRunner, "runDoctor").and.resolveTo(results);
			process.exitCode = 0;
			await doctor.handler({ offline: true, _: ["doctor"], $0: "ig" });
			expect(runDoctor).toHaveBeenCalledWith(true);
			expect(process.exitCode).toBe(0);
			expect((Util.log as jasmine.Spy).calls.mostRecent().args[0]).toContain("1 ok, 1 warning(s), 0 failed, 1 skipped");
		});
		it("exits with 1 when a check fails and prints JSON on request", async () => {
			spyOn(doctorRunner, "runDoctor").and.resolveTo([...results, failed]);
			process.exitCode = 0;
			await doctor.handler({ json: true, _: ["doctor"], $0: "ig" });
			expect(process.exitCode).toBe(1);
			expect(JSON.parse((Util.log as jasmine.Spy).calls.mostRecent().args[0]).ok).toBeFalse();
		});
		it("sends no analytics offline", async () => {
			spyOn(doctorRunner, "runDoctor").and.resolveTo(results);
			await doctor.handler({ offline: true, _: ["doctor"], $0: "ig" });
			expect(GoogleAnalytics.post).not.toHaveBeenCalled();
			await doctor.handler({ _: ["doctor"], $0: "ig" });
			expect(GoogleAnalytics.post).toHaveBeenCalledTimes(1);
		});
		it("reports even when analytics throws", async () => {
			(GoogleAnalytics.post as jasmine.Spy).and.throwError("npm not found");
			spyOn(doctorRunner, "runDoctor").and.resolveTo(results);
			await doctor.handler({ _: ["doctor"], $0: "ig" });
			expect((Util.log as jasmine.Spy).calls.mostRecent().args[0]).toContain("1 ok, 1 warning(s)");
		});
		it("reports a config file that doesn't parse when run through the CLI", async () => {
			spyOn(ProjectConfig, "hasLocalConfig").and.returnValue(true);
			spyOn(ProjectConfig, "localConfig").and.throwError("The ignite-ui-cli.json file is not parsed correctly.");
			spyOn(shell, "run").and.resolveTo(null);
			spyOn(shell, "attempt").and.resolveTo({ ok: false, output: "" });
			stubDocs();
			process.exitCode = 0;
			await cli.run(["doctor", "--json", "--offline"]);
			const report = JSON.parse((Util.log as jasmine.Spy).calls.all()
				.map(x => x.args[0]).find(x => typeof x === "string" && x.trimStart().startsWith("{")));
			expect(report.checks).toContain(jasmine.objectContaining({ id: "cli-config", status: "fail" }));
			expect(process.exitCode).toBe(1);
		});
	});
});
