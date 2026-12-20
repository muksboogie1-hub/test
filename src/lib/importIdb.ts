import type { Candle } from '@/src/shared/candleUtils'
import type { DatasetMeta } from '@/src/lib/csvImporter'

const DB_NAME = 'boogie_replay_offline_db'
const DB_VERSION = 1

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'))
      return
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('metas')) {
        db.createObjectStore('metas', { keyPath: 'id' })
      }
      if (!db.objectStoreNames.contains('candles')) {
        db.createObjectStore('candles', { keyPath: 'id' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('Failed to open local database.'))
  })
}

export async function saveDataset(meta: DatasetMeta, candles: Candle[]): Promise<boolean> {
  try {
    const db = await openDb()
    return await new Promise((resolve) => {
      const tx = db.transaction(['metas', 'candles'], 'readwrite')
      tx.objectStore('metas').put(meta)
      tx.objectStore('candles').put({ id: meta.id, candles })
      tx.oncomplete = () => resolve(true)
      tx.onerror = () => resolve(false)
      tx.onabort = () => resolve(false)
    })
  } catch {
    return false
  }
}

export async function updateDatasetMeta(meta: DatasetMeta): Promise<boolean> {
  try {
    const db = await openDb()
    return await new Promise((resolve) => {
      const tx = db.transaction(['metas'], 'readwrite')
      tx.objectStore('metas').put(meta)
      tx.oncomplete = () => resolve(true)
      tx.onerror = () => resolve(false)
    })
  } catch {
    return false
  }
}

export async function listDatasetMetas(): Promise<DatasetMeta[]> {
  try {
    const db = await openDb()
    return await new Promise((resolve) => {
      const tx = db.transaction('metas', 'readonly')
      const req = tx.objectStore('metas').getAll()
      req.onsuccess = () => {
        const list = (req.result as DatasetMeta[]) || []
        list.sort((a, b) => Date.parse(b.importedAt || '') - Date.parse(a.importedAt || ''))
        resolve(list)
      }
      req.onerror = () => resolve([])
    })
  } catch {
    return []
  }
}

export async function loadDatasetCandles(id: string): Promise<Candle[]> {
  try {
    const db = await openDb()
    return await new Promise((resolve) => {
      const tx = db.transaction('candles', 'readonly')
      const req = tx.objectStore('candles').get(id)
      req.onsuccess = () => {
        const rec = req.result as { candles?: Candle[] } | undefined
        resolve(Array.isArray(rec?.candles) ? rec.candles : [])
      }
      req.onerror = () => resolve([])
    })
  } catch {
    return []
  }
}

export async function deleteDataset(id: string): Promise<boolean> {
  try {
    const db = await openDb()
    return await new Promise((resolve) => {
      const tx = db.transaction(['metas', 'candles'], 'readwrite')
      tx.objectStore('metas').delete(id)
      tx.objectStore('candles').delete(id)
      tx.oncomplete = () => resolve(true)
      tx.onerror = () => resolve(false)
    })
  } catch {
    return false
  }
}
