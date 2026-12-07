import {
	createRegistrySource, decodeItemFiles, FetchLike, GitHubRegistrySource, HttpRegistrySource, isSafeRelativePath, parseRegistryId,
	REGISTRY_LIMITS, RegistryError, registryGet, RegistryItemFile, validateIndex, validateItem, writeRegistryItemToCache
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
			for (const value of ["grid", "@acme", "@acme/", "acme/grid", "@acme/a/b", "@Acme/grid", "@acme/../x", "@acme/Grid", "@/grid"]) {
				expect(parseRegistryId(value)).withContext(value).toBeNull();
			}
		});

		it("accepts template paths with placeholders", () => {
			expect(isSafeRelativePath("src/app/__path__/__filePrefix__.test.tsx")).toBeTrue();
			expect(isSafeRelativePath("src/assets/logo.png")).toBeTrue();
		});

		it("refuses paths that leave the folder or reach protected places", () => {
			const hostile = [
				"../outside.ts", "src/../../outside.ts", "/etc/passwd", "C:/Windows/x", "src\\app\\x.ts", "src//x.ts", "./x.ts",
				".npmrc", ".github/workflows/ci.yml", "src/.env", "node_modules/pkg/index.js", "src/Node_Modules/x.js",
				"src/x.ts ", "src/x.", "src/nul", "src/con.txt", "src/a\u0000b.ts", "src/a\nb.ts", "", "a".repeat(261)
			];
			for (const value of hostile) {
				expect(isSafeRelativePath(value)).withContext(JSON.stringify(value)).toBeFalse();
			}
			expect(isSafeRelativePath(undefined)).toBeFalse();
			expect(isSafeRelativePath(["src/x.ts"])).toBeFalse();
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
				"listInComponentTemplates", "listInCustomTemplates", "name", "packages", "projectType", "version"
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
				"pkg@>=1 <2", "pkg@npm:other@1", "Pkg", "@scope", "pkg@", 5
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
				{ url: "https://t.example/{name}.json", ref: "v2" }, { url: 5 }, null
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
			const raw = "https://raw.githubusercontent.com/acme/ig-templates/v2";
			const tree = "https://api.github.com/repos/acme/ig-templates/git/trees/v2?recursive=1";
			const blobs = (...paths: string[]) => json({
				sha: "0a1b2c3d4e5f60718293a4b5c6d7e8f901234567",
				tree: paths.map(p => ({ path: p, type: "blob", size: 1 }))
			});

			it("reads an item from its template folder", async () => {
				const { fetch, requests } = fakeFetch({
					[`${raw}/registry.json`]: () => json({ items: [{ ...meta({ version: undefined }), path: "templates/orders" }] }),
					[tree]: () => blobs("README.md", "templates/orders/template.json", "templates/orders/files/src/app/__path__/a.tsx",
						"templates/orders/files/src/assets/logo.png", "templates/other/files/x.ts"),
					[`${raw}/templates/orders/template.json`]: () => json(meta({ version: undefined, packages: ["igniteui-react-grids"] })),
					[`${raw}/templates/orders/files/src/app/__path__/a.tsx`]: () => new Response("A"),
					[`${raw}/templates/orders/files/src/assets/logo.png`]: () => new Response(new Uint8Array([0, 255, 1]))
				});
				const item = await new GitHubRegistrySource("github:acme/ig-templates", "v2", fetch).getItem("orders-grid");

				expect(item.files.map(x => x.path)).toEqual(["src/app/__path__/a.tsx", "src/assets/logo.png"]);
				expect([...item.files[1].data]).toEqual([0, 255, 1]);
				expect(item.version).toBe("0a1b2c3d4e5f");
				expect(item.packages).toEqual(["igniteui-react-grids"]);
				expect(requests.every(x => /^https:\/\/(raw\.githubusercontent\.com|api\.github\.com)\//.test(x.url))).toBeTrue();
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

			it("refuses a truncated tree and reports the rate limit", async () => {
				const index = { [`${raw}/registry.json`]: () => json({ items: [meta()] }) };
				const truncated = fakeFetch({ ...index, [tree]: () => json({ tree: [], truncated: true }) });
				expect((await rejection(new GitHubRegistrySource("github:acme/ig-templates", "v2", truncated.fetch).getItem("orders-grid"))).code)
					.toBe("invalid_payload");

				const limited = fakeFetch({ ...index, [tree]: () => new Response("", { status: 403 }) });
				const error = await rejection(new GitHubRegistrySource("github:acme/ig-templates", "v2", limited.fetch).getItem("orders-grid"));
				expect(error.code).toBe("network");
				expect(error.message).toContain("limits requests");
			});
		});
	});

	describe("cache", () => {
		let root: string;
		beforeEach(() => root = fs.mkdtempSync(path.join(os.tmpdir(), "ig-registry-spec-")));
		afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

		it("writes the item as a template folder and replaces an earlier copy", () => {
			const item = validateItem(meta(), [file("src/app/__path__/a.tsx", "A"), file("src/assets/b.txt", "B")], "orders-grid");
			const dir = writeRegistryItemToCache("@acme", item, root);

			expect(dir).toBe(path.join(root, "@acme", "orders-grid", "1.2.0"));
			expect(fs.readFileSync(path.join(dir, "files/src/app/__path__/a.tsx"), "utf8")).toBe("A");
			const template = JSON.parse(fs.readFileSync(path.join(dir, "template.json"), "utf8"));
			expect(template.id).toBe("orders-grid");
			expect(template.files).toBeUndefined();

			const next = validateItem(meta(), [file("src/app/__path__/c.tsx", "C")], "orders-grid");
			writeRegistryItemToCache("@acme", next, root);
			expect(fs.existsSync(path.join(dir, "files/src/app/__path__/a.tsx"))).toBeFalse();
			expect(fs.existsSync(path.join(dir, "files/src/app/__path__/c.tsx"))).toBeTrue();
		});

		it("refuses a file that would land outside the item folder", () => {
			const item = { ...validateItem(meta(), [file("a.ts")], "orders-grid"), files: [file("../../escape.ts")] };
			expect(code(() => writeRegistryItemToCache("@acme", item, root))).toBe("invalid_payload");
			expect(fs.existsSync(path.join(root, "@acme", "orders-grid", "escape.ts"))).toBeFalse();
		});
	});
});
