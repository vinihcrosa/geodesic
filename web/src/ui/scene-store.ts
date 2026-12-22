/** What the list shows about a stored scene. */
export interface StoredScene {
  readonly id: number;
  readonly name: string;
  /** When it was saved, as an ISO date. */
  readonly saved: string;
  /** Julian day of the simulation. */
  readonly date: number;
}

const ENTRIES = 'entries';
const FILES = 'files';
const UNAVAILABLE = 'This browser does not keep scenes for the page. Save the scene as a file';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error(UNAVAILABLE));
    try {
      const request = indexedDB.open('geodesic', 1);
      request.onupgradeneeded = () => {
        // Files are large, and the list does not need them.
        request.result.createObjectStore(ENTRIES, { keyPath: 'id', autoIncrement: true });
        request.result.createObjectStore(FILES);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = request.onblocked = fail;
    } catch {
      fail();
    }
  });
}

/** Runs some requests, and waits until all of them are safe on the disk. */
async function transact<T>(
  mode: IDBTransactionMode,
  action: (transaction: IDBTransaction) => IDBRequest<T>,
): Promise<T> {
  const database = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction([ENTRIES, FILES], mode);
      const request = action(transaction);
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = transaction.onabort = () =>
        reject(
          new Error(
            transaction.error?.name === 'QuotaExceededError'
              ? 'There is no room for more scenes. Delete one, or save this one as a file'
              : UNAVAILABLE,
          ),
        );
    });
  } finally {
    database.close();
  }
}

/** The scenes that this browser keeps, from the newest one. */
export async function listScenes(): Promise<readonly StoredScene[]> {
  const entries = await transact('readonly', (transaction) =>
    transaction.objectStore(ENTRIES).getAll(),
  );
  return (entries as StoredScene[]).reverse();
}

export async function storeScene(entry: Omit<StoredScene, 'id'>, file: string): Promise<void> {
  await transact('readwrite', (transaction) => {
    const request = transaction.objectStore(ENTRIES).add(entry);
    request.onsuccess = () => transaction.objectStore(FILES).add(file, request.result);
    return request;
  });
}

export async function readStoredScene(id: number): Promise<string> {
  const file: unknown = await transact('readonly', (transaction) =>
    transaction.objectStore(FILES).get(id),
  );
  if (typeof file !== 'string') throw new Error('This scene does not exist anymore');
  return file;
}

export async function deleteScene(id: number): Promise<void> {
  await transact('readwrite', (transaction) => {
    transaction.objectStore(FILES).delete(id);
    return transaction.objectStore(ENTRIES).delete(id);
  });
}
