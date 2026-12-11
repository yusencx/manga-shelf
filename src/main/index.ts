import { app, BrowserWindow, Menu, nativeTheme, protocol } from 'electron'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmdirSync
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { registerImageProtocol } from './image-protocol'
import { registerIpcHandlers } from './ipc'
import { createStores } from './store'

// 便携模式：所有可写数据都放在应用同目录的 data 文件夹，不写系统用户目录。
const legacyUserDataDir = join(app.getPath('appData'), app.getName())
const appBaseDir = app.isPackaged ? dirname(app.getPath('exe')) : app.getAppPath()
const dataDir = process.env.MANGASHELF_USER_DATA
  ? resolve(process.env.MANGASHELF_USER_DATA)
  : join(appBaseDir, 'data')

mkdirSync(dataDir, { recursive: true })

function removeEmptyLegacyDataDir(): void {
  try {
    if (
      existsSync(legacyUserDataDir) &&
      readdirSync(legacyUserDataDir).length === 0
    ) {
      rmdirSync(legacyUserDataDir)
    }
  } catch {
    // 目录被占用或非空时忽略
  }
}

// 首次升级时把旧的设置/进度复制进来，避免用户重新配置书架。
for (const name of ['settings.json', 'progress.json', 'scan-cache.json']) {
  const source = join(legacyUserDataDir, name)
  const target = join(dataDir, name)
  if (source === target || existsSync(target) || !existsSync(source)) continue
  try {
    copyFileSync(source, target)
  } catch (error) {
    console.warn(`[data] 迁移 ${name} 失败`, error)
  }
}

app.setPath('userData', dataDir)
app.setPath('sessionData', dataDir)

const tempDir = join(dataDir, 'temp')
const logsDir = join(dataDir, 'logs')
const crashDumpsDir = join(dataDir, 'crashDumps')
for (const dir of [tempDir, logsDir, crashDumpsDir]) {
  mkdirSync(dir, { recursive: true })
}
app.setPath('temp', tempDir)
app.setPath('logs', logsDir)
app.setPath('crashDumps', crashDumpsDir)
removeEmptyLegacyDataDir()

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'comic',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
])

let mainWindow: BrowserWindow | null = null

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: '#0b0d10',
    title: '漫画书架',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false
    }
  })

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  mainWindow.webContents.setVisualZoomLevelLimits(1, 1).catch(() => undefined)

  mainWindow.webContents.on('will-navigate', (event, url) => {
    const currentUrl = mainWindow?.webContents.getURL()
    const devServerUrl = process.env.ELECTRON_RENDERER_URL
    const isDevNavigation = Boolean(devServerUrl && url.startsWith(devServerUrl))
    if (url !== currentUrl && !isDevNavigation) {
      event.preventDefault()
    }
  })

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || app.isPackaged) return
    const isDevToolsShortcut =
      input.key === 'F12' ||
      (input.control && input.shift && input.key.toLowerCase() === 'i')
    if (isDevToolsShortcut) {
      mainWindow?.webContents.toggleDevTools()
      event.preventDefault()
    }
  })

  const devServerUrl = process.env.ELECTRON_RENDERER_URL
  if (devServerUrl) {
    void mainWindow.loadURL(devServerUrl)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

const gotSingleInstanceLock = app.requestSingleInstanceLock()

if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (event) => {
      event.preventDefault()
    })
  })

  app
    .whenReady()
    .then(async () => {
      removeEmptyLegacyDataDir()
      app.setAppUserModelId('com.local.mangashelf')
      nativeTheme.themeSource = 'dark'
      Menu.setApplicationMenu(null)

      const stores = await createStores()
      registerImageProtocol(stores)
      registerIpcHandlers(stores, () => mainWindow)
      createWindow()

      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow()
      })
    })
    .catch((error) => {
      console.error('[main] 启动失败', error)
      app.quit()
    })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('will-quit', () => {
    removeEmptyLegacyDataDir()
  })
}
