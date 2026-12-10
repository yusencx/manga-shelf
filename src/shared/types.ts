export const IMAGE_EXTENSIONS = [
  '.jpg',
  '.jpeg',
  '.jfif',
  '.png',
  '.webp',
  '.gif',
  '.avif',
  '.bmp'
] as const

export interface ComicSummary {
  id: string
  folderPath: string
  title: string
  coverPath: string
  pageCount: number
  updatedAt: number
  totalBytes: number
}

export interface ComicPage {
  path: string
  name: string
  size: number
  modifiedAt: number
}

export interface ComicDetail {
  summary: ComicSummary
  pages: ComicPage[]
}

export interface LibraryShelf {
  id: string
  name: string
  rootPath: string
}

export interface ShelfScan {
  shelf: LibraryShelf
  comics: ComicSummary[]
  unavailable: boolean
}

export interface ScanResult {
  shelves: ShelfScan[]
  singles: ComicSummary[]
  unavailableSingles: string[]
  scannedAt: number
  skippedFolders: number
  failedFolders: number
}

export interface InspectComicsFailure {
  folderPath: string
  reason: string
}

export interface InspectComicsResult {
  comics: ComicSummary[]
  invalid: InspectComicsFailure[]
}

export type ReadingMode = 'paged' | 'scroll'
export type ReadingDirection = 'ltr' | 'rtl'
export type FitMode = 'contain' | 'width' | 'height'
export type PreloadMode = 'auto' | 'count' | 'all'
export type PagedLayout = 'matte' | 'adjacent'

export interface Settings {
  shelves: LibraryShelf[]
  singleComics: string[]
  defaultMode: ReadingMode
  direction: ReadingDirection
  fitMode: FitMode
  pagedLayout: PagedLayout
  preloadMode: PreloadMode
  preloadCount: number
  memoryBudgetMB: number
  chromeGradientOpacity: number
  pagedZoom: number
  scrollZoom: number
}

export interface ReadingProgress {
  page: number
  total: number
  ratio: number
  updatedAt: number
}

export type ProgressMap = Record<string, ReadingProgress>

export interface ElectronAPI {
  pickLibraryFolder: () => Promise<string | null>
  pickLibraryFolders: () => Promise<string[]>
  scanLibrary: () => Promise<ScanResult>
  inspectComic: (folderPath: string) => Promise<ComicSummary>
  inspectComics: (folderPaths: string[]) => Promise<InspectComicsResult>
  getPathForFile: (file: unknown) => string
  getComic: (folderPath: string) => Promise<ComicDetail>
  getSettings: () => Promise<Settings>
  updateSettings: (patch: Partial<Settings>) => Promise<Settings>
  getProgress: () => Promise<ProgressMap>
  saveProgress: (folderPath: string, progress: ReadingProgress) => Promise<void>
  openFolder: (folderPath: string) => Promise<void>
  revealInFolder: (filePath: string) => Promise<void>
}
