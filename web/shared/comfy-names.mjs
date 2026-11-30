const reservedNames = new Set(["__proto__", "constructor", "prototype"]);
const invalidNameCharacter = /[^\p{L}\p{N}\p{M} _:.-]/u;

export function isComfyName(name) {
    return typeof name === "string" && name.length <= 128 && name.trim().length > 0 &&
        !reservedNames.has(name) && !invalidNameCharacter.test(name);
}
