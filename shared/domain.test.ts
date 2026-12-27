import { describe, expect, it } from "vitest";
import { toLabel } from "./domain.ts";

describe("toLabel", () => {
  it.each([
    ["Mugkin", "mugkin"],
    ["Sip Nest", "sipnest"],
    ["kilnfolk.com", "kilnfolk"],
    ["Smörvik", "smorvik"],
    ["-dash-name-", "dash-name"],
    ["x", null],
    ["!!!", null],
    ["a".repeat(64), null],
  ])("%s → %s", (input, expected) => {
    expect(toLabel(input)).toBe(expected);
  });
});

describe("toLabel never checks a different name than the one typed", () => {
  it.each([
    ["https://acme.com/", "acme"],
    ["www.acme.com", "acme"],
    ["acme.co.uk", "acme"],
    ["Bjørk", "bjork"],
    ["Straße", "strasse"],
    ["Ægir", "aegir"],
    ["Räksmörgås", "raksmorgas"],
  ])("reads %s as %s", (input, label) => {
    expect(toLabel(input)).toBe(label);
  });

  // Dropping what can't be spelled would report some other domain as free, and registries
  // reserve "--" in third and fourth place (punycode).
  it.each(["café東京", "shop.acme.com", "my--name", "xn--bcher-kva", "next.js", "hello@acme.com"])("refuses %s", (input) => {
    expect(toLabel(input)).toBeNull();
  });
});
