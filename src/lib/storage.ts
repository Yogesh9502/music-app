let rootPromise: Promise<FileSystemDirectoryHandle> | null = null;

function root() {
  if (!rootPromise) rootPromise = navigator.storage.getDirectory();
  return rootPromise;
}

export async function saveAudio(id: string, blob: Blob) {
  const dir = await root();
  const fh = await dir.getFileHandle(`${id}.audio`, { create: true });
  const w = await fh.createWritable();
  await w.write(blob);
  await w.close();
}

export async function getAudioBlob(id: string): Promise<Blob> {
  const dir = await root();
  const fh = await dir.getFileHandle(`${id}.audio`);
  return fh.getFile();
}

export async function loadAudioURL(id: string): Promise<string> {
  const dir = await root();
  const fh = await dir.getFileHandle(`${id}.audio`);
  const file = await fh.getFile();
  return URL.createObjectURL(file);
}

export async function deleteAudio(id: string) {
  const dir = await root();
  await dir.removeEntry(`${id}.audio`);
}

export async function getStorageEstimate() {
  const est = await navigator.storage.estimate();
  return { used: est.usage ?? 0, quota: est.quota ?? 0 };
}
export async function getAudioStorageUsage(ids: string[]): Promise<number> {
  const dir = await root();
  let total = 0;
  for (const id of ids) {
    try {
      const handle = await dir.getFileHandle(`${id}.audio`);
      const file = await handle.getFile();
      total += file.size;
    } catch {
      // A missing audio file should not prevent the rest of the storage report.
    }
  }
  return total;
}
