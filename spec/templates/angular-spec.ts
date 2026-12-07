import { AGENTS_TEMPLATE_FILE, AI_BUNDLED_SKILL_FILE, AI_CONFIG_PROJECT_ID, AI_SKILL_FILE, AI_SKILLS_DIR_NAME, App, Framework, Template, Util } from "@igniteui/cli-core";
import { IGNITEUI_ANGULAR_PACKAGE } from "../../packages/igx-templates/constants";
import path from "path";
import * as fs from "fs";

const templatesLocation = "../../packages/cli/templates/angular";

describe("Angular templates", () => {
	beforeAll(() => {
		App.initialize();
	});

	it("Templates should have IDs", async function() {
		const angularFramework = require(templatesLocation);
		expect(angularFramework.projectLibraries[0]).toBeDefined();

		for (const template of angularFramework.projectLibraries[0].templates) {
			expect(template.id)
				.withContext("No ID: " + template.name + " type: " + template.projectType)
				.toBeDefined();
		}
	});

	it("Igx templates should have no internal collisions", async () => {
		const angularFramework: Framework = require(templatesLocation);
		const projLibrary = angularFramework.projectLibraries.find(x => x.projectType === "igx-ts")!;
		for (let i = 0; i < projLibrary.templates.length; i++) {
			const element = projLibrary.templates[i] as Template & { rootPath: string };
			for (let j = i + 1; j < projLibrary.templates.length; j++) {
				const target = projLibrary.templates[j] as Template & { rootPath: string };
				// pass some __path__ so those won't match
				expect(
					(Util as any).validateTemplate(element["rootPath"] + "/files", target["rootPath"] + "/files", {path: "1"}, {})
				)
					.withContext(`Template ${element.id} can overwrite ${target.id}`)
					.toBeTruthy();
			}
		}
	});

	it("Igx templates should use the same igniteui-angular version as the const", async () => {
		const angularFramework: Framework = require(templatesLocation);
		const projLibrary = angularFramework.projectLibraries.find(x => x.projectType === "igx-ts")!;
		const [pkg] = IGNITEUI_ANGULAR_PACKAGE.split("@");

		projLibrary.templates
			.flatMap(t => t.packages || [])
			.filter(p => typeof p === "string" && p.startsWith(`${pkg}@`))
			.forEach(p => expect(p).toBe(IGNITEUI_ANGULAR_PACKAGE));
	});

	it("Igx project templates should not carry the files the Angular CLI generates; the scaffold patches those", () => {
		const angularFramework: Framework = require(templatesLocation);
		const projLibrary = angularFramework.projectLibraries.find(x => x.projectType === "igx-ts")!;
		const generated = ["angular.json", "package.json", "tsconfig.json", "tsconfig.app.json", "tsconfig.spec.json", "src/main.ts"];

		for (const root of new Set(projLibrary.projects.flatMap(p => p.templatePaths))) {
			for (const file of generated) {
				expect(fs.existsSync(path.join(root, file)))
					.withContext(`${root}/${file} would replace the generated one`)
					.toBeFalse();
			}
		}
	});

	describe("ai-config template file presence", () => {
		it("ai-config project template must be registered", () => {
			const angularFramework: Framework = require(templatesLocation);
			const projLibrary = angularFramework.projectLibraries.find(x => x.projectType === "igx-ts")!;
			expect(projLibrary.getProject(AI_CONFIG_PROJECT_ID)).toBeDefined();
		});

		const filesDir = path.resolve(__dirname, "../..", `packages/igx-templates/igx-ts/projects/${AI_CONFIG_PROJECT_ID}/files`);

		it("AGENTS.md must exist in files/", () => {
			expect(fs.existsSync(path.join(filesDir, AGENTS_TEMPLATE_FILE)))
				.withContext(`Missing ${AGENTS_TEMPLATE_FILE} in ${filesDir}`)
				.toBeTrue();
		});

		it("skills/ directory must exist in files/", () => {
			expect(fs.existsSync(path.join(filesDir, AI_SKILLS_DIR_NAME)))
				.withContext(`Missing ${AI_SKILLS_DIR_NAME}/ in ${filesDir}`)
				.toBeTrue();
		});

		it("bundled skills must be stored as SKILL.md.template", () => {
			const names = (fs.readdirSync(path.join(filesDir, AI_SKILLS_DIR_NAME), { recursive: true }) as string[])
				.map(f => path.basename(f));
			expect(names).not.toContain(AI_SKILL_FILE);
			expect(names).toContain(AI_BUNDLED_SKILL_FILE);
		});
	});
});
