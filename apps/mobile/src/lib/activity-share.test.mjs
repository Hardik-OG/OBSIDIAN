import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifySharedFiles, resolveSharedFileSource } from "./activity-share.ts";

describe("native activity share intake", () => {
  it("accepts GPX, TCX, and FIT files together with one optional image", () => {
    for (const extension of ["gpx", "tcx", "fit"]) {
      const result = classifySharedFiles([
        { fileName: `activity.${extension}`, mimeType: "application/octet-stream" },
        { fileName: "route.png", mimeType: "image/png" },
      ]);
      assert.equal(result.error, null);
      assert.equal(result.track?.fileName, `activity.${extension}`);
      assert.equal(result.image?.fileName, "route.png");
    }
  });

  it("recognizes file MIME types when a provider changes or omits the extension", () => {
    assert.equal(classifySharedFiles([{ fileName: "track", mimeType: "application/gpx+xml" }]).track?.fileName, "track");
    assert.equal(classifySharedFiles([{ fileName: "track", mimeType: "application/vnd.garmin.tcx+xml" }]).error, null);
    assert.equal(classifySharedFiles([{ fileName: "track", mimeType: "application/vnd.ant.fit" }]).error, null);
  });

  it("resolves Android content URIs, copied file paths, and iOS local paths", () => {
    assert.equal(resolveSharedFileSource({ contentUri: "content://provider/activity" }), "content://provider/activity");
    assert.equal(resolveSharedFileSource({ filePath: "/cache/activity.gpx" }), "file:///cache/activity.gpx");
    assert.equal(resolveSharedFileSource({ path: "file:///tmp/activity.fit" }), "file:///tmp/activity.fit");
    assert.equal(resolveSharedFileSource({}), null);
  });

  it("rejects unsupported attachments and more than one track or image", () => {
    assert.match(classifySharedFiles([{ fileName: "activity.zip", mimeType: "application/zip" }]).error, /accepts GPX/i);
    assert.match(classifySharedFiles([
      { fileName: "one.fit", mimeType: "application/octet-stream" },
      { fileName: "two.gpx", mimeType: "application/gpx+xml" },
    ]).error, /one activity track/i);
    assert.match(classifySharedFiles([
      { fileName: "one.png", mimeType: "image/png" },
      { fileName: "two.jpg", mimeType: "image/jpeg" },
    ]).error, /one activity image/i);
  });
});
