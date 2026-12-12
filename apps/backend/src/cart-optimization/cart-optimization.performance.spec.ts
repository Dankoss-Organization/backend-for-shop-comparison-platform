import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { CartOptimizationEvaluatorService } from "./cart-optimization.evaluator.service";
import { CartOptimizationPricingService } from "./cart-optimization.pricing.service";
import { OptimizeCartDto } from "./dto/optimize-cart.dto";

describe("OptimizeCartDto validation", () => {
  const validPayload = {
    userLocation: { lat: 50.4501, lng: 30.5234 },
    fulfillmentType: "delivery",
    cartItems: [
      {
        itemId: "item-1",
        productId: "prod-1",
        quantity: 2,
        selectedStoreId: "store-A",
        isLocked: false,
      },
    ],
  };

  it("accepts a valid optimization payload", async () => {
    const dto = plainToInstance(OptimizeCartDto, validPayload);
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it("rejects out-of-range userLocation coordinates", async () => {
    const badLat = plainToInstance(OptimizeCartDto, {
      ...validPayload,
      userLocation: { lat: 95, lng: 30.5 },
    });
    expect(await validate(badLat)).not.toHaveLength(0);

    const badLng = plainToInstance(OptimizeCartDto, {
      ...validPayload,
      userLocation: { lat: 50.4, lng: -190 },
    });
    expect(await validate(badLng)).not.toHaveLength(0);
  });

  it("rejects invalid fulfillmentType, quantity < 1, non-integer quantity, and > 50 cartItems", async () => {
    const badFulfillment = plainToInstance(OptimizeCartDto, {
      ...validPayload,
      fulfillmentType: "drone",
    });
    expect(await validate(badFulfillment)).not.toHaveLength(0);

    const badQty = plainToInstance(OptimizeCartDto, {
      ...validPayload,
      cartItems: [{ ...validPayload.cartItems[0], quantity: 0 }],
    });
    expect(await validate(badQty)).not.toHaveLength(0);

    const floatQty = plainToInstance(OptimizeCartDto, {
      ...validPayload,
      cartItems: [{ ...validPayload.cartItems[0], quantity: 1.5 }],
    });
    expect(await validate(floatQty)).not.toHaveLength(0);

    const tooManyItems = plainToInstance(OptimizeCartDto, {
      ...validPayload,
      cartItems: Array.from({ length: 51 }, (_, idx) => ({
        itemId: `item-${idx}`,
        productId: `prod-${idx}`,
        quantity: 1,
        selectedStoreId: "store-A",
        isLocked: false,
      })),
    });
    expect(await validate(tooManyItems)).not.toHaveLength(0);
  });
});

describe("CartOptimizationEvaluatorService - O(S^2 * n) performance", () => {
  const pricing = new CartOptimizationPricingService();
  const evaluator = new CartOptimizationEvaluatorService(pricing);

  it("optimizes 50 items across 10 stores in under 200 ms", () => {
    const storeCount = 10;
    const itemCount = 50;

    const cartItems = Array.from({ length: itemCount }, (_, i) => ({
      itemId: `item-${i}`,
      productId: `prod-${i}`,
      quantity: (i % 3) + 1,
      selectedStoreId: `store-${i % storeCount}`,
      isLocked: false,
    }));

    const offers = [];
    for (let i = 0; i < itemCount; i += 1) {
      for (let s = 0; s < storeCount; s += 1) {
        const regularUnitPrice = 50 + ((i * 7 + s * 13) % 100);
        const effectiveUnitPrice =
          (i + s) % 4 === 0 ? regularUnitPrice - 10 : regularUnitPrice;

        offers.push({
          itemId: `item-${i}`,
          productId: `prod-${i}`,
          quantity: cartItems[i].quantity,
          storeId: `store-${s}`,
          storeName: `Store ${s}`,
          location: {
            lat: 50.45 + s * 0.005,
            lng: 30.52 + s * 0.005,
          },
          supportsDelivery: true,
          supportsPickup: true,
          deliveryBaseFee: 30 + s * 2,
          deliveryFeePerKm: 5,
          pickupRadiusKm: 10,
          unitPrice: effectiveUnitPrice,
          regularUnitPrice,
        });
      }
    }

    const start = performance.now();
    const result = evaluator.evaluate({
      request: {
        userLocation: { lat: 50.4501, lng: 30.5234 },
        fulfillmentType: "delivery",
        cartItems,
      },
      offers,
    });
    const elapsedMs = performance.now() - start;

    expect(result.cheapest.isFeasible).toBe(true);
    expect(result.cheapest.items).toHaveLength(itemCount);
    expect(result.cheapest.storeCount).toBeLessThanOrEqual(2);
    expect(result.optimal.isFeasible).toBe(true);
    expect(result.closest.isFeasible).toBe(true);
    expect(elapsedMs).toBeLessThan(200);
  });
});
