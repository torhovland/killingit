/**
 * Hands a downloaded blob to the browser's save dialog. The temporary anchor
 * keeps the download working across browsers without opening a new tab.
 *
 * The blob is re-typed as `application/octet-stream` because Android derives a
 * file extension from the MIME type when the suggested name's extension is not
 * registered; a ZWO served as `application/xml` would otherwise be saved as
 * `….zwo.xml`. An octet stream has no canonical extension, so the name is kept.
 */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(
    new Blob([blob], { type: "application/octet-stream" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  // Give the browser a tick to start reading the blob before releasing it.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
