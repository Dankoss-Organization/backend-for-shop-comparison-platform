import { Logger } from "winston";
import { PrismaService } from "../prisma/prisma.service";
import { CartOptimizationEvaluatorService } from "./cart-optimization.evaluator.service";
import { CartOptimizationPricingService } from "./cart-optimization.pricing.service";
import { CartOptimizationPrismaService } from "./cart-optimization.prisma.service";

describe("CartOptimization - Discount & Effective Price Evaluation", () => {
  const pricing = new CartOptimizationPricingService();
  const evaluator = new CartOptimizationEvaluatorService(pricing);
  const loggerMock = {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  } as unknown as Logger;

  function makePrismaService(offers: any[]) {
    const prismaMock = {
      offer: {
        findMany: jest.fn().mockResolvedValue(offers),
      },
    } as unknown as PrismaService;
    return new CartOptimizationPrismaService(prismaMock, loggerMock);
  }

  const baseRequest = {
    userLocation: { lat: 50.4501, lng: 30.5234 },
    fulfillmentType: "pickup" as const,
    cartItems: [
      {
        itemId: "item-1",
        productId: "prod-1",
        quantity: 2,
        selectedStoreId: "store-B",
        isLocked: false,
      },
    ],
  };

  it("selects a discounted offer when its effective price is lower and exposes regular/effective prices and savings", async () => {
    const prismaService = makePrismaService([
      {
        storeId: "store-A",
        currentPrice: "120.00",
        discountPrice: "80.00", // effective 80 < 95 -> wins
        product: { id: "prod-1", productId: "prod-1" },
        store: {
          latitude: 50.4501,
          longitude: 30.5234,
          supportsDelivery: true,
          supportsPickup: true,
          deliveryBaseFee: "30.00",
          deliveryFeePerKm: "0.00",
          pickupRadiusKm: 5,
          brand: { name: "Silpo" },
        },
      },
      {
        storeId: "store-B",
        currentPrice: "95.00",
        discountPrice: null, // effective 95
        product: { id: "prod-1", productId: "prod-1" },
        store: {
          latitude: 50.4501,
          longitude: 30.5234,
          supportsDelivery: true,
          supportsPickup: true,
          deliveryBaseFee: "30.00",
          deliveryFeePerKm: "0.00",
          pickupRadiusKm: 5,
          brand: { name: "ATB" },
        },
      },
    ]);

    const evaluationInput =
      await prismaService.buildEvaluationInput(baseRequest);
    const result = evaluator.evaluate(evaluationInput);

    expect(result.cheapest.isFeasible).toBe(true);
    expect(result.cheapest.items).toHaveLength(1);
    expect(result.cheapest.items[0]).toEqual(
      expect.objectContaining({
        storeId: "store-A",
        quantity: 2,
        unitPrice: 80,
        regularUnitPrice: 120,
        effectiveUnitPrice: 80,
        lineTotal: 160,
        regularLineTotal: 240,
        effectiveLineTotal: 160,
        lineSavings: 80,
      }),
    );
    expect(result.cheapest.itemsCost).toBe(160);
    expect(result.cheapest.totalCost).toBe(160);
  });

  it("does not select a discounted offer when its effective price is higher than a non-discounted offer", async () => {
    const prismaService = makePrismaService([
      {
        storeId: "store-A",
        currentPrice: "150.00",
        discountPrice: "105.00", // has discount, but effective 105 > 95 -> loses
        product: { id: "prod-1", productId: "prod-1" },
        store: {
          latitude: 50.4501,
          longitude: 30.5234,
          supportsDelivery: true,
          supportsPickup: true,
          deliveryBaseFee: "30.00",
          deliveryFeePerKm: "0.00",
          pickupRadiusKm: 5,
          brand: { name: "Silpo" },
        },
      },
      {
        storeId: "store-B",
        currentPrice: "95.00",
        discountPrice: null, // no discount, but effective 95 < 105 -> wins
        product: { id: "prod-1", productId: "prod-1" },
        store: {
          latitude: 50.4501,
          longitude: 30.5234,
          supportsDelivery: true,
          supportsPickup: true,
          deliveryBaseFee: "30.00",
          deliveryFeePerKm: "0.00",
          pickupRadiusKm: 5,
          brand: { name: "ATB" },
        },
      },
    ]);

    const evaluationInput =
      await prismaService.buildEvaluationInput(baseRequest);
    const result = evaluator.evaluate(evaluationInput);

    expect(result.cheapest.isFeasible).toBe(true);
    expect(result.cheapest.items[0]).toEqual(
      expect.objectContaining({
        storeId: "store-B",
        unitPrice: 95,
        regularUnitPrice: 95,
        effectiveUnitPrice: 95,
        lineTotal: 190,
        regularLineTotal: 190,
        effectiveLineTotal: 190,
        lineSavings: 0,
      }),
    );
    expect(result.cheapest.itemsCost).toBe(190);
  });
});
