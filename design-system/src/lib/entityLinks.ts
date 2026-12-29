const legacyPrefixes = [
    "/bestiary/", "/spells/", "/screens/", "/weapons/", "/armors/", "/backgrounds/", "/feats/",
    "/races/", "/classes/", "/character-sheets/", "/items/magic/", "/items/",
];
const packEntityId = /^[a-z0-9][a-z0-9._-]{0,79}:[a-z0-9][a-z0-9._-]{0,95}$/u;

export function isDndEntityLink(href: string): boolean {
    const target = href.startsWith("dnd:") ? href.slice(4) : href;
    return packEntityId.test(target) || legacyPrefixes.some(prefix => target.startsWith(prefix));
}
