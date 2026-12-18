import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { addHttpsIfMissing, isNonEmptyString } from "../internal/util.ts";
import { TLD_TABLE } from "../internal/tld.ts";
import {
  MAX_SLUG_LENGTH,
  canonicalSlug,
  normalizeSlug,
} from "../internal/entity.ts";
import {
  FIRST_ESCAPED_CHAR_RE,
  PROFILE_SLUG_CHAR_RE,
  PUB_SLUG_CHAR_RE,
} from "../internal/patterns.ts";

describe("addHttpsIfMissing", () => {
  const cases: [url: string, expected: string][] = [
    ["www.pipelaunch.com", "https://www.pipelaunch.com"],
    ["http://www.pipelaunch.com", "http://www.pipelaunch.com"],
    ["https://www.pipelaunch.com", "https://www.pipelaunch.com"],
    ["HTTP://www.pipelaunch.com", "HTTP://www.pipelaunch.com"],
    ["", ""],
  ];
  for (const [url, expected] of cases) {
    it(`"${url}" -> "${expected}"`, () => {
      assert.equal(addHttpsIfMissing(url), expected);
    });
  }
});

describe("isNonEmptyString", () => {
  it("accepts non-empty strings", () => {
    assert.equal(isNonEmptyString("a"), true);
  });

  const rejected: [label: string, value: unknown][] = [
    ["empty string", ""],
    ["number", 42],
    ["null", null],
    ["undefined", undefined],
    ["object", {}],
    ["array", []],
  ];
  for (const [label, value] of rejected) {
    it(`rejects ${label}`, () => {
      assert.equal(isNonEmptyString(value), false);
    });
  }
});

describe("TLD_TABLE integrity", () => {
  const entries = Object.entries(TLD_TABLE);

  it("has 251 entries", () => {
    assert.equal(entries.length, 251);
  });

  it("every key is a 2-letter lowercase code", () => {
    for (const [key] of entries) {
      assert.match(key, /^[a-z]{2}$/);
    }
  });

  it("every value is a non-empty country name", () => {
    for (const [key, value] of entries) {
      assert.equal(typeof value, "string");
      assert.notEqual(value, "", `empty country name for "${key}"`);
    }
  });

  it("maps well-known codes", () => {
    assert.equal(TLD_TABLE.de, "Germany");
    assert.equal(TLD_TABLE.uk, "United Kingdom");
    assert.equal(typeof TLD_TABLE.gb, "string");
  });
});

describe("normalizeSlug", () => {
  const cases: [slug: string, expected: string][] = [
    ["Jane-Doe", "Jane-Doe"],
    ["cima%C2%AE", "cima®"],
    ["cima%c2%ae", "cima®"],
    ["%E4%B8%AD%E5%9B%BD", "中国"],
    ["a%20b", "a%20b"],
    ["a%2fb", "a%2Fb"],
    // an invalid byte stays escaped on its own; the bytes around it still decode
    ["a%ff%C2%AE", "a%FF®"],
    ["a%C2%AE%ff", "a®%FF"],
    ["a%C2%ff%AE", "a%C2%FF%AE"],
    ["a%E2%84%C2%AE", "a%E2%84®"],
    ["a%C0%AF", "a%C0%AF"],
    ["a%ED%A0%80b", "a%ED%A0%80b"],
    ["a%F0%9F%98", "a%F0%9F%98"],
    ["a%C2%AE%20b", "a®%20b"],
    ["%41b", "Ab"],
    // slash-lookalikes and emoji are not decoded
    ["a%e2%88%95b", "a%E2%88%95b"],
    ["a%F0%9F%98%80", "a%F0%9F%98%80"],
    ["a%E2%84%A2", "a™"],
    // NFC: decomposed accents compose, but never across a kept escape
    ["cafe%CC%81", "caf\u00E9"],
    ["cafe\u0301", "caf\u00E9"],
    ["a%FA%CC%81", "a%FA\u0301"],
    ["\u212Bngstrom", "\u00C5ngstrom"],
    ["a%E2%84%A0", "a℠"],
    ["a%C2%B0", "a°"],
    // symbols outside the allow-list and variation selectors stay escaped
    ["a%E2%82%AC", "a%E2%82%AC"],
    ["a%E2%9D%A4%ef%b8%8f", "a%E2%9D%A4%EF%B8%8F"],
    ["a%E2%AB%BD", "a%E2%AB%BD"],
    ["a%21%2a", "a%21%2A"],
  ];
  for (const [slug, expected] of cases) {
    it(`"${slug}" -> "${expected}" (and is a fixed point)`, () => {
      assert.equal(normalizeSlug(slug), expected);
      assert.equal(normalizeSlug(expected), expected);
    });
  }
});

