import * as semver from "semver";
import { FS_TOKEN, IFileSystem } from "../types/FileSystem";
import { resolvePackage, UPGRADEABLE_PACKAGES } from "../update/package-resolve";
import { App } from "../util/App";

function readJson(fs: IFileSystem, filePath: string): { [key: string]: any } | null {
	try {
		return fs.fileExists(filePath) ? JSON.parse(fs.readFile(filePath, "utf8")) : null;
	} catch {
		return null;
	}
}

/**
 * Compares the package ranges an item was written for with the project in the current folder.
 * Returns a warning per package that does not match; it never fails, ranges written by template authors go stale.
 * @param installing packages the item adds itself, which the project need not list yet
 */
export function checkRegistryRequires(requires: { [packageName: string]: string }, installing: string[] = []): string[] {
	const fs = App.container.get<IFileSystem>(FS_TOKEN);
	const project = readJson(fs, "package.json") ?? {};
	const listed: { [name: string]: unknown } = { ...project.devDependencies, ...project.dependencies };
	const options = { includePrerelease: true };
	const warnings: string[] = [];

	for (const [name, range] of Object.entries(requires)) {
		if (!semver.validRange(range)) {
			continue;
		}
		// a licensed project has the package under another name
		const actual = name in UPGRADEABLE_PACKAGES ? resolvePackage(name as keyof typeof UPGRADEABLE_PACKAGES) : name;
		const installed = readJson(fs, `node_modules/${actual}/package.json`)?.version;
		if (typeof installed === "string" && semver.valid(installed)) {
			if (!semver.satisfies(installed, range, options)) {
				warnings.push(`It was written for ${actual} ${range}; this project has ${installed}.`);
			}
			continue;
		}
		const projectRange = listed[actual];
		if (typeof projectRange !== "string") {
			if (!installing.includes(name) && !installing.includes(actual)) {
				warnings.push(`It was written for ${actual} ${range}; this project does not list that package.`);
			}
		} else if (semver.validRange(projectRange) && !semver.intersects(projectRange, range, options)) {
			warnings.push(`It was written for ${actual} ${range}; this project asks for ${projectRange}.`);
		}
	}
	return warnings;
}
