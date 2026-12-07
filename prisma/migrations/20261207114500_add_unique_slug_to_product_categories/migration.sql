-- Official 2010 Ukrainian transliteration (KMU Resolution No. 55) to URL slug
CREATE OR REPLACE FUNCTION uk_transliterate_slug(input_text TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  src TEXT := lower(coalesce(input_text, ''));
  len INT := char_length(src);
  i INT := 1;
  ch TEXT;
  next_ch TEXT;
  is_word_start BOOLEAN := TRUE;
  result TEXT := '';
  slug TEXT;
BEGIN
  -- Remove Ukrainian apostrophes inside words so following letters stay non-initial
  src := regexp_replace(src, '[''’ʼ`]', '', 'g');
  len := char_length(src);

  WHILE i <= len LOOP
    ch := substr(src, i, 1);
    next_ch := CASE WHEN i < len THEN substr(src, i + 1, 1) ELSE '' END;

    -- Special 2010 rule: "зг" -> "zgh"
    IF ch = 'з' AND next_ch = 'г' THEN
      result := result || 'zgh';
      is_word_start := FALSE;
      i := i + 2;
      CONTINUE;
    END IF;

    CASE ch
      WHEN 'а' THEN result := result || 'a'; is_word_start := FALSE;
      WHEN 'б' THEN result := result || 'b'; is_word_start := FALSE;
      WHEN 'в' THEN result := result || 'v'; is_word_start := FALSE;
      WHEN 'г' THEN result := result || 'h'; is_word_start := FALSE;
      WHEN 'ґ' THEN result := result || 'g'; is_word_start := FALSE;
      WHEN 'д' THEN result := result || 'd'; is_word_start := FALSE;
      WHEN 'е' THEN result := result || 'e'; is_word_start := FALSE;
      WHEN 'є' THEN result := result || CASE WHEN is_word_start THEN 'ye' ELSE 'ie' END; is_word_start := FALSE;
      WHEN 'ж' THEN result := result || 'zh'; is_word_start := FALSE;
      WHEN 'з' THEN result := result || 'z'; is_word_start := FALSE;
      WHEN 'и' THEN result := result || 'y'; is_word_start := FALSE;
      WHEN 'і' THEN result := result || 'i'; is_word_start := FALSE;
      WHEN 'ї' THEN result := result || CASE WHEN is_word_start THEN 'yi' ELSE 'i' END; is_word_start := FALSE;
      WHEN 'й' THEN result := result || CASE WHEN is_word_start THEN 'y' ELSE 'i' END; is_word_start := FALSE;
      WHEN 'к' THEN result := result || 'k'; is_word_start := FALSE;
      WHEN 'л' THEN result := result || 'l'; is_word_start := FALSE;
      WHEN 'м' THEN result := result || 'm'; is_word_start := FALSE;
      WHEN 'н' THEN result := result || 'n'; is_word_start := FALSE;
      WHEN 'о' THEN result := result || 'o'; is_word_start := FALSE;
      WHEN 'п' THEN result := result || 'p'; is_word_start := FALSE;
      WHEN 'р' THEN result := result || 'r'; is_word_start := FALSE;
      WHEN 'с' THEN result := result || 's'; is_word_start := FALSE;
      WHEN 'т' THEN result := result || 't'; is_word_start := FALSE;
      WHEN 'у' THEN result := result || 'u'; is_word_start := FALSE;
      WHEN 'ф' THEN result := result || 'f'; is_word_start := FALSE;
      WHEN 'х' THEN result := result || 'kh'; is_word_start := FALSE;
      WHEN 'ц' THEN result := result || 'ts'; is_word_start := FALSE;
      WHEN 'ч' THEN result := result || 'ch'; is_word_start := FALSE;
      WHEN 'ш' THEN result := result || 'sh'; is_word_start := FALSE;
      WHEN 'щ' THEN result := result || 'shch'; is_word_start := FALSE;
      WHEN 'ь' THEN is_word_start := FALSE;
      WHEN 'ю' THEN result := result || CASE WHEN is_word_start THEN 'yu' ELSE 'iu' END; is_word_start := FALSE;
      WHEN 'я' THEN result := result || CASE WHEN is_word_start THEN 'ya' ELSE 'ia' END; is_word_start := FALSE;
      ELSE
        IF ch ~ '[a-z0-9]' THEN
          result := result || ch;
          is_word_start := FALSE;
        ELSE
          result := result || '-';
          is_word_start := TRUE;
        END IF;
    END CASE;

    i := i + 1;
  END LOOP;

  slug := regexp_replace(result, '[^a-z0-9]+', '-', 'g');
  slug := regexp_replace(slug, '^-+|-+$', '', 'g');

  IF slug = '' THEN
    RETURN 'category';
  END IF;

  RETURN slug;
END;
$$;

-- Generate a unique slug for pr_categories, appending -2, -3, ... on collision
CREATE OR REPLACE FUNCTION generate_unique_category_slug(cat_name TEXT, exclude_id TEXT DEFAULT NULL)
RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
  base_slug TEXT := uk_transliterate_slug(cat_name);
  candidate TEXT := base_slug;
  suffix INT := 2;
BEGIN
  WHILE EXISTS (
    SELECT 1
    FROM "pr_categories"
    WHERE "slug" = candidate
      AND (exclude_id IS NULL OR "id" <> exclude_id)
  ) LOOP
    candidate := base_slug || '-' || suffix::TEXT;
    suffix := suffix + 1;
  END LOOP;

  RETURN candidate;
END;
$$;

-- Trigger function: automatically populate unique slug when omitted/blank (e.g. parser inserts)
CREATE OR REPLACE FUNCTION set_pr_category_slug()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."slug" IS NULL OR btrim(NEW."slug") = '' THEN
    NEW."slug" := generate_unique_category_slug(NEW."name", NEW."id");
  ELSE
    NEW."slug" := generate_unique_category_slug(NEW."slug", NEW."id");
  END IF;

  RETURN NEW;
END;
$$;

-- 1. Add nullable slug column first for safe backfill
ALTER TABLE "pr_categories" ADD COLUMN "slug" TEXT;

-- 2. Backfill slugs for all existing rows deterministically with collision suffixes
DO $$
DECLARE
  rec RECORD;
BEGIN
  FOR rec IN
    SELECT "id", "name"
    FROM "pr_categories"
    ORDER BY "id" ASC
  LOOP
    UPDATE "pr_categories"
    SET "slug" = generate_unique_category_slug(rec."name", rec."id")
    WHERE "id" = rec."id";
  END LOOP;
END;
$$;

-- 3. Enforce NOT NULL, empty default (populated by trigger), and unique index
ALTER TABLE "pr_categories"
  ALTER COLUMN "slug" SET DEFAULT '',
  ALTER COLUMN "slug" SET NOT NULL;

CREATE UNIQUE INDEX "pr_categories_slug_key" ON "pr_categories"("slug");

-- 4. Attach BEFORE INSERT / UPDATE trigger so parser/DB inserts always receive unique slugs
CREATE TRIGGER "pr_categories_set_slug_trigger"
BEFORE INSERT OR UPDATE OF "slug"
ON "pr_categories"
FOR EACH ROW
EXECUTE FUNCTION set_pr_category_slug();
