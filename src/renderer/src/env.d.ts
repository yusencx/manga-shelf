import type { ElectronAPI } from '@shared/types'

declare global {
  interface Window {
    mangaShelf: ElectronAPI
  }
}

export {}
