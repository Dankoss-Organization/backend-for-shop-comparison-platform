import { Inject, Injectable } from "@nestjs/common";
import { WINSTON_MODULE_PROVIDER } from "nest-winston";
import { Logger } from "winston";
import { PrismaService } from "../prisma/prisma.service";
import {
  CartOptimizationEvaluationInput,
  CartOptimizationOfferCandidate,
  CartOptimizationRequest,
} from "./cart-optimization.contracts";

@Injectable()
export class CartOptimizationPrismaService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(WINSTON_MODULE_PROVIDER)
    private readonly logger: Logger,
  ) {}

  async buildEvaluationInput(
    request: CartOptimizationRequest,
  ): Promise<CartOptimizationEvaluationInput> {
    const itemCount = request.cartItems.length;
    const productCount = new Set(request.cartItems.map((c) => c.productId))
      .size;

    this.logger.info("Building cart optimization evaluation input", {
      service: CartOptimizationPrismaService.name,
      itemCount,
      productCount,
    });

    try {
      const productIds = request.cartItems.map((c) => c.productId);

      const offers = await this.prisma.offer.findMany({
        where: {
          OR: [
            { product: { productId: { in: productIds } } },
            { product: { id: { in: productIds } } },
          ],
        },
        include: { store: { include: { brand: true } }, product: true },
      });

      const candidates: CartOptimizationOfferCandidate[] = [];

      for (const cartItem of request.cartItems) {
        const matching = offers.filter(
          (o) =>
            o.product.productId === cartItem.productId ||
            o.product.id === cartItem.productId,
        );

        for (const o of matching) {
          const storeAny = o.store as any;
          const regularUnitPrice = Number(o.currentPrice);
          const effectiveUnitPrice = Number(o.discountPrice ?? o.currentPrice);

          candidates.push({
            itemId: cartItem.itemId,
            productId: cartItem.productId,
            quantity: cartItem.quantity,
            storeId: o.storeId,
            storeName: `${(o.store as any).brand?.name ?? o.storeId}`,
            location: {
              lat: Number(o.store.latitude) || 50.4501,
              lng: Number(o.store.longitude) || 30.5234,
            },
            supportsDelivery: storeAny.supportsDelivery ?? true,
            supportsPickup: storeAny.supportsPickup ?? true,
            deliveryBaseFee: Number(storeAny.deliveryBaseFee) || 30,
            deliveryFeePerKm: Number(storeAny.deliveryFeePerKm) || 0,
            pickupRadiusKm: storeAny.pickupRadiusKm ?? null,
            unitPrice: effectiveUnitPrice,
            regularUnitPrice,
          });
        }
      }

      this.logger.info("Cart optimization evaluation input built", {
        service: CartOptimizationPrismaService.name,
        itemCount,
        productCount,
        offersCount: candidates.length,
      });

      return { request, offers: candidates };
    } catch (error) {
      this.logger.error("Failed to build cart optimization evaluation input", {
        service: CartOptimizationPrismaService.name,
        itemCount,
        productCount,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }
}
