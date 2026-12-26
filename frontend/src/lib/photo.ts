const ACROSS = 16;

async function inShort(photo: Blob): Promise<{ shape: number; dots: Uint8ClampedArray }> {
  const image = await createImageBitmap(photo);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = ACROSS;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "white";
  context.fillRect(0, 0, ACROSS, ACROSS);
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, ACROSS, ACROSS);
  const shape = image.width / image.height;
  image.close();
  return { shape, dots: context.getImageData(0, 0, ACROSS, ACROSS).data };
}

/** Whether two files show the same picture, though one may have been scaled and saved again. */
export async function samePicture(one: Blob, other: Blob): Promise<boolean> {
  const [a, b] = await Promise.all([inShort(one), inShort(other)]);
  const apart = a.dots.reduce((sum, value, i) => sum + Math.abs(value - b.dots[i]), 0) / a.dots.length;
  return Math.abs(a.shape / b.shape - 1) < 0.02 && apart < 8;
}

const LONGEST_SIDE = 2000;

/** Scales a photo down and re-encodes it before it is sent, which also drops the place and camera written in the file. */
export async function readyToSend(file: Blob): Promise<Blob> {
  const image = await createImageBitmap(file);
  const scale = Math.min(1, LONGEST_SIDE / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  const context = canvas.getContext("2d")!;
  context.fillStyle = "white"; // what a see-through picture is seen against
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("unreadable"))), "image/jpeg", 0.82));
}
