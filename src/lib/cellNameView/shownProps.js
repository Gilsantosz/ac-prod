import { shownCellText } from '../cellNames.js';

const TEXT_PROPS = ['title', 'aria-label', 'placeholder', 'alt'];
const isMarked = (value) => typeof value === 'string' && value.includes('‹');

/**
 * Todo JSX do site passa por aqui (jsxImportSource no vite.config.js). Tira a marca do setor dos textos
 * visíveis, para "Corte ‹CS›" aparecer como "Corte" em qualquer tela sem repetir a regra em cada uma.
 * Chaves, valores de campo e dados ficam intactos: só mudam o conteúdo de texto e os rótulos.
 */
export function shownProps(type, props) {
  if (!props) return props;
  let next = props;
  const { children } = props;
  if (isMarked(children)) {
    next = { ...next, children: shownCellText(children) };
    // <option> sem value usa o próprio texto como valor: o valor continua sendo o nome guardado.
    if (type === 'option' && props.value === undefined) next.value = children;
  } else if (Array.isArray(children) && children.some(isMarked)) {
    next = { ...next, children: children.map((child) => (isMarked(child) ? shownCellText(child) : child)) };
  }
  if (typeof type === 'string') {
    for (const name of TEXT_PROPS) if (isMarked(props[name])) next = { ...next, [name]: shownCellText(props[name]) };
  }
  return next;
}
