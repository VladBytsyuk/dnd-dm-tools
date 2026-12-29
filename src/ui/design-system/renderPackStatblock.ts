import { Component, MarkdownRenderer, type App } from "obsidian";
import { sanitizeRichHtml, type FullStatblockViewModel } from "@dnd-dm-tools/design-system";
import { cloneDesignData } from "./adapters";

/** Render package Markdown into a detached tree before the card sanitizes and displays it. */
export async function renderPackStatblock(view: FullStatblockViewModel, app: App, component: Component,
    resolveImage?: (id: string) => Promise<string>): Promise<FullStatblockViewModel> {
    const result = cloneDesignData(view);
    async function render(value: unknown): Promise<string> {
        if (value === undefined || value === null || value === "") return "";
        const target = document.createElement("div");
        await MarkdownRenderer.render(app, String(value), target, "", component);
        target.innerHTML = sanitizeRichHtml(target.innerHTML);
        if (resolveImage) {
            await Promise.all(Array.from(target.querySelectorAll<HTMLImageElement>('img[src^="dnd:"]')).map(async image => {
                const source = image.getAttribute("src") ?? "";
                const resolved = await resolveImage(source);
                if (resolved) image.src = resolved; else image.removeAttribute("src");
            }));
        }
        return target.innerHTML;
    }
    const tasks: Promise<void>[] = [];
    const set = (value: unknown, assign: (html: string) => void) => {
        if (value !== undefined && value !== null) tasks.push(render(value).then(assign));
    };
    set(result.descriptionHtml, html => { result.descriptionHtml = html; });
    for (const list of [result.traits, result.tags]) for (const item of list ?? []) set(item.html, html => { item.html = html; });
    for (const section of [result.actions, result.bonusActions, result.reactions, result.legendaryActions, result.mythicActions]) {
        if (!section) continue;
        set(section.descriptionHtml, html => { section.descriptionHtml = html; });
        for (const item of section.items) set(item.html, html => { item.html = html; });
    }
    if (result.lair) for (const key of ["descriptionHtml", "actionsHtml", "regionalEffectsHtml"] as const) {
        set(result.lair[key], html => { result.lair![key] = html; });
    }
    await Promise.all(tasks);
    return result;
}
