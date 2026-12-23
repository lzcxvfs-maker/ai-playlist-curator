"""English UI commands for the built-in assistant. All plans still use agent.py validation."""
import re
from .i18n import translate


PROMPT = """
The app is in English. Use natural English for all replies, explanations, suggestions,
generated names, filter descriptions and action summaries, including read-only results.
This language preference supersedes any Chinese output examples or language directions
in the tool descriptions and product guide. Keep user-provided names, track titles,
identifiers, schema keys and enumerated values exactly as supplied, including Chinese enums.
The UI labels are Select tracks, Filters, Results, Saved playlists, Saved recipes,
Daily Picks, Settings and Cutoff. The themes are Original, Evening Study and Road Trip.
When asked how something works, explain it without changing the workspace. Never
claim pending actions have completed. Never infer audio facts from titles.
"""

_PAGES = {
    'select tracks': 'scope', 'selection': 'scope', 'tracks': 'scope', 'library': 'library',
    'filters': 'taste', 'results': 'results', 'saved playlists': 'saved',
    'settings': 'settings', 'home': 'home', 'daily picks': 'daily',
}
_CONTROLS = {
    'play': 'resume', 'pause': 'pause', 'pause playback': 'pause', 'resume': 'resume',
    'resume playback': 'resume', 'stop playback': 'close', 'next': 'next', 'next track': 'next',
    'previous': 'prev', 'previous track': 'prev', 'mute': 'mute', 'unmute': 'unmute',
}
_THEMES = {'original': 'default', 'evening study': 'rain_study', 'road trip': 'night_drive'}
CLOUD = re.compile(
    r'(?:(?:show|list|view|open|read|load) (?:me )?(?:my )?(?:netease(?: cloud music)? )?playlists'
    r'|import (?:my )?(?:netease )?(?:likes|liked songs|favorites)|(?:sync|refresh|play) daily picks)', re.I)
SOUND = re.compile(
    r'\b(?:music|tracks?|songs?|focus|studying|study|driving|workout|reading|chill|relaxing|'
    r'vocals?|singing|instrumentals?|drums?|piano|guitar|jazz|rock|classical|hip[- ]hop|'
    r'electronic|pop|folk|ambient|upbeat|energetic|quiet|gentle|soft|calm|mellow)\b', re.I)


def command(text):
    return re.sub(r'^please\s+', '', text.strip(' .!?'), flags=re.I)


def sound_requests(text):
    """Only infer positive attributes from the requested part of each clause."""
    positive = []
    instrumental = False
    for clause in re.split(r'[,.;，。；\n]+', text.casefold()):
        parts = re.split(r"\b(?:avoid|exclude|without|no|not|don['’]t want|do not want)\s+", clause, maxsplit=1)
        positive.append(parts[0])
        if len(parts) == 2 and re.match(r'(?:any )?(?:vocals?|singing)\b', parts[1]):
            instrumental = True
    positive = ' '.join(positive)
    return positive, instrumental or bool(re.search(r'\binstrumentals?\b', positive))


def help_text(text):
    intent = command(text).lower()
    if not re.match(r'^(?:how (?:do|can|to)|where (?:is|can|do)|what (?:is|does)|help\b)', intent):
        return ''
    if 'cutoff' in intent:
        return 'Open Results, show all tracks and sort by match. Drag the cutoff line to change how many tracks to keep.'
    if 'recipe' in intent:
        return 'Use Save recipe in Filters to keep the reference tracks and sound settings. Reuse them under Saved recipes.'
    if 'netease' in intent:
        return 'Open Settings and scan the NetEase QR code with your phone. Confirm sign-in in the NetEase app.'
    if 'model' in intent or 'api key' in intent:
        return 'Open Settings and choose the chat model. Enter the service URL, model name and any required API key, then save and test the connection.'
    if 'save' in intent or 'export' in intent:
        return 'Choose Save as playlist in Results. To export an M3U8 file, use the menu beside the playlist in Saved playlists.'
    return ('Import music under Select tracks, describe a sound in Filters, then start filtering. '
            'In Results you can listen, change the cutoff and save your playlist.')


def action(name, **params):
    return {'type': name, 'arguments': params}


