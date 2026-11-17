export const gifImage = Buffer.from(
  'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  'base64',
);
// A valid image exceeding both the former 1 MB file cap and 2 MB JSON body cap.
export const largeSvgImage = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#285e46"/><!--${'x'.repeat(2 * 1024 * 1024)}--></svg>`,
);
export const gifData = `data:image/gif;base64,${gifImage.toString('base64')}`;
export const largeSvgData = `data:image/svg+xml;base64,${largeSvgImage.toString('base64')}`;
