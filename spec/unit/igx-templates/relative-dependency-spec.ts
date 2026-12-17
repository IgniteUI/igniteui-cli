import { IgniteUIForAngularTemplate } from "@igniteui/angular-templates";
import { App } from "@igniteui/cli-core";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

describe("Unit - igx-ts template with a relative dependency", () => {
	let project: string;
	let cwd: string;

	beforeEach(() => {
		project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ig-relative-dep-")));
		fs.mkdirSync(path.join(project, "src/app/orders"), { recursive: true });
		fs.writeFileSync(path.join(project, "src/app/orders/orders.ts"), [
			"import { Component } from '@angular/core';",
			"",
			"@Component({",
			"  selector: 'app-orders',",
			"  template: '',",
			"  imports: []",
			"})",
			"export class Orders {}",
			""
		].join("\n"));
		cwd = process.cwd();
		process.chdir(project);
		App.initialize();
	});

	afterEach(() => {
		process.chdir(cwd);
		fs.rmSync(project, { recursive: true, force: true });
	});

	it("imports a project file into a standalone component by its path from the component", () => {
		const template = new IgniteUIForAngularTemplate(project);
		template.dependencies = [{ import: "SharedPipe", from: "./src/app/shared/shared-pipe", standalone: true }];

		template.registerInProject(project, "orders", { skipRoute: true });

		const component = fs.readFileSync(path.join(project, "src/app/orders/orders.ts"), "utf8");
		expect(component).toContain("import { SharedPipe } from '../shared/shared-pipe';");
		expect(component).not.toContain("./src/app");
	});
});