def shortcut(text, ctx):
    """Only exact, unambiguous commands bypass a connected model."""
    cmd = command(text).lower()
    if cmd in _CONTROLS:
        return action('control_player', action=_CONTROLS[cmd])
    if cmd in ('undo', 'redo'):
        return action('control_ui', action=cmd)
    if cmd in ('start filtering', 'start analysis', 'analyze selected tracks') and ctx['scope']:
        return action('start_analysis')
    page = re.fullmatch(r'(?:open|show|view|go to|adjust) (?:my |the )?(.+)', cmd)
    if page:
        if page[1] in _PAGES:
            return action('navigate', page=_PAGES[page[1]])
        if page[1] in ('recipes', 'saved recipes'):
            return action('control_ui', action='open_recipes')
    return None


def local_plan(text, ctx):
    raw = command(text)
    cmd = raw.casefold()
    if not re.search('[a-z]', cmd):
        return None
    if re.fullmatch(r'hi|hello|hey|help|what can you do|who are you', cmd):
        return [], ('Hi! I’m TuneSeek. Choose tracks, describe a sound and I’ll help you build a playlist. '
                    'Try “Import local music” or “Open Filters”.')
    if help_text(raw):
        return [], help_text(raw)
    quick = shortcut(raw, ctx)
    if quick:
        return [quick], ''
    if CLOUD.fullmatch(cmd):
        if not ctx.get('netease_connected'):
            return [], 'Connect NetEase in Settings to continue, or start with local music.'
        if cmd.endswith('daily picks'):
            return [action('sync_daily_recommendations', force=cmd.startswith('refresh'), play=cmd.startswith('play'))], ''
        if cmd.startswith('import'):
            return [action('import_netease_likes')], 'Importing your liked songs from NetEase.'
        return [action('list_netease_playlists')], 'Checking your NetEase playlists.'
    if cmd in ('import local music', 'import local songs', 'import local tracks', 'add local music'):
        return [action('navigate', page='scope')], 'Choose Import local music under Select tracks.'
    if cmd in ('use my local library', 'use all local tracks', 'select all local tracks', 'select all', 'select all tracks'):
        local = cmd not in ('select all', 'select all tracks')
        if not any(not local or track['source'] == 'local' for track in ctx['tracks']):
            return [], 'Import local music under Select tracks first.'
        return [action('select_scope', mode='all', source='local' if local else 'all')], ''
    if cmd in ('start filtering', 'start analysis', 'analyze selected tracks'):
        return [], 'Choose some tracks under Select tracks before starting analysis.'
    if cmd in ('stop analysis', 'cancel analysis'):
        return [action('cancel_analysis')], 'Requesting a stop after the current track.'
    if cmd in ('reset sliders', 'reset sound sliders'):
        return [action('reset_axes')], ''
    if cmd in ('make it quieter', 'make it gentler', 'make it more upbeat'):
        value = (ctx.get('axes') or {}).get('energy', 0) + (.35 if 'upbeat' in cmd else -.35)
        return [action('adjust_axes', energy=max(-1, min(1, value)))], 'Adjusting the energy slider.'
    match = re.fullmatch(r'(?:set (?:the )?)?(?:cutoff|minimum score)(?: to)? (\d{1,3}(?:\.\d+)?)', cmd)
    if match:
        if float(match[1]) > 100:
            return [], 'Use a cutoff from 0 to 100.'
        return [action('set_cutoff', score=float(match[1]))], f'Setting the cutoff to {match[1]}.'
    match = re.fullmatch(r'keep (?:only )?(?:the )?(?:top |first )?(\d{1,5})(?: tracks| songs)?', cmd)
    if match:
        if int(match[1]) > 2000:
            return [], 'Keep up to 2,000 tracks at a time.'
        return [action('set_cutoff', count=int(match[1]))], f'Adjusting the cutoff to keep {match[1]}.'
    if cmd in ('preview the top match', 'play the first track', 'play the top match', 'why did this rank first'):
        ids = ctx.get('result_order') or [r['track_id'] for r in (ctx.get('job') or {}).get('results', [])]
        if not ids:
            return [], 'Run a filter first to get ranked tracks.'
        if cmd.startswith('why'):
            return [action('explain_matches', ids=[ids[0]])], ''
        return [action('play_track', track_id=ids[0])], 'Playing the first match.'
    if cmd == 'use the first track as a positive reference':
        if not ctx['scope']:
            return [], 'Select a track first.'
        return [action('set_references', add_positive_ids=[ctx['scope'][0]])], 'Adding the first selected track as a positive reference.'
    play = re.fullmatch(r'(?:play|preview) ["“《](.+)["”》]', raw, re.I)
    if play:
        tracks = [t for t in ctx['tracks'] if t['title'].casefold() == play[1].casefold()]
        if len(tracks) != 1:
            return [], 'Choose a specific version in the library so I can identify the track.'
        return [action('play_track', track_id=tracks[0]['id'])], f'Playing “{tracks[0]["title"]}”.'
    theme = re.fullmatch(r'(?:switch to|use|open|set theme to) (?:the )?(original|evening study|road trip)(?: theme)?', cmd)
    if theme:
        return [action('set_theme', theme_id=_THEMES[theme[1]], auto_atmosphere=False)], 'Switching themes.'
    if cmd in ('save as playlist', 'save playlist', 'save as a playlist'):
        return [action('prepare_playlist', name=ctx.get('playlist_name') or 'My playlist')], 'Review your playlist before saving.'
    if cmd == 'save recipe':
        return [action('save_standard')], 'Preparing to save this recipe.'
    if re.search(r'[\u4e00-\u9fff]', raw):
        return None  # Keep the Chinese planner for Chinese commands with Latin metadata.
    if re.search(r"\b(?:don['’]t|do not|never|delete|publish|upload|remove|save|play|why|can you explain)\b", cmd):
        return [], 'No changes made. Use the workspace to review your selection and confirm any changes.'
    if SOUND.search(cmd):
        # Keep the description intact and preserve the wire values used by the Chinese form.
        description = re.sub(r'^(?:(?:help me |please )?(?:find|pick|filter|choose|select)|i want to hear) (?:some )?', '', raw, flags=re.I)
        patch = {'description': description[:1500], 'model_prompt': ''}
        _, instrumental = sound_requests(cmd)
        if instrumental:
            patch['vocals'] = '纯器乐，没有人声'
        elif re.search(r'\b(?:vocals?|singing)\b', cmd):
            patch['vocals'] = ''
        actions = [action('update_criteria', **patch)]
        if not ctx['scope']:
            return actions, 'I’ll set the sound preferences. Choose tracks to filter from your library or import music first.'
        if re.match(r'^(?:help me )?(?:find|pick|filter|choose|select)\b', cmd):
            actions.append(action('start_analysis'))
            return actions, ''
        return actions, 'Review the description in Filters, then start filtering when ready.'
    return [], 'Try “Open Filters”, “Use all local tracks”, “Show my NetEase playlists” or “Keep the top 20”.'


