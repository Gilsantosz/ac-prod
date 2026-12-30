import * as runtime from 'react/jsx-runtime';
import { shownProps } from './shownProps.js';

export const Fragment = runtime.Fragment;
export const jsx = (type, props, key) => runtime.jsx(type, shownProps(type, props), key);
export const jsxs = (type, props, key) => runtime.jsxs(type, shownProps(type, props), key);
