var SIZES = [16, 32, 48, 64, 128, 256];
var DEFAULT_CHECKED = { 16: true, 32: true, 48: true, 64: false, 128: false, 256: true };
var ZOOM_MAX = 64;
var MIP_FLOOR = 32;
var SAFE_DIM = 8192;
var PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

var state = {
  source: null,
  sourceName: "",
  sourceWidth: 0,
  sourceHeight: 0,
  mips: null,
  tiles: {},
  tilesReady: false,
  renderToken: 0,
  resultUrl: null,
  busy: false
};

var el = {};

function byId(id) {
  return document.getElementById(id);
}

function imgW(img) {
  return img.naturalWidth || img.width;
}

function imgH(img) {
  return img.naturalHeight || img.height;
}

function makeCanvas(w, h) {
  var canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

function smooth(ctx) {
  ctx.imageSmoothingEnabled = true;
  if ("imageSmoothingQuality" in ctx) ctx.imageSmoothingQuality = "high";
}

function nextFrame() {
  return new Promise(function (resolve) {
    if (window.requestAnimationFrame) window.requestAnimationFrame(function () { resolve(); });
    else window.setTimeout(resolve, 16);
  });
}

function blobToArrayBuffer(blob) {
  if (typeof blob.arrayBuffer === "function") return blob.arrayBuffer();
  return new Promise(function (resolve, reject) {
    var reader = new FileReader();
    reader.onload = function () { resolve(reader.result); };
    reader.onerror = function () { reject(reader.error || new Error("read failed")); };
    reader.readAsArrayBuffer(blob);
  });
}

function isPngHeader(buffer) {
  var bytes = new Uint8Array(buffer);
  if (bytes.length < PNG_MAGIC.length) return false;
  for (var i = 0; i < PNG_MAGIC.length; i++) {
    if (bytes[i] !== PNG_MAGIC[i]) return false;
  }
  return true;
}

function showError(message) {
  el.sourceError.textContent = message;
  el.sourceError.hidden = false;
}

function clearError() {
  el.sourceError.textContent = "";
  el.sourceError.hidden = true;
}

function decodeViaImage(blob) {
  return new Promise(function (resolve, reject) {
    var url = URL.createObjectURL(blob);
    var image = new Image();
    image.onload = function () {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = function () {
      URL.revokeObjectURL(url);
      reject(new Error("decode failed"));
    };
    image.src = url;
  });
}

function decodeImage(blob) {
  if (typeof window.createImageBitmap === "function") {
    return window.createImageBitmap(blob).catch(function () {
      return decodeViaImage(blob);
    });
  }
  return decodeViaImage(blob);
}

function disposeSource() {
  if (state.source && typeof state.source.close === "function") {
    try { state.source.close(); } catch (e) {}
  }
  state.source = null;
  state.mips = null;
}

function handleFile(file, forcedName) {
  if (!file) return;
  clearError();
  blobToArrayBuffer(file.slice(0, 8)).then(function (head) {
    if (!isPngHeader(head)) {
      showError("That file is not a PNG. Only PNG images are supported.");
      return null;
    }
    return loadSource(file, forcedName || file.name || "image.png");
  }).catch(function () {
    showError("Could not read that file.");
  });
}

function handlePaste(event) {
  try {
    var items = event.clipboardData && event.clipboardData.items;
    if (!items) return;
    var found = null;
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      if (item.kind === "file" && item.type.indexOf("image/") === 0) {
        found = item;
        break;
      }
    }
    if (!found) return;
    event.preventDefault();
    if (found.type !== "image/png") {
      showError("The pasted image is not a PNG. Only PNG images are supported.");
      return;
    }
    var file = found.getAsFile();
    if (file) handleFile(file, "pasted-image.png");
  } catch (e) {}
}

function loadSource(blob, name) {
  return decodeImage(blob).then(function (image) {
    if (!imgW(image) || !imgH(image)) throw new Error("empty image");
    disposeSource();
    state.source = image;
    state.sourceName = name;
    state.sourceWidth = imgW(image);
    state.sourceHeight = imgH(image);
    state.tilesReady = false;
    clearResult();
    renderSourcePreview();
    updateStages();
    updateConvertState();
    return renderAllTiles();
  }).then(function () {
    updateConvertState();
  }).catch(function () {
    showError("Could not decode that PNG.");
  });
}

function renderSourcePreview() {
  var cap = 54;
  var w = state.sourceWidth;
  var h = state.sourceHeight;
  var scale = Math.min(1, cap / Math.max(w, h));
  var dw = Math.max(1, Math.round(w * scale));
  var dh = Math.max(1, Math.round(h * scale));
  el.previewCanvas.width = dw;
  el.previewCanvas.height = dh;
  var ctx = el.previewCanvas.getContext("2d");
  smooth(ctx);
  ctx.clearRect(0, 0, dw, dh);
  ctx.drawImage(state.source, 0, 0, dw, dh);
  el.previewName.textContent = state.sourceName;
  el.previewDims.textContent = state.sourceWidth + " x " + state.sourceHeight + " px";
}

async function getMips() {
  if (state.mips) return state.mips;
  var w = state.sourceWidth;
  var h = state.sourceHeight;
  var capScale = Math.min(1, SAFE_DIM / Math.max(w, h));
  var base = makeCanvas(Math.max(1, Math.round(w * capScale)), Math.max(1, Math.round(h * capScale)));
  var ctx = base.getContext("2d");
  smooth(ctx);
  ctx.drawImage(state.source, 0, 0, base.width, base.height);
  var mips = [base];
  var level = base;
  while (Math.max(level.width, level.height) > MIP_FLOOR) {
    await nextFrame();
    var next = makeCanvas(Math.max(1, Math.round(level.width / 2)), Math.max(1, Math.round(level.height / 2)));
    var nctx = next.getContext("2d");
    smooth(nctx);
    nctx.drawImage(level, 0, 0, next.width, next.height);
    mips.push(next);
    level = next;
  }
  state.mips = mips;
  return mips;
}

function pickMip(mips, cw, ch) {
  var chosen = mips[0];
  for (var i = 0; i < mips.length; i++) {
    if (mips[i].width >= cw && mips[i].height >= ch) chosen = mips[i];
    else break;
  }
  return chosen;
}

async function renderIconCanvas(size) {
  var w = state.sourceWidth;
  var h = state.sourceHeight;
  var scale = Math.min(size / w, size / h);
  var cw = Math.min(size, Math.max(1, Math.round(w * scale)));
  var ch = Math.min(size, Math.max(1, Math.round(h * scale)));
  var out = makeCanvas(size, size);
  var ctx = out.getContext("2d");
  smooth(ctx);
  var src = state.source;
  if (scale < 1) src = pickMip(await getMips(), cw, ch);
  ctx.drawImage(src, 0, 0, imgW(src), imgH(src), Math.floor((size - cw) / 2), Math.floor((size - ch) / 2), cw, ch);
  return out;
}

function buildSizeGrid() {
  SIZES.forEach(function (size) {
    var card = document.createElement("div");
    card.className = "size-card" + (size === 256 ? " size-card--wide" : size === 128 ? " size-card--mid" : "");
    if (DEFAULT_CHECKED[size]) card.classList.add("is-active");

    var toggle = document.createElement("label");
    toggle.className = "size-toggle";
    var checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.value = String(size);
    checkbox.checked = !!DEFAULT_CHECKED[size];
    var toggleText = document.createElement("span");
    toggleText.textContent = size + " px";
    toggle.appendChild(checkbox);
    toggle.appendChild(toggleText);
    card.appendChild(toggle);

    var canvas = makeCanvas(size, size);
    var frame = document.createElement("span");
    frame.className = "tile checker";
    frame.appendChild(canvas);

    var button = null;
    var zoomWrap = null;
    var zoomCanvas = null;
    if (size <= ZOOM_MAX) {
      button = document.createElement("button");
      button.type = "button";
      button.className = "tile-button";
      button.setAttribute("aria-label", "Enlarge the " + size + " px preview");
      button.setAttribute("aria-expanded", "false");
      button.appendChild(frame);
      card.appendChild(button);
      zoomWrap = document.createElement("div");
      zoomWrap.className = "zoom checker";
      zoomWrap.hidden = true;
      zoomCanvas = document.createElement("canvas");
      zoomWrap.appendChild(zoomCanvas);
      card.appendChild(zoomWrap);
    } else {
      var holder = document.createElement("span");
      holder.className = "tile-static";
      holder.appendChild(frame);
      card.appendChild(holder);
    }

    var warn = document.createElement("p");
    warn.className = "size-warn";
    warn.hidden = true;
    warn.textContent = "Upscaled from a smaller source";
    card.appendChild(warn);

    el.sizeGrid.appendChild(card);
    state.tiles[size] = {
      card: card,
      checkbox: checkbox,
      canvas: canvas,
      icon: null,
      warn: warn,
      button: button,
      zoomWrap: zoomWrap,
      zoomCanvas: zoomCanvas,
      pinned: false
    };

    checkbox.addEventListener("change", function () {
      card.classList.toggle("is-active", checkbox.checked);
      updateConvertState();
    });
    if (button) attachZoom(size, button);
  });
}

function attachZoom(size, button) {
  button.addEventListener("click", function () {
    var tile = state.tiles[size];
    if (!tile.zoomWrap.hidden && tile.pinned) closeZoom(size);
    else openZoom(size, true);
  });
  button.addEventListener("pointerenter", function (event) {
    if (event.pointerType === "mouse") openZoom(size, false);
  });
  button.addEventListener("pointerleave", function (event) {
    if (event.pointerType === "mouse" && !state.tiles[size].pinned) closeZoom(size);
  });
}

function openZoom(size, pinned) {
  SIZES.forEach(function (other) {
    if (other !== size) closeZoom(other);
  });
  var tile = state.tiles[size];
  if (!tile.zoomWrap) return;
  drawZoom(size);
  tile.zoomWrap.hidden = false;
  tile.pinned = !!pinned;
  if (tile.button) tile.button.setAttribute("aria-expanded", "true");
}

function closeZoom(size) {
  var tile = state.tiles[size];
  if (!tile || !tile.zoomWrap) return;
  tile.zoomWrap.hidden = true;
  tile.pinned = false;
  if (tile.button) tile.button.setAttribute("aria-expanded", "false");
}

function drawZoom(size) {
  var tile = state.tiles[size];
  if (!tile.zoomCanvas) return;
  var factor = Math.max(2, Math.floor(128 / size));
  var dim = size * factor;
  tile.zoomCanvas.width = dim;
  tile.zoomCanvas.height = dim;
  var ctx = tile.zoomCanvas.getContext("2d");
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, dim, dim);
  if (tile.icon) ctx.drawImage(tile.icon, 0, 0, dim, dim);
}

