import { fromMarkdown } from "mdast-util-from-markdown";

type Node = ReturnType<typeof fromMarkdown>["children"][number];

// mdast flattens image labels to alt text. Keep the parser's opening parenthesis
// so escaped brackets, nested links and inline code cannot shift the destination.
const resourceStarts = new WeakMap<object, number>();

export function markdownNodes(markdown: string): Node[] {
    const root = fromMarkdown(markdown, {
        mdastExtensions: [{
            enter: {
                resource(token) {
                    resourceStarts.set(this.stack[this.stack.length - 1], token.start.offset);
                },
            },
        }],
    });
    const pending = [...root.children].reverse();
    const nodes: Node[] = [];
    while (pending.length) {
        const node = pending.pop()!;
        nodes.push(node);
        if ("children" in node) pending.push(...[...node.children].reverse());
    }
    return nodes;
}

export type TextEdit = { start: number; end: number; text: string };

export function applyTextEdits(source: string, edits: TextEdit[]): string {
    for (const { start, end, text } of edits.sort((a, b) => b.start - a.start)) {
        source = source.slice(0, start) + text + source.slice(end);
    }
    return source;
}

export function linkDestinationEdits(markdown: string, replace: (url: string, kind: "link" | "image" | "definition") => string | undefined, nodes = markdownNodes(markdown)): TextEdit[] {
    const edits: TextEdit[] = [];
    for (const node of nodes) {
        if (node.type !== "link" && node.type !== "image" && node.type !== "definition") continue;
        const start = node.position?.start.offset;
        const end = node.position?.end.offset;
        if (start === undefined || end === undefined) continue;
        const source = markdown.slice(start, end);
        // Markdown parsers also expose autolinks as link nodes.
        const autolink = /^<[^<>]+>$/.test(source);
        const resourceStart = (resourceStarts.get(node) ?? start) - start;
        const match = node.type === "definition" ? /^\[(?:\\.|[^\]])*\]:\s*/.exec(source)
            : /^\(\s*/.exec(source.slice(resourceStart));
        if (!autolink && !match) continue;
        const replacement = replace(node.url, node.type);
        if (replacement === undefined || replacement === node.url) continue;
        if (autolink) {
            edits.push({ start, end, text: `[${node.url}](${replacement})` });
            continue;
        }
        const offset = resourceStart + match![0].length;
        if (source[offset] === "<") {
            const close = source.indexOf(">", offset + 1);
            if (close >= 0) edits.push({ start: start + offset + 1, end: start + close, text: replacement });
            continue;
        }
        let cursor = offset;
        let depth = 0;
        while (cursor < source.length && !/\s/.test(source[cursor])) {
            if (source[cursor] === "\\") { cursor += 2; continue; }
            if (source[cursor] === "(") depth++;
            if (source[cursor] === ")") {
                if (!depth) break;
                depth--;
            }
            cursor++;
        }
        edits.push({ start: start + offset, end: start + cursor, text: replacement });
    }
    return edits;
}

export function noteFragment(markdown: string, fragment: string): string | undefined {
    let name = fragment;
    try { name = decodeURIComponent(fragment); } catch { /* Use the literal fragment. */ }
    const nodes = markdownNodes(markdown);
    function withDefinitions(fragmentText: string): string {
        const definitions = nodes.filter(node => node.type === "definition")
            .map(node => markdown.slice(node.position?.start.offset, node.position?.end.offset));
        return definitions.length ? [fragmentText.trimEnd(), ...definitions].join("\n\n") : fragmentText;
    }
    if (name.startsWith("^")) {
        const id = name.slice(1);
        if (!/^[a-zA-Z0-9-]+$/.test(id)) return;
        for (const [index, node] of nodes.entries()) {
            if (node.type !== "paragraph" && node.type !== "blockquote" && node.type !== "listItem") continue;
            const start = node.position?.start.offset;
            const end = node.position?.end.offset;
            if (start === undefined || end === undefined) continue;
            const value = markdown.slice(start, end);
            const marker = new RegExp(`(?:^|\\s)\\^${id}\\s*$`).exec(value);
            if (!marker) continue;
            const content = value.slice(0, marker.index).trimEnd();
            if (content) return withDefinitions(content);
            const previous = nodes.slice(0, index).filter(candidate =>
                candidate.type === "list" || candidate.type === "blockquote" || candidate.type === "paragraph" || candidate.type === "code")
                .reduce<typeof nodes[number] | undefined>((best, candidate) => {
                    const bestEnd = best?.position?.end.offset ?? -1;
                    const candidateEnd = candidate.position?.end.offset ?? -1;
                    return candidateEnd > bestEnd ? candidate : best;
                }, undefined);
            const previousStart = previous?.position?.start.offset;
            const previousEnd = previous?.position?.end.offset;
            if (previousStart !== undefined && previousEnd !== undefined && !markdown.slice(previousEnd, start).trim()) {
                return withDefinitions(markdown.slice(previousStart, previousEnd));
            }
        }
        return;
    }
    const headings = nodes.filter(node => node.type === "heading");
    const normalize = (value: string) => value.trim().replace(/\s+/g, "-").normalize("NFKC").toLowerCase();
    const label = (node: Node): string => {
        if (node.type === "text" || node.type === "inlineCode") return node.value;
        return "children" in node ? node.children.map(label).join("") : "";
    };
    const path = name.split("#").map(normalize);
    let branch: string[] = [];
    let depths: number[] = [];
    for (const [index, heading] of headings.entries()) {
        while (depths.length && depths[depths.length - 1] >= heading.depth) {
            branch.pop();
            depths.pop();
        }
        branch.push(normalize(label(heading)));
        depths.push(heading.depth);
        if (branch.slice(-path.length).join("#") !== path.join("#")) continue;
        const start = heading.position?.start.offset;
        const end = headings.slice(index + 1).find(next => next.depth <= heading.depth)?.position?.start.offset;
        if (start !== undefined) return withDefinitions(markdown.slice(start, end));
    }
}
