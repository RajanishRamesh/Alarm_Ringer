const DB_NAME = 'mail-ringer-db';
const DB_VERSION = 1;
const STORE_NAME = 'ringtones';
const CUSTOM_KEY = 'custom';
export const MAX_RINGTONE_BYTES = 5 * 1024 * 1024; // 5 MB

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

export async function saveCustomRingtone(file) {
  if (!file) {
    throw new Error('No file selected.');
  }
  if (file.size > MAX_RINGTONE_BYTES) {
    throw new Error('File is too large. Maximum allowed size is 5 MB.');
  }
  if (file.type && !file.type.startsWith('audio/')) {
    throw new Error('Please select a valid audio file (MP3, WAV, OGG, M4A).');
  }

  const buffer = await file.arrayBuffer();
  const record = {
    name: file.name || 'custom-ringtone',
    mimeType: file.type || 'audio/mpeg',
    size: file.size,
    buffer,
    updatedAt: Date.now()
  };

  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record, CUSTOM_KEY);
    tx.oncomplete = () => {
      db.close();
      resolve({ name: record.name, size: record.size, mimeType: record.mimeType });
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed to save ringtone'));
    };
  });
}

export async function getCustomRingtone() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(CUSTOM_KEY);
    req.onsuccess = () => {
      db.close();
      resolve(req.result || null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error || new Error('Failed to load ringtone'));
    };
  });
}

export async function deleteCustomRingtone() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(CUSTOM_KEY);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('Failed to delete ringtone'));
    };
  });
}
