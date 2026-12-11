import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { ElectronAPI, ReadingProgress, Settings } from '@shared/types'

const api: ElectronAPI = {
  pickShelfFolders: () => ipcRenderer.invoke('library:pickShelves'),
  pickLibraryFolders: () => ipcRenderer.invoke('library:pickMany'),
  expandShelfRoots: (folderPaths: string[]) =>
    ipcRenderer.invoke('library:expandShelfRoots', folderPaths),
  scanLibrary: (force?: boolean) => ipcRenderer.invoke('library:scan', force === true),
  getCachedScan: () => ipcRenderer.invoke('library:cachedScan'),
  inspectComic: (folderPath: string) => ipcRenderer.invoke('library:inspectComic', folderPath),
  inspectComics: (folderPaths: string[]) =>
    ipcRenderer.invoke('library:inspectComics', folderPaths),
  getPathForFile: (file: unknown) =>
    webUtils.getPathForFile(file as Parameters<typeof webUtils.getPathForFile>[0]),
  getComic: (folderPath: string) => ipcRenderer.invoke('library:getComic', folderPath),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch: Partial<Settings>) => ipcRenderer.invoke('settings:update', patch),
  getProgress: () => ipcRenderer.invoke('progress:get'),
  saveProgress: (folderPath: string, progress: ReadingProgress) =>
    ipcRenderer.invoke('progress:save', folderPath, progress),
  resetProgress: () => ipcRenderer.invoke('progress:reset'),
  openFolder: (folderPath: string) => ipcRenderer.invoke('shell:openFolder', folderPath),
  revealInFolder: (filePath: string) => ipcRenderer.invoke('shell:reveal', filePath)
}

contextBridge.exposeInMainWorld('mangaShelf', api)
