/**
 * capture.js — captura a página ATUAL do navegador para .norte.json.
 * Uso: cole o conteúdo de dist/capture.js no console do DevTools de qualquer página
 * (útil para páginas que dependem de login ou de estado, ex.: uma tela do sistema rodando localmente).
 * Depois importe o .norte.json no plugin.
 */
import { serializeDocument } from './serializer';

(async () => {
  const label = `${window.innerWidth}px`;
  const doc = await serializeDocument(window, { autoLayout: true, viewportLabel: label });
  const blob = new Blob([JSON.stringify(doc)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${(document.title || 'captura').replace(/[^\w-]+/g, '_')}.norte.json`;
  a.click();
  // eslint-disable-next-line no-console
  console.log('[norte] captura concluída', doc.warnings.length ? doc.warnings : '');
})();
