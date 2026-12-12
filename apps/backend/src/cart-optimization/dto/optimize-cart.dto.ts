import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDefined,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsString,
  Max,
  Min,
  ValidateNested,
} from "class-validator";
import { FulfillmentType } from "../cart-optimization.contracts";

export enum FulfillmentTypeEnum {
  DELIVERY = "delivery",
  PICKUP = "pickup",
}

export class GeoPointDto {
  @ApiProperty({ example: 50.4501, minimum: -90, maximum: 90 })
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat: number;

  @ApiProperty({ example: 30.5234, minimum: -180, maximum: 180 })
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng: number;
}

export class OptimizeCartItemDto {
  @ApiProperty({ example: "item-1" })
  @IsString()
  @IsNotEmpty()
  itemId: string;

  @ApiProperty({ example: "prod-1" })
  @IsString()
  @IsNotEmpty()
  productId: string;

  @ApiProperty({ example: 1, minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity: number;

  @ApiProperty({ example: "store-A" })
  @IsString()
  @IsNotEmpty()
  selectedStoreId: string;

  @ApiProperty({ example: false })
  @IsBoolean()
  isLocked: boolean;
}

export class OptimizeCartDto {
  @ApiProperty({ type: GeoPointDto })
  @IsDefined()
  @ValidateNested()
  @Type(() => GeoPointDto)
  userLocation: GeoPointDto;

  @ApiProperty({
    enum: FulfillmentTypeEnum,
    example: FulfillmentTypeEnum.DELIVERY,
  })
  @IsEnum(FulfillmentTypeEnum)
  fulfillmentType: FulfillmentType;

  @ApiProperty({ type: [OptimizeCartItemDto], maxItems: 50 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => OptimizeCartItemDto)
  cartItems: OptimizeCartItemDto[];
}
