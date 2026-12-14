import Jasmine = require("jasmine");
import { DisplayProcessor, SpecReporter } from "jasmine-spec-reporter";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

// an empty home folder for the run: the global configuration of the developer, its registries among it, is not part of any spec
const home = fs.mkdtempSync(path.join(os.tmpdir(), "igniteui-cli-spec-home-"));
process.env.HOME = process.env.USERPROFILE = home;
process.on("exit", () => fs.rmSync(home, { recursive: true, force: true }));

class CustomProcessor extends DisplayProcessor {
	public displayJasmineStarted(info: jasmine.SuiteInfo, log: string): string {
		return `TypeScript ${log}, specs: ${info.totalSpecsDefined}`;
	}
}

const jasmineInst = new Jasmine({});

jasmineInst.env.clearReporters();
jasmineInst.env.addReporter(new SpecReporter({
	customProcessors: [CustomProcessor]
}));

jasmineInst.loadConfig({
	random: false,
	spec_dir: "",
	spec_files: [
		"spec/**/*[sS]pec.js",
		"packages/cli/migrations/**/*[sS]pec.js",
		"packages/cli/templates/*[sS]pec.js",
		"packages/igx-templates/**/*[sS]pec.js",
		"packages/ng-schematics/src/**/**/*[sS]pec.js"
	]
});

jasmineInst.execute([], null as unknown as string);
