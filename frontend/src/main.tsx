import {createRoot} from 'react-dom/client';
import {AppShell} from './layout/AppShell';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/layout.css';
import './styles/v4-atmosphere.css';
createRoot(document.getElementById('root')!).render(<AppShell/>);
