import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUp,
  ClipboardPaste,
  Download,
  File,
  FilePlus2,
  FileText,
  Folder,
  FolderPlus,
  Pencil,
  RefreshCw,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import styles from './index.module.scss';

interface Entry {
  name: string;
  path: string;
  type: 'dir' | 'file';
  size: number;
  mtime: number;
  symlink: boolean;
}

interface Listing {
  root: string;
  path: string;
  entries: Entry[];
}

interface EditingFile {
  path: string;
  name: string;
  content: string;
  size: number;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(ms: number): string {
  if (!ms) return '';
  return new Date(ms).toLocaleString();
}

const FileManager: React.FC = () => {
  const [listing, setListing] = useState<Listing | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [cwd, setCwd] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<EditingFile | null>(null);
  const [dirty, setDirty] = useState(false);
  const [binaryPath, setBinaryPath] = useState<string | null>(null);
  const [newKind, setNewKind] = useState<'file' | 'dir' | null>(null);
  const [newName, setNewName] = useState('');
  const [rename, setRename] = useState<{ entry: Entry; value: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Entry | null>(null);
  const [pasteBoxOpen, setPasteBoxOpen] = useState(false);
  const pasteBoxRef = useRef<HTMLInputElement>(null);
  const uploadRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async (path: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/files/list?path=${encodeURIComponent(path)}`, {
        cache: 'no-store',
      });
      const data = (await res.json()) as Listing & { error?: string };
      if (!res.ok) throw new Error(data.error || `list failed (${res.status})`);
      setListing(data);
      setEntries(data.entries);
      setCwd(data.path);
      setEditing(null);
      setBinaryPath(null);
      setDirty(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load('');
  }, [load]);

  const openEntry = useCallback(
    async (entry: Entry) => {
      if (entry.type === 'dir') {
        await load(entry.path);
        return;
      }
      setError(null);
      setEditing(null);
      setBinaryPath(null);
      try {
        const res = await fetch(`/api/files/read?path=${encodeURIComponent(entry.path)}`, {
          cache: 'no-store',
        });
        const data = (await res.json()) as {
          content?: string;
          size?: number;
          error?: string;
        };
        if (res.status === 415) {
          setBinaryPath(entry.path);
          return;
        }
        if (!res.ok) throw new Error(data.error || `read failed (${res.status})`);
        setEditing({
          path: entry.path,
          name: entry.name,
          content: data.content ?? '',
          size: data.size ?? 0,
        });
        setDirty(false);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [load],
  );

  const save = useCallback(async () => {
    if (!editing) return;
    setError(null);
    try {
      const res = await fetch('/api/files/write', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: editing.path, content: editing.content }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || `save failed (${res.status})`);
      setDirty(false);
      await load(cwd);
      setEditing({
        path: editing.path,
        name: editing.name,
        content: editing.content,
        size: new Blob([editing.content]).size,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [cwd, editing, load]);

  const download = useCallback((path: string, name: string) => {
    const anchor = document.createElement('a');
    anchor.href = `/api/files/download?path=${encodeURIComponent(path)}`;
    anchor.download = name;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }, []);

  const create = useCallback(async () => {
    const name = newName.trim();
    if (!name || !newKind) return;
    setError(null);
    try {
      const path = cwd ? `${cwd}/${name}` : name;
      const res = await fetch(newKind === 'dir' ? '/api/files/mkdir' : '/api/files/write', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newKind === 'dir' ? { path } : { path, content: '' }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || `create failed (${res.status})`);
      setNewKind(null);
      setNewName('');
      await load(cwd);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [cwd, load, newKind, newName]);

  const renameEntry = useCallback(async () => {
    if (!rename) return;
    const name = rename.value.trim();
    if (!name || name === rename.entry.name) {
      setRename(null);
      return;
    }
    setError(null);
    try {
      const res = await fetch('/api/files/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: rename.entry.path, newName: name }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || `rename failed (${res.status})`);
      setRename(null);
      await load(cwd);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [cwd, load, rename]);

  const deleteEntry = useCallback(async () => {
    if (!confirmDelete) return;
    setError(null);
    try {
      const res = await fetch('/api/files/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: confirmDelete.path }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || `delete failed (${res.status})`);
      if (editing?.path === confirmDelete.path) setEditing(null);
      if (binaryPath === confirmDelete.path) setBinaryPath(null);
      const deletingCurrentDir =
        confirmDelete.type === 'dir' &&
        (cwd === confirmDelete.path || cwd.startsWith(`${confirmDelete.path}/`));
      const nextPath = deletingCurrentDir
        ? confirmDelete.path.split('/').slice(0, -1).join('/')
        : cwd;
      setConfirmDelete(null);
      await load(nextPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [binaryPath, confirmDelete, cwd, editing?.path, load]);

  const uploadFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      setError(null);
      try {
        for (const file of files) {
          const res = await fetch(
            `/api/files/upload?path=${encodeURIComponent(cwd)}&name=${encodeURIComponent(file.name)}`,
            { method: 'POST', body: file },
          );
          const data = (await res.json()) as { error?: string };
          if (!res.ok) throw new Error(data.error || `upload failed (${res.status})`);
        }
        await load(cwd);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [cwd, load],
  );

  const upload = useCallback(
    async (files: FileList) => {
      await uploadFiles(Array.from(files));
    },
    [uploadFiles],
  );

  const makePastedImageFile = useCallback((blob: Blob, index = 0): File => {
    const ext =
      blob.type === 'image/jpeg'
        ? 'jpg'
        : blob.type === 'image/webp'
          ? 'webp'
          : blob.type === 'image/gif'
            ? 'gif'
            : 'png';
    const d = new Date();
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(
      d.getDate(),
    ).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(
      2,
      '0',
    )}${String(d.getSeconds()).padStart(2, '0')}`;
    const suffix = index > 0 ? `-${index + 1}` : '';
    return new File([blob], `paste-${stamp}${suffix}.${ext}`, {
      type: blob.type || 'image/png',
    });
  }, []);

  const handlePasteEvent = useCallback(
    (e: ClipboardEvent | React.ClipboardEvent) => {
      const items = Array.from(e.clipboardData?.items ?? []);
      const imageFiles: File[] = [];
      for (const item of items) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) imageFiles.push(makePastedImageFile(blob, imageFiles.length));
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault();
        setPasteBoxOpen(false);
        void uploadFiles(imageFiles);
        return true;
      }
      return false;
    },
    [makePastedImageFile, uploadFiles],
  );

  // Support Ctrl+V / Cmd+V image paste anywhere inside the Files app
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        target !== pasteBoxRef.current &&
        (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')
      ) {
        return;
      }
      handlePasteEvent(e);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handlePasteEvent]);

  const handlePasteButton = useCallback(async () => {
    setError(null);
    // Try Clipboard API first (works on HTTPS / localhost)
    if (navigator.clipboard?.read) {
      try {
        const clipItems = await navigator.clipboard.read();
        const imageFiles: File[] = [];
        for (const item of clipItems) {
          const imgType = item.types.find((t) => t.startsWith('image/'));
          if (imgType) {
            const blob = await item.getType(imgType);
            imageFiles.push(makePastedImageFile(blob, imageFiles.length));
          }
        }
        if (imageFiles.length > 0) {
          await uploadFiles(imageFiles);
          return;
        }
      } catch {
        // Blocked on LAN HTTP — fall back seamlessly to the native paste input box below
      }
    }
    setPasteBoxOpen(true);
    window.setTimeout(() => pasteBoxRef.current?.focus(), 30);
  }, [makePastedImageFile, uploadFiles]);

  const segments = cwd.split('/').filter(Boolean);
  const parentPath = segments.slice(0, -1).join('/');
  const rootLabel = listing?.root || 'OpenRoom';

  return (
    <div
      className={styles.app}
      tabIndex={-1}
      data-testid="file-manager"
      onPaste={(e) => {
        handlePasteEvent(e);
      }}
      onDragOver={(e) => {
        e.preventDefault();
      }}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer?.files?.length) {
          void upload(e.dataTransfer.files);
        }
      }}
    >
      <div className={styles.toolbar}>
        <button
          type="button"
          className={styles.iconBtn}
          disabled={!cwd}
          onClick={() => void load(parentPath)}
          title="Up one folder"
        >
          <ArrowUp size={15} />
        </button>
        <div className={styles.breadcrumb}>
          <button type="button" onClick={() => void load('')} title="Repository root">
            {rootLabel}
          </button>
          {segments.map((segment, index) => (
            <React.Fragment key={`${segment}-${index}`}>
              <span>/</span>
              <button
                type="button"
                onClick={() => void load(segments.slice(0, index + 1).join('/'))}
              >
                {segment}
              </button>
            </React.Fragment>
          ))}
        </div>
        <button
          type="button"
          className={styles.iconBtn}
          onClick={() => void load(cwd)}
          title="Refresh"
        >
          <RefreshCw size={15} />
        </button>
        <button
          type="button"
          className={styles.btn}
          onClick={() => {
            setNewKind('dir');
            setNewName('');
          }}
        >
          <FolderPlus size={14} /> New folder
        </button>
        <button
          type="button"
          className={styles.btn}
          onClick={() => {
            setNewKind('file');
            setNewName('');
          }}
        >
          <FilePlus2 size={14} /> New file
        </button>
        <button type="button" className={styles.btn} onClick={() => uploadRef.current?.click()}>
          <Upload size={14} /> Upload
        </button>
        <button
          type="button"
          className={styles.btn}
          onClick={() => void handlePasteButton()}
          title="Paste image from clipboard (works on HTTP & mobile)"
          data-testid="files-paste-image-btn"
        >
          <ClipboardPaste size={14} /> Paste image
        </button>
        {pasteBoxOpen && (
          <input
            ref={pasteBoxRef}
            type="text"
            value=""
            onChange={() => {}}
            onPaste={(e) => {
              if (!handlePasteEvent(e)) {
                setError('No image found in clipboard.');
              }
            }}
            onBlur={() => setPasteBoxOpen(false)}
            placeholder="Long-press → Paste or Ctrl+V image here…"
            style={{
              width: 210,
              padding: '4px 8px',
              borderRadius: 6,
              border: '1px solid var(--cc-accent, #faea5f)',
              background: 'var(--cc-surface, rgba(255,255,255,0.08))',
              color: 'var(--cc-text, #fff)',
              fontSize: 12,
            }}
            data-testid="files-paste-input"
          />
        )}
        <input
          ref={uploadRef}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files?.length) void upload(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      {newKind && (
        <div className={styles.newRow}>
          <span>{newKind === 'dir' ? 'Folder name' : 'File name'}</span>
          <input
            autoFocus
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void create();
              if (e.key === 'Escape') setNewKind(null);
            }}
            placeholder={newKind === 'dir' ? 'new-folder' : 'new-file.txt'}
          />
          <button type="button" className={styles.btn} onClick={() => void create()}>
            Create
          </button>
          <button type="button" className={styles.iconBtn} onClick={() => setNewKind(null)}>
            <X size={14} />
          </button>
        </div>
      )}

      {error && <div className={styles.error}>{error}</div>}

      {editing ? (
        <div className={styles.editor}>
          <div className={styles.editorHeader}>
            <button type="button" className={styles.iconBtn} onClick={() => void load(cwd)}>
              <ArrowLeft size={15} /> Back
            </button>
            <span className={styles.editorName}>{editing.name}</span>
            <span className={styles.editorMeta}>
              {dirty ? 'Modified' : formatSize(editing.size)}
            </span>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => download(editing.path, editing.name)}
              title="Download"
            >
              <Download size={15} />
            </button>
            <button
              type="button"
              className={styles.btn}
              disabled={!dirty}
              onClick={() => void save()}
            >
              <Save size={14} /> Save
            </button>
          </div>
          <textarea
            className={styles.textarea}
            value={editing.content}
            spellCheck={false}
            onChange={(e) => {
              setEditing({ ...editing, content: e.target.value });
              setDirty(true);
            }}
          />
        </div>
      ) : binaryPath ? (
        <div className={styles.binary}>
          <File size={28} />
          <div>This file is binary or too large to edit.</div>
          <div className={styles.binaryActions}>
            <button
              type="button"
              className={styles.btn}
              onClick={() => download(binaryPath, binaryPath.split('/').pop() || 'file')}
            >
              <Download size={14} /> Download
            </button>
            <button type="button" className={styles.btn} onClick={() => setBinaryPath(null)}>
              Back
            </button>
          </div>
        </div>
      ) : (
        <div className={styles.list}>
          <div className={styles.listHeader}>
            <span>Name</span>
            <span>Size</span>
            <span>Modified</span>
            <span />
          </div>
          {loading ? (
            <div className={styles.empty}>Loading…</div>
          ) : entries.length === 0 ? (
            <div className={styles.empty}>This folder is empty.</div>
          ) : (
            entries.map((entry) => (
              <div key={entry.path} className={styles.row} onClick={() => void openEntry(entry)}>
                <div className={styles.nameCell}>
                  {entry.type === 'dir' ? (
                    <Folder size={16} className={styles.folderIcon} />
                  ) : (
                    <FileText size={16} className={styles.fileIcon} />
                  )}
                  {rename?.entry.path === entry.path ? (
                    <input
                      autoFocus
                      className={styles.renameInput}
                      value={rename.value}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => setRename({ ...rename, value: e.target.value })}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === 'Enter') void renameEntry();
                        if (e.key === 'Escape') setRename(null);
                      }}
                      onBlur={() => setRename(null)}
                    />
                  ) : (
                    <span className={styles.name}>{entry.name}</span>
                  )}
                  {entry.symlink && <span className={styles.symlink}>link</span>}
                </div>
                <span className={styles.size}>
                  {entry.type === 'dir' ? '—' : formatSize(entry.size)}
                </span>
                <span className={styles.mtime}>{formatDate(entry.mtime)}</span>
                <div className={styles.rowActions} onClick={(e) => e.stopPropagation()}>
                  {entry.type === 'file' && (
                    <button
                      type="button"
                      className={styles.iconBtn}
                      onClick={() => download(entry.path, entry.name)}
                      title="Download"
                    >
                      <Download size={14} />
                    </button>
                  )}
                  <button
                    type="button"
                    className={styles.iconBtn}
                    onClick={() => setRename({ entry, value: entry.name })}
                    title="Rename"
                  >
                    <Pencil size={14} />
                  </button>
                  <button
                    type="button"
                    className={`${styles.iconBtn} ${styles.deleteBtn}`}
                    onClick={() => setConfirmDelete(entry)}
                    title="Delete"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {confirmDelete && (
        <div className={styles.modalOverlay} data-testid="file-delete-confirm">
          <div className={styles.modal}>
            <div className={styles.modalTitle}>Delete “{confirmDelete.name}”?</div>
            <div className={styles.modalText}>
              {confirmDelete.type === 'dir'
                ? 'This removes the folder and everything inside it. This cannot be undone.'
                : 'This cannot be undone.'}
            </div>
            <div className={styles.modalActions}>
              <button type="button" className={styles.btn} onClick={() => setConfirmDelete(null)}>
                Cancel
              </button>
              <button
                type="button"
                className={styles.dangerBtn}
                onClick={() => void deleteEntry()}
                data-testid="file-delete-confirm-yes"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default FileManager;
