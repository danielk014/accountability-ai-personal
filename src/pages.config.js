import { lazy } from 'react';
import Layout from './Layout';
import { pageLoaders } from './lib/page-loaders';

export const PAGES = Object.fromEntries(Object.entries(pageLoaders).map(([name, load]) => [name, lazy(load)]));
export const pagesConfig = { mainPage: 'Dashboard', Pages: PAGES, Layout };
