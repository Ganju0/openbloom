import React, { useEffect, useRef, useState } from 'react';
import { Plus, Trash2, Upload, Star, Link2, Check, Images } from 'lucide-react';
import {
  PERSONAS_CHANGED_EVENT,
  loadPersonas,
  loadPersonasSync,
  savePersonas,
  type PersonaCollection,
  type PersonaConfig,
} from '@/lib/personaManager';
import { saveCharacterImage } from '@/lib/characterImport';
import type { CharacterConfig } from '@/lib/characterManager';
import MediaPickerModal from '@/components/MediaPickerModal';
import styles from './panel.module.scss';

function uid(): string {
  return `persona-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

interface PersonasTabProps {
  activeCharacter: CharacterConfig;
}

const PersonasTab: React.FC<PersonasTabProps> = ({ activeCharacter }) => {
  const [collection, setCollection] = useState<PersonaCollection>(() => loadPersonasSync());
  const [editing, setEditing] = useState<PersonaConfig | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void loadPersonas().then(setCollection);
    const handler = (e: Event) => {
      const next = (e as CustomEvent<PersonaCollection>).detail;
      if (next) setCollection(next);
    };
    window.addEventListener(PERSONAS_CHANGED_EVENT, handler);
    return () => window.removeEventListener(PERSONAS_CHANGED_EVENT, handler);
  }, []);

  const persist = (next: PersonaCollection) => {
    setCollection(next);
    void savePersonas(next);
  };

  const handleNew = () => {
    setEditing({
      id: uid(),
      name: '',
      avatarUrl: '',
      description: '',
      position: 'after_char',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  };

  const handleSaveDraft = () => {
    if (!editing || !editing.name.trim()) return;
    const saved: PersonaConfig = {
      ...editing,
      name: editing.name.trim(),
      avatarUrl: editing.avatarUrl?.trim() || undefined,
      description: editing.description.trim(),
      updatedAt: Date.now(),
    };
    const exists = collection.items.some((p) => p.id === saved.id);
    const items = exists
      ? collection.items.map((p) => (p.id === saved.id ? saved : p))
      : [saved, ...collection.items];
    const defaultPersonaId = collection.defaultPersonaId ?? saved.id;
    persist({ ...collection, defaultPersonaId, items });
    setEditing(null);
  };

  const handleDelete = (id: string) => {
    const items = collection.items.filter((p) => p.id !== id);
    const bindings = { ...collection.characterBindings };
    for (const [k, v] of Object.entries(bindings)) {
      if (v === id) delete bindings[k];
    }
    const defaultPersonaId =
      collection.defaultPersonaId === id ? (items[0]?.id ?? null) : collection.defaultPersonaId;
    persist({ defaultPersonaId, characterBindings: bindings, items });
  };

  const handleSetDefault = (id: string) => {
    persist({
      ...collection,
      defaultPersonaId: collection.defaultPersonaId === id ? null : id,
    });
  };

  const handleToggleBindToActiveChar = (id: string) => {
    const bindings = { ...collection.characterBindings };
    if (bindings[activeCharacter.id] === id) {
      delete bindings[activeCharacter.id];
    } else {
      bindings[activeCharacter.id] = id;
    }
    persist({ ...collection, characterBindings: bindings });
  };

  const handleUploadAvatar = async (file: File) => {
    if (!editing) return;
    setUploading(true);
    setUploadError(null);
    try {
      const url = await saveCharacterImage(file, 'persona-avatars', 'avatar');
      setEditing((prev) => (prev ? { ...prev, avatarUrl: url } : prev));
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
    }
  };

  if (editing) {
    return (
      <>
        <div className={styles.panelBody} data-testid="persona-editor">
          <div className={styles.field}>
            <label className={styles.label}>Persona Name (used as {'{{user}}'})</label>
            <input
              className={styles.input}
              value={editing.name}
              onChange={(e) => setEditing({ ...editing, name: e.target.value })}
              placeholder="e.g. Alex"
              data-testid="persona-name-input"
            />
          </div>
          <div className={styles.field}>
            <label className={styles.label}>Avatar URL or Upload</label>
            {editing.avatarUrl && (
              <div className={styles.avatarPreview}>
                <img src={editing.avatarUrl} alt="" className={styles.avatarImg} />
              </div>
            )}
            <div className={styles.uploadRow}>
              <input
                className={styles.input}
                value={editing.avatarUrl || ''}
                onChange={(e) => setEditing({ ...editing, avatarUrl: e.target.value })}
                placeholder="Optional image URL"
                data-testid="persona-avatar-input"
              />
              <button
                type="button"
                className={styles.addBtn}
                onClick={() => setPickerOpen(true)}
                disabled={uploading}
                data-testid="persona-avatar-album-pick"
              >
                <Images size={14} /> Album
              </button>
              <button
                type="button"
                className={styles.addBtn}
                onClick={() => fileRef.current?.click()}
                disabled={uploading}
              >
                <Upload size={14} /> {uploading ? 'Uploading…' : 'Upload'}
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleUploadAvatar(file);
                  e.target.value = '';
                }}
              />
            </div>
            {uploadError && <p className={styles.uploadError}>{uploadError}</p>}
          </div>
          <div className={styles.field}>
            <label className={styles.label}>Persona Description (injected into prompts)</label>
            <textarea
              className={styles.textarea}
              rows={5}
              value={editing.description}
              onChange={(e) => setEditing({ ...editing, description: e.target.value })}
              placeholder="Who you are in this chat (appearance, background, preferences)…"
              data-testid="persona-desc-input"
            />
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 8 }}>
            <button type="button" className={styles.cancelBtn} onClick={() => setEditing(null)}>
              Cancel
            </button>
            <button
              type="button"
              className={styles.saveBtn}
              onClick={handleSaveDraft}
              disabled={!editing.name.trim()}
              data-testid="persona-save-btn"
            >
              <Check size={14} /> Save Persona
            </button>
          </div>
        </div>
        <MediaPickerModal
          open={pickerOpen}
          title="Choose Persona Avatar"
          accept="image"
          currentUrl={editing.avatarUrl}
          onSelect={(url) => setEditing((prev) => (prev ? { ...prev, avatarUrl: url } : prev))}
          onClose={() => setPickerOpen(false)}
        />
      </>
    );
  }

  const boundId = collection.characterBindings[activeCharacter.id];

  return (
    <div className={styles.panelBody} data-testid="personas-tab">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          marginBottom: 10,
        }}
      >
        <span style={{ fontSize: 12, opacity: 0.72 }}>
          Your user personas inject {'{{user}}'} + description into prompts and show your avatar on
          chat bubbles.
        </span>
        <button
          type="button"
          className={styles.saveBtn}
          onClick={handleNew}
          data-testid="persona-add-btn"
        >
          <Plus size={14} /> New Persona
        </button>
      </div>

      <div className={styles.listView}>
        {collection.items.length === 0 && (
          <div className={styles.emptyList}>
            No personas yet. Click <strong>New Persona</strong> to create one.
          </div>
        )}
        {collection.items.map((p) => {
          const isDefault = collection.defaultPersonaId === p.id;
          const isBound = boundId === p.id;
          return (
            <div
              key={p.id}
              className={`${styles.listItem} ${isBound || isDefault ? styles.active : ''}`}
              data-testid={`persona-item-${p.id}`}
            >
              <div className={styles.listItemAvatar}>
                {p.avatarUrl ? (
                  <img src={p.avatarUrl} alt={p.name} />
                ) : (
                  <span>{p.name.charAt(0).toUpperCase()}</span>
                )}
              </div>
              <div className={styles.listItemInfo} onClick={() => setEditing(p)}>
                <div className={styles.listItemName}>
                  {p.name}
                  {isDefault && (
                    <span style={{ marginLeft: 6, fontSize: 10, opacity: 0.75 }}>(Default)</span>
                  )}
                  {isBound && (
                    <span style={{ marginLeft: 6, fontSize: 10, color: 'var(--cc-accent)' }}>
                      (Locked to {activeCharacter.character_name})
                    </span>
                  )}
                </div>
                {p.description && (
                  <div className={styles.listItemDesc}>{p.description.slice(0, 90)}</div>
                )}
              </div>
              <button
                type="button"
                className={styles.listItemBtn}
                onClick={() => handleSetDefault(p.id)}
                title={isDefault ? 'Unset default persona' : 'Set as default persona'}
                data-testid={`persona-default-${p.id}`}
              >
                <Star size={13} fill={isDefault ? 'currentColor' : 'none'} />
              </button>
              <button
                type="button"
                className={styles.listItemBtn}
                onClick={() => handleToggleBindToActiveChar(p.id)}
                title={
                  isBound
                    ? `Unlock from ${activeCharacter.character_name}`
                    : `Lock to ${activeCharacter.character_name}`
                }
                data-testid={`persona-bind-${p.id}`}
              >
                <Link2 size={13} />
              </button>
              <button
                type="button"
                className={styles.listItemBtn}
                onClick={() => setEditing(p)}
                title="Edit persona"
              >
                Edit
              </button>
              <button
                type="button"
                className={styles.listItemBtn}
                onClick={() => handleDelete(p.id)}
                title="Delete persona"
              >
                <Trash2 size={13} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default PersonasTab;
