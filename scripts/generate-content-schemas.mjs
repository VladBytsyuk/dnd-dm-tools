import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const outputDirectory = new URL("../docs/v2/schemas/", import.meta.url);
const check = process.argv.includes("--check");

const { outputFiles } = await build({
	stdin: {
		contents: `
			import { z } from "zod/v4";
			import { contentEntitySchema, smallContentEntitySchema } from "./src/domain/content/ContentEntity";

			const options = { io: "input", reused: "ref" };
			export const schemas = {
				"content.schema.json": z.toJSONSchema(contentEntitySchema, options),
				"small-content.schema.json": z.toJSONSchema(smallContentEntitySchema, options),
			};
		`,
		resolveDir: root,
	},
	bundle: true,
	format: "esm",
	platform: "node",
	write: false,
});

const compiled = Buffer.from(outputFiles[0].contents).toString("base64");
const { schemas } = await import(`data:text/javascript;base64,${compiled}`);

if (!check) await mkdir(outputDirectory, { recursive: true });

for (const [name, schema] of Object.entries(schemas)) {
	const file = new URL(name, outputDirectory);
	const expected = JSON.stringify(schema, null, "\t") + "\n";
	if (check) {
		const actual = await readFile(file, "utf8").catch((error) => {
			if (error.code !== "ENOENT") throw error;
			return null;
		});
		if (actual !== expected) {
			console.error(`docs/v2/schemas/${name} is missing or out of date. Run npm run content:schemas.`);
			process.exitCode = 1;
		}
	} else {
		await writeFile(file, expected);
	}
}
