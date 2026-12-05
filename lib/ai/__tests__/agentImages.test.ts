import { describe, expect, it } from "vitest";
import { MAX_AGENT_IMAGES, MAX_AGENT_IMAGE_BYTES, agentImageHistoryNote, agentImagesDigest, parseAgentImages } from "../agentImages";

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]).toString("base64");
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 2)]).toString("base64");
const GIF = Buffer.concat([Buffer.from("GIF89a", "latin1"), Buffer.alloc(16)]).toString("base64");
const WEBP = Buffer.concat([Buffer.from("RIFF", "latin1"), Buffer.alloc(4), Buffer.from("WEBP", "latin1"), Buffer.alloc(16)]).toString("base64");

describe("parseAgentImages", () => {
  it("treats a missing field as no images", () => {
    expect(parseAgentImages(undefined)).toEqual({ ok: true, images: [] });
    expect(parseAgentImages(null)).toEqual({ ok: true, images: [] });
  });

  it("accepts PNG, JPEG, GIF and WebP by their bytes", () => {
    const result = parseAgentImages([
      { name: "a.png", mediaType: "image/png", data: PNG },
      { name: "b.jpg", data: JPEG },
      { name: "c.gif", data: GIF },
      { name: "d.webp", mediaType: "image/webp", data: WEBP },
    ]);
    expect(result.ok && result.images.map(image => image.mediaType)).toEqual(["image/png", "image/jpeg", "image/gif", "image/webp"]);
  });

  it("refuses a declared type that does not match the bytes", () => {
    expect(parseAgentImages([{ name: "x.png", mediaType: "image/png", data: JPEG }])).toEqual({ ok: false, error: "unsupported_image_type" });
  });

  it("refuses data that is not an image", () => {
    expect(parseAgentImages([{ name: "x", data: Buffer.from("hello world!").toString("base64") }])).toEqual({ ok: false, error: "unsupported_image_type" });
    expect(parseAgentImages([{ name: "x", data: "not base64!" }])).toEqual({ ok: false, error: "invalid_images" });
    expect(parseAgentImages("x")).toEqual({ ok: false, error: "invalid_images" });
    expect(parseAgentImages([null])).toEqual({ ok: false, error: "invalid_images" });
  });

  it("limits the count and the size", () => {
    expect(parseAgentImages(Array.from({ length: MAX_AGENT_IMAGES + 1 }, () => ({ data: PNG })))).toEqual({ ok: false, error: "too_many_images" });
    const big = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(MAX_AGENT_IMAGE_BYTES)]).toString("base64");
    expect(parseAgentImages([{ data: big }])).toEqual({ ok: false, error: "image_too_large" });
  });

  it("keeps only a plain file name for display", () => {
    const result = parseAgentImages([{ name: "../../etc/[evil]<b>.png", data: PNG }, { data: PNG }]);
    expect(result.ok && result.images.map(image => image.name)).toEqual(["evilb.png", "image-2"]);
  });
});

describe("agent image helpers", () => {
  it("digest changes with the image bytes and is stable otherwise", () => {
    const [a] = (parseAgentImages([{ data: PNG }]) as { ok: true; images: never[] }).images;
    const [b] = (parseAgentImages([{ data: JPEG }]) as { ok: true; images: never[] }).images;
    expect(agentImagesDigest([a])).toBe(agentImagesDigest([a]));
    expect(agentImagesDigest([a])).not.toBe(agentImagesDigest([b]));
    expect(agentImagesDigest([])).toBe(agentImagesDigest(undefined));
  });

  it("writes one history line per image", () => {
    expect(agentImageHistoryNote([{ name: "screen.png", mediaType: "image/png", data: PNG }])).toBe("[Attached image: screen.png]");
  });
});
