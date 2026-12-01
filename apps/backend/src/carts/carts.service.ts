import { randomUUID } from "crypto";
import { Injectable, Inject, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { WINSTON_MODULE_PROVIDER } from "nest-winston";
import { Logger } from "winston";
import { AddCartItemRequestDto } from "./dto/add-cart-item-request.dto";
import { UpdateCartItemRequestDto } from "./dto/update-cart-item-request.dto";

@Injectable()
export class CartsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(WINSTON_MODULE_PROVIDER)
    private readonly logger: Logger,
  ) {}

  private async ensureAndLockActiveCart(
    tx: Prisma.TransactionClient,
    userId: string,
  ): Promise<string> {
    const newCartId = randomUUID();

    await tx.$executeRaw`
      INSERT INTO "carts" ("id", "createdAt", "updatedAt", "isFinished", "sum", "discountSum", "isActive", "user_id")
      VALUES (${newCartId}, NOW(), NOW(), false, 0, 0, true, ${userId})
      ON CONFLICT ("user_id") WHERE "isActive" = true DO NOTHING
    `;

    const lockedCartId = await this.lockActiveCart(tx, userId);

    if (!lockedCartId) {
      throw new NotFoundException(`Active cart not found for user '${userId}'`);
    }

    return lockedCartId;
  }

  private async lockActiveCart(
    tx: Prisma.TransactionClient,
    userId: string,
  ): Promise<string | null> {
    const lockedCarts = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id"
      FROM "carts"
      WHERE "user_id" = ${userId} AND "isActive" = true
      FOR UPDATE
    `;

    return lockedCarts[0]?.id ?? null;
  }

  private async recalculateCartTotals(
    tx: Prisma.TransactionClient,
    cartId: string,
  ): Promise<void> {
    await tx.$executeRaw`
      UPDATE "carts"
      SET
        "sum" = COALESCE((
          SELECT SUM(ci."price" * ci."quantity")
          FROM "cart_items" ci
          WHERE ci."cartId" = "carts"."id"
        ), 0),
        "discountSum" = COALESCE((
          SELECT SUM(
            CASE
              WHEN o."discount_price" IS NOT NULL AND o."current_price" > o."discount_price"
              THEN (o."current_price" - o."discount_price") * ci."quantity"
              ELSE 0
            END
          )
          FROM "cart_items" ci
          JOIN "offers" o ON o."id" = ci."offerId"
          WHERE ci."cartId" = "carts"."id"
        ), 0),
        "updatedAt" = NOW()
      WHERE "id" = ${cartId}
    `;
  }

  async getCart(userId: string) {
    this.logger.info("Fetching cart", {
      service: "CartsService",
      method: "getCart",
      userId,
    });

    const cart = await this.prisma.cart.findFirst({
      where: {
        userId,
        isActive: true,
      },
      include: {
        items: {
          include: {
            offer: {
              include: {
                product: {
                    select: {
                      productId: true,
                      canonicalName: true,
                      mainImage: true,
                    },
                },
                store: {
                  include: {
                    brand: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!cart) {
      this.logger.warn("Active cart not found, returning empty cart", {
        service: "CartsService",
        method: "getCart",
        userId,
      });

      return {
        id: null,
        isActive: false,
        items: [],
        sum: 0,
        discountSum: 0,
        currency: "UAH",
      };
    }

    this.logger.info("Cart fetched", {
      service: "CartsService",
      method: "getCart",
      cartId: cart.id,
      itemCount: cart.items.length,
    });

    return {
      id: cart.id,
      isActive: cart.isActive,
      items: cart.items.map((item) => ({
        id: item.id,
        quantity: item.quantity,
        price: Number(item.price),
        offer: {
          id: item.offer.id,
          currentPrice: Number(item.offer.currentPrice),
          discountPrice: item.offer.discountPrice
            ? Number(item.offer.discountPrice)
            : null,
          product: {
            productId: item.offer.product.productId,
            canonicalName: item.offer.product.canonicalName,
            media: item.offer.product.mainImage,
          },
          store: {
            id: item.offer.store.id,
            brand: item.offer.store.brand.name,
            city: item.offer.store.city,
          },
        },
      })),
      sum: Number(cart.sum),
      discountSum: Number(cart.discountSum),
      currency: "UAH",
    };
  }

  async addCartItem(userId: string, dto: AddCartItemRequestDto) {
    const { cartItemId } = await this.prisma.$transaction(async (tx) => {
      const offer = await tx.offer.findUnique({
        where: { id: dto.offerId },
        select: {
          id: true,
          currentPrice: true,
          discountPrice: true,
        },
      });

      if (!offer) {
        this.logger.warn("Offer not found for cart item add", {
          service: "CartsService",
          method: "addCartItem",
          userId,
          offerId: dto.offerId,
        });
        throw new NotFoundException(`Offer '${dto.offerId}' not found`);
      }

      const effectivePrice = offer.discountPrice ?? offer.currentPrice;
      const cartId = await this.ensureAndLockActiveCart(tx, userId);

      const item = await tx.cartItem.upsert({
        where: {
          cartId_offerId: {
            cartId,
            offerId: dto.offerId,
          },
        },
        update: {
          quantity: {
            increment: dto.quantity,
          },
          price: effectivePrice,
        },
        create: {
          cartId,
          offerId: dto.offerId,
          quantity: dto.quantity,
          price: effectivePrice,
        },
        select: {
          id: true,
        },
      });

      await this.recalculateCartTotals(tx, cartId);

      return { cartItemId: item.id };
    });

    this.logger.info("Cart item added", {
      service: "CartsService",
      method: "addCartItem",
      userId,
      offerId: dto.offerId,
      quantity: dto.quantity,
      cartItemId,
    });

    return {
      success: true,
      cartItemId,
    };
  }

  async updateCartItemQuantity(
    userId: string,
    itemId: string,
    dto: UpdateCartItemRequestDto,
  ) {
    const updatedItem = await this.prisma.$transaction(async (tx) => {
      const cartId = await this.lockActiveCart(tx, userId);

      if (!cartId) {
        this.logger.warn("Cart item not found for quantity update", {
          service: "CartsService",
          method: "updateCartItemQuantity",
          userId,
          itemId,
        });
        throw new NotFoundException(`Cart item '${itemId}' not found`);
      }

      const item = await tx.cartItem.findFirst({
        where: {
          id: itemId,
          cartId,
        },
        include: {
          offer: {
            select: {
              currentPrice: true,
              discountPrice: true,
            },
          },
        },
      });

      if (!item) {
        this.logger.warn("Cart item not found for quantity update", {
          service: "CartsService",
          method: "updateCartItemQuantity",
          userId,
          itemId,
        });
        throw new NotFoundException(`Cart item '${itemId}' not found`);
      }

      const effectivePrice = item.offer.discountPrice ?? item.offer.currentPrice;

      const nextItem = await tx.cartItem.update({
        where: { id: itemId },
        data: {
          quantity: dto.quantity,
          price: effectivePrice,
        },
      });

      await this.recalculateCartTotals(tx, cartId);

      return nextItem;
    });

    this.logger.info("Cart item quantity updated", {
      service: "CartsService",
      method: "updateCartItemQuantity",
      userId,
      itemId,
      quantity: updatedItem.quantity,
    });

    return {
      success: true,
      cartItemId: updatedItem.id,
    };
  }

  async deleteCartItem(userId: string, itemId: string) {
    await this.prisma.$transaction(async (tx) => {
      const cartId = await this.lockActiveCart(tx, userId);

      if (!cartId) {
        this.logger.warn("Cart item not found for deletion", {
          service: "CartsService",
          method: "deleteCartItem",
          userId,
          itemId,
        });
        throw new NotFoundException(`Cart item '${itemId}' not found`);
      }

      const deleted = await tx.cartItem.deleteMany({
        where: {
          id: itemId,
          cartId,
        },
      });

      if (deleted.count === 0) {
        this.logger.warn("Cart item not found for deletion", {
          service: "CartsService",
          method: "deleteCartItem",
          userId,
          itemId,
        });
        throw new NotFoundException(`Cart item '${itemId}' not found`);
      }

      await this.recalculateCartTotals(tx, cartId);
    });

    this.logger.info("Cart item deleted", {
      service: "CartsService",
      method: "deleteCartItem",
      userId,
      itemId,
    });

    return {
      success: true,
      cartItemId: itemId,
    };
  }
}
