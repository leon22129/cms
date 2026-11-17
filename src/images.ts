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
  return source;
}
