import { entityIdSchema } from "../content-pack/schemas";

// ---- public ----
export interface HtmlLinkListener {
	onPackEntityClick?: (id: string) => Promise<void>;
	onMediaClick?: (url: string) => Promise<void>;
    onBeastClick: (url: string) => Promise<void>;
    onSpellClick: (url: string) => Promise<void>;
    onWeaponClick: (url: string) => Promise<void>;
    onArmorClick: (url: string) => Promise<void>;
    onItemClick: (url: string) => Promise<void>;
    onArtifactClick: (url: string) => Promise<void>;
    onBackgroundClick: (url: string) => Promise<void>;
    onFeatClick: (url: string) => Promise<void>;
    onRaceClick: (url: string) => Promise<void>;
    onClassClick: (url: string) => Promise<void>;
    onCharacterSheetClick: (url: string) => Promise<void>;
    isCharacterSheetLinkEnabled?: () => boolean;
    onScreenItemClick: (url: string) => Promise<void>;
}

export const registerHtmlLinkListener = (htmlLinkListener: HtmlLinkListener) => (node: HTMLElement) => {
    return addHtmlLinkListeners(htmlLinkListener)(node);
}

export function resolveDndEntityLink(htmlLinkListener: HtmlLinkListener, url: string): Promise<void> | null {
    const listener = getDndEntityLinkListener(htmlLinkListener, url);
    return listener ? listener.onClick(url) : null;
}

export function getDndEntityLinkListener(
    htmlLinkListener: HtmlLinkListener,
    url: string,
): DndEntityLinkListener | null {
    const id = url.startsWith("dnd:") ? url.slice(4) : url;
    if (htmlLinkListener.onPackEntityClick && entityIdSchema.safeParse(id).success) {
        return LinkListener(url, () => htmlLinkListener.onPackEntityClick!(id));
    }
    if (url.startsWith("dnd:") && id.startsWith("/")) {
        const legacy = getDndEntityLinkListeners(htmlLinkListener).find(it => id.startsWith(it.href));
        return legacy ? LinkListener(url, () => legacy.onClick(id)) : null;
    }
    return getDndEntityLinkListeners(htmlLinkListener)
        .find(it => url.startsWith(it.href)) ?? null;
}

export function getDndEntityLinkSelector(): string {
    const hrefs = DND_ENTITY_LINK_HREFS;
    return hrefs.slice(1).reduce((acc, href) => `${acc}, a[href^="${href}"]`, `a[href^="${hrefs[0]}"]`);
}

// ---- private ---- 
const DND_ENTITY_LINK_HREFS = [
    'dnd:',
    '/bestiary/',
    '/spells/',
    '/screens/',
    '/weapons/',
    '/armors/',
    '/backgrounds/',
    '/feats/',
    '/races/',
    '/classes/',
    '/character-sheets/',
    '/items/magic/',
    '/items/',
    '/track/', '/playlist/', '/scene/', '/adventure/',
] as const;

export interface DndEntityLinkListener {
    href: string;
    onClick: (url: string) => Promise<void>;
}

function LinkListener(href: string, onClick: (url: string) => Promise<void>): DndEntityLinkListener {
    return { href, onClick };
}

function getDndEntityLinkListeners(htmlLinkListener: HtmlLinkListener): DndEntityLinkListener[] {
    return [
        ...(htmlLinkListener.onMediaClick
            ? ['/track/', '/playlist/', '/scene/', '/adventure/'].map((prefix) => LinkListener(prefix, htmlLinkListener.onMediaClick!)) : []),
        LinkListener('/bestiary/', htmlLinkListener.onBeastClick),
        LinkListener('/spells/', htmlLinkListener.onSpellClick),
        LinkListener('/screens/', htmlLinkListener.onScreenItemClick),
        LinkListener('/weapons/', htmlLinkListener.onWeaponClick),
        LinkListener('/armors/', htmlLinkListener.onArmorClick),
        LinkListener('/backgrounds/', htmlLinkListener.onBackgroundClick),
        LinkListener('/feats/', htmlLinkListener.onFeatClick),
        LinkListener('/races/', htmlLinkListener.onRaceClick),
        LinkListener('/classes/', htmlLinkListener.onClassClick),
        ...(htmlLinkListener.isCharacterSheetLinkEnabled?.() ?? true
            ? [LinkListener('/character-sheets/', htmlLinkListener.onCharacterSheetClick)]
            : []),
        LinkListener('/items/magic/', htmlLinkListener.onArtifactClick),
        LinkListener('/items/', htmlLinkListener.onItemClick),
    ];
}

const addHtmlLinkListeners = (htmlLinkListener: HtmlLinkListener) => (node: HTMLElement) => {
    const handleLinkClick = (e: MouseEvent) => {  
        const link = e.currentTarget as HTMLAnchorElement;
        const url = link.getAttribute('href')!;
        const listener = getDndEntityLinkListener(htmlLinkListener, url);
        if (listener) {
            e.preventDefault();
            listener.onClick(url);
        }
    }
    const selector = getDndEntityLinkSelector();
    const links = node.querySelectorAll<HTMLAnchorElement>(selector);       
    links.forEach(link => {
        link.style.cursor = 'pointer';
        link.addEventListener('click', handleLinkClick);
    });
    return {    
        destroy() {
            links.forEach(link => link.removeEventListener('click', handleLinkClick));
        }
    };
}
