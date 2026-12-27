# Cross Stitch Maker

Turn a picture into a cross stitch pattern, then print the chart or 3D print a canvas to stitch on. It runs entirely in the browser, so images never leave the device.

**Try it: [laidenz.com/cross-stitch-maker](https://laidenz.com/cross-stitch-maker/)**

## Use it

1. Choose, drop or paste an image.
2. Set how many stitches across and how many colors. Colors are matched to DMC thread.
3. Skip any thread you want left unstitched, such as a background.
4. Download a file:
   - **PDF**: preview, thread key with skein estimates, and a chart split across pages.
   - **3MF**: a stitchable canvas with one part per thread color, for multicolor printers.
   - **STL**: the same canvas in one color. Each thread can be marked by its height, or left out.

## Develop

```bash
npm install
npm run dev     # local server
npm test        # unit tests
npm run build   # static site in dist/
```

Pushing to `main` runs the tests and deploys to GitHub Pages.

| File | Job |
| --- | --- |
| `src/pattern.ts` | Image to pattern: averaging, color clustering, DMC matching |
| `src/mesh.ts` | Watertight mesh for a plate with square holes |
| `src/export3d.ts` | Canvas parts, STL and 3MF files |
| `src/pdf.ts` | Printable chart |
| `src/render.ts`, `src/viewer3d.ts` | On-screen previews |

## Credits

DMC color data in `src/dmc.json` is adapted from [craft-color-codes](https://github.com/makebead/craft-color-codes) by [MakeBead](https://makebead.com), licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) (reduced to code, name and hex). DMC is a trademark of its owner. This project is not affiliated with it.
