/** Cámara 2D: zoom alrededor del cursor y paneo (en píxeles CSS). */
export class Camera {
  zoom = 1;
  panX = 0;
  panY = 0;

  static readonly MIN_ZOOM = 0.35;
  static readonly MAX_ZOOM = 8;

  /**
   * Zoom manteniendo fijo el punto bajo el cursor.
   * `cx, cy` son coordenadas CSS relativas al centro del canvas.
   */
  zoomAt(factor: number, cx: number, cy: number) {
    const next = Math.min(Camera.MAX_ZOOM, Math.max(Camera.MIN_ZOOM, this.zoom * factor));
    const k = next / this.zoom;
    this.panX = cx - (cx - this.panX) * k;
    this.panY = cy - (cy - this.panY) * k;
    this.zoom = next;
  }

  pan(dx: number, dy: number) {
    this.panX += dx;
    this.panY += dy;
  }

  reset() {
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
  }
}
