import { useEffect, useMemo, useRef, useState } from 'react';
import type { Profile } from '../lib/types';
import {
  dynamicShopFrameItems,
  frameCatalogItems,
  onDynamicShopFramesChange,
  setDynamicShopFrames,
  type AccessoryItem,
} from '../lib/accessories';
import {
  SHOP_FRAME_DAYS,
  applyShopFrameOverrides,
  artOfDraft,
  checkFrameArtFile,
  discardShopFrameDraft,
  isAppFrameImageUrl,
  loadShopFrameDrafts,
  loadShopFrameOverrides,
  newSlotIdForName,
  panelSourceFrames,
  priceTableFor,
  publishShopFrameDraft,
  saveShopFrameDraft,
  saveShopFrameOverride,
  shopAdminAccess,
  shopDraftEquals,
  shopFrameArtChanged,
  staticShopFrames,
  validateShopFrameDraft,
  type ShopFrameDraft,
  type ShopFrameOverride,
  type ShopFrameServerDraft,
} from '../lib/shopFrames';
import { uploadFailureMessage, uploadImageDetailed } from '../lib/cloudinary';
import { AvatarBadge, Icon } from './icons';
import { safeImageUrl } from '../lib/wireGuard';
import './admin-shop-frames.css';

/**
 * Aba Loja do painel /pn (variante A): vitrine de molduras da loja.
 * Trocar por moldura do painel, subir moldura pronta do celular,
 * arquivar/restaurar, preço de 7 dias + prazos, prévia na foto real.
 * UID 1 edita e é o único que lê rascunho; UID 2/3 só veem a vitrine
 * publicada e as prévias (servidor repete a trava, migração 097).
 * Regras Gabriel 2026-12-23: arte nova NÃO muda quem já comprou (só
 * compra nova); arquivado pode ser renovado por quem já tem; rascunho
 * fica guardado no servidor (autosave) e publicar sai do rascunho.
 */

type ArtMode = 'current' | 'panel' | 'upload';

interface EditorState {
  slotId: string;
  isNew: boolean;
  /** Slot travado depois do 1º rascunho guardado (renomear não orfana). */
  draftSlotId: string | null;
  /** Rascunho do servidor em edição (admin_shop_draft_*, só UID 1). */
  draftId: number | null;
  /** Editor aberto a partir de rascunho do servidor. */
  fromDraft: boolean;
  name: string;
  desc: string;
  artMode: ArtMode;
  sourceFrameId: string;
  imageUrl: string | null;
  localPreviewUrl: string | null;
  price7: string;
  durations: number[];
  hidden: boolean;
  frameScale: number;
  frameCenter: [number, number];
}

function editorFromItem(item: AccessoryItem, override?: ShopFrameOverride): EditorState {
  return {
    slotId: item.id,
    isNew: false,
    draftSlotId: null,
    draftId: null,
    fromDraft: false,
    name: item.name,
    desc: item.desc,
    artMode: override?.sourceFrameId ? 'panel' : override?.imageUrl ? 'upload' : 'current',
    sourceFrameId: override?.sourceFrameId ?? panelSourceFrames()[0]?.id ?? '',
    imageUrl: override?.imageUrl ?? null,
    localPreviewUrl: null,
    price7: String(item.price7 ?? (item.unlock.type === 'shop' ? item.unlock.price * 4 : 100)),
    durations: item.durations ?? [...SHOP_FRAME_DAYS],
    hidden: Boolean(item.shopHidden),
    frameScale: item.frameScale ?? 160,
    frameCenter: item.frameCenter ?? [50, 50],
  };
}

function editorFromDraft(draft: ShopFrameServerDraft, isNew: boolean): EditorState {
  return {
    slotId: draft.slotId,
    isNew,
    draftSlotId: draft.slotId,
    draftId: draft.draftId,
    fromDraft: true,
    name: draft.name,
    desc: draft.desc,
    artMode: draft.sourceFrameId ? 'panel' : draft.imageUrl ? 'upload' : 'current',
    sourceFrameId: draft.sourceFrameId ?? panelSourceFrames()[0]?.id ?? '',
    imageUrl: draft.imageUrl,
    localPreviewUrl: null,
    price7: draft.price7 ? String(draft.price7) : '',
    durations: draft.durations,
    hidden: draft.hidden,
    frameScale: draft.frameScale,
    frameCenter: draft.frameCenter,
  };
}

type DraftStatus =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved'; at: string }
  | { kind: 'error'; message: string };

