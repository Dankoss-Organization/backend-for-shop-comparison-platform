import { BadRequestException } from "@nestjs/common";
import * as path from "path";

export const ALLOWED_AVATAR_FORMATS = ["jpg", "png", "webp"] as const;
export type AllowedAvatarFormat = (typeof ALLOWED_AVATAR_FORMATS)[number];

export const ALLOWED_AVATAR_MIME_TYPES = new Set<string>([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

export const ALLOWED_AVATAR_EXTENSIONS = new Set<string>([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
]);

const BLOCKED_SVG_MIME_TYPES = new Set<string>([
  "image/svg+xml",
  "image/svg",
  "text/xml",
  "application/xml",
]);

const BLOCKED_SVG_EXTENSIONS = new Set<string>([".svg", ".svgz"]);

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

export function detectAvatarImageFormat(
  buffer: Buffer,
): AllowedAvatarFormat | null {
  if (!buffer || buffer.length < 3) {
    return null;
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "jpg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= PNG_SIGNATURE.length &&
    buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
  ) {
    return "png";
  }

  // WebP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "webp";
  }

  return null;
}

export function isSvgContent(buffer: Buffer): boolean {
  if (!buffer || buffer.length === 0) {
    return false;
  }

  const head = buffer
    .subarray(0, Math.min(buffer.length, 512))
    .toString("utf8")
    .trimStart()
    .toLowerCase();

  return (
    head.startsWith("<svg") ||
    (head.startsWith("<?xml") && head.includes("<svg")) ||
    head.includes("<svg")
  );
}

export function validateAvatarFileMetadata(
  mimetype: string | undefined,
  originalname: string | undefined,
): void {
  const normalizedMime = (mimetype ?? "").toLowerCase().trim();
  const normalizedExt = path.extname(originalname ?? "").toLowerCase();

  if (
    BLOCKED_SVG_MIME_TYPES.has(normalizedMime) ||
    BLOCKED_SVG_EXTENSIONS.has(normalizedExt)
  ) {
    throw new BadRequestException(
      "SVG uploads are not allowed for security reasons",
    );
  }

  if (!ALLOWED_AVATAR_MIME_TYPES.has(normalizedMime)) {
    throw new BadRequestException(
      "Unsupported file type. Allowed formats: jpg, png, webp",
    );
  }

  if (normalizedExt && !ALLOWED_AVATAR_EXTENSIONS.has(normalizedExt)) {
    throw new BadRequestException(
      "Unsupported file extension. Allowed formats: jpg, png, webp",
    );
  }
}

export function validateAvatarFileBuffer(buffer: Buffer): AllowedAvatarFormat {
  if (!buffer || buffer.length === 0) {
    throw new BadRequestException("Uploaded avatar file is empty");
  }

  const detectedFormat = detectAvatarImageFormat(buffer);

  if (detectedFormat) {
    return detectedFormat;
  }

  if (isSvgContent(buffer)) {
    throw new BadRequestException(
      "SVG uploads are not allowed for security reasons",
    );
  }

  throw new BadRequestException(
    "Invalid image file content. Allowed formats: jpg, png, webp",
  );
}
