/** TTG descriptions may contain multiple paragraphs instead of an HTML string. */
export function markupToString(value: unknown, separator = ""): string {
	if (typeof value === "string") return value;
	if (Array.isArray(value)) return value.map(entry => markupToString(entry, separator)).filter(Boolean).join(separator);
	if (!value || typeof value !== "object") return "";
	const object = value as Record<string, unknown>;
	for (const key of ["html", "value", "text", "content", "description"]) {
		const candidate = object[key];
		if (typeof candidate === "string") return candidate;
		if (Array.isArray(candidate)) return markupToString(candidate, separator);
	}
	return "";
}

/** Also accepts older cached responses, without changing the stored entity. */
export function normalizeEntityMarkup<T>(value: T): T {
	if (Array.isArray(value)) return value.map(normalizeEntityMarkup) as T;
	if (!value || typeof value !== "object") return value;
	return Object.fromEntries(Object.entries(value).map(([key, entry]) => [
		key,
		(entry !== undefined && entry !== null && (["description", "upper", "associatedHtml", "toolOwnership", "skillDescription", "personalization"].includes(key)
			|| (key === "value" && Array.isArray(entry))))
			? markupToString(entry, "\n")
			: normalizeEntityMarkup(entry),
	])) as T;
}
