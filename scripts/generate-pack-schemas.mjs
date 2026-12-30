import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { toJSONSchema } from "zod";

const { outputFiles: [bundle] } = await build({
    entryPoints: [fileURLToPath(new URL("../src/domain/content-pack/schemas.ts", import.meta.url))],
    format: "esm",
    platform: "node",
    bundle: true,
    write: false,
});

const { packManifestSchema, packEntitySchema, packCampaignPayloadsSchema } = await import(
    `data:text/javascript;base64,${Buffer.from(bundle.contents).toString("base64")}`
);
const check = process.argv.includes("--check");
for (const [file, schema] of [
    ["pack-manifest-v1.schema.json", packManifestSchema],
    ["pack-entity-v1.schema.json", packEntitySchema],
    ["pack-campaign-payloads-v1.schema.json", packCampaignPayloadsSchema],
]) {
    const path = new URL(`../docs/v2/schemas/${file}`, import.meta.url);
    const content = JSON.stringify(toJSONSchema(schema, { reused: "ref" }), null, 2) + "\n";
    if (!check) {
        await writeFile(path, content);
    } else if (await readFile(path, "utf8") !== content) {
        console.error(`${file} is stale. Run node scripts/generate-pack-schemas.mjs.`);
        process.exitCode = 1;
    }
}
