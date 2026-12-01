import { BadRequestException } from "@nestjs/common";
import * as fs from "fs";
import * as path from "path";
import { Express } from "express";
import { UsersController } from "./users.controller";
import { UsersService } from "./users.service";
import {
  detectAvatarImageFormat,
  validateAvatarFileBuffer,
  validateAvatarFileMetadata,
} from "./avatar-file.validator";

const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const VALID_WEBP = Buffer.concat([
  Buffer.from("RIFF", "ascii"),
  Buffer.from([0x24, 0x00, 0x00, 0x00]),
  Buffer.from("WEBP", "ascii"),
  Buffer.from("VP8 ", "ascii"),
]);
const SVG_PAYLOAD = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
  "utf8",
);
const XML_SVG_PAYLOAD = Buffer.from(
  '<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg"/>',
  "utf8",
);
const GIF_PAYLOAD = Buffer.from("GIF89a\x01\x00\x01\x00", "binary");
const HTML_PAYLOAD = Buffer.from("<html><body><script>alert(1)</script></body></html>", "utf8");

describe("avatar-file.validator", () => {
  describe("detectAvatarImageFormat", () => {
    it("detects jpg, png, and webp from magic bytes", () => {
      expect(detectAvatarImageFormat(VALID_JPEG)).toBe("jpg");
      expect(detectAvatarImageFormat(VALID_PNG)).toBe("png");
      expect(detectAvatarImageFormat(VALID_WEBP)).toBe("webp");
    });

    it("returns null for SVG, GIF, HTML, and empty buffers", () => {
      expect(detectAvatarImageFormat(SVG_PAYLOAD)).toBeNull();
      expect(detectAvatarImageFormat(XML_SVG_PAYLOAD)).toBeNull();
      expect(detectAvatarImageFormat(GIF_PAYLOAD)).toBeNull();
      expect(detectAvatarImageFormat(HTML_PAYLOAD)).toBeNull();
      expect(detectAvatarImageFormat(Buffer.alloc(0))).toBeNull();
    });
  });

  describe("validateAvatarFileMetadata", () => {
    it("allows jpg, jpeg, png, and webp MIME types and extensions", () => {
      expect(() =>
        validateAvatarFileMetadata("image/jpeg", "photo.jpg"),
      ).not.toThrow();
      expect(() =>
        validateAvatarFileMetadata("image/jpeg", "photo.jpeg"),
      ).not.toThrow();
      expect(() =>
        validateAvatarFileMetadata("image/png", "photo.png"),
      ).not.toThrow();
      expect(() =>
        validateAvatarFileMetadata("image/webp", "photo.webp"),
      ).not.toThrow();
    });

    it("blocks SVG uploads by MIME type or extension", () => {
      expect(() =>
        validateAvatarFileMetadata("image/svg+xml", "avatar.svg"),
      ).toThrow(BadRequestException);
      expect(() =>
        validateAvatarFileMetadata("image/png", "evil.svg"),
      ).toThrow(BadRequestException);
      expect(() =>
        validateAvatarFileMetadata("image/png", "evil.svgz"),
      ).toThrow(BadRequestException);
    });

    it("rejects non-allowlisted formats such as GIF or HTML", () => {
      expect(() =>
        validateAvatarFileMetadata("image/gif", "anim.gif"),
      ).toThrow(BadRequestException);
      expect(() =>
        validateAvatarFileMetadata("text/html", "index.html"),
      ).toThrow(BadRequestException);
      expect(() =>
        validateAvatarFileMetadata("image/png", "payload.html"),
      ).toThrow(BadRequestException);
    });
  });

  describe("validateAvatarFileBuffer", () => {
    it("accepts valid jpg, png, and webp buffers", () => {
      expect(validateAvatarFileBuffer(VALID_JPEG)).toBe("jpg");
      expect(validateAvatarFileBuffer(VALID_PNG)).toBe("png");
      expect(validateAvatarFileBuffer(VALID_WEBP)).toBe("webp");
    });

    it("blocks spoofed SVG content with explicit security error", () => {
      expect(() => validateAvatarFileBuffer(SVG_PAYLOAD)).toThrow(
        "SVG uploads are not allowed for security reasons",
      );
      expect(() => validateAvatarFileBuffer(XML_SVG_PAYLOAD)).toThrow(
        "SVG uploads are not allowed for security reasons",
      );
    });

    it("rejects disallowed binary/text content and empty buffers", () => {
      expect(() => validateAvatarFileBuffer(GIF_PAYLOAD)).toThrow(
        BadRequestException,
      );
      expect(() => validateAvatarFileBuffer(HTML_PAYLOAD)).toThrow(
        BadRequestException,
      );
      expect(() => validateAvatarFileBuffer(Buffer.alloc(0))).toThrow(
        BadRequestException,
      );
    });
  });
});

describe("UsersController.uploadAvatar", () => {
  let controller: UsersController;
  let usersServiceMock: { uploadUserAvatar: jest.Mock };
  let mkdirSpy: jest.SpyInstance;
  let writeFileSpy: jest.SpyInstance;

  beforeEach(() => {
    usersServiceMock = {
      uploadUserAvatar: jest.fn().mockImplementation(async (_id, relPath) => ({
        avatarUrl: relPath,
      })),
    };

    controller = new UsersController(
      usersServiceMock as unknown as UsersService,
    );

    mkdirSpy = jest
      .spyOn(fs.promises, "mkdir")
      .mockResolvedValue(undefined as never);
    writeFileSpy = jest
      .spyOn(fs.promises, "writeFile")
      .mockResolvedValue(undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("writes validated image using magic-byte detected extension instead of client filename", async () => {
    const file = {
      originalname: "spoofed-name.png",
      mimetype: "image/png",
      buffer: VALID_JPEG,
    } as Express.Multer.File;

    const result = await controller.uploadAvatar(
      { user: { id: "user-123" } },
      file,
    );

    expect(result).toEqual({ avatarUrl: "/uploads/avatars/user-123.jpg" });
    expect(mkdirSpy).toHaveBeenCalledWith(
      path.join(process.cwd(), "uploads", "avatars"),
      { recursive: true },
    );
    expect(writeFileSpy).toHaveBeenCalledWith(
      path.join(process.cwd(), "uploads", "avatars", "user-123.jpg"),
      VALID_JPEG,
    );
    expect(usersServiceMock.uploadUserAvatar).toHaveBeenCalledWith(
      "user-123",
      "/uploads/avatars/user-123.jpg",
    );
  });

  it("rejects spoofed SVG payload without writing anything to disk", async () => {
    const file = {
      originalname: "avatar.png",
      mimetype: "image/png",
      buffer: SVG_PAYLOAD,
    } as Express.Multer.File;

    await expect(
      controller.uploadAvatar({ user: { id: "user-123" } }, file),
    ).rejects.toThrow(BadRequestException);

    expect(writeFileSpy).not.toHaveBeenCalled();
    expect(usersServiceMock.uploadUserAvatar).not.toHaveBeenCalled();
  });

  it("rejects missing file with BadRequestException", async () => {
    await expect(
      controller.uploadAvatar(
        { user: { id: "user-123" } },
        undefined as unknown as Express.Multer.File,
      ),
    ).rejects.toThrow(BadRequestException);

    expect(writeFileSpy).not.toHaveBeenCalled();
  });
});
