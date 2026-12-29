import type { Name } from "./Name";
import type { EntityOrigin } from "./EntityOrigin";

export interface BaseItem {
    name: Name;
    url: string;
    /** Runtime metadata; absent values are legacy remote entities. */
    origin?: EntityOrigin;
    /** Revision of a card read from the installed pack catalog. */
    packRevision?: string;
    packRuleset?: "2014" | "2024";
}
