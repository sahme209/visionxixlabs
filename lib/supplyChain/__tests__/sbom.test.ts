import { describe, expect, it } from "vitest";
import { diffSbom, normalizeSbom, MAX_SBOM_COMPONENTS } from "../sbom";

describe("normalizeSbom", () => {
  it("reads the compact list, SPDX and CycloneDX", () => {
    expect(normalizeSbom([{ name: "lodash", version: "4.17.21", purl: "pkg:npm/lodash@4.17.21" }])).toEqual([{ name: "lodash", version: "4.17.21", ecosystem: "npm" }]);
    expect(normalizeSbom({ spdxVersion: "SPDX-2.3", packages: [{ name: "requests", versionInfo: "2.32.3", externalRefs: [{ referenceType: "purl", referenceLocator: "pkg:pypi/requests@2.32.3" }] }] })).toEqual([{ name: "requests", version: "2.32.3", ecosystem: "pypi" }]);
    expect(normalizeSbom({ bomFormat: "CycloneDX", components: [{ name: "zlib", version: "1.3.1" }] })).toEqual([{ name: "zlib", version: "1.3.1", ecosystem: null }]);
  });
  it("drops entries without a name or version and refuses anything else or too many", () => {
    expect(normalizeSbom([{ name: "x" }, { version: "1" }, "nope"])).toEqual([]);
    expect(normalizeSbom("sbom")).toBeNull();
    expect(normalizeSbom(Array.from({ length: MAX_SBOM_COMPONENTS + 1 }, (_, i) => ({ name: `p${i}`, version: "1" })))).toBeNull();
  });
});

describe("diffSbom", () => {
  it("shows added, removed and changed components between two releases", () => {
    const running = normalizeSbom([{ name: "lodash", version: "4.17.20", purl: "pkg:npm/lodash" }, { name: "left-pad", version: "1.3.0", purl: "pkg:npm/left-pad" }, { name: "react", version: "19.0.0", purl: "pkg:npm/react" }])!;
    const candidate = normalizeSbom([{ name: "lodash", version: "4.17.21", purl: "pkg:npm/lodash" }, { name: "react", version: "19.0.0", purl: "pkg:npm/react" }, { name: "zod", version: "4.1.0", purl: "pkg:npm/zod" }])!;
    expect(diffSbom(running, candidate)).toEqual({
      added: [{ name: "zod", version: "4.1.0", ecosystem: "npm" }],
      removed: [{ name: "left-pad", version: "1.3.0", ecosystem: "npm" }],
      changed: [{ name: "lodash", ecosystem: "npm", from: "4.17.20", to: "4.17.21" }],
      unchanged: 1,
    });
  });
});
