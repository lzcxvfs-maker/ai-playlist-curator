import {SettingsPage, type SettingsPageProps} from '../components/settings/SettingsPage';

export type Drawer = 'settings' | null;
export type DrawersHostProps = Omit<SettingsPageProps, 'open'> & {drawer: Drawer};

export function DrawersHost({drawer, ...settings}: DrawersHostProps) {
  return <SettingsPage {...settings} open={drawer === 'settings'}/>;
}
