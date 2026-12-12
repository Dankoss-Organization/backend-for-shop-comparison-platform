import {
  Body,
  Controller,
  Inject,
  Post,
  UsePipes,
  ValidationPipe,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { WINSTON_MODULE_PROVIDER } from "nest-winston";
import { Logger } from "winston";
import { Public } from "../auth/core/public.decorator";
import { CartOptimizationEvaluatorService } from "./cart-optimization.evaluator.service";
import { CartOptimizationPrismaService } from "./cart-optimization.prisma.service";
import { OptimizeCartDto } from "./dto/optimize-cart.dto";

@Controller("api/v1/cart")
export class CartOptimizationController {
  constructor(
    private readonly evaluator: CartOptimizationEvaluatorService,
    private readonly prismaService: CartOptimizationPrismaService,
    @Inject(WINSTON_MODULE_PROVIDER)
    private readonly logger: Logger,
  ) {}

  @Public()
  @Post("optimize")
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UsePipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  )
  async optimize(@Body() payload: OptimizeCartDto) {
    const itemCount = payload.cartItems.length;

    this.logger.info("Cart optimization request received", {
      service: CartOptimizationController.name,
      itemCount,
      fulfillmentType: payload.fulfillmentType,
    });

    const evaluationInput =
      await this.prismaService.buildEvaluationInput(payload);
    const response = this.evaluator.evaluate(evaluationInput);

    this.logger.info("Cart optimization request completed", {
      service: CartOptimizationController.name,
      itemCount,
      fulfillmentType: payload.fulfillmentType,
    });

    return response;
  }
}

export {};