export default function AdminShopFrames({ me, showNotice }: {
  me: Profile;
  showNotice: (msg: string) => void;
}) {
  const access = shopAdminAccess(me.uid);
  const canEdit = access === 'edit';
  const [serverState, setServerState] = useState<'loading' | 'server' | 'missing' | 'failed'>('loading');
  const [overrides, setOverrides] = useState<ShopFrameOverride[]>([]);
  const [catalog, setCatalog] = useState<AccessoryItem[]>(() =>
    frameCatalogItems().filter((i) => i.unlock.type === 'shop'));
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [confirmHide, setConfirmHide] = useState(false);
  const [drafts, setDrafts] = useState<ShopFrameServerDraft[]>([]);
  const [draftStatus, setDraftStatus] = useState<DraftStatus>({ kind: 'idle' });
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // Foto do editor ao abrir: autosave só depois de mexer de verdade
  // (abrir a vitrine não cria rascunho igual ao publicado).
  const initialDraftRef = useRef<string>('');
  const [previewDark, setPreviewDark] = useState(true);
  const fileRef = useRef<HTMLInputElement>(null);
  // Prévia injeta o item temporário no registro: a tela precisa
  // re-renderizar quando ele entra, senão mostra a arte antiga.
  const [registryTick, setRegistryTick] = useState(0);
  useEffect(() => onDynamicShopFramesChange(() => setRegistryTick((n) => n + 1)), []);

  const refreshCatalog = (rows: ShopFrameOverride[]) => {
    applyShopFrameOverrides(rows);
    setCatalog(frameCatalogItems().filter((i) => i.unlock.type === 'shop'));
  };

  useEffect(() => {
    let alive = true;
    void loadShopFrameOverrides().then((loaded) => {
      if (!alive) return;
      if (loaded.status === 'server') {
        setServerState('server');
        setOverrides(loaded.overrides);
        refreshCatalog(loaded.overrides);
      } else {
        setServerState(loaded.status);
      }
    });
    // Rascunho é só do UID 1: UID 2/3 nem chamam a RPC (o servidor
    // recusaria) e a tela deles é a vitrine publicada + prévias.
    if (canEdit) {
      void loadShopFrameDrafts().then((loaded) => {
        if (alive && loaded.status === 'server') setDrafts(loaded.drafts);
      });
    }
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const overrideBySlot = useMemo(
    () => new Map(overrides.map((o) => [o.slotId, o])),
    [overrides],
  );
  const panelFrames = panelSourceFrames();

  const draftBySlot = useMemo(
    () => new Map(drafts.map((d) => [d.slotId, d])),
    [drafts],
  );

  const openEditor = (item: AccessoryItem) => {
    setError('');
    setConfirmHide(false);
    setConfirmPublish(false);
    setConfirmDiscard(false);
    setDraftStatus({ kind: 'idle' });
    const draft = draftBySlot.get(item.id);
    const next = draft
      ? editorFromDraft(draft, false)
      : editorFromItem(item, overrideBySlot.get(item.id));
    setEditor(next);
    initialDraftRef.current = JSON.stringify(draftFromState(next));
  };

  const openDraft = (draft: ShopFrameServerDraft) => {
    setError('');
    setConfirmHide(false);
    setConfirmPublish(false);
    setConfirmDiscard(false);
    setDraftStatus({ kind: 'idle' });
    const isNew = !catalog.some((i) => i.id === draft.slotId);
    const next = editorFromDraft(draft, isNew);
    setEditor(next);
    initialDraftRef.current = JSON.stringify(draftFromState(next));
  };

  const openNew = () => {
    setError('');
    setConfirmHide(false);
    setConfirmPublish(false);
    setConfirmDiscard(false);
    setDraftStatus({ kind: 'idle' });
    const next: EditorState = {
      slotId: '',
      isNew: true,
      draftSlotId: null,
      draftId: null,
      fromDraft: false,
      name: '',
      desc: '',
      artMode: 'upload',
      sourceFrameId: panelFrames[0]?.id ?? '',
      imageUrl: null,
      localPreviewUrl: null,
      price7: '120',
      durations: [...SHOP_FRAME_DAYS],
      hidden: false,
      frameScale: 160,
      frameCenter: [50, 50],
    };
    setEditor(next);
    initialDraftRef.current = JSON.stringify(draftFromState(next));
  };

  const patch = (part: Partial<EditorState>) =>
    setEditor((cur) => (cur ? { ...cur, ...part } : cur));

  const onPickFile = async (file: File | undefined) => {
    if (!file || !editor || !canEdit) return; // upload de loja: só UID 1
    setError('');
    const check = await checkFrameArtFile(file);
    if (!check.ok) {
      setError(check.message);
      return;
    }
    // Prévia local imediata; a arte só vira da loja depois de subir
    // e salvar. Recodificação do envio tira metadados e mantém alfa.
    const localUrl = URL.createObjectURL(file);
    patch({
      artMode: 'upload',
      localPreviewUrl: localUrl,
      frameScale: check.frameScale ?? editor.frameScale,
      frameCenter: check.frameCenter ?? editor.frameCenter,
    });
    setUploading(true);
    const uploaded = await uploadImageDetailed(file, 'frame');
    setUploading(false);
    if (!uploaded.ok) {
      setError(`A arte passou na conferência, mas o envio falhou: ${uploadFailureMessage(uploaded.reason, uploaded.detail)}`);
      return;
    }
    if (!isAppFrameImageUrl(uploaded.url)) {
      // Fail-closed: subiu fora do caminho assinado 'frame' do UID 1
      // (ex.: preset unsigned) — não vira arte de loja, nada salva.
      setError('O envio não voltou pelo caminho assinado da loja. Nada foi salvo; confira o upload assinado (096) e tente de novo.');
      return;
    }
    patch({ imageUrl: uploaded.url });
    showNotice('Arte enviada e rascunho guardando no servidor. Confira a prévia e toque em Publicar na loja.');
  };

  const draftFromState = (state: EditorState): ShopFrameDraft => ({
    slotId: state.isNew
      ? (state.draftSlotId ?? newSlotIdForName(state.name))
      : state.slotId,
    name: state.name,
    desc: state.desc,
    imageUrl: state.artMode === 'upload' ? state.imageUrl : null,
    sourceFrameId: state.artMode === 'panel' ? state.sourceFrameId : null,
    price7: Number(state.price7),
    durations: state.durations,
    hidden: state.hidden,
    frameScale: state.frameScale,
    frameCenter: state.frameCenter,
  });

  const draftFromEditor = (): ShopFrameDraft | null =>
    (editor ? draftFromState(editor) : null);


  // Autosave do rascunho no servidor (regra 3): mexeu, guardou —
  // com estado honesto. Não publica nada; UID 2/3 nunca gravam.
  useEffect(() => {
    if (!editor || !canEdit || saving || uploading) return;
    const draft = draftFromState(editor);
    if (JSON.stringify(draft) === initialDraftRef.current) return;
    const saved = draftBySlot.get(draft.slotId);
    if (saved && shopDraftEquals(draft, saved)) {
      setDraftStatus({ kind: 'saved', at: saved.updatedAt ?? '' });
      return;
    }
    if (editor.artMode === 'upload' && !draft.imageUrl) {
      setDraftStatus({ kind: 'error', message: 'Rascunho ainda não guardado: falta enviar a arte do celular.' });
      return;
    }
    const invalid = validateShopFrameDraft(draft);
    if (invalid) {
      setDraftStatus({ kind: 'error', message: `Rascunho ainda não guardado: ${invalid}` });
      return;
    }
    setDraftStatus({ kind: 'saving' });
    const timer = window.setTimeout(() => {
      void saveShopFrameDraft(draft, editor.draftId).then((res) => {
        if (res.status === 'server') {
          setDrafts((cur) => [...cur.filter((d) => d.draftId !== res.draft.draftId && d.slotId !== res.draft.slotId), res.draft]);
          setDraftStatus({ kind: 'saved', at: res.draft.updatedAt ?? new Date().toISOString() });
          // Guarda o draftId (autosave edita o mesmo rascunho) e
          // trava o slot do rascunho novo: renomear não cria outro.
          setEditor((cur) => (cur
            ? { ...cur, draftId: res.draft.draftId, draftSlotId: cur.draftSlotId ?? res.draft.slotId, fromDraft: true }
            : cur));
        } else if (res.status === 'missing') {
          setDraftStatus({ kind: 'error', message: 'Rascunho NÃO guardado: o servidor ainda não tem rascunho da Loja (migração 097 nova não aplicada).' });
        } else {
          setDraftStatus({ kind: 'error', message: `Rascunho NÃO guardado: ${res.message}` });
        }
      });
    }, 1200);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, canEdit, saving, uploading]);

  const artChangedVsPublished = (() => {
    if (!editor || editor.isNew) return false;
    const draft = draftFromState(editor);
    const published = overrideBySlot.get(editor.slotId);
    if (!published) return editor.artMode !== 'current';
    return shopFrameArtChanged(
      {
        imageUrl: published.imageUrl,
        sourceFrameId: published.sourceFrameId,
        frameScale: published.frameScale,
        frameCenter: published.frameCenter,
      },
      artOfDraft(draft),
    );
  })();

  const afterPublish = (override: ShopFrameOverride, publishedDraftId?: number) => {
    const rows = [...overrides.filter((o) => o.slotId !== override.slotId), override];
    setOverrides(rows);
    // Só o rascunho publicado sai da lista; salvar direto
    // (arquivar/restaurar) não apaga rascunho guardado do slot.
    if (publishedDraftId !== undefined) {
      setDrafts((cur) => cur.filter((d) => d.draftId !== publishedDraftId));
    }
    refreshCatalog(rows);
    setConfirmHide(false);
    setConfirmPublish(false);
    setDraftStatus({ kind: 'idle' });
    showNotice(override.hidden
      ? `"${override.name}" foi arquivada: some para quem não tem; quem já comprou continua usando e pode renovar.`
      : `"${override.name}" está na loja. Quem já tinha comprado mantém a arte antiga; a nova vale para compra nova.`);
    const item = frameCatalogItems().find((i) => i.id === override.slotId);
    if (item) {
      const next = editorFromItem(item, override);
      setEditor(next);
      initialDraftRef.current = JSON.stringify(draftFromState(next));
    } else {
      setEditor(null);
    }
  };

  /** Publicar sai do rascunho guardado no servidor. Sem a RPC nova,
   * nada publica pela metade: erro honesto, vitrine intacta. */
  const publish = async () => {
    const draft = draftFromEditor();
    if (!draft || !canEdit || saving) return;
    if (editor?.artMode === 'upload' && !draft.imageUrl) {
      setError(uploading ? 'Espere a arte terminar de enviar.' : 'Escolha a moldura pronta do celular antes de publicar.');
      return;
    }
    const invalid = validateShopFrameDraft(draft);
    if (invalid) { setError(invalid); return; }
    if (artChangedVsPublished && !confirmPublish) {
      setConfirmPublish(true);
      return;
    }
    setSaving(true);
    setError('');
    const guarded = await saveShopFrameDraft(draft, editor?.draftId);
    if (guarded.status !== 'server') {
      setSaving(false);
      setError(guarded.status === 'missing'
        ? 'O servidor ainda não tem rascunho/publicação da Loja (migração 097 nova não aplicada). Nada foi publicado.'
        : guarded.message);
      return;
    }
    setDrafts((cur) => [...cur.filter((d) => d.draftId !== guarded.draft.draftId && d.slotId !== guarded.draft.slotId), guarded.draft]);
    const published = await publishShopFrameDraft(guarded.draft.draftId);
    setSaving(false);
    if (published.status === 'missing') {
      setError('Rascunho guardado, mas o servidor ainda não publica a partir dele (migração 097 nova não aplicada). A loja não mudou.');
      return;
    }
    if (published.status === 'failed') { setError(published.message); return; }
    afterPublish(published.override, guarded.draft.draftId);
  };

  const discardDraft = async () => {
    const draft = draftFromEditor();
    if (!draft || !canEdit || saving) return;
    if (!confirmDiscard) { setConfirmDiscard(true); return; }
    const draftId = editor?.draftId ?? draftBySlot.get(draft.slotId)?.draftId;
    if (draftId === undefined) {
      setConfirmDiscard(false);
      setError('Não há rascunho guardado no servidor para descartar.');
      return;
    }
    setSaving(true);
    setError('');
    const res = await discardShopFrameDraft(draftId);
    setSaving(false);
    setConfirmDiscard(false);
    if (res.status === 'missing') {
      setError('O servidor ainda não tem rascunho da Loja (migração 097 nova não aplicada). Nada foi descartado.');
      return;
    }
    if (res.status === 'failed') { setError(res.message); return; }
    setDrafts((cur) => cur.filter((d) => d.draftId !== draftId));
    setDraftStatus({ kind: 'idle' });
    showNotice('Rascunho descartado. A loja continua como estava publicada.');
    const item = catalog.find((i) => i.id === draft.slotId);
    if (item) openEditor(item);
    else setEditor(null);
  };

  const save = async (hiddenOverride?: boolean) => {
    const draft = draftFromEditor();
    if (!draft || !canEdit || saving) return;
    if (hiddenOverride !== undefined) draft.hidden = hiddenOverride;
    if (editor?.artMode === 'upload' && !draft.imageUrl) {
      setError(uploading
        ? 'Espere a arte terminar de enviar.'
        : 'Escolha a moldura pronta do celular antes de arquivar/restaurar.');
      return;
    }
    // Slot fixo sem arte nova: mantém a arte atual gravando o próprio
    // slot como fonte não é válido — preço/prazo/exclusão salvam com
    // image/source nulos e o servidor preserva a arte base do slot.
    const invalid = validateShopFrameDraft(draft);
    if (invalid) {
      setError(invalid);
      return;
    }
    setSaving(true);
    setError('');
    const saved = await saveShopFrameOverride(draft);
    setSaving(false);
    if (saved.status === 'missing') {
      setServerState('missing');
      setError('O servidor ainda não tem a aba Loja (migração 097 não aplicada). Nada foi alterado.');
      return;
    }
    if (saved.status === 'failed') {
      setError(saved.message);
      return;
    }
    afterPublish(saved.override);
  };

  // Prévia: item temporário com a arte escolhida, sobre a foto do dono.
  const previewItem: AccessoryItem | null = editor
    ? {
        id: editor.isNew ? 'frame-loja-previa' : editor.slotId,
        name: editor.name || 'Nova moldura',
        desc: editor.desc,
        badge: 'Você',
        bg: 'linear-gradient(135deg,#a855f7,#7c3aed)',
        unlock: { type: 'shop', price: Math.max(1, Math.round((Number(editor.price7) || 0) / 4)) },
        price7: Number(editor.price7) || undefined,
        durations: editor.durations,
        dynamicImage: editor.artMode === 'upload'
          ? (editor.localPreviewUrl ?? editor.imageUrl ?? undefined)
          : undefined,
        sourceFrameId: editor.artMode === 'panel' ? editor.sourceFrameId : undefined,
        frameScale: editor.frameScale,
        frameCenter: editor.frameCenter,
      }
    : null;
  // A prévia usa o registro dinâmico: injeta o item temporário sem
  // tocar na vitrine real (restaurado ao fechar o editor).
  useEffect(() => {
    if (!previewItem || editor?.artMode === 'current') return;
    const rows = overrides;
    applyShopFrameOverrides(rows);
    setDynamicShopFrames([
      ...dynamicShopFrameItems().filter((i) => i.id !== previewItem.id),
      previewItem,
    ]);
    return () => { applyShopFrameOverrides(rows); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor?.artMode, editor?.sourceFrameId, editor?.imageUrl, editor?.localPreviewUrl,
      editor?.frameScale, editor?.frameCenter, editor?.slotId]);

  const priceRows = editor
    ? priceTableFor(Number(editor.price7) || 0, editor.durations)
    : [];

  return (
    <div className="pn-section" data-testid="pn-shop">
      <h1 className="pn-h1">Loja de molduras</h1>
      <p className="pn-lead">
        Troque a arte de uma moldura da loja por uma do painel, suba uma
        moldura pronta do celular, mude preço e prazos ou arquive — com
        prévia na sua foto. O rascunho fica guardado no servidor sozinho;
        nada entra na loja até você publicar.
      </p>

      {access === 'view' && (
        <p className="pn-alert" role="status" data-testid="pn-shop-viewonly">
          Você pode ver a vitrine publicada e as prévias. Rascunho e
          alterar a loja (arte, preço, prazos, arquivar e publicar) são
          só do UID 1, porque mexem na economia de todo mundo — igual
          distribuir cristais.
        </p>
      )}
      {serverState === 'missing' && (
        <p className="pn-alert" role="alert" data-testid="pn-shop-missing">
          O servidor ainda não tem a aba Loja (migração 097 não aplicada).
          A vitrine abaixo é a atual e nada aqui salva até aplicar — a prévia
          funciona para você aprovar o desenho.
        </p>
      )}
      {serverState === 'failed' && (
        <p className="pn-alert" role="alert">
          Não consegui ler a loja do servidor agora. A vitrine abaixo pode
          estar desatualizada; feche e abra a aba para tentar de novo.
        </p>
      )}
      {error && <p className="pn-alert pn-shop-error" role="alert">{error}</p>}

      <div className="pn-shop-head">
        <h2 className="text-base font-bold text-paper">Na vitrine hoje</h2>
        {canEdit && (
          <button type="button" className="pn-btn-primary pn-shop-new" onClick={openNew} data-testid="pn-shop-new">
            <Icon name="plus" size={16} /> Nova moldura
          </button>
        )}
      </div>

      <div className="pn-shop-grid">
        {catalog.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => openEditor(item)}
            data-testid={`pn-shop-item-${item.id}`}
            className={`pn-frame-card ${editor?.slotId === item.id && !editor.isNew ? 'pn-frame-card-active' : ''} ${item.shopHidden ? 'pn-frame-card-off' : ''}`}
          >
            <AvatarBadge
              key={`${item.id}:${item.sourceFrameId ?? ''}:${item.dynamicImage ?? ''}`}
              name={me.name}
              color={me.color}
              size={56}
              imageUrl={safeImageUrl(me.avatarUrl)}
              frameId={item.id}
            />
            <span className="pn-shop-item-name">{item.name}</span>
            <span className="pn-shop-item-price">
              {item.shopHidden
                ? 'Arquivada (dono renova)'
                : `${(item.price7 ?? (item.unlock.type === 'shop' ? item.unlock.price * 4 : 0)).toLocaleString('pt-BR')} cristais / 7 dias`}
            </span>
            {overrideBySlot.has(item.id) && !item.shopHidden && (
              <span className="pn-badge">editada no painel</span>
            )}
            {draftBySlot.has(item.id) && (
              <span className="pn-badge" data-testid={`pn-shop-draft-badge-${item.id}`}>rascunho guardado</span>
            )}
          </button>
        ))}
      </div>
      <p className="pn-hint">
        {staticShopFrames().length} molduras fixas da loja
        {overrides.length > 0 ? ` · ${overrides.length} ajuste(s) do painel` : ''}.
        Arquivar tira da loja de quem não tem, sem confiscar: quem já
        comprou continua usando, com a arte que comprou, e pode renovar.
      </p>

      {canEdit && drafts.length > 0 && (
        <section className="pn-card" data-testid="pn-shop-drafts">
          <h2 className="text-base font-bold text-paper">Rascunhos guardados no servidor</h2>
          <p className="pn-hint">
            Ainda NÃO estão na loja. Abra para continuar, publique quando
            estiver pronto ou descarte — fechar o painel não perde nada.
          </p>
          <div className="pn-shop-draft-list">
            {drafts.map((draft) => (
              <button key={draft.slotId} type="button" className="pn-btn-secondary"
                onClick={() => openDraft(draft)}
                data-testid={`pn-shop-draft-open-${draft.slotId}`}>
                {draft.name || draft.slotId}
                {catalog.some((i) => i.id === draft.slotId) ? ' · edição' : ' · nova'}
                {draft.updatedAt ? ` · ${new Date(draft.updatedAt).toLocaleString('pt-BR')}` : ''}
              </button>
            ))}
          </div>
        </section>
      )}

      {editor && previewItem && (
        <section className="pn-card pn-shop-editor" data-testid="pn-shop-editor">
          <h2 className="text-base font-bold text-paper">
            {editor.isNew ? 'Nova moldura na loja' : `Editar: ${editor.name}`}
          </h2>
          {editor.fromDraft && (
            <p className="pn-alert" role="status" data-testid="pn-shop-draft-banner">
              Você está editando o rascunho guardado no servidor — ele ainda
              não está na loja. Publique para valer ou descarte para voltar
              ao que está publicado.
            </p>
          )}
          {canEdit && draftStatus.kind !== 'idle' && (
            <p className="pn-hint" role="status" data-testid="pn-shop-draft-status">
              {draftStatus.kind === 'saving' && 'Guardando rascunho no servidor...'}
              {draftStatus.kind === 'saved' && `Rascunho guardado no servidor${draftStatus.at ? ` às ${new Date(draftStatus.at).toLocaleTimeString('pt-BR')}` : ''}. Ainda não está na loja.`}
              {draftStatus.kind === 'error' && draftStatus.message}
            </p>
          )}
          {artChangedVsPublished && (
            <p className="pn-alert" role="alert" data-testid="pn-shop-art-warning">
              Atenção: a arte nova vale só para <strong>compras novas</strong>.
              Quem já comprou esta moldura mantém a <strong>arte antiga</strong>,
              a posse e a validade — nada muda para eles.
            </p>
          )}

          {/* Prévia na foto real, nos tamanhos que o usuário vê */}
          <div
            key={`${editor.artMode}:${editor.sourceFrameId}:${editor.imageUrl ?? editor.localPreviewUrl ?? ''}:${registryTick}`}
            className={`pn-shop-preview ${previewDark ? 'pn-shop-preview-dark' : 'pn-shop-preview-light'}`}
          >
            <AvatarBadge name={me.name} color={me.color} size={84} fontSize={34}
              imageUrl={safeImageUrl(me.avatarUrl)} frameId={previewItem.id} />
            <div className="pn-shop-preview-sizes">
              <span><AvatarBadge name={me.name} color={me.color} size={64}
                imageUrl={safeImageUrl(me.avatarUrl)} frameId={previewItem.id} /><small>cadeira</small></span>
              <span><AvatarBadge name={me.name} color={me.color} size={36}
                imageUrl={safeImageUrl(me.avatarUrl)} frameId={previewItem.id} /><small>lista</small></span>
            </div>
            <button type="button" className="pn-chip" onClick={() => setPreviewDark((v) => !v)}>
              Fundo {previewDark ? 'claro' : 'escuro'}
            </button>
          </div>

          <label className="pn-label" htmlFor="pn-shop-name">Nome na loja</label>
          <input id="pn-shop-name" className="pn-input" value={editor.name} disabled={!canEdit}
            maxLength={48} placeholder="Ex.: Moldura Festa Junina"
            onChange={(e) => patch({ name: e.target.value })} data-testid="pn-shop-name" />
          <label className="pn-label" htmlFor="pn-shop-desc">Descrição curta</label>
          <input id="pn-shop-desc" className="pn-input" value={editor.desc} disabled={!canEdit}
            maxLength={120} placeholder="O que a pessoa vê no cartão da loja"
            onChange={(e) => patch({ desc: e.target.value })} />

          <p className="pn-label">Arte da moldura</p>
          <div className="pn-kind-tabs" role="tablist" aria-label="Origem da arte">
            {!editor.isNew && (
              <button type="button" role="tab" aria-selected={editor.artMode === 'current'}
                className={editor.artMode === 'current' ? 'pn-kind-tab-on' : ''}
                onClick={() => patch({ artMode: 'current' })} data-testid="pn-shop-art-current">
                Atual
              </button>
            )}
            <button type="button" role="tab" aria-selected={editor.artMode === 'panel'}
              className={editor.artMode === 'panel' ? 'pn-kind-tab-on' : ''}
              onClick={() => {
                const source = panelFrames.find((f) => f.id === editor.sourceFrameId) ?? panelFrames[0];
                patch({
                  artMode: 'panel',
                  sourceFrameId: source?.id ?? editor.sourceFrameId,
                  frameScale: source?.frameScale ?? editor.frameScale,
                  frameCenter: source?.frameCenter ?? editor.frameCenter,
                });
              }} data-testid="pn-shop-art-panel">
              Do painel
            </button>
            <button type="button" role="tab" aria-selected={editor.artMode === 'upload'}
              className={editor.artMode === 'upload' ? 'pn-kind-tab-on' : ''}
              onClick={() => patch({ artMode: 'upload' })} data-testid="pn-shop-art-upload">
              Do celular
            </button>
          </div>

          {editor.artMode === 'panel' && (
            <>
              <p className="pn-hint">
                A moldura do painel vira a arte deste slot para compras novas.
                Quem já comprou mantém posse, validade e a arte antiga. A
                Oficial e as Constelações do baú não vão para a loja.
              </p>
              <div className="pn-shop-panel-grid">
                {panelFrames.map((frame) => (
                  <button key={frame.id} type="button" disabled={!canEdit}
                    onClick={() => patch({
                      sourceFrameId: frame.id,
                      frameScale: frame.frameScale ?? 160,
                      frameCenter: frame.frameCenter ?? [50, 50],
                    })}
                    data-testid={`pn-shop-source-${frame.id}`}
                    className={`pn-frame-card ${editor.sourceFrameId === frame.id ? 'pn-frame-card-active' : ''}`}>
                    <AvatarBadge name={me.name} color={me.color} size={48}
                      imageUrl={safeImageUrl(me.avatarUrl)} frameId={frame.id} />
                    <span className="pn-shop-item-name">{frame.name}</span>
                  </button>
                ))}
              </div>
            </>
          )}

          {editor.artMode === 'upload' && (
            <>
              <p className="pn-hint">
                Moldura pronta: PNG, WebP ou GIF transparente, quase quadrada,
                com o meio livre para a foto. Conferimos antes de enviar e a
                prévia mostra na sua foto.
              </p>
              <input ref={fileRef} type="file" accept="image/png,image/webp,image/gif"
                className="pn-shop-file" data-testid="pn-shop-file" disabled={!canEdit || uploading}
                onChange={(e) => void onPickFile(e.target.files?.[0])} />
              <button type="button" className="pn-btn-secondary" disabled={!canEdit || uploading}
                onClick={() => fileRef.current?.click()} data-testid="pn-shop-pick">
                <Icon name="image" size={16} />
                {uploading ? 'Enviando arte...' : editor.imageUrl ? 'Trocar arquivo do celular' : 'Escolher do celular'}
              </button>
              {editor.imageUrl && !uploading && (
                <p className="pn-hint" role="status">Arte enviada e conferida, guardada no rascunho. Publique para entrar na loja.</p>
              )}
            </>
          )}

          {editor.artMode !== 'current' && (
            <div className="pn-shop-sliders">
              <label>
                Tamanho da arte: {editor.frameScale}%
                <input type="range" min={100} max={220} step={1} value={editor.frameScale}
                  disabled={!canEdit}
                  onChange={(e) => patch({ frameScale: Number(e.target.value) })} />
              </label>
              <label>
                Centro horizontal: {editor.frameCenter[0]}%
                <input type="range" min={35} max={65} step={0.5} value={editor.frameCenter[0]}
                  disabled={!canEdit}
                  onChange={(e) => patch({ frameCenter: [Number(e.target.value), editor.frameCenter[1]] })} />
              </label>
              <label>
                Centro vertical: {editor.frameCenter[1]}%
                <input type="range" min={35} max={65} step={0.5} value={editor.frameCenter[1]}
                  disabled={!canEdit}
                  onChange={(e) => patch({ frameCenter: [editor.frameCenter[0], Number(e.target.value)] })} />
              </label>
              <p className="pn-hint">O aro fica em volta da foto, sem cobrir o rosto — confira na cadeira e na lista.</p>
            </div>
          )}

          <label className="pn-label" htmlFor="pn-shop-price">Preço de 7 dias (cristais)</label>
          <input id="pn-shop-price" className="pn-input" inputMode="numeric" disabled={!canEdit}
            value={editor.price7} data-testid="pn-shop-price"
            onChange={(e) => patch({ price7: e.target.value.replace(/\D/g, '').slice(0, 6) })} />

          <p className="pn-label">Prazos à venda</p>
          <div className="pn-shop-durations">
            {SHOP_FRAME_DAYS.map((days) => {
              const on = editor.durations.includes(days);
              const row = priceRows.find((r) => r.days === days);
              return (
                <button key={days} type="button" disabled={!canEdit} aria-pressed={on}
                  data-testid={`pn-shop-days-${days}`}
                  className={`pn-chip ${on ? 'pn-chip-active' : ''}`}
                  onClick={() => patch({
                    durations: on
                      ? editor.durations.filter((d) => d !== days)
                      : [...editor.durations, days].sort((a, b) => a - b),
                  })}>
                  {days} {days === 1 ? 'dia' : 'dias'}
                  {on && row ? ` · ${row.price.toLocaleString('pt-BR')}` : ''}
                </button>
              );
            })}
          </div>
          <p className="pn-hint">
            Preço dos outros prazos deriva do de 7 dias pela tabela da loja
            (1 dia = 1/4, 3 dias = 1/2, 31 dias = 2,5×). O servidor cobra
            por essa conta, nunca pelo número da tela.
          </p>

          {canEdit && (
            <>
              {confirmPublish ? (
                <div className="pn-shop-confirm" role="alertdialog" aria-label="Publicar arte nova?">
                  <p>
                    Publicar a arte nova de <strong>{editor.name}</strong>? Ela vale
                    só para compras novas — quem já comprou mantém a arte antiga,
                    a posse e a validade.
                  </p>
                  <button type="button" className="pn-btn-primary" disabled={saving || uploading}
                    onClick={() => void publish()} data-testid="pn-shop-publish-confirm">
                    Publicar arte nova
                  </button>
                  <button type="button" className="pn-btn-secondary" disabled={saving}
                    onClick={() => setConfirmPublish(false)}>
                    Voltar
                  </button>
                </div>
              ) : (
                <button type="button" className="pn-btn-primary mt-4" disabled={saving || uploading}
                  onClick={() => void publish()} data-testid="pn-shop-save">
                  {saving ? 'Publicando...' : editor.isNew ? 'Publicar na loja' : 'Publicar alterações'}
                </button>
              )}
              {(editor.draftId !== null || draftBySlot.has(draftFromState(editor).slotId)) && (
                confirmDiscard ? (
                  <div className="pn-shop-confirm" role="alertdialog" aria-label="Descartar rascunho?">
                    <p>Descartar o rascunho guardado no servidor? A loja continua como está publicada.</p>
                    <button type="button" className="pn-btn-danger" disabled={saving}
                      onClick={() => void discardDraft()} data-testid="pn-shop-draft-discard-confirm">
                      Descartar rascunho
                    </button>
                    <button type="button" className="pn-btn-secondary" disabled={saving}
                      onClick={() => setConfirmDiscard(false)}>
                      Voltar
                    </button>
                  </div>
                ) : (
                  <button type="button" className="pn-btn-secondary mt-2" disabled={saving}
                    onClick={() => void discardDraft()} data-testid="pn-shop-draft-discard">
                    Descartar rascunho
                  </button>
                )
              )}
              {!editor.isNew && !editor.hidden && (
                confirmHide ? (
                  <div className="pn-shop-confirm" role="alertdialog" aria-label="Arquivar moldura?">
                    <p>
                      Arquivar <strong>{editor.name}</strong>? Ela some da loja para
                      quem não tem (ninguém compra nova). Quem já comprou continua
                      usando com a arte que comprou e <strong>pode renovar</strong> —
                      e você pode restaurar depois.
                    </p>
                    <button type="button" className="pn-btn-danger" disabled={saving}
                      onClick={() => void save(true)} data-testid="pn-shop-hide-confirm">
                      Arquivar moldura
                    </button>
                    <button type="button" className="pn-btn-secondary" disabled={saving}
                      onClick={() => setConfirmHide(false)}>
                      Voltar
                    </button>
                  </div>
                ) : (
                  <button type="button" className="pn-btn-secondary mt-2" disabled={saving}
                    onClick={() => setConfirmHide(true)} data-testid="pn-shop-hide">
                    <Icon name="trash" size={16} /> Arquivar (excluir da vitrine)
                  </button>
                )
              )}
              {!editor.isNew && editor.hidden && (
                <button type="button" className="pn-btn-secondary mt-2" disabled={saving}
                  onClick={() => void save(false)} data-testid="pn-shop-restore">
                  <Icon name="refresh" size={16} /> Restaurar na loja
                </button>
              )}
            </>
          )}
          <button type="button" className="pn-btn-secondary mt-2"
            onClick={() => setEditor(null)}>
            Fechar editor
          </button>
        </section>
      )}
    </div>
  );
}
