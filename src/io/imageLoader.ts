export interface LoadedImageResult {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  thumbnailUrl: string;
  label: string;
}

export async function loadImageFile(file: File): Promise<LoadedImageResult> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Could not decode image: ${file.name}`));
      el.src = objectUrl;
    });

    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Unable to create 2D canvas context');
    ctx.drawImage(img, 0, 0);

    const thumbW = 148;
    const thumbScale = Math.min(1, thumbW / Math.max(1, width));
    const tCanvas = document.createElement('canvas');
    tCanvas.width = Math.max(1, Math.round(width * thumbScale));
    tCanvas.height = Math.max(1, Math.round(height * thumbScale));
    const tCtx = tCanvas.getContext('2d');
    let thumbnailUrl = '';
    if (tCtx) {
      tCtx.fillStyle = '#ffffff';
      tCtx.fillRect(0, 0, tCanvas.width, tCanvas.height);
      tCtx.drawImage(canvas, 0, 0, tCanvas.width, tCanvas.height);
      thumbnailUrl = tCanvas.toDataURL('image/jpeg', 0.72);
    }

    return {
      canvas,
      width,
      height,
      thumbnailUrl,
      label: file.name,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function isPdfFile(file: File): boolean {
  return file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
}

export function isImageFile(file: File): boolean {
  return (
    file.type.startsWith('image/') ||
    /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name)
  );
}