async function renderAllTiles() {
  state.renderToken += 1;
  var token = state.renderToken;
  state.tilesReady = false;
  for (var i = 0; i < SIZES.length; i++) {
    var size = SIZES[i];
    var icon = await renderIconCanvas(size);
    if (token !== state.renderToken || !state.source) return;
    var tile = state.tiles[size];
    tile.icon = icon;
    var ctx = tile.canvas.getContext("2d");
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(icon, 0, 0);
    tile.warn.hidden = !(size > Math.max(state.sourceWidth, state.sourceHeight));
    if (tile.zoomWrap && !tile.zoomWrap.hidden) drawZoom(size);
    await nextFrame();
  }
  if (token === state.renderToken) state.tilesReady = true;
}

function getSelectedSizes() {
  return SIZES.filter(function (size) {
    return state.tiles[size].checkbox.checked;
  });
}

function canvasToPngBlob(canvas) {
  return new Promise(function (resolve, reject) {
    if (typeof canvas.toBlob === "function") {
      canvas.toBlob(function (blob) {
        if (blob) resolve(blob);
        else reject(new Error("toBlob returned null"));
      }, "image/png");
      return;
    }
    try {
      resolve(dataUrlToBlob(canvas.toDataURL("image/png")));
    } catch (e) {
      reject(e);
    }
  });
}

