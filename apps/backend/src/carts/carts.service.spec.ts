import { NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { Logger } from "winston";
import { CartsService } from "./carts.service";
import { PrismaService } from "../prisma/prisma.service";

describe("CartsService", () => {
  let service: CartsService;
  let txMock: {
    offer: { findUnique: jest.Mock };
    cartItem: {
      upsert: jest.Mock;
      findFirst: jest.Mock;
      update: jest.Mock;
      deleteMany: jest.Mock;
    };
    $executeRaw: jest.Mock;
    $queryRaw: jest.Mock;
  };
  let prismaMock: {
    $transaction: jest.Mock;
  };
  let loggerMock: Pick<Logger, "info" | "warn" | "error">;

  beforeEach(() => {
    txMock = {
      offer: {
        findUnique: jest.fn(),
      },
      cartItem: {
        upsert: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
        deleteMany: jest.fn(),
      },
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn(),
    };

    prismaMock = {
      $transaction: jest.fn((callback: (tx: typeof txMock) => Promise<unknown>) =>
        callback(txMock),
      ),
    };

    loggerMock = {
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    };

    service = new CartsService(
      prismaMock as unknown as PrismaService,
      loggerMock as unknown as Logger,
    );
  });

  describe("addCartItem", () => {
    it("atomically ensures/locks active cart, upserts item, and recalculates totals in DB", async () => {
      const discountPrice = new Prisma.Decimal("39.50");
      txMock.offer.findUnique.mockResolvedValue({
        id: "offer-1",
        currentPrice: new Prisma.Decimal("50.00"),
        discountPrice,
      });
      txMock.$queryRaw.mockResolvedValue([{ id: "cart-1" }]);
      txMock.cartItem.upsert.mockResolvedValue({ id: "item-1" });

      const result = await service.addCartItem("user-1", {
        offerId: "offer-1",
        quantity: 2,
      });

      expect(result).toEqual({ success: true, cartItemId: "item-1" });
      expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
      // 1) INSERT ... ON CONFLICT DO NOTHING, 2) UPDATE carts SET sum=..., discountSum=...
      expect(txMock.$executeRaw).toHaveBeenCalledTimes(2);
      expect(txMock.$queryRaw).toHaveBeenCalledTimes(1);
      expect(txMock.cartItem.upsert).toHaveBeenCalledWith({
        where: {
          cartId_offerId: {
            cartId: "cart-1",
            offerId: "offer-1",
          },
        },
        update: {
          quantity: { increment: 2 },
          price: discountPrice,
        },
        create: {
          cartId: "cart-1",
          offerId: "offer-1",
          quantity: 2,
          price: discountPrice,
        },
        select: { id: true },
      });
    });

    it("throws NotFoundException when offer does not exist without creating a cart", async () => {
      txMock.offer.findUnique.mockResolvedValue(null);

      await expect(
        service.addCartItem("user-1", { offerId: "missing-offer", quantity: 1 }),
      ).rejects.toThrow(NotFoundException);

      expect(txMock.$executeRaw).not.toHaveBeenCalled();
      expect(txMock.cartItem.upsert).not.toHaveBeenCalled();
    });
  });

  describe("updateCartItemQuantity", () => {
    it("locks active cart, updates item quantity, and recalculates totals inside transaction", async () => {
      const currentPrice = new Prisma.Decimal("45.99");
      txMock.$queryRaw.mockResolvedValue([{ id: "cart-1" }]);
      txMock.cartItem.findFirst.mockResolvedValue({
        id: "item-1",
        cartId: "cart-1",
        offer: {
          currentPrice,
          discountPrice: null,
        },
      });
      txMock.cartItem.update.mockResolvedValue({
        id: "item-1",
        quantity: 5,
      });

      const result = await service.updateCartItemQuantity("user-1", "item-1", {
        quantity: 5,
      });

      expect(result).toEqual({ success: true, cartItemId: "item-1" });
      expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
      expect(txMock.$queryRaw).toHaveBeenCalledTimes(1);
      expect(txMock.cartItem.update).toHaveBeenCalledWith({
        where: { id: "item-1" },
        data: {
          quantity: 5,
          price: currentPrice,
        },
      });
      expect(txMock.$executeRaw).toHaveBeenCalledTimes(1);
    });

    it("throws NotFoundException when user has no active cart", async () => {
      txMock.$queryRaw.mockResolvedValue([]);

      await expect(
        service.updateCartItemQuantity("user-1", "item-1", { quantity: 3 }),
      ).rejects.toThrow(NotFoundException);

      expect(txMock.cartItem.update).not.toHaveBeenCalled();
      expect(txMock.$executeRaw).not.toHaveBeenCalled();
    });
  });

  describe("deleteCartItem", () => {
    it("locks active cart, deletes item scoped to cart, and recalculates totals in DB", async () => {
      txMock.$queryRaw.mockResolvedValue([{ id: "cart-1" }]);
      txMock.cartItem.deleteMany.mockResolvedValue({ count: 1 });

      const result = await service.deleteCartItem("user-1", "item-1");

      expect(result).toEqual({ success: true, cartItemId: "item-1" });
      expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
      expect(txMock.$queryRaw).toHaveBeenCalledTimes(1);
      expect(txMock.cartItem.deleteMany).toHaveBeenCalledWith({
        where: { id: "item-1", cartId: "cart-1" },
      });
      expect(txMock.$executeRaw).toHaveBeenCalledTimes(1);
    });

    it("throws NotFoundException if item was already deleted concurrently", async () => {
      txMock.$queryRaw.mockResolvedValue([{ id: "cart-1" }]);
      txMock.cartItem.deleteMany.mockResolvedValue({ count: 0 });

      await expect(
        service.deleteCartItem("user-1", "item-1"),
      ).rejects.toThrow(NotFoundException);

      expect(txMock.$executeRaw).not.toHaveBeenCalled();
    });
  });
});
