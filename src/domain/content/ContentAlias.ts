import { z } from "zod/v4";

const relativePath = "/(?!/)[^\\s\\\\?#]+(?:[?#][^\\s\\\\]*)?";
const ttgOrigin = "https?://(?:www\\.|new\\.)?ttg\\.club";
const end = "(?![\\s\\S])";

const ttgAliasValue = new RegExp(`^(?:${ttgOrigin})?${relativePath}${end}`);
const internalAliasValue = new RegExp(`^(?:dnd:)?${relativePath}${end}`);
const ttgOriginPrefix = new RegExp(`^${ttgOrigin}`);

const aliasFields = { legacy: z.boolean().optional() };

export const contentAliasSchema = z.discriminatedUnion("type", [
	z.strictObject({ ...aliasFields, type: z.literal("ttg-url"), value: z.string().regex(ttgAliasValue) }),
	z.strictObject({ ...aliasFields, type: z.literal("internal-link"), value: z.string().regex(internalAliasValue) }),
]);

export type ContentAlias = z.infer<typeof contentAliasSchema>;
type AliasLookup = Pick<ContentAlias, "type" | "value">;

export function contentAliasPath({ type, value }: AliasLookup): string | null {
	const isTtg = type === "ttg-url";
	const pattern = isTtg ? ttgAliasValue : internalAliasValue;
	if (!pattern.test(value)) return null;

	const path = value.replace(isTtg ? ttgOriginPrefix : /^dnd:/, "");
	const suffixAt = path.search(/[?#]/);
	const pathname = suffixAt === -1 ? path : path.slice(0, suffixAt);
	const suffix = suffixAt === -1 ? "" : path.slice(suffixAt);
	return pathname.replace(/\/+$/, "") + suffix;
}

export function normalizeContentAlias(alias: AliasLookup): string | null {
	const path = contentAliasPath(alias);
	return path ? `${alias.type}:${path}` : null;
}
