import { NotFoundException } from "@nestjs/common";
import { Logger } from "winston";
import { PrismaService } from "../prisma/prisma.service";
import {
  buildUniqueCategorySlug,
  toCategorySlug,
  transliterateUkrainian,
} from "./category-slug.util";
import { ProductsService } from "./products.service";

describe("Ukrainian 2010 transliteration & category slugs", () => {
  it("transliterates Ukrainian category names per official 2010 KMU table", () => {
    expect(toCategorySlug("Молочні продукти")).toBe("molochni-produkty");
    expect(toCategorySlug("Хліб і випічка")).toBe("khlib-i-vypichka");
    expect(toCategorySlug("М'ясо та птиця")).toBe("miaso-ta-ptytsia");
    expect(toCategorySlug("Овочі та фрукти")).toBe("ovochi-ta-frukty");
    expect(toCategorySlug("Щітки для зубів")).toBe("shchitky-dlia-zubiv");
    expect(toCategorySlug("Сіль морська")).toBe("sil-morska");
    expect(toCategorySlug("Ґудзики та швейні вироби")).toBe(
      "gudzyky-ta-shveini-vyroby",
    );
  });

  it("handles word-initial vs non-initial є, ї, й, ю, я correctly", () => {
    expect(toCategorySlug("Європейські сири")).toBe("yevropeiski-syry");
    expect(toCategorySlug("Їжа та напої")).toBe("yizha-ta-napoi");
    expect(toCategorySlug("Йогурти")).toBe("yohurty");
    expect(toCategorySlug("Юшка рибна")).toBe("yushka-rybna");
    expect(toCategorySlug("Яйця та яйцепродукти")).toBe(
      "yaitsia-ta-yaitseprodukty",
    );
  });

  it("applies the 2010 'зг' -> 'zgh' rule", () => {
    expect(transliterateUkrainian("Згорани")).toBe("zghorany");
    expect(toCategorySlug("Розгон")).toBe("rozghon");
  });

  it("appends numeric suffixes on slug collisions", () => {
    const used = new Set<string>();
    expect(buildUniqueCategorySlug("Молочні продукти", used)).toBe(
      "molochni-produkty",
    );
    expect(buildUniqueCategorySlug("Молочні продукти", used)).toBe(
      "molochni-produkty-2",
    );
    expect(buildUniqueCategorySlug("Молочні продукти", used)).toBe(
      "molochni-produkty-3",
    );
  });

  it("falls back to 'category' only when input has no alphanumeric or Cyrillic characters", () => {
    expect(toCategorySlug("!!! ---")).toBe("category");
  });
});

describe("ProductsService - Cyrillic category resolution", () => {
  let service: ProductsService;
  let prismaMock: {
    productCategory: { findMany: jest.Mock };
    product: { groupBy: jest.Mock };
  };

  beforeEach(() => {
    prismaMock = {
      productCategory: { findMany: jest.fn() },
      product: { groupBy: jest.fn().mockResolvedValue([]) },
    };
    const loggerMock = {
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    } as unknown as Logger;

    service = new ProductsService(
      prismaMock as unknown as PrismaService,
      loggerMock,
    );
  });

  it("resolves distinct Cyrillic categories accurately using persisted slugs", async () => {
    prismaMock.productCategory.findMany.mockResolvedValue([
      {
        id: "cat-1",
        name: "Молочні продукти",
        slug: "molochni-produkty",
        parentId: null,
      },
      {
        id: "cat-2",
        name: "Хліб і випічка",
        slug: "khlib-i-vypichka",
        parentId: null,
      },
      {
        id: "cat-3",
        name: "М'ясо та птиця",
        slug: "miaso-ta-ptytsia",
        parentId: null,
      },
      {
        id: "cat-4",
        name: "Молочні продукти",
        slug: "molochni-produkty-2",
        parentId: "cat-1",
      },
    ]);

    const bread = await service.getCategoryBySlug("khlib-i-vypichka");
    expect(bread.id).toBe("cat-2");
    expect(bread.name).toBe("Хліб і випічка");
    expect(bread.slug).toBe("khlib-i-vypichka");

    const meat = await service.getCategoryBySlug("miaso-ta-ptytsia");
    expect(meat.id).toBe("cat-3");
    expect(meat.name).toBe("М'ясо та птиця");

    const secondDairy = await service.getCategoryBySlug("molochni-produkty-2");
    expect(secondDairy.id).toBe("cat-4");
    expect(secondDairy.parent?.slug).toBe("molochni-produkty");

    await expect(
      service.getCategoryBySlug("non-existent-slug"),
    ).rejects.toThrow(NotFoundException);
  });

  it("generates unique transliterated slugs even if legacy rows lack a persisted slug", async () => {
    prismaMock.productCategory.findMany.mockResolvedValue([
      { id: "cat-1", name: "Молочні продукти", slug: "", parentId: null },
      { id: "cat-2", name: "Молочні продукти", slug: "", parentId: null },
      { id: "cat-3", name: "Хліб і випічка", slug: "", parentId: null },
    ]);

    const { categories } = await service.getCategories();
    expect(categories.map((node) => ({ id: node.id, slug: node.slug }))).toEqual(
      [
        { id: "cat-1", slug: "molochni-produkty" },
        { id: "cat-2", slug: "molochni-produkty-2" },
        { id: "cat-3", slug: "khlib-i-vypichka" },
      ],
    );
  });
});
