// Creates an Online 3D Viewer inside `element`, set up the same way for every
// 3D view on the page. Online 3D Viewer includes three.js (about 1 MB), so it
// is imported only when a view opens.
//
// Resolves to { show(parts, fileName, { keepCamera }), capture(longSide), destroy() }.
// With keepCamera, the new model is shown from the camera of the one before,
// such as when switching between colored versions of the same block.
// onLoaded() runs when a model is on screen; onFailed() when it cannot be read.
export async function createViewer(element, { onLoaded, onFailed }) {
  const OV = await import('online-3d-viewer');
  let keptCamera = null;
  const embedded = new OV.EmbeddedViewer(element, {
    backgroundColor: new OV.RGBAColor(0, 0, 0, 0),
    defaultColor: new OV.RGBColor(196, 160, 102),
    edgeSettings: new OV.EdgeSettings(false, new OV.RGBColor(40, 34, 28), 30),
    onModelLoaded: () => {
      // Online 3D Viewer turns the Z-up STL into its own Y-up scene on import.
      // Look from the front right and above, like the pictures in the set
      // PDFs, then zoom to fit.
      const viewer = embedded.GetViewer();
      if (keptCamera) {
        viewer.SetCamera(keptCamera);
        keptCamera = null;
        onLoaded();
        return;
      }
      const sphere = viewer.GetBoundingSphere(() => true);
      const c = sphere.center;
      const eye = new OV.Coord3D(c.x + 1.0, c.y + 1.1, c.z + 1.3);
      viewer.SetCamera(new OV.Camera(eye, new OV.Coord3D(c.x, c.y, c.z), new OV.Coord3D(0, 1, 0), 45));
      viewer.FitSphereToWindow(sphere, false);
      onLoaded();
    },
    onModelLoadFailed: onFailed
  });
  const resizeObserver = new ResizeObserver(() => embedded.Resize());
  resizeObserver.observe(element);

  return {
    // `parts` is anything the File constructor takes, such as a list of chunks.
    show(parts, fileName, { keepCamera = false } = {}) {
      keptCamera = keepCamera ? embedded.GetViewer().GetCamera().Clone() : null;
      const type = fileName.toLowerCase().endsWith('.ply') ? 'application/octet-stream' : 'model/stl';
      embedded.LoadModelFromFileList([new File(parts, fileName, { type })]);
    },
    // Renders the view as it is on screen, camera and colors included, with a
    // transparent background, and trims the empty space around the block.
    // Resolves to a PNG File about `longSide` pixels on its longer side.
    async capture(longSide = 1200) {
      const viewer = embedded.GetViewer();
      const { width, height } = viewer.GetImageSize();
      // Rendered larger than needed, so the block still fills `longSide` after trimming.
      const scale = (longSide * 1.5) / Math.max(width, height);
      const image = new Image();
      image.src = viewer.GetImageAsDataUrl(Math.round(width * scale), Math.round(height * scale), true);
      await image.decode();
      const box = opaqueBox(image);
      if (!box) throw new Error('the view is empty');
      const pad = Math.round(Math.max(box.width, box.height) * 0.04);
      const fit = Math.min(1, (longSide - 2 * pad) / Math.max(box.width, box.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(box.width * fit) + 2 * pad;
      canvas.height = Math.round(box.height * fit) + 2 * pad;
      canvas.getContext('2d').drawImage(image, box.x, box.y, box.width, box.height, pad, pad, canvas.width - 2 * pad, canvas.height - 2 * pad);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('the browser could not encode the picture');
      return new File([blob], 'view.png', { type: 'image/png' });
    },
    destroy() {
      resizeObserver.disconnect();
      embedded.Destroy();
    }
  };
}

// The smallest box around the pixels of `image` that are not transparent, or null when all are.
function opaqueBox(image) {
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0);
  const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] < 8) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}