function dataUrlToBlob(dataUrl) {
  var binary = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
  var bytes = new Uint8Array(binary.length);
  for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: "image/png" });
}

async function canvasToPngBytes(canvas) {
  var blob = await canvasToPngBlob(canvas);
  return new Uint8Array(await blobToArrayBuffer(blob));
}

function buildIco(entries) {
  var count = entries.length;
  var headerSize = 6 + 16 * count;
  var total = headerSize;
  var i;
  for (i = 0; i < count; i++) total += entries[i].bytes.length;
  var buffer = new ArrayBuffer(total);
  var view = new DataView(buffer);
  var out = new Uint8Array(buffer);
  view.setUint16(0, 0, true);
  view.setUint16(2, 1, true);
  view.setUint16(4, count, true);
  var offset = headerSize;
  for (i = 0; i < count; i++) {
    var entry = entries[i];
    var base = 6 + i * 16;
    var dim = entry.size === 256 ? 0 : entry.size;
    view.setUint8(base, dim);
    view.setUint8(base + 1, dim);
    view.setUint8(base + 2, 0);
    view.setUint8(base + 3, 0);
    view.setUint16(base + 4, 1, true);
    view.setUint16(base + 6, 32, true);
    view.setUint32(base + 8, entry.bytes.length, true);
    view.setUint32(base + 12, offset, true);
    out.set(entry.bytes, offset);
    offset += entry.bytes.length;
  }
  return buffer;
}