describe("canonicalSlug", () => {
  it("lowercases letters but keeps escapes uppercase", () => {
    assert.equal(canonicalSlug("Jane%2FDoe-CFA®"), "jane%2Fdoe-cfa®");
  });

  // the hex digits of an escape are not letters: capital sigma is lowercased
  // by the context of the decoded slug (Unicode Final_Sigma)
  const SIGMA: [slug: string, expected: string][] = [
    ["%E2%98%8EΣ", "%E2%98%8Eσ"], // ☎Σ: no cased letter before it
    ["a%E2%98%8EΣ", "a%E2%98%8Eσ"], // ☎ is not case-ignorable: it breaks the context
    ["a%FFΣ", "a%FFσ"], // nor is an undecodable byte
    ["1%E2%80%8FΣ", "1%E2%80%8Fσ"], // RLM is skipped, 1 is not cased
    ["a%E2%80%8EΣ", "a%E2%80%8Eς"], // LRM is skipped, a is cased
    ["%E2%92%B6Σ", "%E2%92%B6ς"], // Ⓐ is cased, though kept escaped
    ["Σ%E2%80%8Ea", "σ%E2%80%8Ea"], // a cased letter after it
    ["ΟΔΥΣΣΕΥΣ", "οδυσσευς"],
    ["ΟΔΥΣΣΕΥΣ-%F0%9F%94%9C", "οδυσσευς-%F0%9F%94%9C"],
  ];
  for (const [slug, expected] of SIGMA) {
    it(`"${slug}" -> "${expected}"`, () => {
      assert.equal(canonicalSlug(slug), expected);
      assert.equal(canonicalSlug(expected), expected);
    });
  }

  it("equals toLowerCase + NFC for every short slug without escapes", () => {
    const pool = [
      "Σ",
      "σ",
      "a",
      "Α",
      "1",
      "-",
      "\u0345",
      "\u02B0",
      "\u200E",
      "\u0301",
      "İ",
    ];
    const check = (slug: string) => {
      assert.equal(
        canonicalSlug(slug),
        slug.toLowerCase().normalize("NFC"),
        JSON.stringify(slug),
      );
    };
    for (const a of pool) {
      for (const b of pool) {
        for (const c of pool) {
          check(`${a}${b}${c}`);
          check(`${a}Σ${b}${c}`);
        }
      }
    }
  });
});

describe("normalizeSlug with the /pub/ character set", () => {
  const cases: [slug: string, expected: string][] = [
    ["caf%C3%A9", "café"],
    ["jane%C2%AE", "jane%C2%AE"],
    ["jane%7edoe", "jane%7Edoe"],
  ];
  for (const [slug, expected] of cases) {
    it(`"${slug}" -> "${expected}" (and is a fixed point)`, () => {
      assert.equal(normalizeSlug(slug, PUB_SLUG_CHAR_RE), expected);
      assert.equal(normalizeSlug(expected, PUB_SLUG_CHAR_RE), expected);
    });
  }
});

describe("normalizeSlug length limit", () => {
  it("returns an empty string above MAX_SLUG_LENGTH", () => {
    assert.equal(normalizeSlug("a".repeat(MAX_SLUG_LENGTH + 1)), "");
    assert.equal(
      normalizeSlug("a".repeat(MAX_SLUG_LENGTH)),
      "a".repeat(MAX_SLUG_LENGTH),
    );
  });
});

describe("FIRST_ESCAPED_CHAR_RE", () => {
  // [first, last] code points of each letter-like range, inclusive
  const RANGES: [first: number, last: number][] = [
    [0x2460, 0x24ff], // Enclosed Alphanumerics
    [0x1f100, 0x1f10c], // digit full stop / comma, circled sans-serif zero
    [0x1f110, 0x1f129], // parenthesized A-Z
    [0x1f130, 0x1f149], // squared A-Z
    [0x1f150, 0x1f169], // negative circled A-Z
    [0x1f170, 0x1f189], // negative squared A-Z
  ];
  const letterLike = (cp: number) =>
    RANGES.some(([first, last]) => cp >= first && cp <= last);

  it("accepts the letter-like ranges and every non-ASCII \\p{S}, nothing else", () => {
    for (const [start, end] of [
      [0x0000, 0x2fff],
      [0xfe00, 0xffff],
      [0x1f000, 0x1faff],
    ] as const) {
      for (let cp = start; cp <= end; cp++) {
        if (cp >= 0xd800 && cp <= 0xdfff) continue;
        const char = String.fromCodePoint(cp);
        assert.equal(
          FIRST_ESCAPED_CHAR_RE.test(char),
          letterLike(cp) || (cp > 0x7f && /\p{S}/u.test(char)),
          `U+${cp.toString(16).toUpperCase()}`,
        );
      }
    }
  });

  it("matches one code point only", () => {
    for (const [char, expected] of [
      ["ⓐ", true],
      ["①", true], // \p{No}, accepted through the letter-like list
      ["☁", true],
      ["®", true],
      ["\u{1F1E9}", true], // a regional indicator
      ["\u{1F3FB}", true], // a skin-tone modifier (\p{Sk})
      ["€", true],
      ["ⓐⓑ", false],
      ["☁☁", false],
      ["a", false],
      ["$", false], // ASCII symbols
      ["^", false],
      ["~", false],
      ["²", false], // \p{No} outside the letter-like list
      ["、", false], // punctuation
      ["\u{200E}", false], // left-to-right mark
      ["\u{FE0F}", false], // variation selector
    ] as const) {
      assert.equal(FIRST_ESCAPED_CHAR_RE.test(char), expected, char);
    }
  });

  it("the letter-like symbols are never kept literally", () => {
    // so the output form is always an escape
    for (const [first, last] of RANGES) {
      for (let cp = first; cp <= last; cp++) {
        assert.equal(
          PROFILE_SLUG_CHAR_RE.test(String.fromCodePoint(cp)),
          false,
        );
      }
    }
  });
});
