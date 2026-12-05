import { describe, expect, it } from "vitest";
import { MAX_COMPOSER_IMAGES, base64Bytes, fitWithin, selectImageFiles, splitImageNotes } from "../../desktop/src/lib/agentImageAttachments";

const file = (name: string, type: string) => ({ name, type }) as File;

describe("agent image attachments", () => {
  it("scales the long edge to 1568 px and never enlarges", () => {
    expect(fitWithin(3136, 1000)).toEqual({ width: 1568, height: 500 });
    expect(fitWithin(1000, 3136)).toEqual({ width: 500, height: 1568 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(0, 600)).toEqual({ width: 0, height: 0 });
  });

  it("counts decoded base64 bytes", () => {
    expect(base64Bytes(btoa("abc"))).toBe(3);
    expect(base64Bytes(btoa("ab"))).toBe(2);
    expect(base64Bytes(btoa("a"))).toBe(1);
  });

  it("takes only supported images, up to four per message", () => {
    const pngs = Array.from({ length: 6 }, (_, i) => file(`${i}.png`, "image/png"));
    const some = selectImageFiles(pngs, 1);
    expect(some.accepted).toHaveLength(MAX_COMPOSER_IMAGES - 1);
    expect(some.message).toMatch(/up to 4 images/);
    const mixed = selectImageFiles([file("a.svg", "image/svg+xml"), file("b.webp", "image/webp")], 0);
    expect(mixed.accepted.map(f => f.name)).toEqual(["b.webp"]);
    expect(mixed.message).toMatch(/Only PNG, JPEG, GIF and WebP/);
    expect(selectImageFiles([file("c.jpg", "image/jpeg")], 0)).toEqual({ accepted: [file("c.jpg", "image/jpeg")], message: null });
  });

  it("splits saved image notes from the message text", () => {
    expect(splitImageNotes("Fix this\n\n[Attached image: a.png]\n[Attached image: b.jpg]")).toEqual({ text: "Fix this", imageNames: ["a.png", "b.jpg"] });
    expect(splitImageNotes("No images [Attached image: inline] here")).toEqual({ text: "No images [Attached image: inline] here", imageNames: [] });
  });
});
