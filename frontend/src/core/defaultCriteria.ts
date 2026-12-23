import {tr} from './i18n.ts';
import type {Criteria} from '../api.ts';

// Initial listening criteria shown by the workspace. Keep this dependency-free
// at runtime so session isolation can compare defaults without loading api.ts.
export const initialCriteria: Criteria = {
  name: tr('我的听感标准', "My filters"), positive_ids: [], negative_ids: [], positive_ref_strength: 1, negative_ref_strength: 1,
  description: '', style: '', vocals: '', melody: '', rhythm: '', mood: '', energy: '', strictness: 50,
  model_prompt: '', filter_mode: 'auto', active_axes: [],
};
