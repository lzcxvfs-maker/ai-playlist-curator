import {useEffect,useId,useLayoutEffect,useRef,useState} from 'react';
import {api,deleteIfExists,musicApi,snapshotCriteria,friendly,formatMinutes,type Account,type Payload,type Playlist,type Track,type Scores,type SearchSong} from '../../core/api';
import {selectedTrackIds} from '../../core/openedPlaylist';
import type {CommandBus} from '../../core/commandBus';
import {Button} from '../primitives/Button';
import {PlaylistTrackList,usePlaylistTracks} from './QuickSaveDialog';

type ReviewedTrack = Pick<Track, 'id' | 'title' | 'artist'> & {
  platform_id: string;
  reference: boolean;
  present: boolean;
};

type PublishReview = {
  review_token: string;
  expires_in: number;
  uid: string;
  nickname: string;
  private: boolean;
  name: string;
  target: string | null;
  remote_name: string | null;
  tracks: ReviewedTrack[];
};

export function PublishDialog({
  open,
  mode = 'cloud',
  existing,
  initialName,
  connected,
  onConnectedChange,
  payload,
  tracks,
  scores,
  bus,
  onClose,
  onRefresh,
  onSettings,
  onNotice,
  onSaved,
}: {
  open: boolean;
  mode?: 'local' | 'cloud';
  existing?: Playlist | null;
  initialName?: string;
  connected?: boolean | null | 'error';
  onConnectedChange?: (next: boolean, account?: Account) => void;
  payload: Payload;
  tracks: Track[];
  scores: Scores | null;
  bus: CommandBus;
  onClose: () => void;
  onRefresh: () => Promise<unknown>;
  onSettings: () => void;
  onNotice: (text: string) => void;
  onSaved?: (playlist: Playlist) => void;
}) {
  const localOnly = mode === 'local';
  const nameId = useId();
  const cloudIdInputId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const safe = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  const [name, setName] = useState('');
  const [privateList, setPrivate] = useState(true);
  const [cooled, setCooled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<Playlist | null>(null);
  const [searching, setSearching] = useState('');
  const [candidates, setCandidates] = useState<Record<string, SearchSong[]>>({});
  const [linked, setLinked] = useState<Record<string, string>>({});
  const [cloudId, setCloudId] = useState('');
  const [cloudConnected, setCloudConnected] = useState<boolean>(connected === true);
  const [checkingAccount, setCheckingAccount] = useState(false);
  const [accountError, setAccountError] = useState('');
  const [accountRetry, setAccountRetry] = useState(0);
  const [review, setReview] = useState<(PublishReview & {key: string}) | null>(null);
  const [checkedToken, setCheckedToken] = useState('');
  const [reviewError, setReviewError] = useState('');
  const [revision, setRevision] = useState(0);
  const activeKey = useRef('');

  const savedRef = useRef<Playlist | null>(null);
  const savedId = useRef('');
  const setRecord = (p: Playlist | null) => {
    savedRef.current = p;
    savedId.current = p?.id || '';
    setSaved(p);
  };

  useEffect(() => {
    if (connected === true) setCloudConnected(true);
    else if (connected === false) setCloudConnected(false);
  }, [connected]);

  useEffect(() => {
    if (open) {
      setName(existing?.name || initialName || payload.criteria.description.trim().slice(0, 24) || '我的新歌单');
      setRecord(existing || null);
      setPrivate(true);
      setError('');
      setCandidates({});
      setLinked({});
      setCloudId('');
      setReview(null);
      setCheckedToken('');
      setReviewError('');
      setCloudConnected(!localOnly && connected === true);
      if (!dialog.current!.open) dialog.current!.showModal();
      safe.current?.focus();
    } else if (dialog.current?.open) {
      dialog.current.close();
    }
  }, [open, existing, initialName, localOnly]);

  useEffect(() => {
    if (!open || localOnly) return;
    const controller = new AbortController();
    setAccountError('');
    setCheckingAccount(true);
    void musicApi.account(controller.signal).then(account => {
      if (!controller.signal.aborted) {
        setCloudConnected(account.connected);
        onConnectedChange?.(account.connected, account);
      }
    }).catch(e => {
      if (controller.signal.aborted) return;
      if (e.status === 401) {
        setCloudConnected(false);
        onConnectedChange?.(false);
      }
      setAccountError((e as Error).message);
    }).finally(() => {
      if (!controller.signal.aborted) setCheckingAccount(false);
    });
    return () => controller.abort();
  }, [open, localOnly, accountRetry]);

  const draftEditable = !existing && (!saved || (saved.status === 'local' && !saved.platform_id));
  const {available} = usePlaylistTracks(open, tracks, draftEditable ? scores?.restricted : undefined);
  const requested = !open ? [] : (!draftEditable ? saved?.track_ids : undefined)
    ?? selectedTrackIds(payload, scores);
  const selected = requested.map(id => available.get(id)).filter((t): t is Track => !!t);
  const missing = localOnly ? [] : selected.filter(t => !t.platform_id && !linked[t.id]);
  const matched = selected.filter(t => !!t.platform_id || !!linked[t.id]);
  const uncertain = !!saved && ['uncertain', 'creating'].includes(saved.status) && !saved.platform_id;
  const canSkipUnmatched = missing.length > 0 && matched.length > 0 && draftEditable;
  const targetTracks = canSkipUnmatched ? matched : selected;
  const referenceIds = new Set(draftEditable ? payload.criteria.positive_ids : saved?.criteria.positive_ids || []);
  const reviewBody = JSON.stringify(draftEditable ? {
    name: name.trim(),
    track_ids: targetTracks.map(t => t.id),
    reference_ids: targetTracks.filter(t => referenceIds.has(t.id)).map(t => t.id),
    private: privateList,
  } : {playlist_id: saved?.id, private: privateList});
  const eligible = open && !localOnly && cloudConnected && !uncertain && saved?.status !== 'published' &&
    !!name.trim() && targetTracks.length > 0 && (!missing.length || canSkipUnmatched);
  // A changed selection or version invalidates even a previously checked review.
  const reviewKey = eligible ? JSON.stringify([reviewBody, revision, saved?.platform_id,
    selected.map(t => [t.id, linked[t.id] || t.platform_id])]) : '';
  useLayoutEffect(() => {
    activeKey.current = reviewKey;
    return () => { activeKey.current = ''; };
  }, [reviewKey]);
  useEffect(() => {
    setReview(null);
    setCheckedToken('');
    setReviewError('');
    setCooled(false);
    if (!reviewKey) return;
    const controller = new AbortController();
    let expiry: ReturnType<typeof setTimeout> | undefined;
    const cooldown = setTimeout(() => setCooled(true), 600);
    const debounce = setTimeout(() => {
      void api<PublishReview>('/playlists/publish-review', JSON.parse(reviewBody), 'POST', controller.signal)
        .then(next => {
          if (controller.signal.aborted) return;
          setReview({...next, key: reviewKey});
          expiry = setTimeout(() => setRevision(value => value + 1), next.expires_in * 1000);
        })
        .catch(e => {
          if (!controller.signal.aborted) setReviewError((e as Error).message);
        });
    }, 200);
    return () => {
      controller.abort();
      clearTimeout(debounce);
      clearTimeout(cooldown);
      clearTimeout(expiry);
    };
  }, [reviewKey, reviewBody]);

  const currentReview = review?.key === reviewKey ? review : null;
  const byPlatform = new Map<string, ReviewedTrack>();
  for (const track of currentReview?.tracks || []) {
    if (!byPlatform.has(track.platform_id) || track.reference) byPlatform.set(track.platform_id, track);
  }
  const reviewedTracks = [...byPlatform.values()];
  const authorized = !!currentReview?.review_token && checkedToken === currentReview.review_token;

  async function ensureSaved(targetTracks: Track[], reversible = false) {
    const criteria = snapshotCriteria(payload);
    const trackIds = targetTracks.map(t => t.id);
    const body = {name: name.trim(), criteria, track_ids: trackIds};
    let previous = savedRef.current;
    if (!previous && savedId.current) {
      previous = await api<Playlist>(`/playlists/${savedId.current}`);
      setRecord(previous);
    }
    if (previous) {
      if (!existing && previous.status === 'local' && !previous.platform_id) {
        const result = await bus.execute({
          type: 'playlist.edit',
          actor: 'user',
          tier: 'T2',
          summary: '更新待同步的本地歌单',
          targetKey: 'playlist-actions',
          do: () => api<Playlist>(`/playlists/${previous!.id}`, body, 'PATCH'),
        });
        if ('result' in result && result.result) {
          setRecord(result.result);
          return result.result;
        }
        throw new Error('歌单暂时没能保存，请重试。');
      }
      return previous;
    }
    let record: Playlist | null = null;
    let createdId = '';
    await bus.execute({
      type: 'playlist.save',
      actor: 'user',
      tier: reversible ? 'T1' : 'T2',
      summary: '保存本地歌单',
      targetKey: 'playlist-actions',
      do: async () => {
        const {id} = await api<{id: string}>('/playlists', body);
        createdId = id;
        savedId.current = id;
        record = await api<Playlist>(`/playlists/${id}`);
        setRecord(record);
      },
      undo: reversible ? async () => {
        await deleteIfExists(`/playlists/${createdId}`);
        await deleteIfExists(`/criteria/${createdId}`);
        if (savedId.current === createdId) setRecord(null);
      } : undefined,
    });
    if (!record) throw new Error('歌单暂时没能保存，请重试。');
    return record as Playlist;
  }

  async function saveLocal() {
    if (busy || !name.trim() || !selected.length || !draftEditable) return;
    setBusy(true);
    setError('');
    try {
      const record = await ensureSaved(selected, true);
      onSaved?.(record);
      onNotice(`已保存《${record.name}》，可在「已存歌单」中查看。`);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function publish() {
    if (!cooled || busy || searching || !currentReview || !authorized) return;
    const assertCurrent = () => {
      if (activeKey.current !== currentReview.key) throw new Error('待发布内容已变更，请重新核对。');
    };
    setBusy(true);
    setError('');
    setCheckedToken('');
    try {
      const account = await musicApi.account();
      setCloudConnected(account.connected);
      onConnectedChange?.(account.connected, account);
      if (!account.connected) throw new Error('请先在设置中扫码连接网易云。');
      if (String(account.uid) !== currentReview.uid) throw new Error('网易云账号已切换，请重新核对。');
      assertCurrent();
      const record = await ensureSaved(targetTracks);
      if (draftEditable && record.status === 'local') onSaved?.(record);
      await bus.execute({
        type: 'playlist.publish',
        actor: 'user',
        tier: 'T3',
        summary: '确认写入网易云歌单',
        targetKey: 'publish',
        do: async () => {
          assertCurrent();
          const result = await api<Playlist>(`/playlists/${record.id}/publish`, {
            confirm: true, private: currentReview.private, review_token: currentReview.review_token,
          });
          const confirmed = new Set(result.published_ids);
          if (result.id !== record.id || result.name !== currentReview.name ||
              !result.platform_id || (currentReview.target && currentReview.target !== result.platform_id) ||
              (result.status === 'published' && (confirmed.size !== reviewedTracks.length ||
                reviewedTracks.some(track => !confirmed.has(track.platform_id))))) {
            throw new Error('暂时无法核对网易云的写入结果，请到「已存歌单」查看。');
          }
          setRecord(result);
          if (result.status === 'published') {
            onSaved?.(result);
            onNotice('歌单已同步到网易云。');
            onClose();
          } else {
            onSaved?.(result);
            setError('有些歌曲还没有同步成功，已完成的内容会保留。');
          }
        },
      });
    } catch (e) {
      setError((e as Error).message);
      if (savedRef.current) {
        try {
          const latest = await api<Playlist>(`/playlists/${savedRef.current.id}`);
          setRecord(latest);
          if (latest.status === 'published') {
            setError('这份歌单已有发布记录，请在「已存歌单」核对本次结果。');
          } else {
            onSaved?.(latest);
          }
        } catch {
          // Keep the local identity for a safe retry.
        }
      }
    } finally {
      setRevision(value => value + 1);
      setBusy(false);
    }
  }

  async function search(t: Track) {
    setSearching(t.id);
    setError('');
    try {
      const found = await musicApi.search(`${t.title} ${t.artist}`.trim().slice(0, 100));
      setCandidates(old => ({...old, [t.id]: found.songs.slice(0, 5)}));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSearching('');
    }
  }

  async function link(id: string, song: SearchSong) {
    setSearching(id);
    setError('');
    const previous = tracks.find(t => t.id === id)?.platform_id || null;
    try {
      await bus.execute({
        type: 'track.link',
        actor: 'user',
        tier: 'T1',
        summary: '对应网易云版本',
        do: async () => {
          await musicApi.link(id, song.platform_id);
          setLinked(old => ({...old, [id]: song.platform_id}));
          await onRefresh();
        },
        undo: async () => {
          await musicApi.link(id, previous);
          setLinked(old => {
            const next = {...old};
            delete next[id];
            return next;
          });
          await onRefresh();
        },
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSearching('');
    }
  }

  async function attach() {
    if (!saved) return;
    setBusy(true);
    setError('');
    try {
      await bus.execute({
        type: 'playlist.attach',
        actor: 'user',
        tier: 'T3',
        summary: '关联已有歌单',
        do: async () => {
          const attached = await api<Playlist>(`/playlists/${saved.id}/attach`, {platform_id: cloudId.trim()});
          setRecord(attached);
          onSaved?.(attached);
        },
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="publish-dialog"
      aria-labelledby={titleId}
      data-entity-id="publish"
      data-ai-highlight="false"
      onCancel={e => {
        if (busy) e.preventDefault();
      }}
      onClose={() => {
        if (dialog.current) dialog.current.returnValue = '';
        onClose();
      }}
    >
      <h1 className="dialog-title" id={titleId}>{localOnly ? '保存本地歌单' : saved?.platform_id ? '补齐网易云歌单' : '创建网易云歌单'}</h1>
      <div className="field">
        <label htmlFor={nameId}>歌单名称</label>
        <input
          id={nameId}
          maxLength={100}
          value={name}
          disabled={busy || !draftEditable}
          onChange={e => setName(e.target.value)}
        />
      </div>
      {!localOnly && !saved?.platform_id && <label className="check-field">
        <input
          type="checkbox"
          checked={privateList}
          disabled={busy || !!saved?.platform_id}
          onChange={e => setPrivate(e.target.checked)}
        />
        <span>仅自己可见{!privateList && '（已取消，将公开发布）'}</span>
      </label>}
      <p>
        已选 {selected.length} 首 · 约 {formatMinutes(selected.reduce((n, t) => n + t.duration, 0))} 分钟
      </p>
      {!selected.length && <p>先选好要收入的歌</p>}
      {requested.length > selected.length && (
        <p>有 {requested.length - selected.length} 首暂时受限或已移除，本次不会收入。</p>
      )}
      {localOnly && selected.length > 0 && (
        <PlaylistTrackList collapsed tracks={selected} label="本地歌单曲目"
          renderTrack={track => <>{track.title} · {track.artist || '未知歌手'}</>}
        />
      )}
      {missing.length > 0 && (
        <section className="link-tracks">
          <h2>有 {missing.length} 首本地曲目暂未匹配网易云版本</h2>
          <PlaylistTrackList tracks={missing} label="未匹配曲目" renderTrack={t => (
            <div className="publish-link-row" data-link-track-id={t.id}>
              <div className="publish-link-head">
                <div className="publish-link-meta">
                  <strong>{t.title}</strong>
                  <small>{t.artist || '本地音乐'}</small>
                </div>
                <Button variant="secondary" disabled={!!searching || busy} onClick={() => void search(t)}>
                  {searching === t.id ? '正在查找…' : '搜索对应版本'}
                </Button>
              </div>
              {candidates[t.id]?.map(song => (
                <div className="search-candidate" key={song.platform_id}>
                  <span>{song.title} · {song.artist}</span>
                  <Button variant="secondary" disabled={!!searching || busy} onClick={() => void link(t.id, song)}>
                    选这首
                  </Button>
                </div>
              ))}
              {candidates[t.id]?.length === 0 && (
                <p className="publish-link-empty">暂时没找到对应版本，可稍后重试或跳过未匹配曲目。</p>
              )}
            </div>
          )}/>
        </section>
      )}
      {saved && ['partial', 'uncertain', 'creating'].includes(saved.status) && (
        <p role="status">
          已确认同步 {saved.published_ids.length} 首 · 还有 {Math.max(0, selected.length - saved.published_ids.length)} 首待确认。已保存的歌单会继续使用。
        </p>
      )}
      {saved?.error && (
        <p>
          {/[a-z]{4,}|[{}<>]/i.test(saved.error)
            ? '网易云暂时没有确认全部歌曲，请检查连接后继续补齐。'
            : friendly(saved.error)}
        </p>
      )}
      {uncertain && (
        <section>
          <p>上次创建的回应中断了。请先在网易云查看是否已有这张歌单，再填写歌单链接里的数字，继续补齐歌曲。</p>
          <div className="field">
            <label htmlFor={cloudIdInputId}>已有网易云歌单编号</label>
            <input
              id={cloudIdInputId}
              inputMode="numeric"
              value={cloudId}
              onChange={e => setCloudId(e.target.value)}
            />
          </div>
          <Button variant="secondary" disabled={busy || !/^\d{1,20}$/.test(cloudId.trim())} onClick={() => void attach()}>
            关联已有歌单
          </Button>
        </section>
      )}
      {!localOnly && !cloudConnected && accountError && (
        <p role="alert">
          {accountError}
          <Button variant="secondary" disabled={busy} onClick={() => setAccountRetry(value => value + 1)}>重新核对账号</Button>
        </p>
      )}
      {!localOnly && !cloudConnected && checkingAccount && <p role="status">正在核对网易云账号…</p>}
      {!localOnly && !cloudConnected && !checkingAccount && !accountError && (
        <p className="publish-inline-hint" role="status">
          尚未连接网易云账号，请先前往设置扫码连接后再发布。
        </p>
      )}
      {cloudConnected && missing.length > 0 && matched.length === 0 && (
        <p className="publish-inline-hint" role="status">
          以上 {missing.length} 首本地曲目暂未匹配网易云版本，请先点击「搜索对应版本」关联至少 1 首曲目后再发布。
        </p>
      )}
      {cloudConnected && canSkipUnmatched && (
        <p className="publish-inline-hint" role="status">
          有 {missing.length} 首本地曲目暂未匹配网易云版本，可继续搜索匹配，或直接跳过未匹配曲目发布其余 {matched.length} 首。
        </p>
      )}
      {cloudConnected && missing.length > 0 && matched.length > 0 && !draftEditable && (
        <p>请先匹配所有本地曲目，已保存的歌单不能跳过未匹配的歌曲。</p>
      )}
      {reviewKey && !currentReview && !reviewError && <p role="status">正在核对网易云账号和曲目…</p>}
      {reviewError && (
        <p role="alert">
          {reviewError}
          <Button variant="secondary" disabled={busy} onClick={() => setRevision(value => value + 1)}>重新核对</Button>
        </p>
      )}
      {currentReview && (
        <section aria-label="本次发布内容" style={{overflowWrap: 'anywhere'}}>
          <h2>发布到 {currentReview.nickname || '网易云账号'}（账号 {currentReview.uid}）</h2>
          <p>
            {currentReview.target ? '补齐已有歌单' : '新建歌单'}《{currentReview.remote_name || currentReview.name}》
            {currentReview.target && `（编号 ${currentReview.target}）`} · {currentReview.private ? '仅自己可见' : '所有人可见'}
          </p>
          <p>
            网易云共 {reviewedTracks.length} 首
            {currentReview.target && `，其中 ${reviewedTracks.filter(t => !t.present).length} 首待补齐`}
            {currentReview.tracks.length > reviewedTracks.length && '（相同网易云版本已合并）'}
          </p>
          <PlaylistTrackList tracks={reviewedTracks} label="发布曲目" renderTrack={t => <>
            {t.title} · {t.artist || '未知歌手'}{t.present && ' · 已在歌单'}
            <br/><small>网易云曲目编号 {t.platform_id}</small>
          </>}/>
          <label className="check-field">
            <input type="checkbox" checked={authorized} disabled={busy || !!searching}
              onChange={e => setCheckedToken(e.target.checked ? currentReview.review_token : '')}/>
            <span>我已核对本次发布的账号、歌单名称、曲目和可见范围</span>
          </label>
        </section>
      )}
      {error && <p role="alert">{error}</p>}
      {!cooled && currentReview && <p className="cooldown-note">请核对歌单信息…</p>}
      {busy && <p role="status">{localOnly ? '正在保存歌单…' : '正在同步歌单，请稍等…'}</p>}
      <footer>
        <button ref={safe} type="button" className="button secondary" autoFocus disabled={busy} onClick={() => dialog.current?.close()}>
          取消
        </button>
        {(localOnly || (draftEditable && saved)) && (
          <Button
            variant={localOnly ? 'primary' : 'secondary'}
            disabled={busy || !!searching || !name.trim() || !selected.length}
            onClick={() => void saveLocal()}
          >
            仅保存到本地
          </Button>
        )}
        {localOnly ? null : !cloudConnected ? (
          <Button variant="primary" disabled={busy} onClick={() => { onClose(); onSettings(); }}>
            去设置连接网易云
          </Button>
        ) : canSkipUnmatched ? (
          <Button
            variant="cloud-write"
            disabled={!cooled || busy || !!searching || !authorized}
            onClick={() => void publish()}
          >
            跳过未匹配并发布 ({currentReview ? reviewedTracks.length : matched.length} 首)
          </Button>
        ) : (
          <Button
            variant="cloud-write"
            disabled={!cooled || busy || !!searching || !authorized}
            reason={missing.length > 0 ? '请先搜索并匹配至少 1 首网易云曲目' : !selected.length ? '请先选好要收入的歌曲' : undefined}
            onClick={() => void publish()}
          >
            {saved?.status === 'published' ? '已有发布记录' : saved && saved.status !== 'local' ? '重试写入' : '确认创建网易云歌单'}
          </Button>
        )}
      </footer>
    </dialog>
  );
}
