import {Languages} from 'lucide-react';
import {isEnglish, switchLanguage, tr} from '../core/i18n';

export function LanguageSwitch() {
  const title = tr('切换到英文并重新加载', 'Switch to Chinese and reload');
  function change() {
    // Switching also rebuilds the player and any open editors.
    const hasDraft = Array.from(document.querySelectorAll('textarea, input:not([type]), input[type=text], input[type=password]'))
      .some(el => (el as HTMLInputElement).value.trim() !== '');
    if ((hasDraft || document.querySelector('dialog[open]')) &&
        !window.confirm(tr('切换语言会重新加载页面，尚未保存的输入将丢失。继续吗？',
          'Switching languages reloads the page. Unsaved edits will be lost. Continue?'))) return;
    switchLanguage();
  }
  return <button type="button" className="language-switch" onClick={change}
    title={title} aria-label={title}>
    <Languages size={16} aria-hidden="true"/>
    <span lang={isEnglish ? 'zh-CN' : 'en'}>{isEnglish ? '中文' : 'English'}</span>
  </button>;
}
