export type MaterialFile = { file: File; path: string };
export type Scan = { files: MaterialFile[]; skipped: string[] };
export const accepted = '.pdf,.png,.jpg,.jpeg,.webp,.ipynb,.json,.md,.txt';
const extensions = new Set(accepted.split(','));
const ignored = /(^|\/)(\.[^/]+|__MACOSX|node_modules)(\/|$)/i;

function collect(scan: Scan, file: File, path: string) {
  const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
  if (ignored.test(path)) scan.skipped.push(`${path}: hidden or system file`);
  else if (!extensions.has(ext)) scan.skipped.push(`${path}: ${/\.(pptx?|docx?|key|odp)$/i.test(path) ? 'export to PDF first' : 'unsupported format'}`);
  else if (!file.size) scan.skipped.push(`${path}: empty file`);
  else scan.files.push({ file, path });
}

export function selectedFiles(files: FileList | File[]): Scan {
  const scan: Scan = { files: [], skipped: [] };
  for (const file of Array.from(files)) collect(scan, file, file.webkitRelativePath || file.name);
  return scan;
}

export async function droppedFiles(data: DataTransfer): Promise<Scan> {
  // The browser revokes access to the drag data store after the drop handler returns.
  const entries = Array.from(data.items || []).filter(i => i.kind === 'file').map(i => ({
    entry: i.webkitGetAsEntry?.(), file: i.getAsFile(),
  }));
  if (!entries.some(item => item.entry)) return selectedFiles(data.files);
  const scan: Scan = { files: [], skipped: [] };
  async function visit(entry: FileSystemEntry, parent = ''): Promise<void> {
    const path = parent + entry.name;
    if (ignored.test(path)) { scan.skipped.push(`${path}: hidden or system item`); return; }
    try {
      if (entry.isDirectory) {
        const reader = (entry as FileSystemDirectoryEntry).createReader();
        // A single read may contain only the first 100 entries.
        for (;;) {
          const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
          if (!batch.length) break;
          for (const child of batch) await visit(child, `${path}/`);
        }
      } else {
        const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
        collect(scan, file, path);
      }
    } catch { scan.skipped.push(`${path}: could not read`); }
  }
  for (const { entry, file } of entries) {
    if (entry) await visit(entry);
    else if (file) collect(scan, file, file.name);
    else scan.skipped.push('Unreadable item');
  }
  return scan;
}
