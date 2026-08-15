# PNG to ICO Converter

A single-purpose offline tool. It takes one PNG image and produces a valid
Windows .ico file containing that image at the standard icon sizes. Everything
runs inside the page in your browser. There is no server, no build step, and no
network access of any kind.

## Run

Double-click index.html. The tool works fully offline from the file:// protocol
in any modern desktop or mobile browser.

## Use

1. Load a PNG. Use the file picker, drop the file onto the page, or paste an
   image from the clipboard. The source preview shows the file name and its
   original pixel dimensions. Files that are not PNG are rejected with an
   inline message. Load another image at any time to replace the current one.
2. Pick sizes. The offered sizes are 16, 32, 48, 64, 128, and 256 pixels, with
   16, 32, 48, and 256 preselected. Each tile renders at its true pixel size on
   a checkerboard so transparency stays visible. Tap or hover a small tile to
   see it enlarged. At least one size must stay selected.
3. Convert. The result row shows the final file size in bytes and the list of
   embedded sizes. Converting again replaces the previous result.
4. Download. The file is named after the source, so photo.png becomes
   photo.ico.

Non-square images are letterboxed centered on a transparent background, never
stretched or cropped. The alpha channel is preserved end to end. Sizes larger
than the source are still produced (upscaled) and marked with a soft warning on
the tile.

## File layout

    png-to-ico-converter/
      index.html
      assets/
        css/
          style.css
        js/
          tool.js
      README.md

## Compatibility note

Each embedded size is stored as PNG-compressed image data inside the .ico
container. PNG-compressed entries are valid on Windows Vista and later and keep
the file small. Very old software that predates Vista may not read them.

## Privacy

No image data ever leaves the machine. The tool makes no network requests,
loads no remote assets, and contains no analytics.
