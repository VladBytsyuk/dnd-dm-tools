import { expect, it } from "vitest";
import { applyTextEdits, linkDestinationEdits } from "../../../src/domain/content-pack/markdown";

it.each([
    "![a \\](b](dnd:old:image)",
    '![Карта [этаж](detail)](<dnd:old:image> "Зал")',
    "![Карта \\\\](dnd:old:image)",
    "[![` ]( `](dnd:old:image)](dnd:book:map)",
])("rewrites only the image destination in %s", markdown => {
    const edits = linkDestinationEdits(markdown, url => url === "dnd:old:image" ? "dnd:new:image" : undefined);
    expect(applyTextEdits(markdown, edits)).toBe(markdown.replace("dnd:old:image", "dnd:new:image"));
});
