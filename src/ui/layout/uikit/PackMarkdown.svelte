<script lang="ts">
    import { Component, MarkdownRenderer } from "obsidian";
    import { sanitizeRichHtml } from "@dnd-dm-tools/design-system";
    import { registerHtmlLinkListener } from "src/domain/listeners/html_link_listener";
    let { markdown, uiEventListener }: { markdown: string; uiEventListener: any } = $props();
    let container: HTMLElement;
    $effect(() => {
        const text = markdown;
        const listener = uiEventListener;
        const target = container;
        if (!target || !listener?.app) return;
        const component = new Component();
        component.load();
        let active = true;
        let disposeLinks: (() => void) | undefined;
        const detached = document.createElement("div");
        void MarkdownRenderer.render(listener.app, text, detached, "", component).then(() => {
            if (!active) return;
            target.innerHTML = sanitizeRichHtml(detached.innerHTML);
            disposeLinks = registerHtmlLinkListener(listener)(target).destroy;
            for (const image of Array.from(target.querySelectorAll<HTMLImageElement>('img[src^="dnd:"]'))) {
                const source = image.getAttribute("src") ?? "";
                void listener.onImageRequested?.(source).then((url: string) => {
                    if (!active || !image.isConnected) return;
                    if (url) image.src = url; else image.removeAttribute("src");
                }).catch(console.error);
            }
        }).catch(console.error);
        return () => { active = false; disposeLinks?.(); component.unload(); };
    });
</script>
<div bind:this={container}></div>