async function convert() {
  if (state.busy) return;
  var sizes = getSelectedSizes();
  if (!state.source || !state.tilesReady || sizes.length === 0) return;
  state.busy = true;
  updateConvertState("Converting...");
  try {
    var entries = [];
    for (var i = 0; i < sizes.length; i++) {
      var size = sizes[i];
      var icon = state.tiles[size].icon || await renderIconCanvas(size);
      var bytes = await canvasToPngBytes(icon);
      entries.push({ size: size, bytes: bytes });
      await nextFrame();
    }
    var blob = new Blob([buildIco(entries)], { type: "image/x-icon" });
    showResult(blob, sizes);
  } catch (e) {
    showError("Conversion failed. Reload the image and try again.");
  }
  state.busy = false;
  updateConvertState();
}

function icoFileName(sourceName) {
  var base = String(sourceName || "image").replace(/\.png$/i, "");
  if (!base) base = "image";
  return base + ".ico";
}

function formatBytes(n) {
  if (n < 1024) return n + " bytes";
  return n + " bytes (" + (n / 1024).toFixed(1) + " KB)";
}

function showResult(blob, sizes) {
  if (state.resultUrl) URL.revokeObjectURL(state.resultUrl);
  state.resultUrl = URL.createObjectURL(blob);
  var name = icoFileName(state.sourceName);
  el.downloadLink.href = state.resultUrl;
  el.downloadLink.setAttribute("download", name);
  el.resultName.textContent = name;
  el.resultSize.textContent = formatBytes(blob.size);
  el.resultSizes.textContent = "Embeds " + sizes.map(function (s) { return s + " px"; }).join(", ");
  var icon = state.tiles[sizes[sizes.length - 1]].icon;
  el.resultThumb.width = 40;
  el.resultThumb.height = 40;
  var ctx = el.resultThumb.getContext("2d");
  smooth(ctx);
  ctx.clearRect(0, 0, 40, 40);
  if (icon) ctx.drawImage(icon, 0, 0, 40, 40);
  el.resultRow.hidden = false;
}

function clearResult() {
  if (state.resultUrl) {
    URL.revokeObjectURL(state.resultUrl);
    state.resultUrl = null;
  }
  el.resultRow.hidden = true;
  el.downloadLink.removeAttribute("href");
}

function updateStages() {
  el.previewWrap.hidden = !state.source;
}

