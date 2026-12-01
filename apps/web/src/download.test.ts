import { describe, expect, it, spyOn } from "bun:test";
import { saveBlob } from "./download";

describe("saveBlob", () => {
  it("saves XML data under the given name without a MIME-type extension", async () => {
    const saved: Blob[] = [];
    const clicked: string[] = [];
    const createObjectUrl = spyOn(URL, "createObjectURL");
    const revokeObjectUrl = spyOn(URL, "revokeObjectURL");
    const click = spyOn(HTMLAnchorElement.prototype, "click");
    try {
      createObjectUrl.mockImplementation((blob) => {
        saved.push(blob as Blob);
        return "blob:workout";
      });
      revokeObjectUrl.mockImplementation(() => undefined);
      click.mockImplementation(function click(this: HTMLAnchorElement) {
        clicked.push(this.download);
      });

      const source = new Blob(['<?xml version="1.0"?>'], {
        type: "application/xml",
      });
      saveBlob(source, "2026-11-15-sweet-spot.zwo");
      await Bun.sleep(0);

      expect(clicked).toEqual(["2026-11-15-sweet-spot.zwo"]);
      expect(saved).toHaveLength(1);
      const [blob] = saved;
      expect(blob?.type).toBe("application/octet-stream");
      expect(await blob?.text()).toBe('<?xml version="1.0"?>');
    } finally {
      createObjectUrl.mockRestore();
      revokeObjectUrl.mockRestore();
      click.mockRestore();
    }
  });
});
