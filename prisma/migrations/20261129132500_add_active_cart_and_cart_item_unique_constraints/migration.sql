-- Ensure at most one active cart per user before adding the partial unique index
WITH ranked_active_carts AS (
  SELECT
    "id",
    ROW_NUMBER() OVER (
      PARTITION BY "user_id"
      ORDER BY "updatedAt" DESC, "createdAt" DESC, "id" DESC
    ) AS rn
  FROM "carts"
  WHERE "isActive" = true
)
UPDATE "carts"
SET "isActive" = false
WHERE "id" IN (
  SELECT "id" FROM ranked_active_carts WHERE rn > 1
);

-- CreateIndex: guarantee only one active cart per user
CREATE UNIQUE INDEX "carts_user_id_active_unique"
ON "carts" ("user_id")
WHERE "isActive" = true;

-- Merge any duplicate (cartId, offerId) cart items before adding the unique constraint
WITH grouped_items AS (
  SELECT
    "cartId",
    "offerId",
    MIN("id") AS keep_id,
    SUM("quantity") AS total_quantity
  FROM "cart_items"
  GROUP BY "cartId", "offerId"
  HAVING COUNT(*) > 1
)
UPDATE "cart_items" ci
SET "quantity" = gi.total_quantity
FROM grouped_items gi
WHERE ci."id" = gi.keep_id;

WITH duplicate_items AS (
  SELECT
    "id",
    ROW_NUMBER() OVER (
      PARTITION BY "cartId", "offerId"
      ORDER BY "id" ASC
    ) AS rn
  FROM "cart_items"
)
DELETE FROM "cart_items"
WHERE "id" IN (
  SELECT "id" FROM duplicate_items WHERE rn > 1
);

-- CreateIndex: guarantee at most one cart item per offer in a cart
CREATE UNIQUE INDEX "cart_items_cartId_offerId_key"
ON "cart_items" ("cartId", "offerId");