function updateConvertState(busyLabel) {
  var sizes = getSelectedSizes();
  el.convertButton.disabled = state.busy || !state.source || !state.tilesReady || sizes.length === 0;
  el.convertButton.textContent = busyLabel || "Convert to ICO";
  if (!state.source) el.convertHint.textContent = "Load a PNG to begin.";
  else if (sizes.length === 0) el.convertHint.textContent = "Select at least one size to enable conversion.";
  else if (!state.tilesReady) el.convertHint.textContent = "Preparing previews...";
  else el.convertHint.textContent = sizes.length + (sizes.length === 1 ? " size" : " sizes") + " will be embedded.";
}

function resetAll() {
  state.renderToken += 1;
  disposeSource();
  state.sourceName = "";
  state.sourceWidth = 0;
  state.sourceHeight = 0;
  state.tilesReady = false;
  SIZES.forEach(function (size) {
    var tile = state.tiles[size];
    tile.icon = null;
    tile.checkbox.checked = !!DEFAULT_CHECKED[size];
    tile.card.classList.toggle("is-active", tile.checkbox.checked);
    tile.warn.hidden = true;
    var ctx = tile.canvas.getContext("2d");
    ctx.clearRect(0, 0, size, size);
    closeZoom(size);
  });
  clearResult();
  clearError();
  el.fileInput.value = "";
  updateStages();
  updateConvertState();
}

function wireInputs() {
  el.pickButton.addEventListener("click", function () {
    el.fileInput.click();
  });
  el.fileInput.addEventListener("change", function () {
    if (el.fileInput.files && el.fileInput.files.length) handleFile(el.fileInput.files[0]);
    el.fileInput.value = "";
  });
  el.dropZone.addEventListener("click", function (event) {
    if (event.target === el.pickButton || el.pickButton.contains(event.target)) return;
    if (event.target === el.fileInput) return;
    el.fileInput.click();
  });
  ["dragover", "dragenter"].forEach(function (type) {
    el.dropZone.addEventListener(type, function (event) {
      event.preventDefault();
      el.dropZone.classList.add("is-dragover");
    });
  });
  ["dragleave", "drop"].forEach(function (type) {
    el.dropZone.addEventListener(type, function (event) {
      event.preventDefault();
      el.dropZone.classList.remove("is-dragover");
    });
  });
  el.dropZone.addEventListener("drop", function (event) {
    var files = event.dataTransfer && event.dataTransfer.files;
    if (files && files.length) handleFile(files[0]);
  });
  window.addEventListener("dragover", function (event) { event.preventDefault(); });
  window.addEventListener("drop", function (event) { event.preventDefault(); });
  document.addEventListener("paste", handlePaste);
  document.addEventListener("pointerdown", function (event) {
    SIZES.forEach(function (size) {
      var tile = state.tiles[size];
      if (tile && tile.zoomWrap && !tile.zoomWrap.hidden && !tile.card.contains(event.target)) closeZoom(size);
    });
  });
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") SIZES.forEach(function (size) { closeZoom(size); });
  });
  el.resetButton.addEventListener("click", resetAll);
  el.convertButton.addEventListener("click", convert);
}

function init() {
  el.dropZone = byId("dropzone");
  el.fileInput = byId("fileInput");
  el.pickButton = byId("browse");
  el.sourceError = byId("sourceNotice");
  el.previewWrap = byId("source");
  el.previewCanvas = byId("sourceCanvas");
  el.previewName = byId("sourceName");
  el.previewDims = byId("sourceDims");
  el.resetButton = byId("reset");
  el.sizeGrid = byId("sizeGrid");
  el.convertButton = byId("convert");
  el.convertHint = byId("convertHint");
  el.resultRow = byId("resultsSection");
  el.resultThumb = byId("resultThumb");
  el.resultName = byId("resultName");
  el.resultSize = byId("resultSize");
  el.resultSizes = byId("resultSizes");
  el.downloadLink = byId("download");

  buildSizeGrid();
  wireInputs();
  updateStages();
  updateConvertState();
}

init();
