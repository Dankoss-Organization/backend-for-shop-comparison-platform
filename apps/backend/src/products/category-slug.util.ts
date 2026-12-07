/**
 * Official 2010 Ukrainian transliteration (Cabinet of Ministers of Ukraine
 * Resolution No. 55 of January 27, 2010) and URL slug helpers.
 */

const UKRAINIAN_INITIAL_MAP: Record<string, string> = {
  є: "ye",
  ї: "yi",
  й: "y",
  ю: "yu",
  я: "ya",
};

const UKRAINIAN_LETTER_MAP: Record<string, string> = {
  а: "a",
  б: "b",
  в: "v",
  г: "h",
  ґ: "g",
  д: "d",
  е: "e",
  є: "ie",
  ж: "zh",
  з: "z",
  и: "y",
  і: "i",
  ї: "i",
  й: "i",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "kh",
  ц: "ts",
  ч: "ch",
  ш: "sh",
  щ: "shch",
  ь: "",
  ю: "iu",
  я: "ia",
};

const APOSTROPHES_REGEX = /['’ʼ`]/g;

/**
 * Transliterates Ukrainian Cyrillic text into ASCII Latin using the official
 * 2010 Ukrainian transliteration table (including word-initial є/ї/й/ю/я and
 * the "зг" -> "zgh" digraph rule).
 */
export function transliterateUkrainian(input: string): string {
  const src = input.toLowerCase().replace(APOSTROPHES_REGEX, "");
  let result = "";
  let isWordStart = true;

  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    const nextCh = i + 1 < src.length ? src[i + 1] : "";

    // Special 2010 rule: "зг" -> "zgh" (distinguishes from "ж" -> "zh")
    if (ch === "з" && nextCh === "г") {
      result += "zgh";
      isWordStart = false;
      i += 1;
      continue;
    }

    if (isWordStart && ch in UKRAINIAN_INITIAL_MAP) {
      result += UKRAINIAN_INITIAL_MAP[ch];
      isWordStart = false;
      continue;
    }

    if (ch in UKRAINIAN_LETTER_MAP) {
      result += UKRAINIAN_LETTER_MAP[ch];
      isWordStart = false;
      continue;
    }

    if (/[a-z0-9]/.test(ch)) {
      result += ch;
      isWordStart = false;
    } else {
      result += ch;
      isWordStart = true;
    }
  }

  return result;
}

/**
 * Generates a URL-safe slug from a category name using official 2010 Ukrainian
 * transliteration and ASCII normalization.
 */
export function toCategorySlug(name: string): string {
  const transliterated = transliterateUkrainian(name);
  const normalized = transliterated
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return normalized || "category";
}

/**
 * Generates a unique slug given a set of already-taken slugs, appending -2, -3, ...
 * on collision and registering the chosen slug into `usedSlugs`.
 */
export function buildUniqueCategorySlug(
  name: string,
  usedSlugs: Set<string>,
): string {
  const baseSlug = toCategorySlug(name);
  let candidate = baseSlug;
  let suffix = 2;

  while (usedSlugs.has(candidate)) {
    candidate = `${baseSlug}-${suffix}`;
    suffix += 1;
  }

  usedSlugs.add(candidate);
  return candidate;
}
