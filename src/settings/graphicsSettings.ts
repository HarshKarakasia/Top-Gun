export type QualityLevel = 'low' | 'medium' | 'high';

export interface GraphicsSettings {
  overallQuality: QualityLevel;
  // Stage 1: Terrain
  clipmapEnabled: boolean;
  erosionEnabled: boolean;
  splattingEnabled: boolean;
  terrainQuality: QualityLevel;
  // Stage 2: Sky & Lighting (ready for next stage)
  scatteringEnabled: boolean;
  iblEnabled: boolean;
  godRaysEnabled: boolean;
  skyQuality: QualityLevel;
  // Stage 3: World Detail (ready for next stage)
  worldDetailEnabled: boolean;
  interiorMappingEnabled: boolean;
  detailQuality: QualityLevel;
  // Stage 4: Audio (ready for next stage)
  audioEnabled: boolean;
}

const STORAGE_KEY = 'top-gun-graphics-settings-v1';

export const DEFAULT_GRAPHICS_SETTINGS: GraphicsSettings = {
  overallQuality: 'medium',
  clipmapEnabled: true,
  erosionEnabled: true,
  splattingEnabled: true,
  terrainQuality: 'medium',
  scatteringEnabled: true,
  iblEnabled: true,
  godRaysEnabled: true,
  skyQuality: 'medium',
  worldDetailEnabled: true,
  interiorMappingEnabled: true,
  detailQuality: 'medium',
  audioEnabled: true,
};

export function createPresetSettings(level: QualityLevel): GraphicsSettings {
  return {
    overallQuality: level,
    clipmapEnabled: true,
    erosionEnabled: level !== 'low',
    splattingEnabled: true,
    terrainQuality: level,
    scatteringEnabled: true,
    iblEnabled: level !== 'low',
    godRaysEnabled: level === 'high',
    skyQuality: level,
    worldDetailEnabled: true,
    interiorMappingEnabled: level !== 'low',
    detailQuality: level,
    audioEnabled: true,
  };
}

export function loadGraphicsSettings(): GraphicsSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_GRAPHICS_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<GraphicsSettings>;
    return { ...DEFAULT_GRAPHICS_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_GRAPHICS_SETTINGS };
  }
}

export function saveGraphicsSettings(settings: GraphicsSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota / privacy mode errors
  }
}
