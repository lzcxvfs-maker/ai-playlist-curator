import {useEffect, useState} from 'react';
import {getResolvedScheme} from '../core/theme';
import {getThemeImageSrc, getThemePreset, isBuiltinThemeId, useAtmosphere} from '../core/themes';

function readResolvedScheme(): 'dark' | 'light' {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta?.content === 'light') return 'light';
  if (meta?.content === 'dark') return 'dark';
  return getResolvedScheme();
}

export function AtmosphereLayer({surface}: {surface: 'hero' | 'chat' | 'workspace' | 'daily'}) {
  const {themes, themeId, customImage} = useAtmosphere();
  const [scheme, setScheme] = useState<'dark' | 'light'>(() => readResolvedScheme());

  useEffect(() => {
    const sync = () => setScheme(readResolvedScheme());
    sync();
    const observer = new MutationObserver(sync);
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) {
      observer.observe(meta, {attributes: true, attributeFilter: ['content']});
    } else {
      observer.observe(document.head, {childList: true, subtree: true, attributes: true, attributeFilter: ['content']});
    }
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener('change', sync);
    window.addEventListener('shiyin-theme-change', sync);
    return () => {
      observer.disconnect();
      media.removeEventListener('change', sync);
      window.removeEventListener('shiyin-theme-change', sync);
    };
  }, []);

  const preset = getThemePreset(themeId, themes);
  const visualBand = preset.is_custom
    ? preset.base_theme_id
    : (isBuiltinThemeId(preset.id) ? preset.id : 'default');
  const hasEphemeralCustom = !!customImage;
  const hasThemeCustomImage = Boolean(preset.is_custom && preset.image);
  const isCustom = hasEphemeralCustom || hasThemeCustomImage;
  const resolvedThemeImage = getThemeImageSrc(preset.id, scheme, themes);
  const imageSrc = hasEphemeralCustom ? customImage : resolvedThemeImage;
  const hasBackdrop = !!imageSrc;

  return (
    <div
      className="atmosphere-layer"
      data-surface-mode={surface}
      data-band={visualBand}
      data-theme-id={preset.id}
      data-scheme={scheme}
      data-custom={isCustom}
      data-has-image={hasBackdrop}
      aria-hidden="true"
    >
      {imageSrc && (
        <img
          key={imageSrc}
          className="atmosphere-photo"
          src={imageSrc}
          alt=""
          decoding="async"
        />
      )}
      <div className="atmosphere-overlay"/>
      <div className="atmosphere-tint"/>
      {hasBackdrop && <div className="atmosphere-grain"/>}
    </div>
  );
}
