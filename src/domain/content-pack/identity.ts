import { z } from "zod";

const packIdPattern = "[a-z0-9][a-z0-9._-]{0,79}";
const localIdPattern = "[a-z0-9][a-z0-9._-]{0,95}";
const endOfInput = "(?![\\s\\S])";

export const packIdSchema = z.string().regex(new RegExp(`^${packIdPattern}${endOfInput}`));
export const localIdSchema = z.string().regex(new RegExp(`^${localIdPattern}${endOfInput}`));
export const entityIdSchema = z.string().regex(new RegExp(`^${packIdPattern}:${localIdPattern}${endOfInput}`));
