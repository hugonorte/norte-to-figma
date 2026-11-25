import type { MainToUi, UiToMain } from '../shared/types';
import { buildDocuments } from './build';

figma.showUI(__html__, { width: 340, height: 600, themeColors: true });

const post = (msg: MainToUi) => figma.ui.postMessage(msg);

figma.ui.onmessage = async (msg: UiToMain) => {
  if (msg.type === 'resize') {
    figma.ui.resize(msg.width, msg.height);
    return;
  }
  if (msg.type === 'notify') {
    figma.notify(msg.message, { error: !!msg.error });
    return;
  }
  if (msg.type === 'build') {
    try {
      const { nodes, warnings } = await buildDocuments(msg.documents, msg.options, (m) => post({ type: 'progress', message: m }));
      const summary = `${nodes.length} frame(s) criado(s).` + (warnings.length ? `\n\nAvisos:\n• ${warnings.join('\n• ')}` : '');
      post({ type: 'done', message: summary });
      figma.notify(`Norte to Figma: ${nodes.length} frame(s) importado(s).`);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      post({ type: 'error', message });
      figma.notify(`Falha na importação: ${message}`, { error: true });
    }
  }
};
