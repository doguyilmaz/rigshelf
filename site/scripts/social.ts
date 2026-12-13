import sharp from 'sharp';

const folder = new URL('../public/', import.meta.url);
const preview = await sharp(new URL('workbench/library-light.webp', folder).pathname)
  .resize(1054)
  .extract({ left: 0, top: 0, width: 1054, height: 350 })
  .png()
  .toBuffer();
await sharp(new URL('social.svg', folder).pathname)
  .composite([{ input: preview, left: 73, top: 280 }])
  .png()
  .toFile(new URL('social.png', folder).pathname);
