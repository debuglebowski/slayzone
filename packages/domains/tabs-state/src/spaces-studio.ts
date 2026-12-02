/**
 * The Spaces studio as it was left (Settings › Spaces), kept in the tab store's view
 * state: its preview data, zoom and where its canvas was scrolled.
 */

/** The Spaces studio's preview data: made-up sample tasks, or the user's own. */
export type SpacesStudioSource = 'mock' | 'real'
export interface SpacesStudioState {
  previewSource: SpacesStudioSource
  /** Canvas zoom, 0.4–1.4. */
  zoom: number
  /** Where the canvas was scrolled, in px. */
  scrollLeft: number
  scrollTop: number
}
export const SPACES_STUDIO_ZOOM_MIN = 0.4
export const SPACES_STUDIO_ZOOM_MAX = 1.4
export const DEFAULT_SPACES_STUDIO: SpacesStudioState = {
  previewSource: 'mock',
  zoom: 1,
  scrollLeft: 0,
  scrollTop: 0
}

/** The saved studio state, each value checked (zoom kept in range, scroll never negative). */
export function parseSpacesStudio(raw: unknown): SpacesStudioState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return DEFAULT_SPACES_STUDIO
  const r = raw as Record<string, unknown>
  const num = (v: unknown, fallback: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? v : fallback
  return {
    previewSource: r.previewSource === 'real' ? 'real' : 'mock',
    zoom: Math.min(
      SPACES_STUDIO_ZOOM_MAX,
      Math.max(SPACES_STUDIO_ZOOM_MIN, num(r.zoom, DEFAULT_SPACES_STUDIO.zoom))
    ),
    scrollLeft: Math.max(0, num(r.scrollLeft, 0)),
    scrollTop: Math.max(0, num(r.scrollTop, 0))
  }
}
