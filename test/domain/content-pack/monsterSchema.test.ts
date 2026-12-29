import { describe, expect, it } from "vitest";
import { monsterDataSchema } from "../../../src/domain/content-pack/monsterSchema";

describe("monster pack payload", () => {
    it("preserves optional and ordered values, including repeated actions and zero", () => {
        const data = { type: { name: "", order: 0 }, challengeRating: "1/4", images: [],
            hits: { average: 0, bonus: 0, text: "" }, damageImmunities: [],
            actions: [{ name: "", value: 0, entityId: "one:item", weaponId: "two:item" }, { name: "", value: "0" }] };
        expect(monsterDataSchema.parse(data)).toEqual(data);
        expect(monsterDataSchema.safeParse({ ...data, actions: [{ name: "", value: 0, entityId: "/old/url" }] }).success).toBe(false);
    });
});
