/**
 * The rules, in one package, with no React and no data of its own.
 *
 * Each module answers one question about the domain, and the app is expected to ask it rather
 * than to re-derive the answer in a component: identity (what is a line), circular (what a loop
 * is), fares (what boarding here costs), joint (when two companies are one line) and specials
 * (when a departure is an exception). `buildLines` puts them together into the rows a screen
 * draws. `docs/logic-spec.md` states each rule in the same words, for whoever changes them next.
 */
export * from "./identity.js";
export * from "./circular.js";
export * from "./holidays.js";
export * from "./fares.js";
export * from "./joint.js";
export * from "./specials.js";
export * from "./lines.js";