def evidence(ids, ctx):
    results = {r['track_id']: r for r in (ctx.get('job') or {}).get('results', [])}
    ids = ids or list(results)[:3]
    lines = []
    for track in ctx['tracks']:
        if track['id'] not in ids:
            continue
        analysis = track.get('analysis')
        result = results.get(track['id'])
        if not analysis:
            lines.append(f'“{track["title"]}” has not been analyzed yet.')
            continue
        fields = (('tempo_bpm', 'Tempo', 'BPM'), ('rms_db', 'Level', 'dBFS'),
                  ('spectral_centroid_hz', 'Spectral centroid', 'Hz'), ('sampled_seconds', 'Sample', 's'))
        measurements = [f'{label} {analysis[key]} {unit}' for key, label, unit in fields if key in analysis]
        lines.append(f'“{track["title"]}” ' + ' · '.join(measurements))
        if not result:
            lines.append('No current score. Run the filter first.')
            continue
        if ctx.get('session_id'):
            status = 'selected' if result.get('included', result.get('accepted')) else 'outside the selection'
        else:
            status = 'above cutoff' if result.get('accepted') else 'below cutoff'
        lines.append(f'Match score: {result["score"]}/100 ({status}). Scores rank matches and do not indicate probability.')
        components = result.get('components') or {}
        labels = {'nearest_positive_title': 'Closest positive reference',
                  'nearest_negative_title': 'Closest negative reference',
                  'reference_score': 'Reference score', 'acoustic_score': 'Sound score',
                  'text_cosine': 'Description similarity', 'negative_text_cosine': 'Exclusion similarity'}
        lines.extend(f'{label}: {components[key]}' for key, label in labels.items() if key in components)
        lines.extend(translate(s) for s in [result.get('plain_reason', ''), *result.get('plain_details', [])] if s)
    return '\n'.join(lines) or 'Choose tracks and run analysis first to see match details.'
