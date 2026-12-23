import {tr} from '../../core/i18n';
import {useMemo, useState} from 'react';
import {LoaderCircle, Music2, Pause, Play, Search} from 'lucide-react';
import {duration, type Track} from '../../core/api';
import {coverUrl, togglePlayback, useAudioPlayer} from '../../core/audioPlayer';
import {TrackPager, useTrackPage} from '../workspace/TrackPager';
import './chat-results.css';

export type ChatResultData = {
  tracks: Track[];
  onPlay: (track: Track) => void;
};

const PAGE_SIZE = 5;

export function ChatResultList({tracks, onPlay}: ChatResultData) {
  const player = useAudioPlayer();
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const matches = useMemo(() => query
    ? tracks.filter(track => (track.title + ' ' + track.artist).toLowerCase().includes(query))
    : tracks, [tracks, query]);
  const page = useTrackPage(matches, query, PAGE_SIZE);

  return <section className="chat-results" aria-label={tr('入选歌曲', 'Selected tracks')}>
    {(tracks.length > PAGE_SIZE || search) && <div className="chat-results-tools">
      <label>
        <Search size={14} aria-hidden="true"/>
        <input type="search" aria-label={tr('搜索入选歌曲', 'Search selected tracks')} placeholder={tr('搜索歌名或歌手', 'Search by title or artist')}
          value={search} onChange={event => setSearch(event.target.value)}/>
      </label>
      <TrackPager page={page} label={tr('入选歌曲', 'Selected tracks')}/>
    </div>}
    {!matches.length && <p role="status">{tr('没有匹配的入选歌曲', 'No matching tracks')}</p>}
    {page.items.map(track => {
      const active = (player.candidate || player.track)?.id === track.id;
      const busy = active && player.loading;
      const playing = active && player.playing;
      const error = active && player.error;
      const Icon = busy ? LoaderCircle : playing ? Pause : Play;
      const cover = coverUrl(track);
      const action = busy ? tr('正在加载', 'Loading') : playing ? tr('暂停', 'Pause') : error ? tr('重试播放', 'Retry playback') : tr('试听入选歌曲', 'Preview selected track');
      return <button key={track.id} type="button" className="chat-result-track"
        data-playing={!!playing} disabled={busy} aria-label={action + tr('《', ' “') + track.title + tr('》', '”') + (track.artist ? ' · ' + track.artist : '')}
        onClick={() => {
          if (playing || (active && !error && player.queueSource === 'selection')) void togglePlayback();
          else onPlay(track);
        }}>
        <span className="chat-result-cover">
          <Music2 size={15} aria-hidden="true"/>
          {cover && <img alt="" src={cover} loading="lazy" onError={event => {event.currentTarget.hidden = true;}}/>}
        </span>
        <span className="chat-result-title">
          <strong title={track.title}>{track.title}</strong>
          {track.artist && <span title={track.artist}>{track.artist}</span>}
          {error && <span role="alert">{error}</span>}
        </span>
        <span className="chat-result-time">{track.duration > 0 && duration(track.duration)}</span>
        <Icon size={17} aria-hidden="true"/>
      </button>;
    })}
  </section>;
}
