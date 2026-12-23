import {isEnglish} from './i18n.ts';

// Only for displaying the server's fixed option values. Keep the saved recipe,
// the model input and the original selection unchanged.
const options = new Map<string, string>([
  ['流行', 'Pop'], ['古典', 'Classical'], ['爵士', 'Jazz'], ['摇滚', 'Rock'],
  ['电子', 'Electronic'], ['民谣', 'Folk'], ['嘻哈', 'Hip-hop'],
  ['女声', 'Female vocals'], ['男声', 'Male vocals'], ['纯器乐，没有人声', 'Instrumental'],
  ['合唱', 'Choral'], ['轻柔气声', 'Soft, breathy vocals'],
  ['旋律舒缓', 'Relaxed melody'], ['旋律明快', 'Upbeat melody'],
  ['旋律丰富', 'Rich melody'], ['旋律重复简约', 'Simple, repeating melody'],
  ['慢速舒缓', 'Slow and relaxed'], ['中速律动', 'Midtempo groove'],
  ['快速强烈', 'Fast and strong'], ['自由节拍', 'Free rhythm'],
  ['安静夜晚', 'Quiet night'], ['空灵有空间感', 'Airy and spacious'],
  ['温暖治愈', 'Warm and soothing'], ['忧郁感伤', 'Melancholy'], ['明亮愉快', 'Bright and cheerful'],
  ['低能量、轻柔', 'Low energy'], ['中等能量', 'Moderate energy'], ['高能量、强烈', 'High energy'],
]);
export function criterionLabel(value: string) {
  return isEnglish ? options.get(value) ?? value : value;
}

const descriptions = new Map<string, string>([
  ['写作业专注专用，严格纯器乐无人声、舒缓柔和、低能量不吵闹，适合晚风与灯光下的安静阅读与学习',
    'Quiet, gentle instrumentals for reading and studying. No vocals.'],
  ['适合写作业与专注学习的纯音乐，严格纯器乐没有人声，节奏舒缓平稳、低能量柔和、不压抑也不吵闹，避免鼓点突兀与人声干扰',
    'Gentle instrumental study music with a steady tempo, no vocals and no sudden drum hits.'],
  ['适合开车提神、防止犯困的高能量律动音乐，节奏明快、鼓点利落有力、低频扎实有推进感，让人一路保持清醒兴奋',
    'Energetic driving music with an upbeat tempo, punchy drums and solid bass.'],
]);

export function presetDescription(value: string) {
  return isEnglish ? descriptions.get(value) ?? value : value;
}
