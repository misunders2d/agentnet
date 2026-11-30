/** Copy the original PNG, or encode the decoded image at its natural size. */
async function asPNG(blob, image) {
  if (blob.type === "image/png") return blob;
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Image conversion is unavailable.");
  context.drawImage(image, 0, 0);
  return new Promise((resolve, reject) => {
    canvas.toBlob(png => {
      if (png) resolve(png);
      else reject(new Error("Could not convert the image to PNG."));
    }, "image/png");
  });
}

export async function copyImage(blob, image, nativeCopy) {
  if (!nativeCopy && (typeof globalThis.navigator?.clipboard?.write !== "function" || typeof ClipboardItem !== "function")) {
    throw new Error("Image copying is unavailable here.");
  }
  // Start the write during the click. WebKit can lose the click's activation
  // if the handler awaits canvas encoding before calling clipboard.write.
  const png = Promise.resolve().then(() => asPNG(blob, image));
  void png.catch(() => {}); // The clipboard may refuse before consuming the item.
  if (nativeCopy) await nativeCopy(png);
  else await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}
