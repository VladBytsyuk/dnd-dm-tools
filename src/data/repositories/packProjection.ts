import type { PackEntity } from "src/domain/content-pack/schemas";
import type { Source } from "src/domain/models/common/Source";

type PackSource = PackEntity["source"];

export function sourceForUi(source: PackSource): Source {
    return {
        name: source?.name ?? "", shortName: source?.code ?? source?.name ?? "",
        group: { name: source?.group?.name ?? "", shortName: source?.group?.code ?? "" },
        homebrew: source?.homebrew, pages: source?.pages,
    };
}

export function preserve<T>(next: T, projected: T, original: T | undefined): T | undefined {
    return Object.is(next, projected) ? original : next;
}

export function sourceFromUi(source: Source, previous?: PackSource): PackSource {
    if (!source.name && !source.shortName && !source.group.name && !source.group.shortName && source.homebrew === undefined && source.pages === undefined && !previous) return undefined;
    const projected = sourceForUi(previous);
    const group = source.group;
    const groupUnchanged = group.name === projected.group.name && group.shortName === projected.group.shortName;
    return {
        name: source.name,
        code: preserve(source.shortName, projected.shortName, previous?.code) || undefined,
        pages: source.pages,
        group: groupUnchanged ? previous?.group : (group.name || group.shortName ? { name: group.name, code: group.shortName } : undefined),
        homebrew: preserve(source.homebrew, projected.homebrew, previous?.homebrew),
    };
}
