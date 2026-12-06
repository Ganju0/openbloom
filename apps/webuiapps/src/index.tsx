import ReactDOM from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import rootRouter from '@/routers';

import './common.scss';
import { initI18n } from './i18';
import { applyUiFont, syncUiFontFromServer } from './lib/uiFonts';

declare const __ROUTER_BASE__: string;

initI18n();
applyUiFont();
void syncUiFontFromServer();

const basename = typeof __ROUTER_BASE__ !== 'undefined' && __ROUTER_BASE__ ? __ROUTER_BASE__ : '/';

const router = createBrowserRouter(rootRouter, { basename });

ReactDOM.createRoot(document.getElementById('root')!).render(<RouterProvider router={router} />);
