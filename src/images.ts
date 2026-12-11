export async function readImage(file: File): Promise<string> {
  let source = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  // Files without a recognized MIME type can still contain a browser-readable image.
  if (!source.startsWith('data:image/')) {
    source = `data:image/unknown;base64,${source.slice(source.indexOf(',') + 1)}`;
  }
  const image = new Image();
  image.src = source;
  await image.decode();
  if (!image.naturalWidth || !image.naturalHeight) throw new Error('Invalid image');
  if (source.length <= 200_000 && Math.max(image.naturalWidth, image.naturalHeight) <= 800) {
    return source;
  }
  const maxSide = 512;
  const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas unavailable');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.82, 0.72, 0.62, 0.52]) {
    const resized = canvas.toDataURL('image/jpeg', quality);
    if (resized.length <= 200_000 || quality === 0.52) return resized;
  }
  return canvas.toDataURL('image/jpeg', 0.52);
}
