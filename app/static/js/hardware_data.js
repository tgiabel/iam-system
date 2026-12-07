/* Exakte Ganzzahlen für den Hardwarevertrag; keine Rundung von BIGINT-Mengen oder Revisionen. */
(function (root, factory) {
    const api = factory();
    if (typeof module === "object" && module.exports) module.exports = api;
    if (root) root.HardwareData = api;
}(typeof window !== "undefined" ? window : globalThis, function () {
    "use strict";
    function parse(source) {
        return JSON.parse(source, (key, value, context) => {
            if (typeof value !== "number" || Number.isSafeInteger(value)) return value;
            if (context?.source && /^-?\d+$/.test(context.source)) return BigInt(context.source);
            throw new Error("Eine Inventarzahl kann in diesem Browser nicht exakt gelesen werden. Bitte einen aktuellen Browser verwenden.");
        });
    }
    function encode(value) {
        if (typeof value === "bigint") return value.toString();
        if (Array.isArray(value)) return `[${value.map(encode).join(",")}]`;
        if (value !== null && typeof value === "object") return `{${Object.entries(value).map(([k,v]) => `${JSON.stringify(k)}:${encode(v)}`).join(",")}}`;
        return JSON.stringify(value);
    }
    function integer(value, minimum = 0n) {
        const source = String(value ?? "").trim();
        if (!/^\d+$/.test(source)) throw new Error("Bitte eine ganze Stückzahl eingeben.");
        const result = BigInt(source);
        if (result < minimum || result > 18446744073709551615n) throw new Error("Die Stückzahl liegt außerhalb des zulässigen Bereichs.");
        return result;
    }
    function balance(value) {
        return {...value, lager:BigInt(value.lager), buero:BigInt(value.buero), total:BigInt(value.total)};
    }
    return {parse, encode, integer, balance};
}));
