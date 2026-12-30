import * as runtime from 'react/jsx-dev-runtime';
import { shownProps } from './shownProps.js';

export const Fragment = runtime.Fragment;
export const jsxDEV = (type, props, ...rest) => runtime.jsxDEV(type, shownProps(type, props), ...rest);
