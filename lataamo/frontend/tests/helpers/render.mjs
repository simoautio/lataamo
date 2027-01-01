import { renderToStaticMarkup as render } from "react-dom/server";

/** Numbers are joined to their units with a no-break space. Tests compare the text with ordinary spaces. */
export const plain = (text) => text.replace(/[\u00a0\u202f]/g, " ");
export const renderToStaticMarkup = (element) => plain(render(element));
